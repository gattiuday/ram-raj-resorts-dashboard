import { describe, expect, it } from "vitest";
import { availabilityForStay, canBook, occupiedOn } from "@/lib/availability";
import { BOOKING_TRANSITIONS, canTransition, statusDateProblem, stayProblem, type BookingStatusName } from "@/lib/booking-rules";
import { addDays, daysBetween, isDateOnly, nightsBetween, parseDateOnly, todayInIndia } from "@/lib/dates";
import {
  filterLedger, ledgerCsv, ledgerTotals, openingBalancePaise, paidPaiseForBooking,
  totalToPaise, withRunningBalance, type LedgerLike,
} from "@/lib/ledger";
import { hasFullAccess, permissions } from "@/lib/permissions";
import { normalizePhoneE164, whatsappLink } from "@/lib/phone";
import {
  buildGuestMessage, dedupeKeyFor, guestMessageApplicable, isMessageDue, reminderTime,
} from "@/lib/reminders";

describe("strict dates", () => {
  it("rejects impossible, malformed and rolled-over dates", () => {
    for (const bad of ["2027-13-01", "2027-02-30", "2027-02-29", "2027-00-10", "2027-01-00",
      "2027-1-01", "27-01-01", "2027/01/01", "2027-01-01T00:00", "", " 2027-01-01", "2027-01-32"])
      expect(isDateOnly(bad), bad).toBe(false);
    expect(isDateOnly("2028-02-29")).toBe(true); // leap year
    expect(isDateOnly("2027-12-31")).toBe(true);
    expect(() => parseDateOnly("2027-02-30")).toThrow();
  });
  it("does calendar arithmetic across months, years and leap days", () => {
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(daysBetween("2027-01-10", "2027-01-07")).toBe(-3);
    expect(nightsBetween("2027-01-10", "2027-01-10")).toEqual([]);
    expect(nightsBetween("2027-02-30", "2027-03-02")).toEqual([]);
    // 18:29 UTC is still the same IST day; 18:30 UTC flips it.
    expect(todayInIndia(new Date("2027-01-01T18:29:00Z"))).toBe("2027-01-01");
    expect(todayInIndia(new Date("2027-01-01T18:30:00Z"))).toBe("2027-01-02");
  });
});

describe("stay and status date rules", () => {
  const today = "2027-01-15";
  it("validates order, horizon and length", () => {
    expect(stayProblem("2027-01-20", "2027-01-22", today)).toBeNull();
    expect(stayProblem("2027-02-30", "2027-03-01", today)).toMatch(/valid/);
    expect(stayProblem("2027-01-20", "2027-01-20", today)).toMatch(/after/);
    expect(stayProblem("2025-01-01", "2025-01-03", today)).toMatch(/last year/);
    expect(stayProblem("2030-01-01", "2030-01-03", today)).toMatch(/two years/);
    expect(stayProblem("2027-01-20", "2027-06-01", today)).toMatch(/90 nights/);
    expect(stayProblem("2027-01-20", "2027-06-01", today, 365)).toBeNull(); // maintenance
    expect(stayProblem("2026-12-01", "2026-12-03", today)).toBeNull(); // backfill
  });
  it("only allows check-in/out and no-show when the dates make sense", () => {
    expect(statusDateProblem("CHECKED_IN", "2027-01-14", "2027-01-16", today)).toBeNull();
    expect(statusDateProblem("CHECKED_IN", "2027-01-16", "2027-01-18", today)).toMatch(/include today/);
    expect(statusDateProblem("CHECKED_IN", "2027-01-10", "2027-01-15", today)).toMatch(/include today/); // checkout day
    expect(statusDateProblem("CHECKED_OUT", "2027-01-16", "2027-01-18", today)).toMatch(/future/);
    expect(statusDateProblem("NO_SHOW", "2027-01-16", "2027-01-18", today)).toMatch(/future/);
    expect(statusDateProblem("NO_SHOW", "2027-01-15", "2027-01-18", today)).toBeNull();
    expect(statusDateProblem("CONFIRMED", "2027-02-01", "2027-02-03", today)).toBeNull();
  });
});

