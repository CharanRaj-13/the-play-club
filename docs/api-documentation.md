# API overview

Base path: `/api`. JSON errors use `{ "error": "..." }`; validation errors add field details. Refresh cookies are HTTP-only.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | Public | Health check |
| POST | `/auth/login`, `/auth/refresh`, `/auth/logout` | Public/session | Create, rotate, or end a session |
| GET | `/auth/me` | Member | Current account |
| POST | `/auth/password-reset/request`, `/complete` | Public | Email reset workflow (SMTP required) |
| POST | `/invitations` | Admin/owner | Create a one-time invite |
| GET | `/invitations` | Admin/owner | List invite status |
| POST | `/invitations/:id/revoke` | Admin/owner | Revoke pending invite |
| POST | `/invitations/accept` | Public with token | Create member account |
| GET | `/events` | Public | Published event listings |
| POST/PATCH | `/events`, `/events/:id` | Admin/owner | Manage events |
| POST | `/events/:id/register` | Member | Register or join waitlist |
| GET | `/events/mine/registrations` | Member | Own registration history |
| DELETE | `/events/:id/register` | Member | Cancel within event's configured window |
| POST | `/events/:id/qr` | Admin/owner | Generate daily attendance QR |
| POST | `/attendance/check-in` | Member | Check in from QR |
| POST | `/running-submissions` | Member | Create pending submission with image |
| GET | `/running-submissions/mine` | Member | Own submissions/reviews |
| GET | `/running-submissions` | Admin/owner | Review queue/history |
| GET | `/running-submissions/:id/screenshot` | Owner, admin, or owner-member | Authorized private evidence proxy |
| POST | `/running-submissions/:id/replace` | Owner-member | Replace evidence after correction request |
| PATCH | `/running-submissions/:id/correct` | Owner-member | Correct structured values after request |
| POST | `/running-submissions/:id/review` | Admin/owner | Verify, reject, or request correction |
| GET | `/analytics/me` | Member | Verified-only personal statistics |
| GET | `/leaderboard` | Member | Verified-only distance leaderboard |
| GET | `/achievements/me` | Member | Own badge status |
| GET/POST | `/admin/achievements` | Admin/owner | List/create achievement rules |
| GET/PATCH | `/profile` | Member | Own profile and password controls |
| GET/POST | `/notifications` and `/notifications/:id/read` | Member | Own inbox |
| GET | `/admin/summary`, `/admin/members`, `/admin/events`, `/admin/audit` | Admin/owner (audit owner-only) | Club operations |
| POST | `/admin/announcements` | Admin/owner | In-app announcement |
| GET | `/admin/events/:id/registrations` | Admin/owner | Registration list |
| GET | `/admin/events/:id/attendance.csv` | Admin/owner | Attendance export |
| POST | `/owner/transfer`, `/owner/transfer/accept` | Owner / intended recipient | Reauthenticated two-party ownership transfer |

There are no feed, post, comment, gallery, or album endpoints.
