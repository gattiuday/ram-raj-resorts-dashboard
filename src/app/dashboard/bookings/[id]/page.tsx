import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { asInventory, getLocations } from "@/lib/data";
import { formatDate, nightsBetween, toDateOnly, todayInIndia } from "@/lib/dates";
import { hasFullAccess } from "@/lib/permissions";
import { LEDGER_METHODS, formatPaise, paiseToInput } from "@/lib/ledger";
import { cancelBookingAction, deleteBookingAction, retryMessageAction } from "@/lib/actions";
import { messageKindLabel, whatsappConfigured } from "@/lib/reminders";
import { whatsappLink } from "@/lib/phone";
import { Notice, PageHeader, PhoneLink, Shell, StatusPill } from "@/components/Shell";
import { BookingActions, type RowBooking } from "@/components/BookingRow";
import { BookingForm } from "@/components/BookingForm";
import { PaymentForm } from "@/components/SmallForms";
import { ConfirmForm, SubmitButton } from "@/components/Client";
import { bookingMoney, dueLabel, employeeCanEdit } from "@/components/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Booking", robots: { index: false, follow: false } };

const MESSAGE_STATUS: Record<string, [string, string]> = {
  SENT: ["Sent", "pill green"], PENDING: ["Waiting to send", "pill amber"],
  FAILED: ["Failed", "pill red"], DISABLED: ["Send it yourself", "pill"],
};
const ist = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(d);

