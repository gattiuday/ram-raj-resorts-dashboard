import { describe, expect, it } from "vitest";
import { availabilityForStay, canBook, dayState, occupiedOn } from "@/lib/availability";
import { nightsBetween, todayInIndia } from "@/lib/dates";
import { permissions } from "@/lib/permissions";

const bookings = [
  { id: "a", roomTypeId: "araku-suites", rooms: 1, checkIn: "2027-01-10", checkOut: "2027-01-13", status: "CONFIRMED" },
  { id: "b", roomTypeId: "araku-suites", rooms: 1, checkIn: "2027-01-12", checkOut: "2027-01-14", status: "TENTATIVE" },
  { id: "c", roomTypeId: "araku-suites", rooms: 2, checkIn: "2027-01-10", checkOut: "2027-01-14", status: "CANCELLED" },
];

describe("dates and inventory", () => {
  it("treats check-in as inclusive and check-out as exclusive", () => {
    expect(nightsBetween("2027-01-10", "2027-01-13")).toEqual(["2027-01-10", "2027-01-11", "2027-01-12"]);
    expect(occupiedOn(bookings, "araku-suites", "2027-01-13")).toBe(1);
  });
  it("deducts every overlapping night and ignores cancelled stays", () => {
    const result = availabilityForStay({ bookings, roomTypeId: "araku-suites", totalRooms: 2, checkIn: "2027-01-10", checkOut: "2027-01-14" });
    expect(result.nights.map((n) => n.available)).toEqual([1, 1, 0, 1]);
    expect(result.minimumAvailable).toBe(0);
  });
  it("blocks overbooking on any one night", () => {
    expect(canBook({ bookings, roomTypeId: "araku-suites", totalRooms: 2, checkIn: "2027-01-10", checkOut: "2027-01-14", rooms: 1, status: "CONFIRMED" })).toBe(false);
    expect(canBook({ bookings, roomTypeId: "araku-suites", totalRooms: 2, checkIn: "2027-01-10", checkOut: "2027-01-12", rooms: 1, status: "CONFIRMED" })).toBe(true);
  });
  it("allows an edit to exclude itself", () => {
    expect(canBook({ bookings, roomTypeId: "araku-suites", totalRooms: 2, checkIn: "2027-01-12", checkOut: "2027-01-13", rooms: 1, status: "CONFIRMED", excludeBookingId: "a" })).toBe(true);
  });
  it("marks available, partial and full dates", () => {
    expect(dayState(10, 0)).toBe("available");
    expect(dayState(10, 4)).toBe("partial");
    expect(dayState(10, 10)).toBe("full");
  });
  it("uses Asia/Kolkata for today", () => {
    expect(todayInIndia(new Date("2027-01-01T19:00:00.000Z"))).toBe("2027-01-02");
  });
});

describe("role permissions", () => {
  it.each(["OWNER", "MANAGER", "ADMIN"] as const)("%s has full access", (role) => {
    expect(permissions.deleteBooking(role)).toBe(true);
    expect(permissions.viewReports(role)).toBe(true);
    expect(permissions.manageUsers(role)).toBe(true);
    expect(permissions.manageSettings(role)).toBe(true);
  });
  it("employee sees both locations and adds, but cannot delete or view income", () => {
    expect(permissions.viewBothLocations("EMPLOYEE")).toBe(true);
    expect(permissions.createBooking("EMPLOYEE")).toBe(true);
    expect(permissions.deleteBooking("EMPLOYEE")).toBe(false);
    expect(permissions.editBooking("EMPLOYEE")).toBe(false);
    expect(permissions.viewIncome("EMPLOYEE")).toBe(false);
    expect(permissions.viewGuestHistory("EMPLOYEE")).toBe(false);
    expect(permissions.manageUsers("EMPLOYEE")).toBe(false);
  });
});
