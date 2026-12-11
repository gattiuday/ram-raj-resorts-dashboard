CREATE TYPE "Role" AS ENUM ('OWNER', 'MANAGER', 'ADMIN', 'EMPLOYEE');
CREATE TYPE "BookingStatus" AS ENUM ('TENTATIVE', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED');
CREATE TYPE "ReminderStatus" AS ENUM ('PENDING', 'DISABLED', 'SENT', 'FAILED');

CREATE TABLE "User" (
  "id" TEXT NOT NULL, "username" TEXT NOT NULL, "passwordHash" TEXT NOT NULL,
  "role" "Role" NOT NULL, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Session" (
  "id" TEXT NOT NULL, "tokenHash" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Location" (
  "id" TEXT NOT NULL, "name" TEXT NOT NULL, "address" TEXT NOT NULL, "phones" TEXT NOT NULL,
  "checkInTime" TEXT, "description" TEXT, "policyNote" TEXT, "upiId" TEXT, "paymentNote" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0, CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "RoomType" (
  "id" TEXT NOT NULL, "locationId" TEXT NOT NULL, "name" TEXT NOT NULL,
  "totalRooms" INTEGER NOT NULL, "nightlyRate" DECIMAL(12,2), "description" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0, CONSTRAINT "RoomType_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Booking" (
  "id" TEXT NOT NULL, "reference" TEXT NOT NULL, "guestName" TEXT NOT NULL, "guestPhone" TEXT NOT NULL,
  "locationId" TEXT NOT NULL, "roomTypeId" TEXT NOT NULL, "rooms" INTEGER NOT NULL, "guests" INTEGER NOT NULL,
  "checkIn" DATE NOT NULL, "checkOut" DATE NOT NULL,
  "status" "BookingStatus" NOT NULL DEFAULT 'CONFIRMED',
  "totalAmount" DECIMAL(12,2), "amountPaid" DECIMAL(12,2), "source" TEXT, "notes" TEXT,
  "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "Booking_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Reminder" (
  "id" TEXT NOT NULL, "bookingId" TEXT NOT NULL, "kind" TEXT NOT NULL DEFAULT 'CHECK_IN_24H',
  "scheduledFor" TIMESTAMP(3) NOT NULL, "status" "ReminderStatus" NOT NULL DEFAULT 'PENDING',
  "channel" TEXT NOT NULL DEFAULT 'WHATSAPP', "recipient" TEXT NOT NULL, "message" TEXT NOT NULL,
  "providerId" TEXT, "error" TEXT, "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Reminder_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AuditLog" (
  "id" TEXT NOT NULL, "actorId" TEXT, "action" TEXT NOT NULL, "entity" TEXT NOT NULL,
  "entityId" TEXT NOT NULL, "details" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_userId_expiresAt_idx" ON "Session"("userId", "expiresAt");
CREATE UNIQUE INDEX "RoomType_locationId_name_key" ON "RoomType"("locationId", "name");
CREATE UNIQUE INDEX "Booking_reference_key" ON "Booking"("reference");
CREATE INDEX "Booking_locationId_checkIn_checkOut_idx" ON "Booking"("locationId", "checkIn", "checkOut");
CREATE INDEX "Booking_roomTypeId_checkIn_checkOut_idx" ON "Booking"("roomTypeId", "checkIn", "checkOut");
CREATE INDEX "Booking_status_checkIn_idx" ON "Booking"("status", "checkIn");
CREATE UNIQUE INDEX "Reminder_bookingId_kind_key" ON "Reminder"("bookingId", "kind");
CREATE INDEX "Reminder_status_scheduledFor_idx" ON "Reminder"("status", "scheduledFor");
CREATE INDEX "AuditLog_entity_entityId_createdAt_idx" ON "AuditLog"("entity", "entityId", "createdAt");
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RoomType" ADD CONSTRAINT "RoomType_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_roomTypeId_fkey" FOREIGN KEY ("roomTypeId") REFERENCES "RoomType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
