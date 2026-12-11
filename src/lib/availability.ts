import { nightsBetween } from "./dates";

export type InventoryBooking = {
  id?: string;
  roomTypeId: string;
  rooms: number;
  checkIn: string;
  checkOut: string;
  status: string;
};

export const INVENTORY_STATUSES = new Set(["TENTATIVE", "CONFIRMED", "CHECKED_IN"]);

export function occupiedOn(
  bookings: InventoryBooking[],
  roomTypeId: string,
  date: string,
  excludeBookingId?: string,
): number {
  return bookings
    .filter(
      (b) =>
        b.roomTypeId === roomTypeId &&
        b.id !== excludeBookingId &&
        INVENTORY_STATUSES.has(b.status) &&
        b.checkIn <= date &&
        date < b.checkOut,
    )
    .reduce((sum, b) => sum + b.rooms, 0);
}

export function availabilityForStay(args: {
  bookings: InventoryBooking[];
  roomTypeId: string;
  totalRooms: number;
  checkIn: string;
  checkOut: string;
  excludeBookingId?: string;
}) {
  const nights = nightsBetween(args.checkIn, args.checkOut).map((date) => {
    const occupied = occupiedOn(args.bookings, args.roomTypeId, date, args.excludeBookingId);
    return { date, occupied, available: Math.max(0, args.totalRooms - occupied) };
  });
  return {
    nights,
    minimumAvailable: nights.length ? Math.min(...nights.map((n) => n.available)) : 0,
  };
}

export function canBook(args: Parameters<typeof availabilityForStay>[0] & { rooms: number; status: string }) {
  if (!INVENTORY_STATUSES.has(args.status)) return true;
  const result = availabilityForStay(args);
  return result.nights.length > 0 && args.rooms <= result.minimumAvailable;
}

export function dayState(totalRooms: number, occupied: number): "available" | "partial" | "full" {
  if (occupied <= 0) return "available";
  if (occupied >= totalRooms) return "full";
  return "partial";
}
