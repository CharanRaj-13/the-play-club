# Testing

Run `npm test` from the repository root.

Current automated tests:

- API health endpoint, session-gated resources, and absence of removed feed/gallery routes.
- OCR parsing for distance, moving time, pace, and activity date; missing fields; invalid/oversized file checks; worker success and failure/termination.

Before release, also run the manual acceptance pass in a disposable PostgreSQL database ending `_test`:

1. Apply migrations, run `npm run db:seed`, and exercise all three role accounts (credentials listed in README for test use only).
2. Verify invitation expiry/revocation/single use; owner protections and two-party transfer.
3. Create events and exercise configurable registration, waitlist promotion, cancellation, QR check-in, and CSV export.
4. Submit a real JPEG/PNG/WebP from the browser; test corrections/replacement and screenshot access denial across members.
5. Verify and reject records, test deletion retry and expiration, and confirm verified analytics remain after evidence deletion.
6. Inspect the UI at narrow/mobile and desktop widths; confirm keyboard focus and reduced-motion behavior.
7. Stop the test services and run `ALLOW_TEST_RESET=true npm run test:reset` with the test database URL. Confirm the test database contains zero test accounts/data before release work is signed off. Production uses a separate new database and receives no test dump.

Do not claim the manual pass is complete until it is performed. Tests that need external SMTP or ImageKit credentials require those services configured.
