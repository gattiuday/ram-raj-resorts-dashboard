import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { asInventory, getLocations } from "@/lib/data";
import { occupiedOn } from "@/lib/availability";
import { addDays, formatDate, isDateOnly, parseDateOnly, toDateOnly, todayInIndia } from "@/lib/dates";
import { hasFullAccess } from "@/lib/permissions";
import { Empty, PageHeader, Shell } from "@/components/Shell";
import { BOOKING_INCLUDE, BookingRow, type RowBooking } from "@/components/BookingRow";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Day", robots: { index: false, follow: false } };

export default async function DayPage({ params, searchParams }: {
  params: Promise<{ date: string }>; searchParams: Promise<{ location?: string }>;
}) {
  const user = await requireUser();
  const full = hasFullAccess(user.role);
  const { date } = await params;
  if (!isDateOnly(date)) notFound();
  const q = await searchParams;
  const today = todayInIndia();
  const locations = await getLocations();
  const location = locations.find((l) => l.id === q.location) ?? locations[0];
  if (!location) {
    return (
      <Shell user={user} active="calendar">
        <PageHeader title={formatDate(date, { weekday: "long" })} />
        <section className="card"><Empty title="No resorts configured yet" /></section>
      </Shell>
    );
  }
  const pastRestricted = !full && date < today;

  const bookings = await prisma.booking.findMany({
    where: {
      locationId: location.id,
      status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN", "CHECKED_OUT"] },
      checkIn: { lte: parseDateOnly(date) },
      checkOut: { gte: parseDateOnly(date) },
    },
    include: full ? BOOKING_INCLUDE : { location: true, roomType: true },
    orderBy: { checkIn: "asc" },
  });
  const rows = (pastRestricted ? [] : bookings.map((b) => ("ledgerEntries" in b ? b : { ...b, ledgerEntries: [] }))) as RowBooking[];
  const inventory = asInventory(bookings);
  const guests = rows.filter((b) => !b.isMaintenance);
  const isPast = date < today;
  const sections: Array<[string, RowBooking[]]> = [
    ["Arrivals", guests.filter((b) => toDateOnly(b.checkIn) === date && (isPast || b.status !== "CHECKED_OUT"))],
    ["Staying", guests.filter((b) => toDateOnly(b.checkIn) < date && toDateOnly(b.checkOut) > date && (isPast || b.status !== "CHECKED_OUT"))],
    ["Departures", guests.filter((b) => toDateOnly(b.checkOut) === date && toDateOnly(b.checkIn) < date)],
    ["Maintenance", rows.filter((b) => b.isMaintenance && toDateOnly(b.checkOut) > date)],
  ];

  return (
    <Shell user={user} active="calendar">
      <PageHeader eyebrow={location.name} title={formatDate(date, { weekday: "long" })}
        action={<Link className="button" href={`/dashboard/calendar?location=${encodeURIComponent(location.id)}&year=${date.slice(0, 4)}#month-${date.slice(0, 7)}`}>Back to calendar</Link>} />
      <div className="tabs">
        {locations.map((l) => <Link key={l.id} href={`/dashboard/calendar/${date}?location=${encodeURIComponent(l.id)}`} className={l.id === location.id ? "active" : ""}>{l.name}</Link>)}
      </div>
      <div className="toolbar">
        <Link className="button small-btn" href={`/dashboard/calendar/${addDays(date, -1)}?location=${encodeURIComponent(location.id)}`}>← Previous day</Link>
        <Link className="button small-btn" href={`/dashboard/calendar/${today}?location=${encodeURIComponent(location.id)}`}>Today</Link>
        <Link className="button small-btn" href={`/dashboard/calendar/${addDays(date, 1)}?location=${encodeURIComponent(location.id)}`}>Next day →</Link>
      </div>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2>Rooms this night</h2>
        <div className="room-lines">
          {location.roomTypes.map((room) => {
            const used = Math.min(room.totalRooms, occupiedOn(inventory, room.id, date));
            const free = room.totalRooms - used;
            return (
              <div className="room-line" key={room.id}>
                <span>{room.name}<span className="row-sub">{used} filled · {free === 0 ? "no rooms available" : `${free} free`}</span></span>
                <span className="row-actions">
                  <span className={free === 0 ? "pill red" : "pill green"}>{free} / {room.totalRooms} free</span>
                  {free > 0 && date >= today && <Link className="button primary small-btn" href={`/dashboard/bookings/new?roomTypeId=${encodeURIComponent(room.id)}&date=${date}`}>+ Book</Link>}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {pastRestricted
        ? <section className="card"><Empty title="Guest history is restricted">Past guest stays are only visible to Owner, Manager and Admin accounts.</Empty></section>
        : sections.every(([, l]) => l.length === 0)
        ? <section className="card"><Empty title="No guests this day" action={date >= today ? <Link className="button primary" href={`/dashboard/bookings/new?location=${encodeURIComponent(location.id)}&date=${date}`}>+ Add booking</Link> : undefined} /></section>
        : <div className="stack">{sections.filter(([, l]) => l.length).map(([title, list]) => (
            <section className="card" key={title}>
              <h2 style={{ marginBottom: 6 }}>{title} <span className="pill">{list.length}</span></h2>
              <div className="list">{list.map((b) => <BookingRow key={b.id} b={b} full={full} today={today} />)}</div>
            </section>
          ))}</div>}
    </Shell>
  );
}
