# Karate Academy Management System

| Folder | What it is |
|---|---|
| `server/` | Node.js + Express 5 API with PostgreSQL |
| `mobile/` | React Native (Expo) app for Android, iOS and web (the admin portal is the web build) |

## Run it locally

You need Node 22+ and PostgreSQL 16 (the versions it was tested with).

```bash
# 1. Database
psql -U postgres -c "CREATE ROLE karate LOGIN PASSWORD 'karate'"
createdb -U postgres -O karate karate
createdb -U postgres -O karate karate_test   # only for `npm test`

# 2. API
cd server
npm install
cp .env.example .env
npm run seed -- --demo      # sample data; leave out --demo for a real academy
npm start                   # http://localhost:4000

# 3. App (second terminal)
cd mobile
npm install
npm run web                 # admin portal in the browser
npm start                   # phone: scan the QR code with Expo Go
```

On a real phone, `localhost` means the phone itself. Start the app with your computer's address:

```bash
EXPO_PUBLIC_API_URL=http://192.168.1.10:4000 npm start
```

The Android emulator works without this setting.

### Demo logins (password `Demo@1234`)

| Role | Login |
|---|---|
| Super admin | admin@academy.local |
| Instructor | 9000000001 |
| Accountant | 9000000002 |
| Parent (two children) | 9000000003 |
| Student | KA-<current year>-0001 |

## Going to production

1. Set `NODE_ENV=production`, a long `JWT_SECRET`, `CORS_ORIGINS` and `DATABASE_URL`.
2. Run `ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='...' npm run seed` (no `--demo`), then `npm start`.
3. Serve the API over HTTPS behind a reverse proxy and set `TRUST_PROXY=1`.
4. Keep `uploads/` on persistent disk and include it in backups.
5. Back up the database daily with `pg_dump -Fc karate > karate.dump`, and test `pg_restore` into an empty database.
6. Web: `cd mobile && EXPO_PUBLIC_API_URL=https://api.example.com npx expo export --platform web`, then host `dist/`.
7. Phones: change the bundle IDs in `mobile/app.json` and build with EAS (`npx eas-cli build`).
8. Run one API instance. The reminder and fee jobs run inside it every 15 minutes.

## What is built, against the BRD

| Area | Status |
|---|---|
| Login, roles, password reset, deactivation | Done. Reset codes need an SMS/email provider (`OTP_WEBHOOK_URL`) |
| Dashboards per role | Done |
| Students, parents, Excel import, ID card with QR | Done |
| Batches, timetable, reschedule, cancel, substitute, clash checks | Done |
| Attendance: manual, QR, edit lock, audit, absence alerts | Done |
| Fees: plans, dues, partial and advance payments, discounts, late fees, refunds, receipts | Done |
| Notices with targeting, scheduling, attachments, read and acknowledgement tracking | Done |
| Instructors, instructor attendance and leave | Done (salary is recorded; no payroll) |
| Belts, examinations, promotion, certificates | Done |
| Leave, expenses | Done |
| Reports with Excel and PDF export | 14 of 15 (competition report belongs to the events module) |
| Notifications | In-app only. **Push, email and WhatsApp are not built** |
| Online payment gateway | **Not built**: no provider has been chosen |
| Events and competitions | **Not built** (BRD phase 3) |
| Inventory | **Not built** (BRD phase 3) |
| Multiple branches | **Not built** (future) |

## Decisions made where the BRD was silent or inconsistent

Please confirm these with the academy.

- Attendance % = (present + late) / (present + late + absent). Approved leave and cancelled classes are not counted.
- A QR scan more than 10 minutes after the start is "late" (configurable).
- Instructors can edit submitted attendance for 24 hours, then only an admin can (configurable).
- Late fee is one flat amount after a grace period. It is 0 (off) until set.
- Billing follows fee plans. The batch's monthly fee is shown for reference only.
- Extra money is held as advance and applied to the next dues automatically.
- Under-18 students need a guardian and recorded parental consent.
- An admin can add an ineligible student to an exam only with a written reason.
- Inventory has requirements (4.16) but is missing from the BRD's in-scope list (2.1).
- "Family account management" is listed for phase 3, but section 4.4 needs it now, so it is included.

## Open items

- **Privacy:** data retention rules and the consent wording need to come from the academy. Photo consent is recorded, but nothing publishes photos.
- **Staff who are also parents:** one phone number has one role, so such a person needs a second number for the parent account.
- **Language:** English only. PDFs use "Rs." and cannot draw non-Latin names.
- **Security testing:** the automated tests cover access rules, but no independent security review or load test has been done.
- **Dependencies:** `npm audit` reports moderate warnings in the Excel library and Expo build tools at the time of writing.

## Tests

```bash
cd server && npm test          # 22 integration tests; wipes the karate_test database
cd mobile && npm run typecheck
```
