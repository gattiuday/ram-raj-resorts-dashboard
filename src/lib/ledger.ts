export type LedgerType = "INCOME" | "EXPENSE";
export type LedgerMethod = "CASH" | "UPI" | "BANK" | "CARD" | "OTHER";

export const LEDGER_TYPES: LedgerType[] = ["INCOME", "EXPENSE"];
export const LEDGER_METHODS: Array<{ value: LedgerMethod; label: string }> = [
  { value: "CASH", label: "Cash" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "Bank transfer" },
  { value: "CARD", label: "Card" },
  { value: "OTHER", label: "Other" },
];

export const INCOME_CATEGORIES = [
  "Booking payment",
  "Room booking",
  "Booking advance",
  "Other income",
] as const;

export const EXPENSE_CATEGORIES = [
  "Staff wages",
  "Food & supplies",
  "Housekeeping",
  "Maintenance",
  "Utilities",
  "Fuel & travel",
  "Marketing & OTA commission",
  "Taxes & fees",
  "Equipment",
  "Booking refund",
  "Other expense",
] as const;

export type LedgerLike = {
  id: string;
  date: string; // YYYY-MM-DD, Asia/Kolkata calendar date
  type: LedgerType;
  locationId: string; // exactly one resort book
  category: string;
  description: string;
  amountPaise: bigint;
  method: LedgerMethod;
  counterparty: string | null;
  reference: string | null;
  notes: string | null;
  bookingReference?: string | null;
  createdAt?: string;
};

export type LedgerFilters = {
  from?: string;
  to?: string;
  location?: string; // one resort book id; callers should fetch a single book
  type?: string;
  category?: string;
  method?: string;
  q?: string;
};

/** Parse an INR amount exactly into paise. Rejects floats, signs and >2 decimals. */
export function parseAmountToPaise(raw: string): bigint {
  const value = raw.trim().replace(/^₹\s*/, "").replaceAll(",", "");
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error("Enter a valid amount in rupees, for example 1250 or 1250.50.");
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  if (paise <= 0n) throw new Error("Amount must be more than zero.");
  return paise;
}

export function paiseToInput(paise: bigint): string {
  const sign = paise < 0n ? "-" : "";
  const abs = paise < 0n ? -paise : paise;
  const remainder = abs % 100n;
  return `${sign}${abs / 100n}${remainder ? `.${String(remainder).padStart(2, "0")}` : ""}`;
}

/** Exact INR display from paise, without converting the amount to a float. */
export function formatPaise(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(abs / 100n);
  const remainder = abs % 100n;
  return `${negative ? "−" : ""}₹${rupees}${remainder ? `.${String(remainder).padStart(2, "0")}` : ""}`;
}

export function signedPaise(entry: Pick<LedgerLike, "type" | "amountPaise">): bigint {
  return entry.type === "INCOME" ? entry.amountPaise : -entry.amountPaise;
}

export function sortLedger<T extends LedgerLike>(entries: T[]): T[] {
  return [...entries].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
      a.id.localeCompare(b.id),
  );
}

