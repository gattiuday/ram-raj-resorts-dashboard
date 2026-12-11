import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  categorySpending, filterLedger, formatPaise, ledgerCsv, ledgerTotals,
  monthlySummary, paiseToInput, parseAmountToPaise, withRunningBalance, type LedgerLike,
} from "@/lib/ledger";
import { permissions } from "@/lib/permissions";

const base = { counterparty: null, reference: null, notes: null, bookingReference: null };
const entries: LedgerLike[] = [
  { ...base, id: "1", date: "2027-01-01", type: "INCOME", locationId: "lambasingi", category: "Room booking", description: "Room payment", amountPaise: 500050n, method: "UPI", bookingReference: "RR-1", createdAt: "2027-01-01T01:00:00Z" },
  { ...base, id: "2", date: "2027-01-31", type: "EXPENSE", locationId: "lambasingi", category: "Utilities", description: "Diesel, generator", amountPaise: 125025n, method: "CASH", counterparty: "Fuel station", createdAt: "2027-01-31T01:00:00Z" },
  { ...base, id: "3", date: "2027-02-01", type: "EXPENSE", locationId: "araku", category: "Utilities", description: "Electricity", amountPaise: 99999n, method: "BANK", createdAt: "2027-02-01T01:00:00Z" },
  { ...base, id: "4", date: "2027-02-01", type: "EXPENSE", locationId: "araku", category: "Marketing & OTA commission", description: "Araku listing", amountPaise: 10000n, method: "CARD", createdAt: "2027-02-01T02:00:00Z" },
];

describe("exact INR money", () => {
  it("parses rupees to paise without floats", () => {
    expect(parseAmountToPaise("1250.50")).toBe(125050n);
    expect(parseAmountToPaise("0.10") + parseAmountToPaise("0.20")).toBe(30n);
    expect(parseAmountToPaise("₹1,00,000.5")).toBe(10000050n);
    expect(paiseToInput(125050n)).toBe("1250.50");
    expect(paiseToInput(-500n)).toBe("-5");
  });
  it("rejects zero, negative, signed and over-precise amounts", () => {
    for (const bad of ["0", "0.00", "-5", "+5", "1.234", "abc", "1e3", ""]) {
      expect(() => parseAmountToPaise(bad), bad).toThrow();
    }
  });
  it("formats Indian grouping exactly", () => {
    expect(formatPaise(10000050n)).toBe("₹1,00,000.50");
    expect(formatPaise(-125000n)).toBe("−₹1,250");
  });
});

const lambasingiBook = entries.filter((e) => e.locationId === "lambasingi");
const arakuBook = entries.filter((e) => e.locationId === "araku");

