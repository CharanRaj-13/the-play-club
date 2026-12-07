# Security notes

- Passwords are bcrypt-hashed. JWT access cookies and opaque refresh cookies are HTTP-only, Secure in production, and scoped appropriately. Refresh secrets are stored as SHA-256 digests and rotated.
- Invitation and password-reset tokens are random, single-use, time-limited, and stored as hashes. Password reset responses do not disclose whether an account exists.
- Owner bootstrap is a terminal command, takes credentials from environment or prompts, uses a PostgreSQL advisory lock, and refuses an existing owner. No public owner-creation route exists.
- Owner-only controls are server-enforced. Admins cannot appoint admins or change owner accounts. Ownership transfer requires current-owner password, email to the intended active member, recipient login/password reauthentication, and a transaction. Reviewers cannot approve or reject their own running submissions.
- API uses Helmet, exact frontend-origin CORS, Origin/Referer checks on requests, rate limiting, Zod input validation, ownership checks, status validation, and a database-backed role lookup.
- State-changing requests reject origins outside `FRONTEND_URL`. If both Origin and Referer are missing, cookie-authenticated writes are rejected; headerless non-cookie API clients remain usable. Cross-site fetches without a trusted source are rejected, including private screenshot reads.
- Configure `FRONTEND_URL` as a comma-separated list of exact frontend origins when needed. Production requires HTTPS origins, `COOKIE_SECURE=true`, and a non-placeholder `JWT_ACCESS_SECRET` of at least 32 bytes. Do not use wildcard origins.
- Authentication, invitation acceptance, password changes/resets, screenshot uploads, QR operations, attendance checks, and announcements have targeted IP-based rate limits. Limits use the in-memory store; use a shared store if the API is scaled to multiple instances.
- Access and refresh cookies are HttpOnly, host-only, and path-scoped. Development uses `SameSite=Lax` unless secure cookies are explicitly enabled; production uses `Secure` and `SameSite=None` to support the configured frontend/API cross-origin request flow. Prefer custom frontend/API domains under the same registrable domain for browser compatibility.
- Screenshots are private. File type is verified from bytes as JPEG/PNG/WebP, upload size is limited by config, and evidence is only delivered after backend authorization. ImageKit private keys stay on the server. Local files are outside the public static directory.
- Unresolved evidence expires on a schedule (default 30 days). Review leases delay expiration during active screenshot review. Deletion retries are idempotent and audited; only verified structured metrics persist.
- Owner/admin actions and record review/revision history are captured in the audit trail. Do not place passwords, refresh tokens, invitation tokens, image URLs, or provider secrets in logs.
- Keep `.env` out of Git. Rotate credentials if they are exposed. Set `COOKIE_SECURE=true` (automatic when `NODE_ENV=production`) and configure same-site custom domains for production.

The first-release reset-token email and ownership transfer require SMTP configuration. Password change is available while authenticated. Email sending is disabled when SMTP is not configured.
