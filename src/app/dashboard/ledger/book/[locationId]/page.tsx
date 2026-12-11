import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFullAccess } from "@/lib/auth";
import { getLedgerEntries, getLocations } from "@/lib/data";
import { formatDate, isDateOnly, monthName } from "@/lib/dates";
import {
  LEDGER_METHODS, categorySpending, filterLedger, formatPaise, ledgerTotals,
  monthlySummary, openingBalancePaise, signedPaise, withRunningBalance,
} from "@/lib/ledger";
import { Empty, Notice, PageHeader, Shell } from "@/components/Shell";
import { pageNumber, queryString } from "@/components/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ledger book", robots: { index: false, follow: false } };
const PER_PAGE = 50;
type Query = { from?: string; to?: string; type?: string; category?: string; method?: string; q?: string; page?: string; notice?: string; error?: string };

export default async function LedgerBookPage({ params, searchParams }: { params: Promise<{ locationId: string }>; searchParams: Promise<Query> }) {
  const user = await requireFullAccess();
  const { locationId } = await params;
  const q = await searchParams;
  const locations = await getLocations();
  const location = locations.find((l) => l.id === locationId);
  if (!location) notFound();
  const other = locations.find((l) => l.id !== location.id);
  const filters = {
    from: q.from && isDateOnly(q.from) ? q.from : undefined,
    to: q.to && isDateOnly(q.to) ? q.to : undefined,
    location: location.id, type: q.type, category: q.category, method: q.method, q: q.q,
  };
  const all = await getLedgerEntries(location.id);
  const entries = filterLedger(all, filters);
  const totals = ledgerTotals(entries);
  // A date range still has a true balance if we start from everything before it.
  // A search or category filter does not, so it is labelled a filtered net.
  const invalidRange = Boolean(filters.from && filters.to && filters.to < filters.from);
  const narrowed = Boolean(q.type || q.category || q.method || q.q || invalidRange);
  const opening = openingBalancePaise(all, filters.from);
  const rows = [...withRunningBalance(entries, narrowed ? 0n : opening)].reverse();
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const page = Math.min(pageNumber(q.page), pages);
  const shown = rows.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const categories = [...new Set(all.map((e) => e.category))].sort();
  const methods = LEDGER_METHODS.map((m) => ({
    ...m,
    count: all.filter((e) => e.method === m.value).length,
    net: all.filter((e) => e.method === m.value).reduce((s, e) => s + signedPaise(e), 0n),
  })).filter((m) => ["CASH", "UPI", "BANK"].includes(m.value) || m.count > 0);
  const bookPath = `/dashboard/ledger/book/${encodeURIComponent(location.id)}`;
  const base = { from: filters.from, to: filters.to, type: q.type, category: q.category, method: q.method, q: q.q };

  return (
    <Shell user={user} active="ledger">
      <PageHeader title={`${location.name} book`}
        action={<Link className="button primary" href={`/dashboard/ledger/new?location=${encodeURIComponent(location.id)}`}>+ Add entry</Link>} />
      <Notice notice={q.notice} error={q.error} />
      <div className="tabs">
        <Link href="/dashboard/ledger">Both books</Link>
        <Link href={bookPath} className="active">{location.name}</Link>
        {other && <Link href={`/dashboard/ledger/book/${encodeURIComponent(other.id)}`}>{other.name}</Link>}
      </div>

      <section className="grid four">
        <article className="card"><span className="stat-label">Money in</span><div className="stat-value money ledger-in">{formatPaise(totals.moneyIn)}</div></article>
        <article className="card"><span className="stat-label">Money out</span><div className="stat-value money">{formatPaise(totals.moneyOut)}</div></article>
        <article className="card"><span className="stat-label">{narrowed ? "Filtered net" : filters.to ? "Balance at end date" : "Book balance"}</span>
          <div className="stat-value money">{formatPaise(narrowed ? totals.net : opening + totals.net)}</div>
          {!narrowed && filters.from && <p className="stat-note">Opening {formatPaise(opening)}</p>}</article>
        <article className="card"><span className="stat-label">Entries</span><div className="stat-value">{totals.count}</div></article>
      </section>

      <section className="card" style={{ margin: "16px 0" }}>
        <h2>Where the money is</h2>
        <div className="room-lines">{methods.map((m) => (
          <div className="room-line" key={m.value}><span>{m.label}</span><strong>{formatPaise(m.net)}</strong></div>
        ))}</div>
        <p className="hint" style={{ marginTop: 10 }}>Whole {location.name} book, before any filter below.</p>
      </section>

      <form className="filters" method="get">
        <label>From<input type="date" name="from" defaultValue={filters.from} /></label>
        <label>To<input type="date" name="to" defaultValue={filters.to} /></label>
        <label>Type<select name="type" defaultValue={q.type ?? ""}><option value="">In and out</option><option value="INCOME">Money in</option><option value="EXPENSE">Money out</option></select></label>
        <label>Category<select name="category" defaultValue={q.category ?? ""}><option value="">All categories</option>{categories.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label>Method<select name="method" defaultValue={q.method ?? ""}><option value="">All methods</option>{LEDGER_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
        <label>Search<input name="q" defaultValue={q.q} placeholder="What for, person, receipt…" /></label>
        <div className="filter-actions">
          <button className="button primary" type="submit">Show</button>
          <Link className="button" href={bookPath}>Clear</Link>
          <Link className="button" href={`/dashboard/ledger/export${queryString({ ...base, location: location.id })}`}>Download spreadsheet</Link>
        </div>
      </form>

      <section className="card">
        {shown.length === 0
          ? <Empty title="No entries" action={<Link className="button primary" href={`/dashboard/ledger/new?location=${encodeURIComponent(location.id)}`}>+ Add entry</Link>}>Booking payments appear here by themselves.</Empty>
          : <>
            <div className="table-wrap"><table className="ledger-table">
              <thead><tr><th>Date</th><th>Entry</th><th>Method</th><th className="num">In</th><th className="num">Out</th>{!narrowed && <th className="num">Balance</th>}</tr></thead>
              <tbody>
                {shown.map(({ entry: e, balance }) => (
                  <tr key={e.id}>
                    <td data-label="Date">{formatDate(e.date)}</td>
                    <td data-label="Entry" className="entry-cell">
                      <Link className="row-title" href={`/dashboard/ledger/${e.id}`}>{e.description}</Link>
                      <div className="row-sub">{e.category}{e.counterparty ? ` · ${e.counterparty}` : ""}{e.reference ? ` · ${e.reference}` : ""}{e.bookingReference ? ` · ${e.bookingReference}` : ""}</div>
                    </td>
                    <td data-label="Method">{LEDGER_METHODS.find((m) => m.value === e.method)?.label}</td>
                    <td data-label="In" className="num ledger-in">{e.type === "INCOME" ? formatPaise(e.amountPaise) : "—"}</td>
                    <td data-label="Out" className="num">{e.type === "EXPENSE" ? formatPaise(e.amountPaise) : "—"}</td>
                    {!narrowed && <td data-label="Balance" className="num"><strong>{formatPaise(balance)}</strong></td>}
                  </tr>
                ))}
              </tbody>
            </table></div>
            <div className="pagination">
              <span>{rows.length} entries · page {page} of {pages}{narrowed ? " · balance hidden while filtering" : ""}</span>
              <span className="row-actions">
                {page > 1 && <Link className="button small-btn" href={`${bookPath}${queryString({ ...base, page: String(page - 1) })}`}>Previous</Link>}
                {page < pages && <Link className="button small-btn" href={`${bookPath}${queryString({ ...base, page: String(page + 1) })}`}>Next</Link>}
              </span>
            </div>
          </>}
      </section>

      {entries.length > 0 && (
        <section className="grid two" style={{ marginTop: 16 }}>
          <article className="card"><h2>By month</h2>
            <div className="room-lines">{monthlySummary(entries).slice(-12).reverse().map((row) => (
              <div className="room-line" key={row.name}>
                <span>{monthName(Number(row.name.slice(0, 4)), Number(row.name.slice(5, 7)) - 1)} {row.name.slice(0, 4)}
                  <span className="row-sub">{formatPaise(row.moneyIn)} in · {formatPaise(row.moneyOut)} out</span></span>
                <strong>{formatPaise(row.net)}</strong></div>
            ))}</div>
          </article>
          <article className="card"><h2>Spending by category</h2>
            <div className="room-lines">
              {categorySpending(entries).length === 0 ? <p className="muted small" style={{ paddingTop: 10 }}>No spending in this view.</p>
                : categorySpending(entries).map((row) => (
                  <div className="room-line" key={row.name}><span>{row.name}<span className="row-sub">{row.count} {row.count === 1 ? "entry" : "entries"}</span></span><strong>{formatPaise(row.moneyOut)}</strong></div>
                ))}
            </div>
          </article>
        </section>
      )}
    </Shell>
  );
}
