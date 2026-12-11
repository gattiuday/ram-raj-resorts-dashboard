import { prisma } from "./db";
import { parseDateOnly, toDateOnly } from "./dates";
import type { InventoryBooking } from "./availability";
import { formatPaise, totalToPaise } from "./ledger";

export async function getLocations() {
  return prisma.location.findMany({
    orderBy: { sortOrder: "asc" },
    include: { roomTypes: { orderBy: { sortOrder: "asc" } } },
  });
}

export async function bookingsOverlapping(start: string, endExclusive: string) {
  return prisma.booking.findMany({
    where: {
      checkIn: { lt: parseDateOnly(endExclusive) },
      checkOut: { gt: parseDateOnly(start) },
      status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] },
    },
    include: { location: true, roomType: true },
    orderBy: [{ checkIn: "asc" }, { createdAt: "asc" }],
  });
}

export function asInventory(
  bookings: Array<{ id: string; roomTypeId: string; rooms: number; checkIn: Date; checkOut: Date; status: string }>,
): InventoryBooking[] {
  return bookings.map((b) => ({
    id: b.id,
    roomTypeId: b.roomTypeId,
    rooms: b.rooms,
    checkIn: toDateOnly(b.checkIn),
    checkOut: toDateOnly(b.checkOut),
    status: b.status,
  }));
}

/** Exact INR display for a stored Decimal total — no float conversion. */
export function money(value: unknown): string {
  const paise = totalToPaise(value);
  return paise === null ? "—" : formatPaise(paise);
}

const STATUS_LABELS: Record<string, string> = {
  TENTATIVE: "Tentative",
  CONFIRMED: "Confirmed",
  CHECKED_IN: "Checked in",
  CHECKED_OUT: "Checked out",
  CANCELLED: "Cancelled",
  NO_SHOW: "No-show",
};

export function statusLabel(status: string) {
  return STATUS_LABELS[status] ?? status.toLowerCase().replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

export async function getLedgerEntries(locationId: string) {
  const rows = await prisma.ledgerEntry.findMany({
    where: { locationId },
    include: { location: true, booking: true, createdBy: true },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({
    ...r,
    date: toDateOnly(r.date),
    createdAt: r.createdAt.toISOString(),
    // Live link first, then the snapshot taken when the entry was written.
    bookingReference: r.booking?.reference ?? r.bookingReference ?? null,
  }));
}

/**
 * Recent real bookings (never maintenance blocks) for a ledger link picker.
 * The list is capped, so when editing an entry pass its current booking as
 * `includeId`: that booking is always returned too, instead of the form
 * silently unlinking it just because it fell outside the cap.
 */
export async function getBookingOptions(locationId?: string, includeId?: string | null) {
  const rows = await prisma.booking.findMany({
    where: { isMaintenance: false, ...(locationId ? { locationId } : {}) },
    include: { location: true },
    orderBy: [{ checkIn: "desc" }, { createdAt: "desc" }],
    take: 200,
  });
  if (includeId && !rows.some((b) => b.id === includeId)) {
    const included = await prisma.booking.findUnique({
      where: { id: includeId },
      include: { location: true },
    });
    if (included) rows.unshift(included);
  }
  return rows;
}
