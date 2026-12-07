# Local setup and deployment

## Local PostgreSQL

The reference local database is PostgreSQL 18 on `localhost:5432`, database `playclub_db`, application role `playclub_app`. Create the role/database through an administrator connection without using the superuser as the app identity:

```sql
CREATE ROLE playclub_app LOGIN PASSWORD 'replace-with-a-strong-local-password';
CREATE DATABASE playclub_db OWNER playclub_app;
```

Copy `backend/.env.example` to `backend/.env` and set the app URL, for example `postgresql://playclub_app:YOUR_SECRET@localhost:5432/playclub_db?schema=public`. Set a cryptographically random `JWT_ACCESS_SECRET`, the frontend origin, and local media provider. Never commit `.env`.

## Storage and email

Local media uses an application-private directory and needs no provider credentials. Production should set `MEDIA_STORAGE_PROVIDER=imagekit`, `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`, and the retention/max-size settings. The ImageKit private key is backend-only. The current implementation stores private ImageKit originals and uses server-signed short-lived delivery for authorized review.

Set `SMTP_HOST`, `SMTP_PORT`, optional `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `EMAIL_FROM` to enable password reset and owner-transfer email. Without SMTP, those email workflows report that they cannot proceed rather than exposing reset tokens.

## Deployment sequence

1. Create a new production PostgreSQL database. Do not restore testing dumps into it.
2. Configure backend environment secrets and allow only the production frontend origin in `FRONTEND_URL`.
3. Configure frontend `VITE_API_URL=https://api.your-domain.example/api` and `VITE_API_URL` in the deployment build environment.
4. Use one registrable domain for frontend and API to avoid browser third-party cookie restrictions; use HTTPS.
5. Apply committed migrations with `npm run db:deploy -w backend`.
6. Confirm production database contains no test fixture usernames or `@test.playclub.local` accounts; it should be empty before the bootstrap.
7. Run `npm run bootstrap:owner -w backend` against production through a secure terminal/session. Do not put credentials in deployment logs.
8. Test login, invite acceptance, screenshot authorization/deletion, database backups, and restore procedure before opening invites.

## Provider notes

Render can run the API and static frontend for free-tier trials, but free web services sleep and have ephemeral filesystems; its free PostgreSQL databases expire after 30 days. Do not store production data on those free instances. See [Render free services](https://render.com/docs/free). Vercel Hobby is restricted to personal, non-commercial use, so confirm eligibility before using it for a club service; see [Vercel Hobby](https://vercel.com/docs/plans/hobby). Supabase Free is useful for testing but has 500 MB database size, can pause inactive projects, and lacks automatic backups; see [Supabase pricing](https://supabase.com/pricing).

Choose durable production database hosting with backups before launch. Free-tier terms and limits change; recheck provider terms before deployment. The frontend is Vite static output in `frontend/dist`; backend start command is `npm start -w backend`; health path is `/api/health`.

## Test data release gate

Keep all test accounts and records in a separate database ending `_test`. After testing, run `ALLOW_TEST_RESET=true npm run test:reset` with that test database's `DATABASE_URL`, verify it is empty, then retire or retain it as an isolated QA database. Never point this command at production: it refuses databases without the `_test` suffix. Production is a distinct database with no fixture imports, and begins empty before the real owner is bootstrapped.