describe("booking status machine", () => {
  const all = Object.keys(BOOKING_TRANSITIONS) as BookingStatusName[];
  it("allows exactly the intended transitions, nothing else", () => {
    const allowed: Record<BookingStatusName, BookingStatusName[]> = {
      TENTATIVE: ["TENTATIVE", "CONFIRMED", "CANCELLED"],
      CONFIRMED: ["CONFIRMED", "CHECKED_IN", "CANCELLED", "NO_SHOW"],
      CHECKED_IN: ["CHECKED_IN", "CHECKED_OUT"],
      CHECKED_OUT: ["CHECKED_OUT"],
      CANCELLED: ["CANCELLED"],
      NO_SHOW: ["NO_SHOW"],
    };
    for (const from of all)
      for (const to of all)
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(allowed[from].includes(to));
  });
  it("never resurrects a finished booking or skips check-in", () => {
    expect(canTransition("CANCELLED", "CONFIRMED")).toBe(false);
    expect(canTransition("CHECKED_OUT", "CHECKED_IN")).toBe(false);
    expect(canTransition("TENTATIVE", "CHECKED_IN")).toBe(false);
    expect(canTransition("CHECKED_IN", "CANCELLED")).toBe(false);
  });
});

describe("availability: overbooking, maintenance, freed rooms", () => {
  const rt = "araku-suites"; // 2 suites
  const stay = { roomTypeId: rt, totalRooms: 2, checkIn: "2027-01-10", checkOut: "2027-01-12" };
  const mk = (id: string, status: string, rooms = 1, checkIn = "2027-01-10", checkOut = "2027-01-12") =>
    ({ id, roomTypeId: rt, rooms, checkIn, checkOut, status });
  it("the last room can be taken once, not twice", () => {
    expect(canBook({ ...stay, bookings: [mk("a", "CONFIRMED")], rooms: 1, status: "CONFIRMED" })).toBe(true);
    expect(canBook({ ...stay, bookings: [mk("a", "CONFIRMED"), mk("b", "TENTATIVE")], rooms: 1, status: "CONFIRMED" })).toBe(false);
    expect(canBook({ ...stay, bookings: [], rooms: 3, status: "CONFIRMED" })).toBe(false);
    expect(canBook({ ...stay, bookings: [], rooms: 2, status: "CONFIRMED" })).toBe(true);
  });
  it("a maintenance block (confirmed inventory) holds rooms like a guest", () => {
    const blocks = [mk("mt", "CONFIRMED", 2)]; // both suites under repair
    expect(occupiedOn(blocks, rt, "2027-01-11")).toBe(2);
    expect(canBook({ ...stay, bookings: blocks, rooms: 1, status: "CONFIRMED" })).toBe(false);
    // ...but the day the block ends is free again.
    expect(canBook({ ...stay, bookings: blocks, checkIn: "2027-01-12", checkOut: "2027-01-13", rooms: 2, status: "CONFIRMED" })).toBe(true);
  });
  it("cancelled, checked-out and no-show stays free their rooms; checked-in holds", () => {
    for (const status of ["CANCELLED", "CHECKED_OUT", "NO_SHOW"])
      expect(occupiedOn([mk("x", status, 2)], rt, "2027-01-10"), status).toBe(0);
    expect(occupiedOn([mk("x", "CHECKED_IN", 2)], rt, "2027-01-10")).toBe(2);
  });
  it("other room types never deduct, and availability never goes negative", () => {
    const bookings = [{ ...mk("a", "CONFIRMED", 5), roomTypeId: "lambasingi-regular" }, mk("b", "CONFIRMED", 3)];
    const result = availabilityForStay({ ...stay, bookings });
    expect(result.nights.map((n) => n.occupied)).toEqual([3, 3]);
    expect(result.nights.map((n) => n.available)).toEqual([0, 0]);
    expect(canBook({ ...stay, bookings: [], checkOut: "2027-01-10", rooms: 1, status: "CONFIRMED" })).toBe(false);
  });
});

