import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { asInventory, getLocations } from "@/lib/data";
import { occupiedOn } from "@/lib/availability";
import { addDays, formatDate, parseDateOnly, toDateOnly, todayInIndia } from "@/lib/dates";
import { hasFullAccess } from "@/lib/permissions";
import { formatPaise } from "@/lib/ledger";
import { ensureGuestMessages } from "@/lib/reminders";
import { Empty, Notice, PageHeader, PhoneLinks, Shell } from "@/components/Shell";
import { BOOKING_INCLUDE, BookingRow, type RowBooking } from "@/components/BookingRow";
import { bookingMoney } from "@/components/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Overview", robots: { index: false, follow: false } };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const user = await requireUser();
  const full = hasFullAccess(user.role);
  const q = await searchParams;
  const today = todayInIndia();
  await ensureGuestMessages().catch(() => undefined);

  const [locations, tonight, current, open] = await Promise.all([
    getLocations(),
    prisma.booking.findMany({
      where: { checkIn: { lt: parseDateOnly(addDays(today, 1)) }, checkOut: { gt: parseDateOnly(today) }, status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] } },
    }),
    prisma.booking.findMany({
      where: { isMaintenance: false, status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] }, checkIn: { lte: parseDateOnly(today) } },
      include: full ? BOOKING_INCLUDE : { location: true, roomType: true },
      orderBy: [{ locationId: "asc" }, { checkIn: "asc" }],
    }),
    full
      ? prisma.booking.findMany({ where: { isMaintenance: false, status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] } }, include: { ledgerEntries: true } })
      : Promise.resolve([]),
  ]);
  const inventory = asInventory(tonight);
  const rows = current.map((b) => ("ledgerEntries" in b ? b : { ...b, ledgerEntries: [] })) as RowBooking[];
  const inD = (b: RowBooking) => toDateOnly(b.checkIn);
  const outD = (b: RowBooking) => toDateOnly(b.checkOut);
  const sections: Array<[string, RowBooking[]]> = [
    ["Needs attention", rows.filter((b) => (b.status === "CHECKED_IN" && outD(b) < today) || (b.status !== "CHECKED_IN" && inD(b) < today))],
    ["Arrivals today", rows.filter((b) => b.status !== "CHECKED_IN" && inD(b) === today)],
    ["Departures today", rows.filter((b) => b.status === "CHECKED_IN" && outD(b) === today)],
    ["In house", rows.filter((b) => b.status === "CHECKED_IN" && outD(b) > today)],
  ];
  const due = open.reduce((sum, b) => {
    const d = bookingMoney(b.totalAmount, b.ledgerEntries).due;
    return d !== null && d > 0n ? sum + d : sum;
  }, 0n);

  return (
    <Shell user={user} active="home">
      <PageHeader eyebrow={formatDate(today, { weekday: "long" })} title="Overview"
        action={<Link className="button primary" href="/dashboard/bookings/new">+ Add booking</Link>} />
      <Notice {...q} />

      <section className="grid four" aria-label="Today">
        <div className="card"><span className="stat-label">Arrivals today</span><div className="stat-value">{sections[1][1].length}</div><p className="stat-note">both resorts</p></div>
        <div className="card"><span className="stat-label">In house</span><div className="stat-value">{sections[2][1].length + sections[3][1].length}</div><p className="stat-note">checked in now</p></div>
        <div className="card"><span className="stat-label">Departures today</span><div className="stat-value">{sections[2][1].length}</div><p className="stat-note">{sections[0][1].length} need attention</p></div>
        {full
          ? <div className="card"><span className="stat-label">Balance to collect</span><div className="stat-value money">{formatPaise(due)}</div><p className="stat-note">open bookings, both resorts</p></div>
          : <div className="card"><span className="stat-label">Needs attention</span><div className="stat-value">{sections[0][1].length}</div><p className="stat-note">overdue check-ins and check-outs</p></div>}
      </section>

      <div className="section-head"><h2>Tonight</h2><Link className="button" href="/dashboard/calendar">Full-year calendar</Link></div>
      <section className="grid two">
        {locations.map((location) => {
          const total = location.roomTypes.reduce((n, r) => n + r.totalRooms, 0);
          const filled = location.roomTypes.reduce((n, r) => n + Math.min(r.totalRooms, occupiedOn(inventory, r.id, today)), 0);
          const free = total - filled;
          return (
            <article className="card" key={location.id}>
              <div className="resort-top"><h2>{location.name}</h2>
                <span className={free === 0 ? "pill red" : "pill green"}>{free === 0 ? "No rooms available" : `${free} of ${total} available`}</span></div>
              <div className="occupancy" aria-label={`${filled} of ${total} rooms filled`}><i style={{ width: `${total ? (filled / total) * 100 : 0}%` }} /></div>
              <p className="small muted"><PhoneLinks phones={location.phones} /></p>
              <div className="room-lines">
                {location.roomTypes.map((room) => {
                  const used = Math.min(room.totalRooms, occupiedOn(inventory, room.id, today));
                  return <div className="room-line" key={room.id}><span>{room.name}</span><strong>{used} / {room.totalRooms} filled</strong></div>;
                })}
              </div>
              <div className="toolbar" style={{ margin: "16px 0 0" }}>
                <Link className="button small-btn" href={`/dashboard/calendar/${today}?location=${encodeURIComponent(location.id)}`}>Today at {location.name}</Link>
                <Link className="button small-btn" href={`/dashboard/calendar?location=${encodeURIComponent(location.id)}`}>Calendar</Link>
              </div>
            </article>
          );
        })}
      </section>

      <div className="section-head"><h2>Today at both resorts</h2><Link className="button" href="/dashboard/bookings">All bookings</Link></div>
      {sections.every(([, list]) => list.length === 0)
        ? <section className="card"><Empty title="Nobody arriving or staying today" action={<Link className="button primary" href="/dashboard/bookings/new">+ Add booking</Link>} /></section>
        : <div className="stack">{sections.filter(([, list]) => list.length).map(([title, list]) => (
            <section className="card" key={title}>
              <h2 style={{ marginBottom: 6 }}>{title} <span className={title === "Needs attention" ? "pill red" : "pill"}>{list.length}</span></h2>
              <div className="list">{list.map((b) => <BookingRow key={b.id} b={b} full={full} today={today} />)}</div>
            </section>
          ))}</div>}
    </Shell>
  );
}
