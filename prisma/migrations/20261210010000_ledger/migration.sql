CREATE TYPE "LedgerEntryType" AS ENUM ('INCOME', 'EXPENSE');
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'UPI', 'BANK', 'CARD', 'OTHER');

CREATE TABLE "LedgerEntry" (
  "id" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "type" "LedgerEntryType" NOT NULL,
  "locationId" TEXT,
  "category" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "amountPaise" BIGINT NOT NULL,
  "method" "PaymentMethod" NOT NULL DEFAULT 'CASH',
  "counterparty" TEXT,
  "reference" TEXT,
  "notes" TEXT,
  "bookingId" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LedgerEntry_amountPaise_positive" CHECK ("amountPaise" > 0)
);

CREATE INDEX "LedgerEntry_date_createdAt_idx" ON "LedgerEntry"("date", "createdAt");
CREATE INDEX "LedgerEntry_locationId_date_idx" ON "LedgerEntry"("locationId", "date");
CREATE INDEX "LedgerEntry_type_category_idx" ON "LedgerEntry"("type", "category");
CREATE INDEX "LedgerEntry_bookingId_idx" ON "LedgerEntry"("bookingId");

ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
