import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAccess } from "@/lib/auth";
import { getLedgerEntries, getLocations } from "@/lib/data";
import { formatPaise, ledgerTotals } from "@/lib/ledger";
import { Notice, PageHeader, Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ledger", description: "Private Lambasingi and Araku Valley ledger books.", robots: { index: false, follow: false } };

export default async function LedgerPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const user = await requireFullAccess();
  const q = await searchParams;
  const locations = await getLocations();
  // Fetch and total each resort book separately; entry lists are never mixed.
  const books = await Promise.all(locations.map(async (location) => ({
    location,
    totals: ledgerTotals(await getLedgerEntries(location.id)),
  })));
  const combined = books.reduce((sum, book) => ({
    moneyIn: sum.moneyIn + book.totals.moneyIn,
    moneyOut: sum.moneyOut + book.totals.moneyOut,
    net: sum.net + book.totals.net,
    count: sum.count + book.totals.count,
  }), { moneyIn: 0n, moneyOut: 0n, net: 0n, count: 0 });

  return (
    <Shell user={user} active="ledger">
      <PageHeader title="Ledger" description="A separate book for each resort. Booking payments are entered for you." />
      <Notice notice={q.notice} error={q.error} />
      <section className="grid two">
        {books.map(({ location, totals }) => (
          <article className="card" key={location.id}>
            <h2>{location.name}</h2>
            <p className="stat-label" style={{ marginTop: 14 }}>Book balance</p><div className="stat-value money">{formatPaise(totals.net)}</div>
            <div className="room-lines">
              <div className="room-line"><span>Money in</span><strong className="ledger-in">{formatPaise(totals.moneyIn)}</strong></div>
              <div className="room-line"><span>Money out</span><strong >{formatPaise(totals.moneyOut)}</strong></div>
              <div className="room-line"><span>Entries</span><strong>{totals.count}</strong></div>
            </div>
            <div className="toolbar" style={{ margin: "18px 0 0" }}>
              <Link className="button primary" href={`/dashboard/ledger/book/${encodeURIComponent(location.id)}`}>Open {location.name} book</Link>
              <Link className="button" href={`/dashboard/ledger/new?location=${encodeURIComponent(location.id)}`}>+ Add entry</Link>
            </div>
          </article>
        ))}
      </section>
      <p className="small muted" style={{ marginTop: 16 }}>
        Combined: {formatPaise(combined.moneyIn)} in · {formatPaise(combined.moneyOut)} out · {formatPaise(combined.net)} balance · {combined.count} entries.
      </p>
    </Shell>
  );
}
