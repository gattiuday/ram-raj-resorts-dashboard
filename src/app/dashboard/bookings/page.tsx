import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getLocations } from "@/lib/data";
import { isDateOnly, parseDateOnly, toDateOnly, todayInIndia } from "@/lib/dates";
import { hasFullAccess } from "@/lib/permissions";
import { Empty, Notice, PageHeader, Shell } from "@/components/Shell";
import { BOOKING_INCLUDE, BookingRow, type RowBooking } from "@/components/BookingRow";
import { STATUS_OPTIONS, bookingMoney, pageNumber, phoneDigits, queryString } from "@/components/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bookings", robots: { index: false, follow: false } };
const PER_PAGE = 25;
type Query = { q?: string; location?: string; status?: string; from?: string; to?: string; due?: string; page?: string; notice?: string; error?: string };

export default async function BookingsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireUser();
  const full = hasFullAccess(user.role);
  const q = await searchParams;
  const today = todayInIndia();
  const from = q.from && isDateOnly(q.from) ? q.from : undefined;
  const to = q.to && isDateOnly(q.to) ? q.to : undefined;

  const [locations, all] = await Promise.all([
    getLocations(),
    prisma.booking.findMany({
      // Staff run today and the days ahead; guest history is for full-access accounts.
      where: full ? undefined : { checkOut: { gte: parseDateOnly(today) } },
      include: full ? BOOKING_INCLUDE : { location: true, roomType: true },
    }),
  ]);

  const term = (q.q ?? "").trim().toLowerCase();
  const digits = phoneDigits(q.q ?? "");
  const normalized = all.map((b) => ("ledgerEntries" in b ? b : { ...b, ledgerEntries: [] }));
  const filtered = (normalized as Array<RowBooking & { locationId: string; otaReference: string | null; createdAt: Date }>).filter((b) => {
    if (q.location && b.locationId !== q.location) return false;
    if (q.status === "MAINTENANCE" ? !b.isMaintenance : q.status && (b.isMaintenance || b.status !== q.status)) return false;
    if (from && toDateOnly(b.checkOut) <= from) return false;
    if (to && toDateOnly(b.checkIn) > to) return false;
    if (full && q.due) {
      const d = bookingMoney(b.totalAmount, b.ledgerEntries).due;
      if (b.isMaintenance || d === null || d <= 0n) return false;
    }
    if (term) {
      const text = [b.guestName, b.reference, b.otaReference, b.notes].filter(Boolean).join(" ").toLowerCase();
      const phoneHit = digits.length >= 4 && phoneDigits(b.guestPhone).includes(digits);
      if (!text.includes(term) && !phoneHit) return false;
    }
    return true;
  });
  // Today and upcoming first, then past stays, newest first.
  filtered.sort((a, b) => {
    const aPast = toDateOnly(a.checkOut) < today, bPast = toDateOnly(b.checkOut) < today;
    if (aPast !== bPast) return aPast ? 1 : -1;
    const byDate = aPast
      ? toDateOnly(b.checkIn).localeCompare(toDateOnly(a.checkIn))
      : toDateOnly(a.checkIn).localeCompare(toDateOnly(b.checkIn));
    return byDate || b.createdAt.getTime() - a.createdAt.getTime() || a.reference.localeCompare(b.reference);
  });
  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const page = Math.min(pageNumber(q.page), pages);
  const shown = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const base = { q: q.q, location: q.location, status: q.status, from, to, due: full ? q.due : undefined };
  const anyFilter = Object.values(base).some(Boolean);

  return (
    <Shell user={user} active="bookings">
      <PageHeader title="Bookings" description={full ? undefined : "Today and upcoming stays at both resorts."}
        action={<Link className="button primary" href="/dashboard/bookings/new">+ Add booking</Link>} />
      <Notice notice={q.notice} error={q.error} />
      <form className="filters" method="get">
        <label>Search<input name="q" defaultValue={q.q} placeholder="Name, mobile, booking no." /></label>
        <label>Resort<select name="location" defaultValue={q.location ?? ""}><option value="">Both resorts</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label>Status<select name="status" defaultValue={q.status ?? ""}><option value="">All</option>{STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}<option value="MAINTENANCE">Maintenance blocks</option></select></label>
        {full && <label className="check" style={{ paddingBottom: 12 }}><input type="checkbox" name="due" value="1" defaultChecked={Boolean(q.due)} /> Balance still due</label>}
        <label>Staying from<input type="date" name="from" defaultValue={from} /></label>
        <label>Staying to<input type="date" name="to" defaultValue={to} /></label>
        <div className="filter-actions">
          <button className="button primary" type="submit">Show</button>
          {anyFilter && <Link className="button" href="/dashboard/bookings">Clear</Link>}
        </div>
      </form>

      <section className="card">
        {shown.length === 0
          ? <Empty title={anyFilter ? "No bookings match" : "No bookings yet"}
              action={anyFilter ? <Link className="button" href="/dashboard/bookings">Clear filters</Link> : <Link className="button primary" href="/dashboard/bookings/new">+ Add booking</Link>}>
              {anyFilter ? "Try a different name, mobile number or date." : "Add the first booking and the calendar updates itself."}
            </Empty>
          : <>
              <div className="list">{shown.map((b) => <BookingRow key={b.id} b={b} full={full} today={today} />)}</div>
              <div className="pagination">
                <span>{filtered.length} booking{filtered.length === 1 ? "" : "s"} · page {page} of {pages}</span>
                <span className="row-actions">
                  {page > 1 && <Link className="button small-btn" href={`/dashboard/bookings${queryString({ ...base, page: String(page - 1) })}`}>Previous</Link>}
                  {page < pages && <Link className="button small-btn" href={`/dashboard/bookings${queryString({ ...base, page: String(page + 1) })}`}>Next</Link>}
                </span>
              </div>
            </>}
      </section>
    </Shell>
  );
}
