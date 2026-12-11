import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireFullAccess } from "@/lib/auth";
import { getBookingOptions, getLocations } from "@/lib/data";
import { todayInIndia } from "@/lib/dates";
import { Notice, PageHeader, Shell } from "@/components/Shell";
import { LedgerForm } from "@/components/LedgerForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add entry", robots: { index: false, follow: false } };

export default async function NewLedgerPage({ searchParams }: { searchParams: Promise<{ error?: string; location?: string }> }) {
  const user = await requireFullAccess();
  const q = await searchParams;
  const locations = await getLocations();
  const location = locations.find((l) => l.id === q.location);
  if (!location) redirect("/dashboard/ledger?error=Choose%20the%20Lambasingi%20or%20Araku%20Valley%20book%20first.");
  const bookings = await getBookingOptions(location.id);
  return (
    <Shell user={user} active="ledger">
      <PageHeader title={`${location.name} — add entry`} />
      <Notice error={q.error} />
      <LedgerForm location={location} bookings={bookings} submitLabel={`Save to ${location.name} book`}
        initial={{ date: todayInIndia(), type: "EXPENSE", method: "CASH" }} />
    </Shell>
  );
}
