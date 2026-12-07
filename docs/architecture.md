# Architecture

## Runtime

- `frontend/`: React 19 + Vite SPA, React Router, Axios, Tailwind CSS, Recharts, Lucide, Sonner, and Tesseract.js 7.
- `backend/`: Node 24 + Express 5 API, Prisma 7 with the `pg` driver adapter, PostgreSQL 18, Zod, bcryptjs, JWT, HTTP-only cookies, Multer, ImageKit Node SDK, and node-cron.
- `backend/src/media.js`: provider abstraction for local development and private ImageKit screenshots. Controllers call this service, not the ImageKit SDK.
- `backend/src/cleanup.js`: scheduled expiration and retry worker.
- `backend/prisma/schema.prisma`: relational model and role/status enums.
- `EventSeries`: create a sequence of weekly event instances from one event form, capped at 52 generated occurrences.

## Request flow

The browser authenticates using same-site cookies in development and secure cookies in production. A short-lived access token is rotated through an opaque, hashed refresh token. API middleware loads the current account and role from PostgreSQL on each protected request. Route handlers validate input with Zod and record high-impact actions in `AuditLog`.

Running OCR happens in a Tesseract worker in the browser. Structured values and the original screenshot are submitted together only after member review. The server validates the image signature and stores it temporarily. An authenticated API proxy checks ownership/role before delivering evidence; ImageKit originals are marked private and accessed through a short-lived signed delivery URL generated server-side.

## Deployment shape

The Vite frontend can be deployed as static files and the Express API as a Node service. PostgreSQL and ImageKit are independent providers. Set `VITE_API_URL` to the API base (`.../api`), and set the API CORS origin to the frontend. For cookie reliability, production frontend and API should share a registrable custom domain (for example, `club.example.com` and `api.example.com`). Avoid relying on cross-site third-party cookies on provider subdomains.

## Boundaries and follow-up work

The schema contains audit and revision history. The initial ownership-transfer flow requires SMTP so the intended new owner accepts from their own account. Media storage is swappable. Deployment providers and actual account credentials remain environment configuration, not code.