describe("separate resort ledger books", () => {
  it("keeps entries, totals and running balances in exactly one book", () => {
    expect(lambasingiBook.map((e) => e.id)).toEqual(["1", "2"]);
    expect(arakuBook.map((e) => e.id)).toEqual(["3", "4"]);
    expect(ledgerTotals(lambasingiBook)).toEqual({ moneyIn: 500050n, moneyOut: 125025n, net: 375025n, count: 2 });
    expect(ledgerTotals(arakuBook)).toEqual({ moneyIn: 0n, moneyOut: 109999n, net: -109999n, count: 2 });
    expect(withRunningBalance(lambasingiBook).map((row) => row.balance)).toEqual([500050n, 375025n]);
    expect(withRunningBalance(arakuBook).map((row) => row.balance)).toEqual([-99999n, -109999n]);
  });
  it("keeps a chronological running balance within a book", () => {
    expect(withRunningBalance([...lambasingiBook].reverse()).map((row) => row.balance))
      .toEqual([500050n, 375025n]);
  });
  it("includes both filter boundary dates", () => {
    expect(filterLedger(lambasingiBook, { location: "lambasingi", from: "2027-01-31", to: "2027-02-01" }).map((e) => e.id))
      .toEqual(["2"]);
  });
  it("filters one book by type, category, method and search", () => {
    expect(filterLedger(entries, { location: "araku" }).map((e) => e.id)).toEqual(["3", "4"]);
    expect(filterLedger(entries, { location: "lambasingi", type: "EXPENSE" }).map((e) => e.id)).toEqual(["2"]);
    expect(filterLedger(arakuBook, { location: "araku", category: "Utilities", method: "BANK" }).map((e) => e.id)).toEqual(["3"]);
    expect(filterLedger(entries, { q: "fuel" }).map((e) => e.id)).toEqual(["2"]);
    expect(filterLedger(entries, { q: "rr-1" }).map((e) => e.id)).toEqual(["1"]);
  });
  it("summarizes months and spending categories", () => {
    expect(monthlySummary(lambasingiBook).map((row) => [row.name, row.net])).toEqual([["2027-01", 375025n]]);
    expect(monthlySummary(arakuBook).map((row) => [row.name, row.net])).toEqual([["2027-02", -109999n]]);
    expect(categorySpending(lambasingiBook)[0]).toMatchObject({ name: "Utilities", moneyOut: 125025n, count: 1 });
    expect(categorySpending(arakuBook)[0]).toMatchObject({ name: "Utilities", moneyOut: 99999n, count: 1 });
  });
  it("exports escaped CSV with running balance", () => {
    const csv = ledgerCsv(lambasingiBook, () => "Lambasingi");
    expect(csv).toContain('"Diesel, generator"');
    expect(csv).toContain("3750.25");
    expect(csv).not.toContain("Electricity");
    expect(csv).not.toContain("Araku");
    expect(csv.trim().split("\r\n")).toHaveLength(3);
  });
});

describe("ledger permissions", () => {
  it.each(["OWNER", "MANAGER", "ADMIN"] as const)("%s can use the ledger", (role) => {
    expect(permissions.viewLedger(role)).toBe(true);
    expect(permissions.manageLedger(role)).toBe(true);
  });
  it("employee is denied finance data", () => {
    expect(permissions.viewLedger("EMPLOYEE")).toBe(false);
    expect(permissions.manageLedger("EMPLOYEE")).toBe(false);
    expect(permissions.viewIncome("EMPLOYEE")).toBe(false);
  });
  it("every ledger page, export and action checks full access on the server", () => {
    const root = process.cwd();
    for (const file of [
      "src/app/dashboard/ledger/page.tsx",
      "src/app/dashboard/ledger/book/[locationId]/page.tsx",
      "src/app/dashboard/ledger/new/page.tsx",
      "src/app/dashboard/ledger/[id]/page.tsx",
      "src/app/dashboard/ledger/export/route.ts",
    ]) {
      expect(readFileSync(path.join(root, file), "utf8"), file).toContain("requireFullAccess()");
    }
    const actions = readFileSync(path.join(root, "src/lib/actions.ts"), "utf8");
    for (const name of ["createLedgerAction", "updateLedgerAction", "deleteLedgerAction"]) {
      const body = actions.slice(actions.indexOf(`export async function ${name}`));
      expect(body.slice(0, 220), name).toContain("requireFullAccess()");
    }
  });
});

describe("separate-book persistence boundaries", () => {
  it("requires one resort in schema, queries, actions and CSV", () => {
    const root = process.cwd();
    const read = (file: string) => readFileSync(path.join(root, file), "utf8");
    expect(read("prisma/schema.prisma")).toMatch(/model LedgerEntry \{[\s\S]*?locationId\s+String\n/);
    expect(read("prisma/migrations/20261210020000_separate_ledger_books/migration.sql")).toContain('ALTER COLUMN "locationId" SET NOT NULL');
    expect(read("src/lib/data.ts")).toContain("getLedgerEntries(locationId: string)");
    expect(read("src/lib/data.ts")).toContain("where: { locationId }");
    expect(read("src/lib/actions.ts")).toContain("That booking belongs to the other resort book.");
    expect(read("src/app/dashboard/ledger/export/route.ts")).toContain('status: 400');
    for (const file of ["src/lib/ledger.ts", "src/components/LedgerForm.tsx", "src/app/dashboard/ledger/page.tsx"]) {
      expect(read(file), file).not.toMatch(/Both \/ shared|both-shared|Both resorts \/ shared/);
    }
  });
});
