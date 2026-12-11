-- Flaw fixes: no-shows, check-in/out stamps, OTA reference, idempotent
-- creates, maintenance room blocks, forced password change, login rate
-- limiting, a real guest-message outbox (confirmation / 24h / updated /
-- cancelled, with retries), and a ledger that cannot lose its booking.
-- Safe on an existing database: every new column is nullable or defaulted,
-- dedupeKey is backfilled before it is made required, and check constraints
-- are only added when missing. The new enum value is not used in this
-- migration, so it is safe inside Prisma's migration transaction.

ALTER TYPE "BookingStatus" ADD VALUE IF NOT EXISTS 'NO_SHOW';

ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Booking" ADD COLUMN "otaReference" TEXT;
ALTER TABLE "Booking" ADD COLUMN "checkedInAt" TIMESTAMP(3);
ALTER TABLE "Booking" ADD COLUMN "checkedOutAt" TIMESTAMP(3);
ALTER TABLE "Booking" ADD COLUMN "idempotencyKey" TEXT;
ALTER TABLE "Booking" ADD COLUMN "isMaintenance" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Booking_idempotencyKey_key" ON "Booking"("idempotencyKey");

CREATE TABLE "LoginAttempt" (
  "id" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "ip" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LoginAttempt_username_ip_createdAt_idx" ON "LoginAttempt"("username", "ip", "createdAt");
CREATE INDEX "LoginAttempt_ip_createdAt_idx" ON "LoginAttempt"("ip", "createdAt");
CREATE INDEX "LoginAttempt_createdAt_idx" ON "LoginAttempt"("createdAt");

-- Outbox: replace one-row-per-booking-and-kind (which made a moved booking
-- keep its stale reminder forever) with one row per intended message.
ALTER TABLE "Reminder" ADD COLUMN "dedupeKey" TEXT;
ALTER TABLE "Reminder" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Reminder" ADD COLUMN "nextAttemptAt" TIMESTAMP(3);
UPDATE "Reminder" SET "dedupeKey" = "bookingId" || ':' || "kind" WHERE "dedupeKey" IS NULL;
ALTER TABLE "Reminder" ALTER COLUMN "dedupeKey" SET NOT NULL;
DROP INDEX IF EXISTS "Reminder_bookingId_kind_key";
CREATE UNIQUE INDEX "Reminder_dedupeKey_key" ON "Reminder"("dedupeKey");
CREATE INDEX "Reminder_bookingId_kind_idx" ON "Reminder"("bookingId", "kind");

ALTER TABLE "LedgerEntry" ADD COLUMN "bookingReference" TEXT;
ALTER TABLE "LedgerEntry" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "LedgerEntry_idempotencyKey_key" ON "LedgerEntry"("idempotencyKey");
-- Keep existing books readable: snapshot the reference of already-linked rows.
UPDATE "LedgerEntry" AS l SET "bookingReference" = b."reference"
  FROM "Booking" AS b
  WHERE l."bookingId" = b."id" AND l."bookingReference" IS NULL;

-- A booking with money against it must not be deletable out from under its
-- resort book (was ON DELETE SET NULL, which silently orphaned payments).
ALTER TABLE "LedgerEntry" DROP CONSTRAINT "LedgerEntry_bookingId_fkey";
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_bookingId_fkey"
  FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Database-level sanity, added only when missing (the ledger amount check
-- already exists from the ledger migration). If legacy rows violate one of
-- these, the migration stops and names the constraint: fix those rows by
-- hand rather than letting the migration guess.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Booking_rooms_positive') THEN
    ALTER TABLE "Booking" ADD CONSTRAINT "Booking_rooms_positive" CHECK ("rooms" > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Booking_guests_positive') THEN
    ALTER TABLE "Booking" ADD CONSTRAINT "Booking_guests_positive" CHECK ("guests" > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'LedgerEntry_amountPaise_positive') THEN
    ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_amountPaise_positive" CHECK ("amountPaise" > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RoomType_totalRooms_nonnegative') THEN
    ALTER TABLE "RoomType" ADD CONSTRAINT "RoomType_totalRooms_nonnegative" CHECK ("totalRooms" >= 0);
  END IF;
END $$;
