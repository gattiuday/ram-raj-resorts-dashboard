import Link from "next/link";
import { checkInBookingAction, checkOutBookingAction, confirmBookingAction, noShowBookingAction } from "@/lib/actions";
import { formatDate, toDateOnly } from "@/lib/dates";
import { PhoneLink, StatusPill } from "./Shell";
import { SubmitButton } from "./Client";
import { bookingMoney, dueLabel, type PaymentEntries } from "./shared";

export type RowBooking = {
  id: string; reference: string; guestName: string; guestPhone: string;
  rooms: number; guests: number; checkIn: Date; checkOut: Date; status: string;
  isMaintenance: boolean; notes: string | null;
  totalAmount: Parameters<typeof bookingMoney>[0];
  location: { name: string }; roomType: { name: string };
  ledgerEntries: PaymentEntries;
};

export const BOOKING_INCLUDE = { location: true, roomType: true, ledgerEntries: true } as const;

/** One-tap front-desk actions for the state this booking is actually in. */
export function BookingActions({ b, full, today, small = true }: { b: RowBooking; full: boolean; today: string; small?: boolean }) {
  if (b.isMaintenance) return null;
  const cls = small ? "button small-btn" : "button";
  const primary = small ? "button primary small-btn" : "button primary";
  const arrived = toDateOnly(b.checkIn) <= today;
  const canCheckIn = arrived && today < toDateOnly(b.checkOut);
  return (
    <>
      {full && b.status === "TENTATIVE" && (
        <form action={confirmBookingAction.bind(null, b.id)}><SubmitButton className={cls} pendingLabel="Confirming…">Confirm</SubmitButton></form>
      )}
      {canCheckIn && b.status === "CONFIRMED" && (
        <form action={checkInBookingAction.bind(null, b.id)}><SubmitButton className={primary} pendingLabel="Checking in…">Check in</SubmitButton></form>
      )}
      {b.status === "CHECKED_IN" && (
        <form action={checkOutBookingAction.bind(null, b.id)}><SubmitButton className={primary} pendingLabel="Checking out…">Check out</SubmitButton></form>
      )}
      {full && arrived && b.status === "CONFIRMED" && (
        <form action={noShowBookingAction.bind(null, b.id)}><SubmitButton className={cls} pendingLabel="Saving…">No-show</SubmitButton></form>
      )}
    </>
  );
}

export function BookingRow({ b, full, today, actions = true }: { b: RowBooking; full: boolean; today: string; actions?: boolean }) {
  const money = full ? bookingMoney(b.totalAmount, b.ledgerEntries) : null;
  return (
    <div className="list-row">
      <span>
        <Link className="row-title" href={`/dashboard/bookings/${b.id}`}>{b.isMaintenance ? "Maintenance block" : b.guestName}</Link>
        <span className="row-sub">
          <span className="ref">{b.reference}</span>
          {b.isMaintenance ? (b.notes ? ` · ${b.notes}` : "") : <> · <PhoneLink phone={b.guestPhone} /></>}
        </span>
      </span>
      <span>{b.location.name}<span className="row-sub">{b.rooms} × {b.roomType.name}{b.isMaintenance ? "" : ` · ${b.guests} guest${b.guests === 1 ? "" : "s"}`}</span></span>
      <span>
        {formatDate(b.checkIn)} → {formatDate(b.checkOut)}
        {money && !b.isMaintenance && <span className="row-sub" style={money.due !== null && money.due > 0n ? { color: "var(--red)", fontWeight: 650 } : undefined}>{dueLabel(money.due)}</span>}
      </span>
      <span className="row-actions">
        <StatusPill status={b.status} maintenance={b.isMaintenance} />
        {actions && <BookingActions b={b} full={full} today={today} />}
      </span>
    </div>
  );
}