describe("phone normalisation and wa.me", () => {
  it("normalises Indian and international forms to E.164", () => {
    expect(normalizePhoneE164("9347328773")).toBe("+919347328773");
    expect(normalizePhoneE164("093473 28773")).toBe("+919347328773");
    expect(normalizePhoneE164("+91 93473-28773")).toBe("+919347328773");
    expect(normalizePhoneE164("0091 9347328773")).toBe("+919347328773");
    expect(normalizePhoneE164("919347328773")).toBe("+919347328773");
    expect(normalizePhoneE164("+91 09347328773")).toBe("+919347328773"); // trunk-zero typo
    expect(normalizePhoneE164("+1 (551) 555-0100")).toBe("+15515550100");
  });
  it("rejects numbers that cannot be E.164", () => {
    for (const bad of ["", "12345", "abcdefghij", "+91 12345", "+9193473287731234", "93473abc73", "+0123456789"])
      expect(normalizePhoneE164(bad), bad).toBeNull();
  });
  it("builds an encoded wa.me fallback, or nothing", () => {
    expect(whatsappLink("9347328773", "Hello guest\nBalance: ₹500"))
      .toBe(`https://wa.me/919347328773?text=${encodeURIComponent("Hello guest\nBalance: ₹500")}`);
    expect(whatsappLink("123", "hi")).toBeNull();
  });
});

const base = { counterparty: null, reference: null, notes: null, bookingReference: null };
const entry = (id: string, date: string, type: "INCOME" | "EXPENSE", amountPaise: bigint, extra: Partial<LedgerLike> = {}): LedgerLike =>
  ({ ...base, id, date, type, locationId: "lambasingi", category: "Other", description: `Entry ${id}`,
     amountPaise, method: "CASH", createdAt: `${date}T01:00:00Z`, ...extra });

describe("ledger balances: opening, filtered, running", () => {
  const book = [
    entry("1", "2026-12-20", "INCOME", 100000n),
    entry("2", "2026-12-31", "EXPENSE", 30000n),
    entry("3", "2027-01-05", "INCOME", 50000n),
    entry("4", "2027-01-05", "EXPENSE", 12550n, { createdAt: "2027-01-05T02:00:00Z" }),
    entry("5", "2027-02-01", "EXPENSE", 200000n),
  ];
  it("opening balance is everything strictly before the window", () => {
    expect(openingBalancePaise(book, "2027-01-01")).toBe(70000n);
    expect(openingBalancePaise(book, "2026-12-20")).toBe(0n);
    expect(openingBalancePaise(book)).toBe(0n);
  });
  it("a filtered view runs from the opening balance, not from zero", () => {
    const january = filterLedger(book, { from: "2027-01-01", to: "2027-01-31" });
    expect(january.map((e) => e.id)).toEqual(["3", "4"]);
    expect(ledgerTotals(january)).toEqual({ moneyIn: 50000n, moneyOut: 12550n, net: 37450n, count: 2 });
    expect(withRunningBalance(january, openingBalancePaise(book, "2027-01-01")).map((r) => r.balance))
      .toEqual([120000n, 107450n]);
    // Same closing figure as the unfiltered book at that point.
    expect(withRunningBalance(book).map((r) => r.balance)).toEqual([100000n, 70000n, 120000n, 107450n, -92550n]);
  });
  it("CSV carries the opening balance into its running column", () => {
    const january = filterLedger(book, { from: "2027-01-01", to: "2027-01-31" });
    const csv = ledgerCsv(january, () => "Lambasingi", openingBalancePaise(book, "2027-01-01"));
    expect(csv).toContain("1200");
    expect(csv).toContain("1074.50");
  });
});

