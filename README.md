# Ram Raj Resorts — private website interface & staff dashboard

One deployable Next.js app, one domain, one Postgres database.

- `/` is only a clean visual entry interface for **Lambasingi** and **Araku Valley**, with a clear **Login** option. It reads no database and exposes no availability, booking, guest, staff or API data.
- `/dashboard/login` is the staff sign-in.
- `/dashboard/**` contains the premium resort interface and operations dashboard. Every page and server action checks authentication and role on the server.
- The only API route is `/api/cron/reminders`; it returns `401` without the exact `CRON_SECRET` bearer token. The ledger CSV route also requires a full-access session.

This is **not** a public guest or booking website.

## Confirmed inventory

- Lambasingi — Kothaveedhi, Andhra Pradesh 531118 · +91 93473 28773 · 10 regular rooms · check-in/out 12 PM.
- Araku Valley — Opp Suzuki Showroom, Ravvalaguda Village, Araku Valley, ASR District · +91 83282 70647 / +91 93482 66077 · 2 suites + 8 regular rooms.

The seed creates only these locations and room counts. It creates no users, bookings, guests, rates, UPI IDs, food promises, amenities, ratings or room specifications. Full-access staff may later add confirmed rates/descriptions/policies/payment details in Settings; blanks remain blank.

## Roles

No personal names are built in.

| Role | Access |
|---|---|
| Owner | Full access |
| Manager | Full access |
| Admin | Full access |
| Employee | Sees filled/available rooms and calendars for both resorts; adds tentative/confirmed bookings; views their own or today's bookings; edits a tentative/confirmed booking they added today; checks guests in and out. No guest-history list, ledger/finance, income, reports, messages, users, settings, cancel, no-show, delete, payments or maintenance blocks. |

Passwords are bcrypt-hashed (at least 10 characters, at most 72 bytes — bcrypt ignores anything longer, so longer ones are rejected rather than truncated). Sessions use a random, HTTP-only cookie; only a SHA-256 hash of the session token is stored. Failed sign-ins are rate limited (8 per username+IP, 30 per IP, per 15 minutes) and a wrong username takes the same time as a wrong password. A password set or reset by an admin must be changed by its owner at sign-in. User administration is serialised in a transaction so the last active Owner can never be removed by two admins at once.

## Booking and inventory rules

- Timezone: `Asia/Kolkata`. Check-in night is occupied; check-out night is not.
- Tentative, confirmed and checked-in bookings deduct inventory immediately. Cancelled, checked-out and no-show bookings do not.
- Create/edit/confirm/maintenance operations lock the booking and room type(s) in Postgres first, re-read the room count and overlapping bookings **inside** that transaction, and reject the write if any night lacks rooms. Settings takes the same locks and refuses to reduce a room count below the busiest already-booked future night. Concurrent staff writes cannot overbook.
- Status machine: tentative → confirmed/cancelled; confirmed → checked in/cancelled/no-show; checked in → checked out. Cancelled, checked-out and no-show are final — details can be corrected by full-access staff, but a finished booking is never resurrected. Check-in requires the stay to include today; a future booking cannot be checked out or marked no-show. `checkedInAt`/`checkedOutAt` are stamped by the actions.
- Sanity limits: strict calendar dates (`2027-13-01` is rejected, never rolled over), check-in within the last year or next two, stays up to 90 nights, rooms no more than the room type's total, at most 6 guests per room (60 total). Database check constraints back up rooms/guests/amounts/room counts.
- Forms carry an idempotency key: a double-tap or resubmitted booking, maintenance block, payment or ledger form returns the record already created instead of making a second. Booking (and ledger) edits carry the `updatedAt` they were loaded with, so editing over someone else's change is refused with a plain message. Validation problems return to the form with everything typed still in it; raw database errors are never shown.
- **Maintenance blocks** (full access) hold rooms for repairs exactly like a confirmed booking, with no guest, no messages and no payments. Cancel/delete require an explicit confirmation.
- Guest phones are stored in E.164 (bare 10 digits = India; trunk 0 and 0091 handled). OTA reference is a real field, separate from notes.
- Full-year and day calendars show available, partly booked, and full/no rooms by location and room type. Reports use booked room-nights and only money actually entered; no tariff is assumed. Booking, ledger, user and settings changes write audit entries with before/after facts.

