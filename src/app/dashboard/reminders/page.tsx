import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAccess } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { addDays, formatDate, parseDateOnly, toDateOnly, todayInIndia } from "@/lib/dates";
import { retryMessageAction } from "@/lib/actions";
import { dedupeKeyFor, ensureGuestMessages, messageKindLabel, whatsappConfigured } from "@/lib/reminders";
import { whatsappLink } from "@/lib/phone";
import { Empty, Notice, PageHeader, PhoneLink, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/Client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "WhatsApp messages", robots: { index: false, follow: false } };

const STATUS: Record<string, [string, string]> = {
  SENT: ["Sent", "pill green"], PENDING: ["Waiting to send", "pill amber"],
  FAILED: ["Failed", "pill red"], DISABLED: ["Send it yourself", "pill"],
};
const ist = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(d);

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const user = await requireFullAccess();
  const q = await searchParams;
  const today = todayInIndia();
  const tomorrow = addDays(today, 1);
  await ensureGuestMessages().catch(() => undefined);
  const configured = whatsappConfigured();

  const [messages, arriving] = await Promise.all([
    prisma.reminder.findMany({
      where: { OR: [{ status: { in: ["PENDING", "FAILED", "DISABLED"] } }, { sentAt: { gte: parseDateOnly(addDays(today, -7)) } }] },
      include: { booking: { include: { location: true, roomType: true } } },
      orderBy: { scheduledFor: "asc" },
    }),
    prisma.booking.findMany({
      where: { isMaintenance: false, status: { in: ["TENTATIVE", "CONFIRMED"] }, checkIn: { in: [parseDateOnly(today), parseDateOnly(tomorrow)] } },
      include: { location: true, roomType: true, reminders: true }, orderBy: [{ checkIn: "asc" }, { locationId: "asc" }],
    }),
  ]);
  const due = messages.filter((m) => m.status !== "SENT");
  const sent = messages.filter((m) => m.status === "SENT").reverse();

  const row = (m: (typeof messages)[number]) => {
    const [label, cls] = STATUS[m.status] ?? [m.status, "pill"];
    const link = whatsappLink(m.recipient || m.booking.guestPhone, m.message);
    return (
      <div className="list-row" key={m.id}>
        <span>
          <Link className="row-title" href={`/dashboard/bookings/${m.bookingId}`}>{m.booking.guestName}</Link>
          <span className="row-sub"><span className="ref">{m.booking.reference}</span> · <PhoneLink phone={m.booking.guestPhone} /></span>
        </span>
        <span>{messageKindLabel(m.kind)}<span className="row-sub">{m.booking.location.name} · check-in {formatDate(m.booking.checkIn)}</span></span>
        <span>{m.sentAt ? `Sent ${ist(m.sentAt)}` : `For ${ist(m.scheduledFor)}`}
          {(m.status === "FAILED" || (configured && m.status === "DISABLED")) && m.error && <span className="row-sub" style={{ color: "var(--red)" }}>{m.error}</span>}</span>
        <span className="row-actions">
          <span className={cls}>{label}</span>
          {link && m.status !== "SENT" && <a className="button small-btn" href={link} target="_blank" rel="noreferrer">Open in WhatsApp</a>}
          {configured && (m.status === "FAILED" || m.status === "PENDING") && (
            <form action={retryMessageAction.bind(null, m.id)}><SubmitButton className="button small-btn" pendingLabel="Sending…">Send now</SubmitButton></form>
          )}
        </span>
      </div>
    );
  };

  return (
    <Shell user={user} active="reminders">
      <PageHeader title="WhatsApp messages" description="Booking confirmations and the reminder a day before check-in." />
      <Notice notice={q.notice} error={q.error} />
      {!configured && (
        <div className="alert warn" role="status">
          <strong>Automatic WhatsApp is not set up yet</strong> — nothing is sent by itself, and no guest has been messaged from here.
          Each message below is written and ready: tap “Open in WhatsApp” to send it from the resort phone.
        </div>
      )}

      <section className="card">
        <h2>Arriving today and tomorrow</h2>
        {arriving.length === 0
          ? <Empty title="No arrivals today or tomorrow" />
          : <div className="list" style={{ marginTop: 8 }}>{arriving.map((b) => {
              const expectedKey = dedupeKeyFor("CHECK_IN_24H", b);
              const reminder =
                b.reminders.find((m) => m.dedupeKey === expectedKey) ??
                b.reminders.find((m) => m.dedupeKey === `${b.id}:CHECK_IN_24H`);
              const link = reminder ? whatsappLink(reminder.recipient || b.guestPhone, reminder.message) : null;
              return (
                <div className="list-row" key={b.id}>
                  <span><Link className="row-title" href={`/dashboard/bookings/${b.id}`}>{b.guestName}</Link>
                    <span className="row-sub"><span className="ref">{b.reference}</span> · <PhoneLink phone={b.guestPhone} /></span></span>
                  <span>{b.location.name}<span className="row-sub">{b.rooms} × {b.roomType.name}</span></span>
                  <span>{toDateOnly(b.checkIn) === today ? "Today" : "Tomorrow"}<span className="row-sub">{formatDate(b.checkIn)}</span></span>
                  <span className="row-actions">
                    {reminder?.status === "SENT" ? <span className="pill green">Reminder sent</span>
                      : link ? <a className="button small-btn" href={link} target="_blank" rel="noreferrer">Send reminder</a>
                      : <span className="pill">No reminder ready</span>}
                  </span>
                </div>
              );
            })}</div>}
      </section>

      <div className="section-head"><h2>To send</h2></div>
      <section className="card">
        {due.length === 0 ? <Empty title="Nothing waiting">Confirmations and reminders appear here as bookings are added.</Empty>
          : <div className="list">{due.map(row)}</div>}
      </section>

      {sent.length > 0 && <>
        <div className="section-head"><h2>Sent in the last week</h2></div>
        <section className="card"><div className="list">{sent.map(row)}</div></section>
      </>}
    </Shell>
  );
}
