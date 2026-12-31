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
deploy            Production: Dockerfile, Caddy (HTTPS), server setup, deploy, backup and restore scripts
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
pnpm test         # all tests (API tests rebuild the kshirsagar_test database from zero each run)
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
The production server in `deploy/` always builds with `api`.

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
- **Forgotten owner password:** "Forgot?" on the sign-in screen emails a link to `OWNER_EMAIL`. It works once,
  for 30 minutes, and signs out every device. On localhost without email settings, the API prints the email
  in its terminal instead. Teachers get a new PIN from the owner in Staff Access.
- **WhatsApp reminders are paused:** `REMINDERS_ENABLED` in `packages/shared/src/index.ts` hides the buttons
  and makes the API refuse to build a reminder list.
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

One Ubuntu 24.04 server runs everything in Docker: PostgreSQL 17, the API, and Caddy, which serves the web
app and handles HTTPS. All of it is in `deploy/`.

First time, as root, after an A record for the address points to the server:

```bash
git clone https://github.com/sumedht/class-management.git /opt/kc && cd /opt/kc
bash deploy/setup-server.sh admin.kshirsagarclasses.in   # firewall, Docker, secrets, nightly backup, deploy
alias kc='docker compose -f /opt/kc/deploy/docker-compose.yml run --rm api node dist/cli.js'
kc create-owner <username> "Full Name"                      # prints a password once
```

Then sign in and add batches on the Batches screen. To let the owner reset a forgotten password by email, run
`bash deploy/set-mail.sh`. It asks for the Gmail address and a Google app password (made at
myaccount.google.com/apppasswords after 2-Step Verification is on), keeps them in `deploy/.env` on the
server only, and sends a test email.

| Task                    | Command                                                                   |
| ----------------------- | ------------------------------------------------------------------------- |
| Release a new version   | `cd /opt/kc && git pull && bash deploy/deploy.sh`                         |
| Reset an owner password | `kc reset-owner-password <username>`                                      |
| Set up reset emails     | `bash /opt/kc/deploy/set-mail.sh`                                         |
| Check the fee records   | `kc check-fees` (compares installments with receipts, changes nothing)    |
| Back up now             | `bash /opt/kc/deploy/backup.sh`                                           |
| Restore a backup        | `bash /opt/kc/deploy/restore.sh /var/backups/kc/<file>.dump`              |
| See API logs            | `docker compose -f /opt/kc/deploy/docker-compose.yml logs --tail 100 api` |

- **Secrets:** the database password is generated on the server in `deploy/.env` and is never committed.
- **Backups:** nightly at 1:30 AM India time, and before every release, in `/var/backups/kc` for 30 days. Copy
  them off the server weekly: `scp 'root@<server>:/var/backups/kc/*.dump' <folder>`. For automatic uploads,
  configure an [rclone](https://rclone.org) remote and set `OFFSITE_REMOTE=<remote>:<folder>` in `deploy/.env`.
- **Uptime check:** `GET /healthz`.
- **Other hosts:** the API is a plain Node.js process that needs `NODE_ENV=production`, `DATABASE_URL`,
  `COOKIE_SECURE=true` and, behind a proxy, `TRUST_PROXY=true`. See `apps/api/src/config.ts` for every setting.

## Screens

| Route                        | Screen (design ref)                                     | Who            |
| ---------------------------- | ------------------------------------------------------- | -------------- |
| `/login`                     | Login + install banner (M01)                            | everyone       |
| `/forgot-password`           | Ask for the owner reset link; `/reset-password` uses it | everyone       |
| `/`                          | Owner dashboard, skeleton, offline banner (M02, M02b)   | owner          |
| `/students`                  | Student list, filters, Day-1 empty state (M03, M03d)    | owner          |
| `/students/new`              | Add student / convert enquiry                           | owner          |
| `/students/import`           | Bulk paste from Excel with row validation (M03b)        | owner          |
| `/students/:id`              | Student profile (fees hidden for teachers)              | owner, teacher |
| `/students/:id/edit`         | Edit, change batch, mark as left, delete                | owner          |
| `/batches`                   | Owner: add, edit, close. Teacher: directory (M03c)      | teacher, owner |
| `/attendance`                | 1-tap marking and monthly report (04a, 04b)             | owner, teacher |
| `/whatsapp`                  | WhatsApp parent queue, English/Marathi (05)             | owner          |
| `/fees`, `/fees/:id`         | Dues queues, ledger, record payment (06a, 06b)          | owner          |
| `/receipts`, `/receipts/:no` | Numbered receipt, print, share, void (07)               | owner          |
| `/tests`, `/tests/:id`       | Tests list, create, marks entry (08)                    | owner, teacher |
| `/exams`, `/exams/:id`       | Online exams: paper, PINs, live view, results           | owner, teacher |
| `/exam`                      | Student exam screen for the lab                         | students (PIN) |
| `/enquiries`                 | Enquiry pipeline, add, convert (09)                     | owner          |
| `/staff`                     | Staff access, reset PIN, revoke (10a)                   | owner          |
| `/finance`                   | Salary & expenses (10b)                                 | owner          |
| `/reports`                   | Export center (10c)                                     | owner          |
| `/parent`                    | Parent portal, read-only (11)                           | parent         |

## Online exams

1. **Make the paper** in Online Exams: the JEE Main pattern (75 questions) or your own. Add question pictures
   (many at once, or paste a screenshot) or typed text, then paste the answer key.
2. **Print the PIN slips.** Each student gets a 6-digit PIN that works for that exam only.
3. **Students open `/exam`** on the lab PCs and sign in with roll number and PIN. They press Start, read the do's and
   don'ts, and wait there until staff press Start exam. Each student's time runs from their own start.
4. **End exam**, check the results, then show them to students. Keep the exam running until every group has written it.

Students have four pages: Home (next test, where they can gain the most, chapter strengths after 3 results, bookmarks),
Tests (full length and chapter tests, monthly toppers), Analysis (score, question palette, solutions, PDF report) and
Profile. An older slip opens these pages too, but a test is written only with the PIN of its own slip.

How it works:

- The clock and the marking are on the server. Scores are worked out from the saved answers each time, so a
  corrected answer key corrects every result.
- Answers never reach the student's browser before results are released.
- Each saved answer is sent at once. Without internet, answers wait in the browser and are sent later.
- A new sign-in takes over from the old one, so a student can move to another PC and continue.
- Leaving the exam window is counted for staff; more than 60 seconds in another tab hands the paper in. Staff can
  reopen a paper or add time.
- Rate limits are per student, because a whole lab shares one internet address.
- Pictures are stored in the database (shrunk in the browser first), so the nightly backup includes them.

## Error handling in the UI

- Forms validate with the shared Zod schemas (e.g. Indian mobile = exactly 10 digits) and show
  server field errors under the right input.
- Logged-out users are sent to login and returned to the page they asked for; a 401 from any call does the same.
- Teachers opening an owner-only URL get a "no access" page; the API also withholds fee and parent-phone fields from teachers.
- Unknown URLs show a "Page not found" page; unexpected render errors show a recoverable error page.
- Lists have loading skeletons, empty states, "no results" states and a retry on failure. An offline banner appears when the device loses connection.
- Destructive actions (void receipt, revoke staff) ask for confirmation; voiding needs a reason.