## Ledger — separate resort books

`/dashboard/ledger` shows two distinct books — **Lambasingi** and **Araku Valley** — and is available to **Owner, Manager and Admin only**, checked on the server for every page, action and CSV export. Employees never see finance data. A small combined total appears below the two book cards, but entry lists are never mixed.

- Money in (payments received) and money out (spending), each with Asia/Kolkata date, exactly one resort (Lambasingi or Araku Valley; there are no both/shared entries), category (sensible empty choices plus custom), what it was for, exact INR amount, cash/UPI/bank/card/other, paid to or received from, reference/receipt number, notes, and an optional linked booking.
- Amounts are stored as positive integer **paise** (`BIGINT`, database check constraint) and parsed without floats, so ₹0.10 + ₹0.20 is exactly ₹0.30.
- Each `/dashboard/ledger/book/<resort>` view has only that resort’s entries, money in, money out, balance, chronological running balance, date/type/category/method/search filters (both boundary dates included), monthly summary, spending by category, edit/delete with audit history, and its own filtered CSV export. Linked bookings must belong to the same resort. An entry stays in its original book; delete and recreate it in the other book if it was entered in the wrong place. A cost covering both resorts must be split manually into one entry per book.
- **No double-counting:** each resort ledger is that resort’s accounting record. Total/paid amounts typed on a booking are informational only, are labelled that way in the booking form and reports, and are never added into ledger totals. Record an actual guest payment once, as a ledger entry optionally linked to the booking.
- No entries are seeded.

## Stack

- Next.js 15 / React 19 / TypeScript
- Prisma 6 + hosted Postgres
- Plain, purpose-built CSS (no generic admin template, stock photography or decorative fake data)
- Vitest

The entry visuals are refined CSS scenery, not photographs presented as either resort. No resort photo with clear provenance was available in the supplied local goal files.

## Local setup

Requirements: Node.js 20.9+ and a Postgres database.

```bash
cp .env.example .env
# Fill DATABASE_URL, DIRECT_URL and CRON_SECRET in .env
npm install
npm run db:deploy
npm run db:seed
FIRST_OWNER_USERNAME='choose-a-username' FIRST_OWNER_PASSWORD='choose-a-long-password' npm run owner:create
npm run dev
```

Remove `FIRST_OWNER_PASSWORD` from your shell/environment after the Owner is created. The command refuses to run if any user already exists. Create Manager/Admin/Employee accounts later in **Team access**.

Open `http://localhost:3000`, choose **Login**, and sign in.

## Database

Use any hosted Postgres provider that gives:

- `DATABASE_URL`: runtime URL, pooled if the provider recommends pooling for serverless.
- `DIRECT_URL`: direct, non-pooled URL for Prisma migrations.

Keep SSL enabled as instructed by the provider. Checked-in migrations are in `prisma/migrations/20261210000000_init/`, `prisma/migrations/20261210010000_ledger/`, and `prisma/migrations/20261210020000_separate_ledger_books/`, and `prisma/migrations/20261211000000_flaw_fixes/` (no-show, check-in/out stamps, OTA reference, idempotency, maintenance blocks, forced password change, login attempts, message outbox with backfilled dedupe keys, ledger booking `RESTRICT`, check constraints — safe on an existing database; if legacy rows violate a check constraint it stops and names it, so fix those rows by hand). The seed is create-only and never overwrites Settings edits. The separate-books migration makes `LedgerEntry.locationId` required. No entries are seeded, so a fresh database applies cleanly. If an already-created older database contains both/shared (`NULL` location) entries, the migration stops without guessing: assign or split each such entry manually into exactly one resort, then run it again.

Apply production migrations and seed from a trusted local terminal:

```bash
DATABASE_URL='...' DIRECT_URL='...' npm run db:deploy
DATABASE_URL='...' DIRECT_URL='...' npm run db:seed
```

Do not commit `.env` or real connection strings.

## GitHub

From this directory:

```bash
git init
git add .
git commit -m "Ram Raj Resorts private dashboard"
git branch -M main
git remote add origin https://github.com/YOUR-ACCOUNT/ram-raj-resorts-dashboard.git
git push -u origin main
```

Use a **private** repository. `.gitignore` excludes `.env`, dependencies and build output, but still review `git status` before the first push.

## Vercel

