import { addDays, daysBetween, isDateOnly } from "./dates";

export type BookingStatusName =
  | "TENTATIVE" | "CONFIRMED" | "CHECKED_IN" | "CHECKED_OUT" | "CANCELLED" | "NO_SHOW";

/** Status machine. Terminal stays terminal: a cancelled, checked-out or
 *  no-show booking can have its details corrected by full-access staff, but
 *  can never be resurrected — make a new booking instead. */
export const BOOKING_TRANSITIONS: Record<BookingStatusName, BookingStatusName[]> = {
  TENTATIVE: ["TENTATIVE", "CONFIRMED", "CANCELLED"],
  CONFIRMED: ["CONFIRMED", "CHECKED_IN", "CANCELLED", "NO_SHOW"],
  CHECKED_IN: ["CHECKED_IN", "CHECKED_OUT"],
  CHECKED_OUT: ["CHECKED_OUT"],
  CANCELLED: ["CANCELLED"],
  NO_SHOW: ["NO_SHOW"],
};

export function canTransition(from: BookingStatusName, to: BookingStatusName): boolean {
  return BOOKING_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Plain-words problem with a stay's dates, or null when they are sane. */
export function stayProblem(checkIn: string, checkOut: string, today: string, maxNights = 90): string | null {
  if (!isDateOnly(checkIn) || !isDateOnly(checkOut)) return "Choose valid check-in and check-out dates.";
  if (checkOut <= checkIn) return "Check-out must be after check-in.";
  // Backfilling a past stay is allowed; typos years away are not.
  if (checkIn < addDays(today, -365) || checkIn > addDays(today, 730))
    return "Check-in must be within the last year or the next two years.";
  if (daysBetween(checkIn, checkOut) > maxNights)
    return `A stay can be at most ${maxNights} nights. Split it if it is really longer.`;
  return null;
}

/** Date sanity for entering a status (not re-applied to later note edits). */
export function statusDateProblem(status: string, checkIn: string, checkOut: string, today: string): string | null {
  if (status === "CHECKED_IN" && !(checkIn <= today && today < checkOut))
    return "A checked-in guest's stay must include today. Correct the dates first.";
  if (status === "CHECKED_OUT" && checkIn > today) return "A future booking cannot be checked out.";
  if (status === "NO_SHOW" && checkIn > today) return "A future booking cannot be a no-show yet.";
  return null;
}
