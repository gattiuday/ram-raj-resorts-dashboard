import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFullAccess } from "@/lib/auth";
import { deleteLedgerAction } from "@/lib/actions";
import { prisma } from "@/lib/db";
import { getBookingOptions } from "@/lib/data";
import { toDateOnly } from "@/lib/dates";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, formatPaise, paiseToInput } from "@/lib/ledger";
import { Notice, PageHeader, Shell } from "@/components/Shell";
import { LedgerForm } from "@/components/LedgerForm";
import { ConfirmForm } from "@/components/Client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ledger entry", robots: { index: false, follow: false } };

export default async function LedgerEntryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const user = await requireFullAccess();
  const { id } = await params;
  const q = await searchParams;
  const entry = await prisma.ledgerEntry.findUnique({ where: { id }, include: { location: true, booking: true } });
  if (!entry) notFound();
  const bookings = await getBookingOptions(entry.locationId, entry.bookingId);
  const known: string[] = [...INCOME_CATEGORIES, ...EXPENSE_CATEGORIES];
  return (
    <Shell user={user} active="ledger">
      <PageHeader eyebrow={entry.type === "INCOME" ? "Money in" : "Money out"} title={entry.description}
        description={`${formatPaise(entry.amountPaise)} · ${entry.category} · ${entry.location.name}${entry.booking ? ` · ${entry.booking.reference}` : ""}`}
        action={<Link className="button" href={`/dashboard/ledger/book/${encodeURIComponent(entry.locationId)}`}>{entry.location.name} book</Link>} />
      <Notice {...q} />
      <div className="toolbar">
        {entry.booking && <Link className="button" href={`/dashboard/bookings/${entry.booking.id}`}>Open booking {entry.booking.reference}</Link>}
        <ConfirmForm action={deleteLedgerAction.bind(null, id)} message={`Delete “${entry.description}” (${formatPaise(entry.amountPaise)}) from the ${entry.location.name} book?`}>Delete entry</ConfirmForm>
      </div>
      <LedgerForm location={entry.location} bookings={bookings} entryId={id} updatedAt={entry.updatedAt.toISOString()} submitLabel="Save changes" initial={{
        date: toDateOnly(entry.date), type: entry.type,
        category: known.includes(entry.category) ? entry.category : "",
        customCategory: known.includes(entry.category) ? "" : entry.category,
        description: entry.description, amount: paiseToInput(entry.amountPaise),
        method: entry.method, counterparty: entry.counterparty ?? "", reference: entry.reference ?? "",
        notes: entry.notes ?? "", bookingId: entry.bookingId ?? "",
      }} />
    </Shell>
  );
}