1. In Vercel, import the private GitHub repository.
2. Framework preset: **Next.js**. Root directory: this app directory if the repository contains anything else.
3. Add production environment variables:
   - `DATABASE_URL`
   - `DIRECT_URL`
   - `CRON_SECRET` (a long random value)
   - WhatsApp variables only when ready (below)
4. Deploy.
5. Before first use, run production `db:deploy`, `db:seed`, and `owner:create` from a trusted terminal using the production database URLs. Remove the first-owner password afterwards.
6. Add the chosen domain in Vercel and follow its DNS instructions.

`vercel.json` schedules `/api/cron/reminders` at `30 3 * * *` UTC, which is 09:00 in Asia/Kolkata. Vercel sends `CRON_SECRET` as the bearer token when that environment variable is configured. Check the selected Vercel plan's cron limits before relying on the schedule.

## Guest WhatsApp messages (confirmation, 24-hour reminder, updates, cancellations)

WhatsApp is the **only** channel — there is no SMS anywhere in this app.

Every intended message is a row in a database outbox (`Reminder`), written in the same transaction as the booking change that caused it, with a unique dedupe key so re-runs can never duplicate it:

- **Booking confirmation** — queued the moment a booking becomes confirmed (created confirmed, or a tentative booking confirmed later) and sending is attempted immediately after the transaction. Tentative bookings are never messaged.
- **24-hour reminder** — confirmed bookings only, due 09:00 Asia/Kolkata the day before check-in. If a cron run is missed it is caught up on the check-in day itself; if the dates move, the unsent reminder is re-armed for the new date.
- **Booking updated** — when a confirmed booking's dates, rooms, room type or guests change.
- **Booking cancelled** — cancelling a confirmed booking drops its pending reminder and queues this instead.