export function filterLedger<T extends LedgerLike>(entries: T[], filters: LedgerFilters): T[] {
  const q = (filters.q ?? "").trim().toLowerCase();
  return sortLedger(entries).filter((e) => {
    if (filters.from && e.date < filters.from) return false;
    if (filters.to && e.date > filters.to) return false; // inclusive end date
    if (filters.location && e.locationId !== filters.location) return false;
    if (filters.type && e.type !== filters.type) return false;
    if (filters.category && e.category !== filters.category) return false;
    if (filters.method && e.method !== filters.method) return false;
    if (q) {
      const haystack = [e.description, e.category, e.counterparty, e.reference, e.notes, e.bookingReference]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function ledgerTotals(entries: LedgerLike[]) {
  let moneyIn = 0n;
  let moneyOut = 0n;
  for (const e of entries) {
    if (e.type === "INCOME") moneyIn += e.amountPaise;
    else moneyOut += e.amountPaise;
  }
  return { moneyIn, moneyOut, net: moneyIn - moneyOut, count: entries.length };
}

/**
 * Money actually paid against a booking, from its linked ledger entries
 * only: payments (INCOME) minus refunds (EXPENSE). This is the single
 * source of truth for "paid" — Booking.amountPaid is legacy and unread.
 */
export function paidPaiseForBooking(entries: Array<{ type: string; amountPaise: bigint }>): bigint {
  return entries.reduce((sum, e) => sum + (e.type === "INCOME" ? e.amountPaise : -e.amountPaise), 0n);
}

/**
 * Exact paise from a stored booking total (Prisma Decimal, string or number),
 * via its decimal string — never float arithmetic. Null when absent/invalid.
 */
export function totalToPaise(totalAmount: unknown): bigint | null {
  if (totalAmount === null || totalAmount === undefined) return null;
  const raw = typeof totalAmount === "string" ? totalAmount.trim() : String(totalAmount);
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) return null;
  const paise = BigInt(match[2]) * 100n + BigInt((match[3] ?? "").padEnd(2, "0") || "0");
  return match[1] === "-" ? -paise : paise;
}

/** Balance carried into a filtered view: everything dated before `fromDate`.
 *  Pass the book's full entry list, not the filtered one. */
export function openingBalancePaise(allEntries: LedgerLike[], fromDate?: string): bigint {
  if (!fromDate) return 0n;
  return allEntries.filter((e) => e.date < fromDate).reduce((sum, e) => sum + signedPaise(e), 0n);
}

export function withRunningBalance<T extends LedgerLike>(entries: T[], openingPaise: bigint = 0n) {
  let balance = openingPaise;
  return sortLedger(entries).map((entry) => {
    balance += signedPaise(entry);
    return { entry, balance };
  });
}

export function summarizeBy(entries: LedgerLike[], key: (e: LedgerLike) => string) {
  const groups = new Map<string, LedgerLike[]>();
  for (const e of entries) {
    const k = key(e);
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  return [...groups.entries()]
    .map(([name, rows]) => ({ name, ...ledgerTotals(rows) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const monthlySummary = (entries: LedgerLike[]) => summarizeBy(entries, (e) => e.date.slice(0, 7));

export function categorySpending(entries: LedgerLike[]) {
  return summarizeBy(entries.filter((e) => e.type === "EXPENSE"), (e) => e.category).sort(
    (a, b) => (b.moneyOut > a.moneyOut ? 1 : b.moneyOut < a.moneyOut ? -1 : 0),
  );
}

function csvCell(value: string) {
  // Spreadsheet formula injection: a guest name or note starting with = + - @
  // (or a tab/CR before one) must stay text when the CSV is opened in Excel.
  // Plain numbers we generated ourselves (e.g. a negative balance) stay numeric.
  const safe =
    /^[\t\r ]*[=+\-@]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function ledgerCsv(
  entries: LedgerLike[],
  locationName: (id: string) => string,
  openingPaise: bigint = 0n,
): string {
  const header = [
    "Date", "Type", "Location", "Category", "Description", "Paid to / received from",
    "Method", "Reference / receipt", "Booking", "Money in (INR)", "Money out (INR)",
    "Running balance (INR)", "Notes",
  ];
  const lines = withRunningBalance(entries, openingPaise).map(({ entry: e, balance }) =>
    [
      e.date,
      e.type === "INCOME" ? "Money in" : "Money out",
      locationName(e.locationId),
      e.category,
      e.description,
      e.counterparty ?? "",
      LEDGER_METHODS.find((m) => m.value === e.method)?.label ?? e.method,
      e.reference ?? "",
      e.bookingReference ?? "",
      e.type === "INCOME" ? paiseToInput(e.amountPaise) : "",
      e.type === "EXPENSE" ? paiseToInput(e.amountPaise) : "",
      paiseToInput(balance),
      e.notes ?? "",
    ].map(csvCell).join(","),
  );
  return [header.join(","), ...lines].join("\r\n") + "\r\n";
}
