# Kshirsagar Classes · class management

Admin PWA for Kshirsagar Classes: attendance, fees and receipts, tests, enquiries, WhatsApp parent updates.

The web app (`apps/web`) talks only to the API (`apps/api`, Fastify) at `/api/v1`, and the API is the
only thing that touches the PostgreSQL database. Production differs from local development only by
environment variables.

## Layout

```
apps/web          React + Vite PWA (TanStack Router, TanStack Query, Tailwind, React Hook Form + Zod)
apps/api          Fastify API: sessions, roles, business rules, Drizzle migrations, seed, background jobs
packages/shared   Zod schemas and response types used by both the web app and the API
docker-compose.yml  Local PostgreSQL 17 (same major version as production)
```

## Local setup

Needs Node 22+, pnpm 10 (`corepack enable`) and Docker Desktop.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # local settings; never commit .env
pnpm db:up                                # PostgreSQL 17 in Docker on localhost:5432
pnpm db:migrate                           # create the tables
pnpm db:seed                              # fake demo data (local only)
pnpm dev                                  # API on :3000 and web app on http://localhost:5173
```

Vite forwards `/api` to the API, so the browser sees one origin and the session cookie just works.

Other commands:

```bash
pnpm test         # API tests (rebuild the kshirsagar_test database from zero each run)
pnpm db:reset     # wipe the LOCAL database, migrate and seed again
pnpm typecheck
pnpm build        # web: apps/web/dist · API: apps/api/dist/{main,migrate,cli}.js
pnpm --filter @kc/api db:generate   # after editing apps/api/src/db/schema.ts: write a new migration
```

## Demo sign-ins (local seed data only)

| Role    | Username     | Password                                               |
| ------- | ------------ | ------------------------------------------------------ |
| Owner   | `owner`      | `owner123`                                             |
| Teacher | `9822012345` | `1234` (Sushma Joshi, Physics; 11th A, 11th B, 12th A) |
| Parent  | `KC11A-003`  | `1234` (Omkar Jadhav's parent)                         |

The dev build shows the right sign-in under the login form. The seed refuses to run when
`NODE_ENV=production`, and there are no default passwords in production (see below).

## Real data or sample data: one switch

`VITE_DATA_SOURCE` picks where every screen gets its data:

| Value  | What happens                                                                      |
| ------ | --------------------------------------------------------------------------------- |
| `api`  | Real backend at `/api/v1` with the PostgreSQL database (default locally)          |
| `demo` | Built-in sample data in the browser; no server, nothing saved (default on Vercel) |

Set it where the web app is built: in Vercel under Project settings > Environment Variables (then
redeploy), or locally in `apps/web/.env.local` or the shell, e.g. `VITE_DATA_SOURCE=demo pnpm dev:web`.
When the API is hosted, set `VITE_DATA_SOURCE=api` in Vercel and forward `/api/` to the API.

## How the backend works

- **Database:** PostgreSQL 17 through Drizzle ORM. Schema in `apps/api/src/db/schema.ts`, SQL migrations in
  `apps/api/drizzle/` (committed). UUIDv7 ids, money stored in paise, calendar days as `date`, India time.
  The API sends whole rupees, as the screens expect.
- **Sign-in:** opaque 32-byte session tokens; only their SHA-256 hash is stored in `sessions`. The web app
  gets an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production); mobile apps later send
  `client: "android"` to `/auth/login`, receive the token once, and use `Authorization: Bearer`.
  "Keep me signed in" = 30-day sliding session, otherwise 12 hours; 90 days absolute.
- **Passwords and PINs:** Argon2id. 5 wrong attempts lock the account for 15 minutes; login is also
  limited to 20 attempts per IP per minute. Wrong username and wrong password give the same message.
- **Roles:** owner, teacher (scoped to their batches), parent (one child, read-only). Every service checks
  the role; teachers never receive fee fields or parent phone numbers. Removing staff access or resetting
  a PIN signs that person out everywhere at once.
- **Other protections:** every request body is validated with the shared Zod schemas; writes made with the
  cookie must carry an `X-Requested-With` header (CSRF); security headers via Helmet; logs redact cookies
  and tokens; payments are never deleted, only voided with a reason; a payment's `Idempotency-Key` stops
  double taps; receipt numbers come from a locked per-financial-year counter (`KC-2026-27-0001`).
- **Audit log:** sign-ins, payments, voids, student/staff changes and exports go to `audit_logs`.
- **Background jobs:** pg-boss, in the same process and the same database (`pgboss` schema). Today it runs
  one nightly job that deletes old sessions; WhatsApp sending will use the same mechanism.

## Running in production

The API is a plain Node.js process; the database can be any PostgreSQL 17 (for example Supabase).

1. Create the database and copy its connection string. On Supabase use the **direct** or **session
   pooler** URL (port 5432) with `?sslmode=require`, not the transaction pooler (6543), because the job
   runner needs a session.
2. Set environment variables on the server (never in Git):

   | Variable            | Production value                                                  |
   | ------------------- | ----------------------------------------------------------------- |
   | `NODE_ENV`          | `production`                                                      |
   | `DATABASE_URL`      | the connection string from step 1                                 |
   | `COOKIE_SECURE`     | `true` (the site must be on HTTPS)                                |
   | `TRUST_PROXY`       | `true` if behind Nginx/Caddy/a load balancer                      |
   | `PORT`              | default `3000`                                                    |
   | `DATABASE_POOL_MAX` | default `10`; lower it on small database plans                    |
   | `CORS_ORIGINS`      | only if the web app is served from a different origin than `/api` |

3. Build and start:

   ```bash
   pnpm install --frozen-lockfile && pnpm build
   node apps/api/dist/migrate.js                                # apply migrations (every deploy)
   node apps/api/dist/cli.js create-owner <username> "Full Name"  # once; prints a temporary password
   node apps/api/dist/main.js
   ```

4. Serve `apps/web/dist` as static files and forward `/api/` to the API from the same domain (for example
   `admin.kshirsagarclasses.in`), so the session cookie stays first-party. `GET /healthz` is the uptime check.

## Screens

| Route                        | Screen (design ref)                                   | Who            |
| ---------------------------- | ----------------------------------------------------- | -------------- |
| `/login`                     | Login + install banner (M01)                          | everyone       |
| `/`                          | Owner dashboard, skeleton, offline banner (M02, M02b) | owner          |
| `/students`                  | Student list, filters, Day-1 empty state (M03, M03d)  | owner          |
| `/students/new`              | Add student / convert enquiry                         | owner          |
| `/students/import`           | Bulk paste from Excel with row validation (M03b)      | owner          |
| `/students/:id`              | Student profile (fees hidden for teachers)            | owner, teacher |
| `/batches`                   | Batch directory, restricted (M03c)                    | teacher, owner |
| `/attendance`                | 1-tap marking and monthly report (04a, 04b)           | owner, teacher |
| `/whatsapp`                  | WhatsApp parent queue, English/Marathi (05)           | owner          |
| `/fees`, `/fees/:id`         | Dues queues, ledger, record payment (06a, 06b)        | owner          |
| `/receipts`, `/receipts/:no` | Numbered receipt, print, share, void (07)             | owner          |
| `/tests`, `/tests/:id`       | Tests list, create, marks entry (08)                  | owner, teacher |
| `/enquiries`                 | Enquiry pipeline, add, convert (09)                   | owner          |
| `/staff`                     | Staff access, reset PIN, revoke (10a)                 | owner          |
| `/finance`                   | Salary & expenses (10b)                               | owner          |
| `/reports`                   | Export center (10c)                                   | owner          |
| `/parent`                    | Parent portal, read-only (11)                         | parent         |

## Error handling in the UI

- Forms validate with the shared Zod schemas (e.g. Indian mobile = 10 digits starting 6–9) and show
  server field errors under the right input.
- Logged-out users are sent to login and returned to the page they asked for; a 401 from any call does the same.
- Teachers opening an owner-only URL get a "no access" page; the API also withholds fee and parent-phone fields from teachers.
- Unknown URLs show a "Page not found" page; unexpected render errors show a recoverable error page.
- Lists have loading skeletons, empty states, "no results" states and a retry on failure. An offline banner appears when the device loses connection.
- Destructive actions (void receipt, revoke staff) ask for confirmation; voiding needs a reason.
