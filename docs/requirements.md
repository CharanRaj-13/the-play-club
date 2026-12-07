# Requirements and scope

## Superseding update

The requirement update removes the community feed and gallery completely and replaces server-side OCR/Cloudinary with in-browser Tesseract.js and temporary private ImageKit storage. No feed, post, album, gallery upload, or related routes/models are included.

## Application

The Play Club is a private running and recreational sports community. Public pages explain the club, its Sunday routine, official Instagram, and invitation-only membership. Members use authenticated dashboards for events, run submissions, attendance, verified statistics, achievements, notifications, and leaderboards.

## Roles

- `OWNER`: full control, role appointments, audit visibility, and secure ownership transfer.
- `ADMIN`: regular event and membership operations, invitations, attendance, moderation of running records, and announcements. Cannot appoint admins, transfer ownership, or control owner accounts.
- `MEMBER`: own profile, registrations, submissions, check-ins, analytics, achievements, and notifications.

Authorization is enforced by the API. Frontend role checks are for navigation only.

## Flexible operating rules

Admins and owner configure each event's capacity, registration period, cancellation lead time, waitlist behavior, mandatory club distance, and distance choices. Members may submit any positive numeric running distance, duration, and pace; no club-level maximum values are imposed. Only structurally valid values are accepted. New records always begin `PENDING`.

## Running evidence lifecycle

Browser OCR extracts best-effort values and members can correct them. A screenshot is uploaded only on final submission. It remains private while review or correction is open; it is deleted after verification or final rejection, or when an unresolved submission expires. Verified structured data and audit history remain. Default unresolved retention is configurable and starts at 30 days.

## Visual design

Futuristic Athletic Editorial, dark-only. Palette: Obsidian `#090B0F`, Graphite `#151A22`, Electric Orange `#FF5A36`, Volt Lime `#C8FF3D`, Ice White `#E8EAF0`, Steel Grey `#9299A8`. The supplied logo and tagline “Where the Game Never Stops” are used. Typography pairs Space Grotesk with DM Sans.

## Acceptance criteria snapshot

- Invitation-only registration; exactly OWNER, ADMIN, MEMBER.
- Events, registrations, configurable waitlist/cancellation, QR attendance.
- Weekly recurring Sunday event generation from one admin event series.
- Browser-only OCR; temporary private screenshots; admin verification; deletion retries.
- Verified-only statistics and leaderboard.
- No social feed/gallery/Cloudinary.
- Separate, removable test data; never promote test fixtures into production.
