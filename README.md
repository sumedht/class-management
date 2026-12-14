# Kshirsagar Classes · class management

Admin PWA for Kshirsagar Classes: attendance, fees and receipts, tests, enquiries, WhatsApp parent updates.

This first version is the **front end only**. Every screen from the Figma designs is built and talks to a
thin API client (`apps/web/src/api/client.ts`) that answers from in-memory mock data. When the real API
(`/api/v1`) exists, only that file changes.

## Layout

```
apps/web          React + Vite PWA (TanStack Router, TanStack Query, Tailwind, React Hook Form + Zod)
packages/shared   Zod schemas, types and formatting shared with the future API server
```

`apps/server` (Fastify) will be added in the backend phase.

## Setup

Needs Node 22+ and pnpm 10 (`corepack enable`).

```bash
pnpm install
pnpm dev          # http://localhost:5173
pnpm typecheck
pnpm build        # production build in apps/web/dist
```

## Demo sign-ins (mock data only)

| Role    | Username     | Password                                               |
| ------- | ------------ | ------------------------------------------------------ |
| Owner   | `owner`      | `owner123`                                             |
| Teacher | `9822012345` | `1234` (Sushma Joshi, Physics; 11th A, 11th B, 12th A) |
| Parent  | `KC11A-003`  | `1234` (Omkar Jadhav's parent)                         |

The dev build shows the right sign-in under the login form. Mock data resets on every page reload.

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
- Teachers opening an owner-only URL get a "no access" page; the mock API also strips fee and parent-phone fields for teachers.
- Unknown URLs show a "Page not found" page; unexpected render errors show a recoverable error page.
- Lists have loading skeletons, empty states, "no results" states and a retry on failure. An offline banner appears when the device loses connection.
- Destructive actions (void receipt, revoke staff) ask for confirmation; voiding needs a reason.