Message text carries the reference, guest, resort and address, check-in (with the resort's check-in time) and check-out, room type/rooms/guests, total/advance/balance when a total was entered, and the resort phone. Text is rebuilt from current facts at send time, and a row whose booking was cancelled, finished or has passed is dropped, never sent.

States: `PENDING`, `SENT` (only ever after a real WhatsApp Cloud API response, with the provider message id), `FAILED` (retried with backoff — 15m, 30m, 1h, 2h — up to 5 attempts, then left for a human; staff can retry manually), and `DISABLED` = waiting for WhatsApp setup. The daily cron (`/api/cron/reminders`, 09:00 IST) prepares any missing rows and sends everything due, including `DISABLED` rows once setup exists. Note the cron is daily on Vercel's entry plan, so a failed send's next automatic retry is the next morning unless staff press retry; confirmations/updates/cancellations are also attempted immediately when the booking changes.

**Without credentials nothing is sent and nothing claims to be.** The dashboard shows each message waiting, with a manual WhatsApp (`wa.me`) button that opens the staff member's own WhatsApp with the text ready.

### Exact WhatsApp setup (owner, one time)

1. In [Meta Business Suite](https://business.facebook.com), create/choose the business, then in [developers.facebook.com](https://developers.facebook.com) create an app of type **Business** and add the **WhatsApp** product. This creates a WhatsApp Business Account (WABA).
2. Add a real phone number to the WABA (WhatsApp → API Setup → Add phone number) and verify it by SMS/call. It must not be a number already registered in the WhatsApp/WhatsApp Business phone app unless you first delete that account — a dedicated SIM/number is the clean route. Copy the **Phone number ID** (not the phone number) into `WHATSAPP_PHONE_NUMBER_ID`.
3. Create a **permanent** token, never the 24-hour test token: Business Settings → Users → System users → add a system user, assign it the WhatsApp app/WABA with full control, then Generate token with `whatsapp_business_messaging` and `whatsapp_business_management`. That token is `WHATSAPP_TOKEN`. Keep it only in Vercel environment variables.
4. In WhatsApp Manager → Message templates, create and get approved three **Utility** templates (language matching `WHATSAPP_TEMPLATE_LANGUAGE`, e.g. `en`), each with exactly these 8 body parameters in this order — the app always sends them in this order, one line each:
   1. Guest name  2. Resort and address  3. Check-in date (with check-in time)  4. Check-out date  5. Rooms, room type and guests  6. Booking reference  7. Payment summary (total/advance/balance, or "Payment as agreed with the resort")  8. Resort phone
   Suggested bodies (adjust wording, keep `{{1}}`–`{{8}}` in order):
   - Confirmation (`WHATSAPP_TEMPLATE_CONFIRMATION`; booking-updated messages reuse this template): `Hello {{1}}, your Ram Raj Resorts booking is confirmed. Resort: {{2}}. Check-in: {{3}}. Check-out: {{4}}. Rooms: {{5}}. Reference: {{6}}. {{7}}. Resort phone: {{8}}.`
   - Reminder (`WHATSAPP_TEMPLATE_REMINDER`): `Hello {{1}}, we look forward to seeing you at Ram Raj Resorts. Resort: {{2}}. Check-in: {{3}}. Check-out: {{4}}. Rooms: {{5}}. Reference: {{6}}. {{7}}. Resort phone: {{8}}.`
   - Cancelled (`WHATSAPP_TEMPLATE_CANCELLED`): `Hello {{1}}, your Ram Raj Resorts booking has been cancelled. Resort: {{2}}. Check-in was: {{3}}. Check-out was: {{4}}. Rooms: {{5}}. Reference: {{6}}. {{7}}. Resort phone: {{8}}.`
   A kind whose template variable is blank simply stays in the outbox — the app never fakes a send or borrows another kind's template (except updated → confirmation, above).
5. Set the variables in Vercel (Production) and redeploy:

```text
WHATSAPP_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_TEMPLATE_CONFIRMATION=
WHATSAPP_TEMPLATE_REMINDER=
WHATSAPP_TEMPLATE_CANCELLED=
WHATSAPP_TEMPLATE_LANGUAGE=en
WHATSAPP_API_VERSION=v22.0
```

6. Test with one staff-owned number first: make a confirmed booking for tomorrow with that number, check the confirmation arrives and the outbox shows `SENT`, then cancel it and check the cancellation. Meta charges per template conversation and controls approval, quality ratings and consent rules; none of that is bypassed here. Guests should have given the number for booking messages.

Manual run of the whole job:

```bash
npm run reminders:run
```

## Verification

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

Tests cover date overlap, check-out exclusivity, every-night deduction, full dates, overbooking, edit exclusion, role permissions, exact paise money, separate Lambasingi/Araku ledger entries, totals, running balances, filters, summaries and CSV, employee finance denial, unauthenticated cron API denial, and the absence of unauthenticated data pages/routes.

## Operational notes

- **Backup:** turn on the Postgres provider's automatic daily backups / point-in-time recovery if the plan has it, and also take a manual dump before every migration: `pg_dump "$DIRECT_URL" -Fc -f ram-raj-$(date +%F).dump`. Keep dumps somewhere private that is not the git repository (they contain guest phone numbers and password hashes). Test a restore into a scratch database once: `pg_restore -d "$SCRATCH_URL" ram-raj-YYYY-MM-DD.dump`, then point a local copy of the app at it and sign in. An untested backup is a hope, not a backup.
- **Recovery — locked out:** if an admin still has access, they reset the password in Team access (the owner must change it at sign-in). If nobody can sign in, use the database directly from a trusted terminal: generate a bcrypt hash (`node -e "console.log(require('bcryptjs').hashSync(process.argv[1],12))" 'a-new-long-password'`), then `psql "$DIRECT_URL" -c "UPDATE \"User\" SET \"passwordHash\"='<hash>', \"mustChangePassword\"=true, \"isActive\"=true WHERE username='<owner>'; DELETE FROM \"Session\";"`. `npm run owner:create` deliberately refuses to run once any user exists, so it is not a back door. If the database itself is lost, restore the latest dump, run `npm run db:deploy`, and rotate `CRON_SECRET` and the WhatsApp token.
- **First run:** `db:deploy` → `db:seed` → `owner:create` (then remove the first-owner password from the environment) → sign in → check both resorts' room counts, phones and check-in time in Settings → add staff in Team access → make and cancel one test booking before taking real ones. WhatsApp can be set up later; until then messages wait in the outbox with manual buttons.
- Give every staff member a separate username; do not share the Owner account.
- Deactivate accounts promptly when access ends. Deactivation/password reset revokes sessions.
- Reducing room inventory below the busiest booked future night is refused, with the date named.
- The app is noindex/nofollow, but that is not a security boundary; server-side authentication is.