describe("paid and balance come only from linked ledger entries", () => {
  it("payments minus refunds, exactly", () => {
    expect(paidPaiseForBooking([])).toBe(0n);
    expect(paidPaiseForBooking([
      { type: "INCOME", amountPaise: 200000n }, { type: "INCOME", amountPaise: 150050n },
      { type: "EXPENSE", amountPaise: 50050n },
    ])).toBe(300000n);
    expect(paidPaiseForBooking([{ type: "EXPENSE", amountPaise: 100n }])).toBe(-100n);
  });
  it("reads a stored total exactly, never through a float", () => {
    expect(totalToPaise("4500.50")).toBe(450050n);
    expect(totalToPaise("4500.5")).toBe(450050n);
    expect(totalToPaise("4500")).toBe(450000n);
    expect(totalToPaise({ toString: () => "1234567.89" })).toBe(123456789n); // Prisma Decimal
    expect(totalToPaise(null)).toBeNull();
    expect(totalToPaise("1.234")).toBeNull();
    expect(totalToPaise("abc")).toBeNull();
    const balance = (totalToPaise("4500.50") ?? 0n) - paidPaiseForBooking([{ type: "INCOME", amountPaise: 200000n }]);
    expect(balance).toBe(250050n);
  });
});

describe("CSV formula injection and escaping", () => {
  it("neutralises =, +, -, @ and leading-tab formulas but keeps real numbers numeric", () => {
    const rows = [
      entry("1", "2027-01-01", "EXPENSE", 50000n, { description: "=2+5", counterparty: "+cmd", notes: "@SUM(A1)" }),
      entry("2", "2027-01-02", "EXPENSE", 10000n, { description: "-2+3", notes: "\t=HYPERLINK(x)" }),
      entry("3", "2027-01-03", "INCOME", 10000n, { description: 'He said "paid, in full"\nsecond line' }),
    ];
    const csv = ledgerCsv(rows, () => "Lambasingi");
    expect(csv).toContain("'=2+5");
    expect(csv).toContain("'+cmd");
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).toContain("'-2+3");
    expect(csv).toContain("'\t=HYPERLINK(x)");
    expect(csv).not.toMatch(/(^|,)=2\+5/m);
    expect(csv).toContain('"He said ""paid, in full""\nsecond line"');
    expect(csv).toContain(",-500,"); // generated negative balance stays a number
  });
});

describe("permissions, exhaustively", () => {
  it("owner, manager and admin can do everything", () => {
    for (const role of ["OWNER", "MANAGER", "ADMIN"] as const) {
      expect(hasFullAccess(role)).toBe(true);
      for (const [name, fn] of Object.entries(permissions)) expect(fn(role), `${role}.${name}`).toBe(true);
    }
  });
  it("employee gets front-desk rights only", () => {
    const yes = ["viewBothLocations", "viewAvailability", "createBooking", "editOwnBookingCreatedToday",
      "viewOwnOrTodayBooking", "checkInBooking", "checkOutBooking"];
    for (const [name, fn] of Object.entries(permissions))
      expect(fn("EMPLOYEE"), `EMPLOYEE.${name}`).toBe(yes.includes(name));
  });
});

type MessageBooking = Parameters<typeof buildGuestMessage>[1];
const booking = (extra: Record<string, unknown> = {}): MessageBooking => ({
  id: "b1", reference: "RR-20270120-ABCD1234", guestName: "Test Guest", guestPhone: "+919347328773",
  rooms: 1, guests: 2, checkIn: new Date("2027-01-20T00:00:00Z"), checkOut: new Date("2027-01-22T00:00:00Z"),
  status: "CONFIRMED", isMaintenance: false, totalAmount: "4500.50",
  location: { name: "Lambasingi", address: "Kothaveedhi", phones: "+91 93473 28773", checkInTime: "12 PM" },
  roomType: { name: "Regular room" },
  ledgerEntries: [{ type: "INCOME", amountPaise: 200000n }],
  updatedAt: new Date("2027-01-15T00:00:00Z"),
  ...extra,
} as unknown as MessageBooking);

