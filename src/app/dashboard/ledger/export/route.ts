import { requireFullAccess } from "@/lib/auth";
import { getLedgerEntries, getLocations } from "@/lib/data";
import { isDateOnly } from "@/lib/dates";
import { filterLedger, ledgerCsv, openingBalancePaise } from "@/lib/ledger";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  await requireFullAccess(); // Employees and signed-out visitors never reach finance data.
  const q = new URL(request.url).searchParams;
  const locations = await getLocations();
  const location = locations.find((l) => l.id === q.get("location"));
  if (!location) return new Response("Choose one resort ledger book.", { status: 400 });
  const all = await getLedgerEntries(location.id);
  const entries = filterLedger(all, {
    from: q.get("from") && isDateOnly(q.get("from")!) ? q.get("from")! : undefined,
    to: q.get("to") && isDateOnly(q.get("to")!) ? q.get("to")! : undefined,
    location: location.id,
    type: q.get("type") ?? undefined,
    category: q.get("category") ?? undefined,
    method: q.get("method") ?? undefined,
    q: q.get("q") ?? undefined,
  });
  const narrowed = Boolean(q.get("type") || q.get("category") || q.get("method") || q.get("q"));
  const csv = ledgerCsv(entries, () => location.name, narrowed ? 0n : openingBalancePaise(all, q.get("from") && isDateOnly(q.get("from")!) ? q.get("from")! : undefined));
  return new Response("\ufeff" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="ram-raj-${location.id}-ledger.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
