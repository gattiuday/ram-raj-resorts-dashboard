import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAccess } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getLedgerEntries, getLocations } from "@/lib/data";
import { addDays, daysBetween, formatDate, isDateOnly, toDateOnly, todayInIndia } from "@/lib/dates";
import { formatPaise, ledgerTotals } from "@/lib/ledger";
import { Notice, PageHeader, Shell } from "@/components/Shell";
import { bookingMoney } from "@/components/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reports", robots: { index: false, follow: false } };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; notice?: string; error?: string }> }) {
  const user = await requireFullAccess();
  const q = await searchParams;
  const today = todayInIndia();
  const monthStart = `${today.slice(0, 7)}-01`;
  const nextMonth = Number(today.slice(5, 7)) === 12 ? `${Number(today.slice(0, 4)) + 1}-01-01` : `${today.slice(0, 4)}-${String(Number(today.slice(5, 7)) + 1).padStart(2, "0")}-01`;
  const monthEnd = addDays(nextMonth, -1);
  const from = q.from && isDateOnly(q.from) ? q.from : monthStart;
  const to = q.to && isDateOnly(q.to) && q.to >= from ? q.to : monthEnd >= from ? monthEnd : from;
  const periodNights = Math.max(0, daysBetween(from, addDays(to, 1)));
  const lastMonthEnd = addDays(monthStart, -1);

  const [locations, bookings] = await Promise.all([
    getLocations(),
    prisma.booking.findMany({ include: { ledgerEntries: true } }),
  ]);
  const nightsInPeriod = (b: { checkIn: Date; checkOut: Date }) => {
    const start = toDateOnly(b.checkIn) > from ? toDateOnly(b.checkIn) : from;
    const end = toDateOnly(b.checkOut) < addDays(to, 1) ? toDateOnly(b.checkOut) : addDays(to, 1);
    return Math.max(0, daysBetween(start, end));
  };

  const reports = await Promise.all(locations.map(async (location) => {
    const mine = bookings.filter((b) => b.locationId === location.id);
    const roomNights = (list: typeof mine) => list.reduce((n, b) => n + b.rooms * nightsInPeriod(b), 0);
    const sold = roomNights(mine.filter((b) => !b.isMaintenance && ["CONFIRMED", "CHECKED_IN", "CHECKED_OUT"].includes(b.status)));
    const tentative = roomNights(mine.filter((b) => !b.isMaintenance && b.status === "TENTATIVE"));
    const blocked = roomNights(mine.filter((b) => b.isMaintenance && ["CONFIRMED", "CHECKED_IN", "TENTATIVE"].includes(b.status)));
    const rooms = location.roomTypes.reduce((n, r) => n + r.totalRooms, 0);
    const available = Math.max(0, rooms * periodNights - blocked);
    const money = ledgerTotals((await getLedgerEntries(location.id)).filter((e) => e.date >= from && e.date <= to));
    const due = mine.filter((b) => !b.isMaintenance && ["TENTATIVE", "CONFIRMED", "CHECKED_IN"].includes(b.status))
      .reduce((s, b) => { const d = bookingMoney(b.totalAmount, b.ledgerEntries).due; return d !== null && d > 0n ? s + d : s; }, 0n);
    const arrivals = mine.filter((b) => !b.isMaintenance && toDateOnly(b.checkIn) >= from && toDateOnly(b.checkIn) <= to);
    return {
      location, rooms, sold, tentative, blocked, available, money, due,
      occupancy: available ? Math.min(100, Math.round((sold / available) * 100)) : 0,
      stays: arrivals.filter((b) => ["CONFIRMED", "CHECKED_IN", "CHECKED_OUT"].includes(b.status)).length,
      cancelled: arrivals.filter((b) => b.status === "CANCELLED").length,
      noShows: arrivals.filter((b) => b.status === "NO_SHOW").length,
    };
  }));

  const preset = (label: string, f: string, t: string) => (
    <Link key={label} href={`/dashboard/reports?from=${f}&to=${t}`} className={from === f && to === t ? "active" : ""}>{label}</Link>
  );

  return (
    <Shell user={user} active="reports">
      <PageHeader title="Reports" description={`${formatDate(from)} to ${formatDate(to)} · ${periodNights} nights`} />
      <Notice notice={q.notice} error={q.error} />
      <div className="tabs">
        {preset("This month", monthStart, monthEnd)}
        {preset("Last month", `${lastMonthEnd.slice(0, 7)}-01`, lastMonthEnd)}
        {preset("Next 30 days", today, addDays(today, 29))}
        {preset("This year", `${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`)}
      </div>
      <form className="filters" method="get">
        <label>From<input type="date" name="from" defaultValue={from} /></label>
        <label>To<input type="date" name="to" defaultValue={to} /></label>
        <div className="filter-actions"><button className="button primary" type="submit">Show period</button></div>
      </form>

      <section className="grid two">
        {reports.map((r) => (
          <article className="card" key={r.location.id}>
            <div className="resort-top"><h2>{r.location.name}</h2><span className="pill dark">{r.occupancy}% occupied</span></div>
            <div className="occupancy"><i style={{ width: `${r.occupancy}%` }} /></div>
            <div className="room-lines">
              <div className="room-line"><span>Money in</span><strong className="ledger-in">{formatPaise(r.money.moneyIn)}</strong></div>
              <div className="room-line"><span>Money out</span><strong>{formatPaise(r.money.moneyOut)}</strong></div>
              <div className="room-line"><span>Net for the period</span><strong>{formatPaise(r.money.net)}</strong></div>
              <div className="room-line"><span>Room nights sold<span className="row-sub">confirmed, checked in and checked out</span></span><strong>{r.sold} of {r.available}</strong></div>
              <div className="room-line"><span>Tentative room nights<span className="row-sub">not counted above</span></span><strong>{r.tentative}</strong></div>
              {r.blocked > 0 && <div className="room-line"><span>Maintenance room nights</span><strong>{r.blocked}</strong></div>}
              <div className="room-line"><span>Stays starting</span><strong>{r.stays}</strong></div>
              <div className="room-line"><span>Cancellations · no-shows</span><strong>{r.cancelled} · {r.noShows}</strong></div>
              <div className="room-line"><span>Balance still to collect<span className="row-sub">all open bookings</span></span><strong>{formatPaise(r.due)}</strong></div>
            </div>
            <div className="toolbar" style={{ margin: "16px 0 0" }}>
              <Link className="button small-btn" href={`/dashboard/ledger/book/${encodeURIComponent(r.location.id)}?from=${from}&to=${to}`}>Open {r.location.name} book</Link>
              <Link className="button small-btn" href={`/dashboard/bookings?location=${encodeURIComponent(r.location.id)}&due=1`}>Bookings with a balance</Link>
            </div>
          </article>
        ))}
      </section>
      <p className="hint" style={{ marginTop: 16 }}>Money comes from each resort book for the dates chosen, so a payment is counted once. Occupancy counts room nights inside the period only.</p>
    </Shell>
  );
}
