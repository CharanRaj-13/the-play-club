# The Play Club

An invitation-only club platform for Sunday running, recreational sports, event registration, verified running records, attendance, and member analytics.

## Included

- React, Vite, Tailwind CSS, and Express API.
- PostgreSQL and Prisma with three roles: OWNER, ADMIN, MEMBER.
- Private invitation registration and HTTP-only access/refresh cookies.
- Event creation, flexible distances/capacity/cancellation rules, waitlists, QR attendance, and CSV export.
- Browser-side Tesseract.js OCR, member correction, private temporary screenshots (local or ImageKit), admin review, and scheduled retention cleanup.
- Personal analytics, verified-only leaderboard, achievements, notifications, audit records, owner controls.
- No community feed or gallery. No Cloudinary integration.

## Local setup

Requirements: Node.js 24 (Node 20.19+), npm, and PostgreSQL 18. Prisma 7 uses the PostgreSQL `pg` driver adapter. The project directory is `D:\Charan\Development\Projects\the-play-club`.

1. Install dependencies: `npm install`
2. Create a PostgreSQL login role named `playclub_app` and database `playclub_db` owned by that role (see `docs/deployment.md`). Give the role a strong local password.
3. Copy `backend/.env.example` to `backend/.env`. Set `DATABASE_URL`, a fresh random `JWT_ACCESS_SECRET`, and `FRONTEND_URL=http://localhost:5173`. Keep `.env` out of version control.
4. Generate Prisma Client and apply the initial migration: `npm run db:generate`, then `npm run db:migrate`.
5. Create the first owner in the terminal: `npm run bootstrap:owner`. This command refuses to create another owner. Credentials may be supplied through `OWNER_EMAIL`, `OWNER_USERNAME`, `OWNER_DISPLAY_NAME`, and `OWNER_PASSWORD` environment variables; otherwise it prompts.
6. Start the frontend and API: `npm run dev`.

The API listens on `http://localhost:4000`; the frontend is at `http://localhost:5173`. Local file storage is the default and does not need ImageKit credentials.

## Test data safety

Test fixtures require a separate database whose name ends with `_test`. `npm run db:seed` creates disposable test owner/admin/member records in that database only. The shared test password is `PlayClub-Test-Only-2026!`; never use it outside an isolated test database. Before launch, clear the test database with `ALLOW_TEST_RESET=true` and `DATABASE_URL` pointing to that `*_test` database, then run `npm run test:reset`. The reset script refuses any database not explicitly opted in and named `_test`.

Production must use a separate empty database. Do not copy a local or test dump into production. Bootstrap the real production owner only after deployment has migrations applied. See `docs/deployment.md` for the prelaunch checklist.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the API and frontend in development |
| `npm run build` | Build the frontend |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:migrate` | Create/apply a development migration |
| `npm run db:deploy -w backend` | Apply committed migrations in deployment |
| `npm run bootstrap:owner` | Securely bootstrap the first owner |
| `npm test` | Run API boundary and OCR helper tests |
| `npm run db:seed` | Seed disposable test fixtures only |
| `npm run test:reset` | Clear an opted-in `*_test` database only |

## Main docs

- `docs/requirements.md`
- `docs/architecture.md`
- `docs/database-design.md`
- `docs/api-documentation.md`
- `docs/security.md`
- `docs/testing.md`
- `docs/deployment.md`
- `docs/user-guide.md`

## Current implementation boundary

This repository contains the working application foundation and core club workflows. Production release still requires a configured PostgreSQL URL, generated and reviewed migrations, owner credentials, SMTP configuration if password-reset/ownership-transfer mail is required, and an ImageKit account for durable temporary evidence storage. No production database was modified while creating this project.
