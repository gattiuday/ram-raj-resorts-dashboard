import { formatPaise, paidPaiseForBooking, totalToPaise } from "@/lib/ledger";
import { todayInIndia } from "@/lib/dates";

type TotalArg = Parameters<typeof totalToPaise>[0];
export type PaymentEntries = Parameters<typeof paidPaiseForBooking>[0];

export function bookingMoney(total: TotalArg | null | undefined, entries: PaymentEntries) {
  const paid = paidPaiseForBooking(entries) as bigint;
  const totalPaise = total === null || total === undefined ? null : (totalToPaise(total as TotalArg) as bigint | null);
  const due = totalPaise === null ? null : totalPaise - paid;
  return { totalPaise, paid, due };
}

export function dueLabel(due: bigint | null): string {
  if (due === null) return "Total not set";
  if (due > 0n) return `${formatPaise(due)} due`;
  if (due < 0n) return `${formatPaise(-due)} overpaid`;
  return "Paid in full";
}

export const STATUS_OPTIONS = [
  ["TENTATIVE", "Tentative"],
  ["CONFIRMED", "Confirmed"],
  ["CHECKED_IN", "Checked in"],
  ["CHECKED_OUT", "Checked out"],
  ["NO_SHOW", "No-show"],
  ["CANCELLED", "Cancelled"],
] as const;

export function statusText(status: string): string {
  return STATUS_OPTIONS.find(([v]) => v === status)?.[1] ?? status.replaceAll("_", " ").toLowerCase();
}

export function statusClass(status: string): string {
  switch (status) {
    case "CONFIRMED": return "pill green";
    case "CHECKED_IN": return "pill dark";
    case "TENTATIVE": return "pill amber";
    case "CANCELLED":
    case "NO_SHOW": return "pill red";
    case "CHECKED_OUT": return "pill outline";
    default: return "pill";
  }
}

/** Digits only, without +91 or a leading 0, so phone search matches any format. */
export function phoneDigits(value: string): string {
  let d = value.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  else if (d.length === 13 && d.startsWith("091")) d = d.slice(3);
  return d;
}

/** Employees may correct a booking they entered themselves, on the same day. */
export function employeeCanEdit(booking: { createdById: string | null; createdAt: Date }, userId: string): boolean {
  return booking.createdById === userId && todayInIndia(booking.createdAt) === todayInIndia();
}

export function pageNumber(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

export function queryString(params: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
}