describe("guest WhatsApp messages", () => {
  it("confirmation states reference, stay and the ledger balance", () => {
    const text = buildGuestMessage("BOOKING_CONFIRMATION", booking());
    expect(text).toContain("booking confirmed");
    expect(text).toContain("RR-20270120-ABCD1234");
    expect(text).toContain("Lambasingi");
    expect(text).toContain("Total: ₹4,500.50");
    expect(text).toContain("Advance paid: ₹2,000");
    expect(text).toContain("Balance to pay: ₹2,500.50");
    expect(text).not.toMatch(/SMS/i);
  });
  it("fully paid, no total, and cancelled-with-advance wording", () => {
    expect(buildGuestMessage("CHECK_IN_24H", booking({ ledgerEntries: [{ type: "INCOME", amountPaise: 450050n }] })))
      .toContain("Fully paid");
    expect(buildGuestMessage("BOOKING_CONFIRMATION", booking({ totalAmount: null }))).toContain("Advance paid: ₹2,000");
    const cancelled = buildGuestMessage("BOOKING_CANCELLED", booking({ status: "CANCELLED" }));
    expect(cancelled).toContain("booking cancelled");
    expect(cancelled).toContain("refund");
    // A refund already recorded reduces the advance shown.
    expect(buildGuestMessage("BOOKING_CANCELLED", booking({
      status: "CANCELLED",
      ledgerEntries: [{ type: "INCOME", amountPaise: 200000n }, { type: "EXPENSE", amountPaise: 200000n }],
    }))).not.toContain("Advance recorded");
  });
  it("never messages tentative, past, maintenance or unreachable bookings", () => {
    const today = "2027-01-15";
    expect(guestMessageApplicable("BOOKING_CONFIRMATION", booking(), today)).toBe(true);
    expect(guestMessageApplicable("BOOKING_CONFIRMATION", booking({ status: "TENTATIVE" }), today)).toBe(false);
    expect(guestMessageApplicable("CHECK_IN_24H", booking({ status: "CHECKED_IN" }), today)).toBe(false);
    expect(guestMessageApplicable("BOOKING_CONFIRMATION", booking({ isMaintenance: true }), today)).toBe(false);
    expect(guestMessageApplicable("BOOKING_CONFIRMATION", booking({ guestPhone: "" }), today)).toBe(false);
    expect(guestMessageApplicable("BOOKING_CONFIRMATION", booking(), "2027-01-21")).toBe(false); // past check-in
    expect(guestMessageApplicable("BOOKING_CANCELLED", booking({ status: "CANCELLED" }), today)).toBe(true);
    expect(guestMessageApplicable("BOOKING_CANCELLED", booking(), today)).toBe(false);
  });
  it("24-hour reminder is 09:00 IST the day before, with stable dedupe keys", () => {
    expect(reminderTime("2027-01-20").toISOString()).toBe("2027-01-19T03:30:00.000Z");
    expect(reminderTime("2028-03-01").toISOString()).toBe("2028-02-29T03:30:00.000Z");
    const b = booking();
    expect(dedupeKeyFor("BOOKING_CONFIRMATION", b)).toBe("b1:BOOKING_CONFIRMATION");
    expect(dedupeKeyFor("CHECK_IN_24H", b)).toBe("b1:CHECK_IN_24H:2027-01-20");
    expect(dedupeKeyFor("BOOKING_UPDATED", b)).toContain("2027-01-15T00:00:00.000Z");
  });
  it("due logic: schedule, catch-up, backoff and the 5-attempt stop", () => {
    const now = new Date("2027-01-19T04:00:00Z");
    const row = (extra: Record<string, unknown> = {}) =>
      ({ status: "PENDING", scheduledFor: new Date("2027-01-19T03:30:00Z"), attempts: 0, nextAttemptAt: null, ...extra });
    expect(isMessageDue(row(), now)).toBe(true);
    expect(isMessageDue(row({ scheduledFor: new Date("2027-01-20T03:30:00Z") }), now)).toBe(false);
    expect(isMessageDue(row({ status: "DISABLED" }), now)).toBe(true); // sends once WhatsApp is set up
    expect(isMessageDue(row({ status: "SENT" }), now)).toBe(false);
    expect(isMessageDue(row({ status: "FAILED", attempts: 2, nextAttemptAt: new Date("2027-01-19T05:00:00Z") }), now)).toBe(false);
    expect(isMessageDue(row({ status: "FAILED", attempts: 2, nextAttemptAt: new Date("2027-01-19T03:00:00Z") }), now)).toBe(true);
    expect(isMessageDue(row({ status: "FAILED", attempts: 5, nextAttemptAt: null }), now)).toBe(false);
  });
});
