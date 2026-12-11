import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { asInventory, getLocations } from "@/lib/data";
import { occupiedOn } from "@/lib/availability";
import { monthName, parseDateOnly, todayInIndia } from "@/lib/dates";
import { Empty, Notice, PageHeader, Shell } from "@/components/Shell";
import { ScrollToMonth } from "@/components/Client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Calendar", robots: { index: false, follow: false } };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ location?: string; year?: string; notice?: string; error?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const today = todayInIndia();
  const thisYear = Number(today.slice(0, 4));
  const year = /^\d{4}$/.test(q.year ?? "") ? Math.min(thisYear + 3, Math.max(thisYear - 3, Number(q.year))) : thisYear;
  const locations = await getLocations();
  const location = locations.find((l) => l.id === q.location) ?? locations[0];
  if (!location) {
    return (
      <Shell user={user} active="calendar">
        <PageHeader title="Calendar" />
        <section className="card"><Empty title="No resorts configured yet">Run the database seed first to create Lambasingi and Araku Valley.</Empty></section>
      </Shell>
    );
  }
  const bookings = await prisma.booking.findMany({
    where: {
      locationId: location.id,
      status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] },
      checkIn: { lt: parseDateOnly(`${year + 1}-01-01`) },
      checkOut: { gt: parseDateOnly(`${year}-01-01`) },
    },
  });
  const inventory = asInventory(bookings);
  const total = location.roomTypes.reduce((n, r) => n + r.totalRooms, 0);
  const href = (y: number) => `/dashboard/calendar?location=${encodeURIComponent(location.id)}&year=${y}`;

  return (
    <Shell user={user} active="calendar">
      <PageHeader title={`${location.name} calendar`} description={`${total} rooms · rooms free each night`}
        action={<Link className="button primary" href={`/dashboard/bookings/new?location=${encodeURIComponent(location.id)}`}>+ Add booking</Link>} />
      <Notice notice={q.notice} error={q.error} />
      <div className="tabs">
        {locations.map((l) => <Link key={l.id} href={`/dashboard/calendar?location=${encodeURIComponent(l.id)}&year=${year}`} className={l.id === location.id ? "active" : ""}>{l.name}</Link>)}
      </div>
      <div className="toolbar">
        <Link className="button small-btn" href={href(year - 1)}>← {year - 1}</Link>
        <strong>{year}</strong>
        <Link className="button small-btn" href={href(year + 1)}>{year + 1} →</Link>
        <Link className="button small-btn" href={year === thisYear ? `#month-${today.slice(0, 7)}` : href(thisYear)}>Today</Link>
      </div>
      <p className="legend">
        <span><i style={{ background: "#22c55e" }} />Rooms free</span>
        <span><i style={{ background: "#f59e0b" }} />Partly filled</span>
        <span><i style={{ background: "#dc2626" }} />No rooms available</span>
        {location.roomTypes.length > 1 && <span>{location.roomTypes.map((r) => `${r.name.slice(0, 1)} = ${r.name}`).join(" · ")}</span>}
      </p>
      {year === thisYear && <ScrollToMonth id={`month-${today.slice(0, 7)}`} />}

      <div className="year-grid">
        {Array.from({ length: 12 }, (_, m) => {
          const key = `${year}-${String(m + 1).padStart(2, "0")}`;
          const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
          const firstDow = (new Date(Date.UTC(year, m, 1)).getUTCDay() + 6) % 7; // Monday first
          return (
            <section className={`card month${key === today.slice(0, 7) ? " current" : ""}`} id={`month-${key}`} key={key}>
              <h2>{monthName(year, m)} {year}{key === today.slice(0, 7) && <span className="pill dark">This month</span>}</h2>
              <div className="cal">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span className="dow" key={d}>{d}</span>)}
                {Array.from({ length: firstDow }, (_, i) => <span className="day blank" key={`b${i}`} />)}
                {Array.from({ length: days }, (_, i) => {
                  const date = `${key}-${String(i + 1).padStart(2, "0")}`;
                  const perType = location.roomTypes.map((r) => ({ r, free: Math.max(0, r.totalRooms - occupiedOn(inventory, r.id, date)) }));
                  const free = perType.reduce((n, x) => n + x.free, 0);
                  const state = free === 0 ? "full" : free < total ? "partial" : "";
                  return (
                    <Link key={date} href={`/dashboard/calendar/${date}?location=${encodeURIComponent(location.id)}`}
                      className={`day ${state}${date < today ? " past" : ""}${date === today ? " today" : ""}`}
                      aria-label={`${date}: ${free} of ${total} rooms free`}>
                      <span className="d">{i + 1}<i className="dot" /></span>
                      <span className="counts">
                        {free === 0 ? "Full" : perType.length > 1 ? perType.map(({ r, free: f }) => `${r.name.slice(0, 1)} ${f}`).join(" · ") : `${free} free`}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </Shell>
  );
}
