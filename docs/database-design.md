# Database design

PostgreSQL + Prisma ORM 7 (with the official Node PostgreSQL driver adapter). The initial schema includes:

- `User`, `Invitation`, `SessionToken`, `PasswordResetToken`, `OwnershipTransfer`
- `EventSeries`, `Event`, `EventRegistration`, `Attendance`
- `RunningSubmission`, `ScreenshotAsset`, `SubmissionRevision`, `RunningReview`
- `Achievement`, `UserAchievement`, `Notification`, `AuditLog`

Enums constrain the three roles, account/event/registration/submission states, media deletion state, notification types, and transfer state. Indexes support member, event, status, retention, and chronological lookups. A registration is unique per member/event; attendance is unique per member/event.

Screenshot rows store provider, provider asset ID, MIME type, upload/deletion metadata, and cleanup failure state. Revisions preserve submitted and corrected structured values. When the image is deleted, structured verified records and audit/review history remain.

Apply schema changes with `npm run db:migrate` during development and commit the resulting migration. Production uses `npm run db:deploy`. The schema has only an initial migration in this new repository; existing production databases must be backed up and migration-reviewed before release. No existing database data was dropped or migrated as part of setup.

The reset script truncates tables only when `ALLOW_TEST_RESET=true` and the configured database name ends in `_test`.