export default async function BookingPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string; edit?: string }>;
}) {
  const user = await requireUser();
  const full = hasFullAccess(user.role);
  const { id } = await params;
  const q = await searchParams;
  const today = todayInIndia();
  const booking = await prisma.booking.findUnique({
    where: { id },
    include: {
      location: true,
      roomType: true,
      ...(full
        ? {
            ledgerEntries: { orderBy: [{ date: "asc" }, { createdAt: "asc" }] },
            reminders: { orderBy: { scheduledFor: "asc" } },
          }
        : {}),
    },
  });
  if (!booking) notFound();
  if (!full && toDateOnly(booking.checkOut) < today) redirect("/dashboard/bookings?notice=restricted");

  const ledgerEntries = full && "ledgerEntries" in booking ? booking.ledgerEntries : [];
  const reminders = full && "reminders" in booking ? booking.reminders : [];
  const b = { ...booking, ledgerEntries } as typeof booking & RowBooking;
  const money = full ? bookingMoney(b.totalAmount, ledgerEntries) : null;
  const configured = full ? whatsappConfigured() : false;
  const canEdit = !b.isMaintenance && (full || employeeCanEdit(booking, user.id));
  const nights = nightsBetween(toDateOnly(b.checkIn), toDateOnly(b.checkOut)).length;

  if (q.edit && canEdit) {
    const [locations, active] = await Promise.all([
      getLocations(),
      prisma.booking.findMany({ where: { status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] } } }),
    ]);
    return (
      <Shell user={user} active="bookings">
        <PageHeader eyebrow={b.reference} title={`Edit — ${b.guestName}`}
          action={<Link className="button" href={`/dashboard/bookings/${id}`}>Back to booking</Link>} />
        <Notice error={q.error} />
        <BookingForm full={full} bookingId={id} updatedAt={booking.updatedAt.toISOString()} inventory={asInventory(active)}
          locations={locations.map((l) => ({ id: l.id, name: l.name, roomTypes: l.roomTypes.map((r) => ({ id: r.id, name: r.name, totalRooms: r.totalRooms })) }))}
          initial={{
            guestName: b.guestName, guestPhone: b.guestPhone, roomTypeId: booking.roomTypeId,
            checkIn: toDateOnly(b.checkIn), checkOut: toDateOnly(b.checkOut), rooms: String(b.rooms),
            guests: String(b.guests), status: b.status, source: booking.source ?? "Phone",
            otaReference: booking.otaReference ?? "", totalAmount: booking.totalAmount?.toString() ?? "",
            notes: b.notes ?? "",
          }} />
      </Shell>
    );
  }

  return (
    <Shell user={user} active="bookings">
      <PageHeader eyebrow={b.reference} title={b.isMaintenance ? "Maintenance block" : b.guestName}
        description={`${b.location.name} · ${b.rooms} × ${b.roomType.name} · ${formatDate(b.checkIn)} to ${formatDate(b.checkOut)}`}
        action={<StatusPill status={b.status} maintenance={b.isMaintenance} />} />
      <Notice notice={q.notice} error={q.error} />

      <div className="toolbar">
        <BookingActions b={b} full={full} today={today} small={false} />
        {canEdit && <Link className="button" href={`/dashboard/bookings/${id}?edit=1`}>Edit booking</Link>}
        {full && !b.isMaintenance && ["TENTATIVE", "CONFIRMED"].includes(b.status) && (
          <ConfirmForm action={cancelBookingAction.bind(null, id)} message={`Cancel ${b.guestName}'s booking ${b.reference}? The rooms will be free again.`}>Cancel booking</ConfirmForm>
        )}
        {full && (
          <ConfirmForm action={deleteBookingAction.bind(null, id)} message={b.isMaintenance ? "Remove this maintenance block? The rooms can be booked again." : `Delete booking ${b.reference} completely? Cancelling keeps the record — deleting does not.`}>
            {b.isMaintenance ? "Remove block" : "Delete"}
          </ConfirmForm>
        )}
      </div>

      <div className="detail-grid">
        <div className="stack">
          <section className="card">
            <div className="facts">
              <div className="fact"><span>Booking no.</span><strong className="ref">{b.reference}</strong></div>
              {!b.isMaintenance && <div className="fact"><span>Mobile</span><strong><PhoneLink phone={b.guestPhone} /></strong></div>}
              <div className="fact"><span>Check-in</span><strong>{formatDate(b.checkIn, { weekday: "short" })}</strong></div>
              <div className="fact"><span>Check-out</span><strong>{formatDate(b.checkOut, { weekday: "short" })} · {nights} night{nights === 1 ? "" : "s"}</strong></div>
              {!b.isMaintenance && <div className="fact"><span>Guests</span><strong>{b.guests}</strong></div>}
              {booking.source && <div className="fact"><span>Booked through</span><strong>{booking.source}{booking.otaReference ? ` · ${booking.otaReference}` : ""}</strong></div>}
              {booking.checkedInAt && <div className="fact"><span>Checked in</span><strong>{ist(booking.checkedInAt)}</strong></div>}
              {booking.checkedOutAt && <div className="fact"><span>Checked out</span><strong>{ist(booking.checkedOutAt)}</strong></div>}
              {b.notes && <div className="fact"><span>Notes</span><strong>{b.notes}</strong></div>}
            </div>
          </section>

          {full && !b.isMaintenance && (
            <section className="card">
              <h2>WhatsApp messages</h2>
              {!configured && <p className="small muted" style={{ marginTop: 8 }}>Automatic WhatsApp is not set up yet, so nothing sends by itself. Tap “Open in WhatsApp” to send each message from the resort phone.</p>}
              {reminders.length === 0
                ? <p className="muted small" style={{ marginTop: 12 }}>No messages for this booking.</p>
                : <div className="list" style={{ marginTop: 8 }}>{reminders.map((m) => {
                    const [label, cls] = MESSAGE_STATUS[m.status] ?? [m.status, "pill"];
                    const link = whatsappLink(m.recipient || b.guestPhone, m.message) as string | null;
                    return (
                      <div className="list-row" key={m.id} style={{ gridTemplateColumns: "1fr auto" }}>
                        <span><span className="row-title">{messageKindLabel(m.kind)}</span>
                          <span className="row-sub">{m.sentAt ? `Sent ${ist(m.sentAt)}` : `For ${ist(m.scheduledFor)}`}{(m.status === "FAILED" || (configured && m.status === "DISABLED")) && m.error ? ` · ${m.error}` : ""}</span></span>
                        <span className="row-actions">
                          <span className={cls}>{label}</span>
                          {link && m.status !== "SENT" && <a className="button small-btn" href={link} target="_blank" rel="noreferrer">Open in WhatsApp</a>}
                          {full && (m.status === "FAILED" || (configured && m.status === "PENDING")) && <form action={retryMessageAction.bind(null, m.id)}><SubmitButton className="button small-btn" pendingLabel="Queuing…">Try again</SubmitButton></form>}
                        </span>
                      </div>
                    );
                  })}</div>}
            </section>
          )}
        </div>

        {full && !b.isMaintenance && money && (
          <div className="stack">
            <section className="card">
              <h2>Payment</h2>
              <div className="room-lines">
                <div className="room-line"><span>Total</span><strong>{money.totalPaise === null ? "Not set" : formatPaise(money.totalPaise)}</strong></div>
                <div className="room-line"><span>Paid</span><strong className="ledger-in">{formatPaise(money.paid)}</strong></div>
                <div className="room-line"><span>Balance</span><strong style={money.due !== null && money.due > 0n ? { color: "var(--red)" } : undefined}>{dueLabel(money.due)}</strong></div>
              </div>
              {ledgerEntries.length > 0 && (
                <div className="room-lines">{ledgerEntries.map((e) => (
                  <div className="room-line" key={e.id}>
                    <span>{formatDate(e.date)}<span className="row-sub">{e.description} · {LEDGER_METHODS.find((m) => m.value === e.method)?.label}{e.reference ? ` · ${e.reference}` : ""}</span></span>
                    <strong className={e.type === "INCOME" ? "ledger-in" : ""}>{e.type === "INCOME" ? "" : "−"}{formatPaise(e.amountPaise)}</strong>
                  </div>
                ))}</div>
              )}
            </section>
            {b.status !== "CANCELLED" && (
              <section className="card">
                <h2 style={{ marginBottom: 16 }}>Record a payment</h2>
                <PaymentForm bookingId={id} today={today} dueRupees={money.due !== null && money.due > 0n ? paiseToInput(money.due) : undefined} />
              </section>
            )}
          </div>
        )}
      </div>
    </Shell>
  );
}
