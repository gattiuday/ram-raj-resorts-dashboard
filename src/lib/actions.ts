"use server";

import { randomBytes } from "crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { BookingStatus, Prisma, Role } from "@prisma/client";
import { prisma } from "./db";
import { createSession, destroySession, hashPassword, requireFullAccess, requireUser, verifyPassword } from "./auth";
import { canBook, INVENTORY_STATUSES } from "./availability";
import { isDateOnly, nightsBetween, parseDateOnly, toDateOnly, todayInIndia } from "./dates";
import { hasFullAccess } from "./permissions";
import { normalizePhoneE164 } from "./phone";
import { BOOKING_TRANSITIONS as TRANSITIONS, statusDateProblem, stayProblem } from "./booking-rules";
import { attemptSendMessage, queueGuestMessage, refreshUnsentMessages } from "./reminders";
import type { FormState } from "./form-state";
import {
  EXPENSE_CATEGORIES, INCOME_CATEGORIES, LEDGER_METHODS, LEDGER_TYPES,
  paiseToInput, parseAmountToPaise, type LedgerMethod, type LedgerType,
} from "./ledger";

const ROLES = ["OWNER", "MANAGER", "ADMIN", "EMPLOYEE"] as const;
const STATUSES = ["TENTATIVE", "CONFIRMED", "CHECKED_IN", "CHECKED_OUT", "CANCELLED", "NO_SHOW"] as const;

/** A problem staff can fix, in plain words. Anything else is logged on the
 *  server and shown as a generic message — never a raw database error. */
class UserError extends Error {}

function text(form: FormData, key: string, max = 300) {
  return String(form.get(key) ?? "").trim().slice(0, max);
}
function integer(form: FormData, key: string, min: number, max: number, label = key) {
  const raw = text(form, key, 20);
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < min || value > max)
    throw new UserError(`Enter ${label} between ${min} and ${max}.`);
  return value;
}
/** Exact money from a form field: blank = null, otherwise integer paise. */
function optionalPaise(form: FormData, key: string): bigint | null {
  const raw = text(form, key, 40);
  if (!raw) return null;
  if (/^₹?\s*0+(\.0{1,2})?$/.test(raw)) return 0n;
  try {
    return parseAmountToPaise(raw);
  } catch (error) {
    throw new UserError(error instanceof Error ? error.message : "Enter a valid amount.");
  }
}
function requiredPaise(form: FormData, key: string): bigint {
  try {
    return parseAmountToPaise(text(form, key, 40));
  } catch (error) {
    throw new UserError(error instanceof Error ? error.message : "Enter a valid amount.");
  }
}
function methodField(form: FormData, key = "method"): LedgerMethod {
  const method = (text(form, key, 20) || "CASH") as LedgerMethod;
  if (!LEDGER_METHODS.some((m) => m.value === method)) throw new UserError("Choose a payment method.");
  return method;
}
function idempotencyKey(form: FormData): string | null {
  return text(form, "idempotencyKey", 120) || null;
}
function isRedirect(error: unknown): boolean {
  return Boolean((error as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT"));
}
function prismaCode(error: unknown): string {
  return (error as { code?: string })?.code ?? "";
}
function plainMessage(error: unknown): string {
  if (error instanceof UserError) return error.message;
  console.error(error);
  if (prismaCode(error) === "P2002") return "That already exists. Reload the page and check before trying again.";
  if (prismaCode(error) === "P2025") return "That record no longer exists. Reload the page.";
  if (prismaCode(error) === "P2003") return "That record is still linked to other records, so it cannot be changed this way.";
  return "Something went wrong and nothing was saved. Please try again.";
}
function withQuery(path: string, key: string, value: string) {
  return `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
}
function fail(path: string, error: unknown): never {
  if (isRedirect(error)) throw error;
  redirect(withQuery(path, "error", plainMessage(error)));
}
/** Validation failure for a useActionState form: keep everything typed. */
function errorState(form: FormData, error: unknown): FormState {
  if (isRedirect(error)) throw error;
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries()) if (typeof value === "string") values[key] = value;
  return { error: plainMessage(error), values };
}
function requireConfirm(form: FormData) {
  if (form.get("confirm") !== "yes") throw new UserError("Please confirm this action first.");
}
async function returnPath(fallback: string): Promise<string> {
  try {
    const referer = (await headers()).get("referer");
    const path = referer ? new URL(referer).pathname : "";
    return path.startsWith("/dashboard") ? path : fallback;
  } catch {
    return fallback;
  }
}
async function lock(tx: Prisma.TransactionClient, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
function runTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, { maxWait: 10_000, timeout: 20_000 });
}
function validatePassword(password: string, minimum = 10) {
  // bcrypt only uses the first 72 bytes, so longer passwords are rejected
  // rather than silently truncated.
  if (!password.trim() || password.length < minimum || Buffer.byteLength(password, "utf8") > 72)
    throw new UserError(`Use a password of at least ${minimum} characters (at most 72 bytes).`);
}
/** Send queued messages after the transaction commits; a WhatsApp problem
 *  must never undo or block a booking — the outbox row keeps the state. */
async function sendNow(ids: Array<string | null>) {
  for (const id of ids) {
    if (!id) continue;
    try {
      await attemptSendMessage(id);
    } catch (error) {
      console.error(error);
    }
  }
}
function bookingSnapshot(b: {
  reference: string; guestName: string; guestPhone: string; locationId: string; roomTypeId: string;
  rooms: number; guests: number; checkIn: Date; checkOut: Date; status: string;
  totalAmount: unknown; source: string | null; otaReference: string | null; isMaintenance: boolean;
}) {
  return {
    reference: b.reference, guestName: b.guestName, guestPhone: b.guestPhone,
    locationId: b.locationId, roomTypeId: b.roomTypeId, rooms: b.rooms, guests: b.guests,
    checkIn: toDateOnly(b.checkIn), checkOut: toDateOnly(b.checkOut), status: b.status,
    totalAmount: b.totalAmount === null ? null : String(b.totalAmount),
    source: b.source, otaReference: b.otaReference, isMaintenance: b.isMaintenance,
  };
}

// ------------------------------------------------------------------ sign-in

// Compared against when the username does not exist, so a wrong username
// takes the same time as a wrong password.
const DUMMY_HASH = "$2b$12$visWOFKCL4Zc0F5rxT8GEusn7rPC0dpYmYpnRB9oGSvFeq4baqWSO";

export async function loginAction(form: FormData) {
  const username = text(form, "username", 80).toLowerCase();
  const password = String(form.get("password") ?? "");
  const headerList = await headers();
  const ip =
    headerList.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    headerList.get("x-real-ip")?.trim() ||
    headerList.get("x-forwarded-for")?.split(",").at(-1)?.trim() ||
    "unknown";
  const now = new Date();
  await prisma.loginAttempt.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 24 * 60 * 60_000) } } });
  const windowStart = new Date(now.getTime() - 15 * 60_000);
  const [pairFails, ipFails] = await Promise.all([
    prisma.loginAttempt.count({ where: { username, ip, createdAt: { gte: windowStart } } }),
    prisma.loginAttempt.count({ where: { ip, createdAt: { gte: windowStart } } }),
  ]);
  if (pairFails >= 8 || ipFails >= 30)
    redirect("/dashboard/login?error=" + encodeURIComponent("Too many failed sign-ins. Please wait 15 minutes and try again."));

  const user = await prisma.user.findUnique({ where: { username } });
  const passwordOk = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !user.isActive || !passwordOk) {
    await prisma.loginAttempt.create({ data: { username, ip } });
    await new Promise((resolve) => setTimeout(resolve, 450));
    redirect("/dashboard/login?error=Username%20or%20password%20is%20incorrect.");
  }
  await prisma.loginAttempt.deleteMany({ where: { username, ip } });
  await createSession(user.id);
  redirect(user.mustChangePassword ? "/dashboard/settings" : "/dashboard");
}

export async function logoutAction() {
  await destroySession();
  redirect("/dashboard/login?notice=signed-out");
}

export async function changeOwnPasswordAction(form: FormData) {
  const user = await requireUser({ allowTempPassword: true });
  const back = await returnPath("/dashboard");
  try {
    const currentPassword = String(form.get("currentPassword") ?? "");
    const newPassword = String(form.get("newPassword") ?? "");
    const record = await prisma.user.findUnique({ where: { id: user.id } });
    if (!record || !(await verifyPassword(currentPassword, record.passwordHash)))
      throw new UserError("Your current password is incorrect.");
    validatePassword(newPassword);
    if (newPassword === currentPassword) throw new UserError("Choose a different password from your current one.");
    const passwordHash = await hashPassword(newPassword);
    await runTx(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePassword: false },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.auditLog.create({ data: { actorId: user.id, action: "PASSWORD_CHANGED", entity: "User", entityId: user.id } });
    });
    await createSession(user.id);
  } catch (error) {
    fail(back, error);
  }
  revalidatePath("/", "layout");
  redirect("/dashboard?notice=password-changed");
}

// ----------------------------------------------------------------- bookings

function validateStay(checkIn: string, checkOut: string, maxNights = 90) {
  const problem = stayProblem(checkIn, checkOut, todayInIndia(), maxNights);
  if (problem) throw new UserError(problem);
}

function validateStatusDates(status: BookingStatus, checkIn: string, checkOut: string) {
  const problem = statusDateProblem(status, checkIn, checkOut, todayInIndia());
  if (problem) throw new UserError(problem);
}

function parseBooking(form: FormData, full: boolean) {
  const guestName = text(form, "guestName", 120);
  const guestPhone = normalizePhoneE164(text(form, "guestPhone", 30));
  const roomTypeId = text(form, "roomTypeId", 80);
  const checkIn = text(form, "checkIn", 10);
  const checkOut = text(form, "checkOut", 10);
  const statusRaw = text(form, "status", 30) || "CONFIRMED";
  if (guestName.length < 2) throw new UserError("Enter the guest name.");
  if (!guestPhone) throw new UserError("Enter a valid phone number, including country code if outside India.");
  if (!roomTypeId) throw new UserError("Choose a location and room type.");
  validateStay(checkIn, checkOut);
  if (!STATUSES.includes(statusRaw as BookingStatus)) throw new UserError("Choose a valid booking status.");
  const status = statusRaw as BookingStatus;
  if (!full && !["TENTATIVE", "CONFIRMED"].includes(status))
    throw new UserError("Employees can add tentative or confirmed bookings only.");
  const rooms = integer(form, "rooms", 1, 50, "rooms");
  const guests = integer(form, "guests", 1, 60, "guests");
  if (guests > rooms * 6) throw new UserError("That is more than 6 guests per room. Check the rooms and guests.");
  return {
    guestName, guestPhone, roomTypeId, checkIn, checkOut, status, rooms, guests,
    totalPaise: optionalPaise(form, "totalAmount"),
    source: text(form, "source", 80) || null,
    otaReference: text(form, "otaReference", 120) || null,
    notes: text(form, "notes", 1000) || null,
  };
}
type BookingInput = ReturnType<typeof parseBooking>;

/**
 * Overbooking guard. The room type is locked FIRST and its room count is
 * re-read inside this transaction, so a simultaneous Settings reduction or
 * another booking can never slip between the check and the write.
 */
async function assertAvailable(
  tx: Prisma.TransactionClient,
  input: { roomTypeId: string; checkIn: string; checkOut: string; rooms: number; status: string },
  excludeId?: string,
) {
  await lock(tx, `roomtype:${input.roomTypeId}`);
  const roomType = await tx.roomType.findUnique({ where: { id: input.roomTypeId } });
  if (!roomType) throw new UserError("Choose a location and room type.");
  if (INVENTORY_STATUSES.has(input.status)) {
    if (input.rooms > roomType.totalRooms)
      throw new UserError(`There are only ${roomType.totalRooms} of those rooms in total.`);
    const overlapping = await tx.booking.findMany({
      where: {
        roomTypeId: roomType.id,
        checkIn: { lt: parseDateOnly(input.checkOut) },
        checkOut: { gt: parseDateOnly(input.checkIn) },
        status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] },
      },
    });
    const ok = canBook({
      bookings: overlapping.map((b) => ({ ...b, checkIn: toDateOnly(b.checkIn), checkOut: toDateOnly(b.checkOut) })),
      roomTypeId: roomType.id, totalRooms: roomType.totalRooms,
      checkIn: input.checkIn, checkOut: input.checkOut, rooms: input.rooms,
      status: input.status, excludeBookingId: excludeId,
    });
    if (!ok) throw new UserError("Not enough rooms are available for every night of this stay.");
  }
  return roomType;
}

function newReference(checkIn: string, maintenance = false) {
  return `${maintenance ? "MT" : "RR"}-${checkIn.replaceAll("-", "")}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

async function dropUnsentMessages(tx: Prisma.TransactionClient, bookingId: string, kind?: string) {
  await tx.reminder.deleteMany({
    where: { bookingId, status: { in: ["PENDING", "DISABLED", "FAILED"] }, ...(kind ? { kind } : {}) },
  });
}

export async function createBookingAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const key = idempotencyKey(form);
  let bookingId = "";
  let send: Array<string | null> = [];
  try {
    if (key) {
      const existing = await prisma.booking.findUnique({ where: { idempotencyKey: key } });
      if (existing) bookingId = existing.id; // resubmitted form: same booking
    }
    if (!bookingId) {
      const input = parseBooking(form, hasFullAccess(user.role));
      validateStatusDates(input.status, input.checkIn, input.checkOut);
      // The one advance field on the create form. It becomes a linked ledger
      // entry below — Booking.amountPaid is never written or read.
      const advancePaise = optionalPaise(form, "amountPaid");
      if (input.totalPaise !== null && advancePaise !== null && advancePaise > input.totalPaise)
        throw new UserError("Advance paid cannot be more than the total amount.");
      const advanceMethod = methodField(form, "paymentMethod");
      const created = await runTx(async (tx) => {
        const roomType = await assertAvailable(tx, input);
        const booking = await tx.booking.create({
          data: {
            reference: newReference(input.checkIn),
            guestName: input.guestName, guestPhone: input.guestPhone,
            locationId: roomType.locationId, roomTypeId: roomType.id,
            rooms: input.rooms, guests: input.guests,
            checkIn: parseDateOnly(input.checkIn), checkOut: parseDateOnly(input.checkOut),
            status: input.status,
            totalAmount: input.totalPaise === null ? null : paiseToInput(input.totalPaise),
            source: input.source, otaReference: input.otaReference, notes: input.notes,
            checkedInAt: input.status === "CHECKED_IN" ? new Date() : null,
            idempotencyKey: key, createdById: user.id,
          },
        });
        if (advancePaise !== null && advancePaise > 0n) {
          await tx.ledgerEntry.create({
            data: {
              date: parseDateOnly(todayInIndia()), type: "INCOME", locationId: booking.locationId,
              category: "Booking payment",
              description: `Advance for ${booking.reference} — ${booking.guestName}`,
              amountPaise: advancePaise, method: advanceMethod, counterparty: booking.guestName,
              bookingId: booking.id, bookingReference: booking.reference, createdById: user.id,
            },
          });
        }
        await tx.auditLog.create({
          data: { actorId: user.id, action: "BOOKING_CREATED", entity: "Booking", entityId: booking.id,
                  details: { ...bookingSnapshot(booking), advancePaise: advancePaise?.toString() ?? null } },
        });
        // Confirmed: confirmation now, reminder armed. Tentative: silence.
        const messages: Array<string | null> = [];
        if (booking.status === "CONFIRMED") {
          messages.push(await queueGuestMessage(tx, booking.id, "BOOKING_CONFIRMATION"));
          await queueGuestMessage(tx, booking.id, "CHECK_IN_24H");
        }
        return { booking, messages };
      });
      bookingId = created.booking.id;
      send = created.messages;
    }
  } catch (error) {
    if (key && prismaCode(error) === "P2002") {
      const existing = await prisma.booking.findUnique({ where: { idempotencyKey: key } });
      if (existing) bookingId = existing.id;
      else return errorState(form, error);
    } else return errorState(form, error);
  }
  await sendNow(send);
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${bookingId}?notice=created`);
}

export async function updateBookingAction(id: string, _prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const full = hasFullAccess(user.role);
  let send: Array<string | null> = [];
  try {
    const input: BookingInput = parseBooking(form, full);
    const expectedUpdatedAt = text(form, "updatedAt", 60);
    send = await runTx(async (tx) => {
      await lock(tx, `booking:${id}`);
      const existing = await tx.booking.findUnique({ where: { id } });
      if (!existing) throw new UserError("Booking not found.");
      if (existing.isMaintenance)
        throw new UserError("This is a maintenance block. Cancel or delete it and add a new block if the dates change.");
      if (expectedUpdatedAt && existing.updatedAt.toISOString() !== expectedUpdatedAt)
        throw new UserError("Someone else changed this booking while you were editing. Reload the page to see the latest details.");
      if (!full) {
        // Employees: only a tentative/confirmed booking they created today.
        const ownToday =
          existing.createdById === user.id &&
          todayInIndia(existing.createdAt) === todayInIndia() &&
          ["TENTATIVE", "CONFIRMED"].includes(existing.status);
        if (!ownToday)
          throw new UserError("Employees can only edit a tentative or confirmed booking they added today. Please ask a manager.");
      }
      if (!TRANSITIONS[existing.status].includes(input.status))
        throw new UserError(
          ["CANCELLED", "CHECKED_OUT", "NO_SHOW"].includes(existing.status)
            ? "This booking is finished and its status cannot be changed. Add a new booking instead."
            : "That status change is not allowed from the booking's current status.",
        );
      if (input.status !== existing.status) validateStatusDates(input.status, input.checkIn, input.checkOut);
      for (const roomTypeId of [...new Set([existing.roomTypeId, input.roomTypeId])].sort())
        await lock(tx, `roomtype:${roomTypeId}`);
      const roomType = await assertAvailable(tx, input, id);
      if (roomType.locationId !== existing.locationId) {
        const money = await tx.ledgerEntry.count({ where: { bookingId: id } });
        if (money > 0)
          throw new UserError("This booking has payments in its resort ledger book, so it cannot move to the other resort. Cancel it and book again at the other resort.");
      }
      const updated = await tx.booking.update({
        where: { id },
        data: {
          guestName: input.guestName, guestPhone: input.guestPhone,
          locationId: roomType.locationId, roomTypeId: roomType.id,
          rooms: input.rooms, guests: input.guests,
          checkIn: parseDateOnly(input.checkIn), checkOut: parseDateOnly(input.checkOut),
          status: input.status,
          totalAmount: input.totalPaise === null ? null : paiseToInput(input.totalPaise),
          source: input.source, otaReference: input.otaReference, notes: input.notes,
          checkedInAt: input.status === "CHECKED_IN" ? (existing.checkedInAt ?? new Date()) : existing.checkedInAt,
          checkedOutAt: input.status === "CHECKED_OUT" ? (existing.checkedOutAt ?? new Date()) : existing.checkedOutAt,
        },
      });
      await tx.auditLog.create({
        data: { actorId: user.id, action: "BOOKING_UPDATED", entity: "Booking", entityId: id,
                details: { before: bookingSnapshot(existing), after: bookingSnapshot(updated) } },
      });

      const messages: Array<string | null> = [];
      const datesMoved =
        toDateOnly(existing.checkIn) !== input.checkIn || toDateOnly(existing.checkOut) !== input.checkOut;
      const stayChanged =
        datesMoved || existing.rooms !== input.rooms ||
        existing.roomTypeId !== input.roomTypeId || existing.guests !== input.guests;
      if (input.status === "CANCELLED" && existing.status !== "CANCELLED") {
        await dropUnsentMessages(tx, id);
        messages.push(await queueGuestMessage(tx, id, "BOOKING_CANCELLED"));
      } else if (input.status === "CONFIRMED") {
        if (existing.status === "TENTATIVE")
          messages.push(await queueGuestMessage(tx, id, "BOOKING_CONFIRMATION"));
        else if (stayChanged)
          messages.push(await queueGuestMessage(tx, id, "BOOKING_UPDATED"));
        if (datesMoved) {
          await dropUnsentMessages(tx, id, "CHECK_IN_24H");
          await queueGuestMessage(tx, id, "CHECK_IN_24H", { ignoreLegacy: true });
        } else {
          await queueGuestMessage(tx, id, "CHECK_IN_24H");
        }
        await refreshUnsentMessages(tx, id);
      } else if (input.status !== "CANCELLED") {
        await dropUnsentMessages(tx, id); // tentative / in-house / finished: no guest messages
      }
      return messages;
    });
  } catch (error) {
    return errorState(form, error);
  }
  await sendNow(send);
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${id}?notice=saved`);
}

export async function confirmBookingAction(id: string) {
  const user = await requireFullAccess();
  let send: Array<string | null> = [];
  try {
    send = await runTx(async (tx) => {
      await lock(tx, `booking:${id}`);
      const booking = await tx.booking.findUnique({ where: { id } });
      if (!booking) throw new UserError("Booking not found.");
      if (booking.status !== "TENTATIVE") throw new UserError("Only a tentative booking can be confirmed.");
      // Fresh locked inventory check before it becomes a promise.
      await assertAvailable(tx, {
        roomTypeId: booking.roomTypeId, checkIn: toDateOnly(booking.checkIn),
        checkOut: toDateOnly(booking.checkOut), rooms: booking.rooms, status: "CONFIRMED",
      }, id);
      await tx.booking.update({ where: { id }, data: { status: "CONFIRMED" } });
      await tx.auditLog.create({ data: { actorId: user.id, action: "BOOKING_CONFIRMED", entity: "Booking", entityId: id, details: bookingSnapshot(booking) } });
      const confirmation = await queueGuestMessage(tx, id, "BOOKING_CONFIRMATION");
      await queueGuestMessage(tx, id, "CHECK_IN_24H");
      return [confirmation];
    });
  } catch (error) {
    fail(`/dashboard/bookings/${id}`, error);
  }
  await sendNow(send);
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${id}?notice=confirmed`);
}

export async function cancelBookingAction(id: string, form: FormData) {
  const user = await requireFullAccess();
  let send: Array<string | null> = [];
  try {
    requireConfirm(form);
    send = await runTx(async (tx) => {
      await lock(tx, `booking:${id}`);
      const booking = await tx.booking.findUnique({ where: { id } });
      if (!booking) throw new UserError("Booking not found.");
      if (booking.isMaintenance) throw new UserError("Remove a maintenance block using Delete instead.");
      if (!["TENTATIVE", "CONFIRMED"].includes(booking.status))
        throw new UserError("Only a tentative or confirmed booking can be cancelled.");
      await tx.booking.update({ where: { id }, data: { status: "CANCELLED" } });
      await tx.auditLog.create({ data: { actorId: user.id, action: "BOOKING_CANCELLED", entity: "Booking", entityId: id, details: bookingSnapshot(booking) } });
      await dropUnsentMessages(tx, id);
      // A tentative booking was never confirmed to the guest; only tell
      // guests whose confirmed stay (not a maintenance block) is cancelled.
      return booking.status === "CONFIRMED" ? [await queueGuestMessage(tx, id, "BOOKING_CANCELLED")] : [];
    });
  } catch (error) {
    fail(`/dashboard/bookings/${id}`, error);
  }
  await sendNow(send);
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${id}?notice=cancelled`);
}

export async function checkInBookingAction(id: string) {
  const user = await requireUser(); // front desk, employees included
  try {
    await runTx(async (tx) => {
      await lock(tx, `booking:${id}`);
      const booking = await tx.booking.findUnique({ where: { id } });
      if (!booking) throw new UserError("Booking not found.");
      if (booking.isMaintenance) throw new UserError("A maintenance block cannot be checked in.");
      if (booking.status !== "CONFIRMED") throw new UserError("Only a confirmed booking can be checked in.");
      validateStatusDates("CHECKED_IN", toDateOnly(booking.checkIn), toDateOnly(booking.checkOut));
      await tx.booking.update({ where: { id }, data: { status: "CHECKED_IN", checkedInAt: new Date() } });
      await dropUnsentMessages(tx, id);
      await tx.auditLog.create({ data: { actorId: user.id, action: "BOOKING_CHECKED_IN", entity: "Booking", entityId: id, details: bookingSnapshot(booking) } });
    });
  } catch (error) {
    fail(`/dashboard/bookings/${id}`, error);
  }
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${id}?notice=checked-in`);
}

export async function checkOutBookingAction(id: string) {
  const user = await requireUser();
  try {
    await runTx(async (tx) => {
      await lock(tx, `booking:${id}`);
      const booking = await tx.booking.findUnique({ where: { id } });
      if (!booking) throw new UserError("Booking not found.");
      if (booking.status !== "CHECKED_IN") throw new UserError("Only a checked-in guest can be checked out.");
      await tx.booking.update({ where: { id }, data: { status: "CHECKED_OUT", checkedOutAt: new Date() } });
      await dropUnsentMessages(tx, id);
      await tx.auditLog.create({ data: { actorId: user.id, action: "BOOKING_CHECKED_OUT", entity: "Booking", entityId: id, details: bookingSnapshot(booking) } });
    });
  } catch (error) {
    fail(`/dashboard/bookings/${id}`, error);
  }
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${id}?notice=checked-out`);
}

export async function noShowBookingAction(id: string) {
  const user = await requireFullAccess();
  try {
    await runTx(async (tx) => {
      await lock(tx, `booking:${id}`);
      const booking = await tx.booking.findUnique({ where: { id } });
      if (!booking) throw new UserError("Booking not found.");
      if (booking.isMaintenance || booking.status !== "CONFIRMED")
        throw new UserError("Only a confirmed booking can be marked a no-show.");
      validateStatusDates("NO_SHOW", toDateOnly(booking.checkIn), toDateOnly(booking.checkOut));
      await tx.booking.update({ where: { id }, data: { status: "NO_SHOW" } });
      await dropUnsentMessages(tx, id);
      await tx.auditLog.create({ data: { actorId: user.id, action: "BOOKING_NO_SHOW", entity: "Booking", entityId: id, details: bookingSnapshot(booking) } });
    });
  } catch (error) {
    fail(`/dashboard/bookings/${id}`, error);
  }
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${id}?notice=no-show`);
}

export async function deleteBookingAction(id: string, form: FormData) {
  const user = await requireFullAccess();
  try {
    requireConfirm(form);
    await runTx(async (tx) => {
      await lock(tx, `booking:${id}`);
      const booking = await tx.booking.findUnique({ where: { id } });
      if (!booking) throw new UserError("Booking not found.");
      if (await tx.ledgerEntry.count({ where: { bookingId: id } }))
        throw new UserError("This booking has payments in the ledger, so it cannot be deleted. Cancel it instead, and record any refund in the ledger.");
      await tx.auditLog.create({ data: { actorId: user.id, action: "BOOKING_DELETED", entity: "Booking", entityId: id, details: bookingSnapshot(booking) } });
      await tx.booking.delete({ where: { id } });
    });
  } catch (error) {
    fail(`/dashboard/bookings/${id}`, error);
  }
  revalidatePath("/", "layout");
  redirect("/dashboard/bookings?notice=deleted");
}

/** A later payment (or, with type=EXPENSE, a refund) against a booking:
 *  one linked entry in that resort's book. "Paid" is computed from these. */
export async function recordPaymentAction(id: string, _prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireFullAccess();
  const key = idempotencyKey(form);
  try {
    if (key && (await prisma.ledgerEntry.findUnique({ where: { idempotencyKey: key } }))) {
      // Resubmitted form: the payment is already in the book.
    } else {
      const amountPaise = requiredPaise(form, "amount");
      const method = methodField(form);
      const date = text(form, "date", 10) || todayInIndia();
      if (!isDateOnly(date)) throw new UserError("Choose a valid date.");
      const refund = text(form, "type", 20) === "EXPENSE";
      await runTx(async (tx) => {
        await lock(tx, `booking:${id}`);
        const booking = await tx.booking.findUnique({ where: { id } });
        if (!booking) throw new UserError("Booking not found.");
        if (booking.isMaintenance) throw new UserError("A maintenance block has no payments.");
        if (!refund && booking.status === "CANCELLED")
          throw new UserError("Cannot record a payment on a cancelled booking.");
        const entry = await tx.ledgerEntry.create({
          data: {
            date: parseDateOnly(date), type: refund ? "EXPENSE" : "INCOME",
            locationId: booking.locationId,
            category: refund ? "Booking refund" : "Booking payment",
            description: `${refund ? "Refund" : "Payment"} for ${booking.reference} — ${booking.guestName}`,
            amountPaise, method, counterparty: booking.guestName,
            reference: text(form, "reference", 160) || null,
            bookingId: booking.id, bookingReference: booking.reference,
            idempotencyKey: key, createdById: user.id,
          },
        });
        await refreshUnsentMessages(tx, id);
        await tx.auditLog.create({
          data: { actorId: user.id, action: refund ? "BOOKING_REFUND_RECORDED" : "BOOKING_PAYMENT_RECORDED",
                  entity: "Booking", entityId: id,
                  details: { ledgerEntryId: entry.id, amountPaise: amountPaise.toString(), method, date, reference: entry.reference } },
        });
      });
    }
  } catch (error) {
    if (!(key && prismaCode(error) === "P2002" &&
          (await prisma.ledgerEntry.findUnique({ where: { idempotencyKey: key } }))))
      return errorState(form, error);
  }
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${id}?notice=payment-recorded`);
}

/** Block rooms for repairs. Holds inventory exactly like a confirmed
 *  booking; never messaged, never billed, no guest. */
export async function createMaintenanceBlockAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireFullAccess();
  const key = idempotencyKey(form);
  let bookingId = "";
  try {
    if (key) bookingId = (await prisma.booking.findUnique({ where: { idempotencyKey: key } }))?.id ?? "";
    if (!bookingId) {
      const roomTypeId = text(form, "roomTypeId", 80);
      const checkIn = text(form, "checkIn", 10);
      const checkOut = text(form, "checkOut", 10);
      if (!roomTypeId) throw new UserError("Choose a location and room type.");
      validateStay(checkIn, checkOut, 365);
      const rooms = integer(form, "rooms", 1, 50, "rooms");
      bookingId = await runTx(async (tx) => {
        const roomType = await assertAvailable(tx, { roomTypeId, checkIn, checkOut, rooms, status: "CONFIRMED" });
        const block = await tx.booking.create({
          data: {
            reference: newReference(checkIn, true), guestName: "Maintenance", guestPhone: "",
            locationId: roomType.locationId, roomTypeId: roomType.id, rooms, guests: 1,
            checkIn: parseDateOnly(checkIn), checkOut: parseDateOnly(checkOut),
            status: "CONFIRMED", isMaintenance: true,
            notes: text(form, "notes", 1000) || null, idempotencyKey: key, createdById: user.id,
          },
        });
        await tx.auditLog.create({ data: { actorId: user.id, action: "MAINTENANCE_BLOCK_CREATED", entity: "Booking", entityId: block.id, details: bookingSnapshot(block) } });
        return block.id;
      });
    }
  } catch (error) {
    const existing = key && prismaCode(error) === "P2002"
      ? await prisma.booking.findUnique({ where: { idempotencyKey: key } }) : null;
    if (existing) bookingId = existing.id;
    else return errorState(form, error);
  }
  revalidatePath("/", "layout");
  redirect(`/dashboard/bookings/${bookingId}?notice=maintenance-added`);
}

export async function retryMessageAction(id: string) {
  await requireFullAccess();
  const back = await returnPath("/dashboard/reminders");
  let outcome = "skipped";
  try {
    const row = await prisma.reminder.findUnique({ where: { id } });
    if (!row) throw new UserError("That message no longer exists.");
    if (row.status === "SENT") throw new UserError("That message was already sent.");
    await prisma.reminder.update({ where: { id }, data: { attempts: 0, nextAttemptAt: null, status: "PENDING", error: null } });
    outcome = await attemptSendMessage(id, { force: true });
  } catch (error) {
    fail(back, error);
  }
  revalidatePath("/", "layout");
  if (outcome === "sent") redirect(withQuery(back, "notice", "message-sent"));
  redirect(withQuery(back, "error",
    outcome === "disabled" ? "WhatsApp is not set up yet, so nothing was sent. Use the WhatsApp button to send it manually."
    : outcome === "failed" ? "WhatsApp could not send it. The message list shows the provider's reason."
    : "That message no longer applies to the booking."));
}

// ------------------------------------------------------------ users/settings

export async function createUserAction(form: FormData) {
  const actor = await requireFullAccess();
  try {
    const username = text(form, "username", 80).toLowerCase();
    const password = String(form.get("password") ?? "");
    const role = text(form, "role", 20) as Role;
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new UserError("Username must be 3–40 letters, numbers, dots, dashes or underscores.");
    validatePassword(password);
    if (!ROLES.includes(role)) throw new UserError("Choose a valid role.");
    if (await prisma.user.findUnique({ where: { username } })) throw new UserError("That username already exists.");
    const passwordHash = await hashPassword(password);
    await runTx(async (tx) => {
      const user = await tx.user.create({
        // An admin chose this password, so its owner must replace it at sign-in.
        data: { username, role, passwordHash, mustChangePassword: true },
      });
      await tx.auditLog.create({ data: { actorId: actor.id, action: "USER_CREATED", entity: "User", entityId: user.id, details: { username, role } } });
    });
  } catch (error) {
    fail("/dashboard/users", error);
  }
  revalidatePath("/dashboard/users");
  redirect("/dashboard/users?notice=user-added");
}

export async function updateUserAction(id: string, form: FormData) {
  const actor = await requireFullAccess();
  try {
    const role = text(form, "role", 20) as Role;
    const isActive = form.get("isActive") === "on";
    const password = String(form.get("password") ?? "");
    if (!ROLES.includes(role)) throw new UserError("Choose a valid role.");
    if (password) validatePassword(password);
    if (id === actor.id && !isActive) throw new UserError("You cannot deactivate your own account.");
    if (id === actor.id && !hasFullAccess(role)) throw new UserError("You cannot remove your own full access.");
    const passwordHash = password ? await hashPassword(password) : null;
    await runTx(async (tx) => {
      // Serialise user administration so two admins cannot each remove
      // "the other" last Owner at the same moment.
      await lock(tx, "users:last-owner");
      const target = await tx.user.findUnique({ where: { id } });
      if (!target) throw new UserError("User not found.");
      if (target.role === "OWNER" && target.isActive && (role !== "OWNER" || !isActive)) {
        const owners = await tx.user.count({ where: { role: "OWNER", isActive: true } });
        if (owners <= 1) throw new UserError("Keep at least one active Owner account.");
      }
      await tx.user.update({
        where: { id },
        data: {
          role, isActive,
          ...(passwordHash ? { passwordHash, mustChangePassword: true } : {}),
        },
      });
      if (!isActive || password) await tx.session.deleteMany({ where: { userId: id } });
      await tx.auditLog.create({
        data: { actorId: actor.id, action: "USER_UPDATED", entity: "User", entityId: id,
                details: { username: target.username, before: { role: target.role, isActive: target.isActive },
                           after: { role, isActive }, passwordReset: Boolean(password) } },
      });
    });
  } catch (error) {
    fail("/dashboard/users", error);
  }
  revalidatePath("/dashboard/users");
  redirect("/dashboard/users?notice=saved");
}

export async function updateSettingsAction(form: FormData) {
  const actor = await requireFullAccess();
  try {
    const roomTypeIds = (await prisma.roomType.findMany({ select: { id: true } })).map((r) => r.id).sort();
    await runTx(async (tx) => {
      // Same locks, same order, as booking writes — then everything is
      // re-read, so a reduction can never race a booking being taken.
      for (const roomTypeId of roomTypeIds) await lock(tx, `roomtype:${roomTypeId}`);
      const locations = await tx.location.findMany({ include: { roomTypes: true } });
      const today = todayInIndia();
      const changes: Record<string, { before: number; after: number }> = {};
      for (const location of locations) {
        for (const room of location.roomTypes) {
          const totalRooms = integer(form, `rooms:${room.id}`, 0, 500, "room count");
          if (totalRooms < room.totalRooms) {
            const future = await tx.booking.findMany({
              where: { roomTypeId: room.id, checkOut: { gt: parseDateOnly(today) },
                       status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] } },
            });
            const perNight = new Map<string, number>();
            for (const b of future)
              for (const night of nightsBetween(toDateOnly(b.checkIn) < today ? today : toDateOnly(b.checkIn), toDateOnly(b.checkOut)))
                perNight.set(night, (perNight.get(night) ?? 0) + b.rooms);
            const busiest = [...perNight.entries()].sort((a, b) => b[1] - a[1])[0];
            if (busiest && totalRooms < busiest[1])
              throw new UserError(
                `${location.name} ${room.name} already has ${busiest[1]} rooms booked on ${busiest[0]}, so the total cannot go below ${busiest[1]}. Move or cancel bookings first.`,
              );
          }
          if (totalRooms !== room.totalRooms) changes[room.id] = { before: room.totalRooms, after: totalRooms };
          const hasRate = form.has(`rate:${room.id}`);
          const ratePaise = hasRate ? optionalPaise(form, `rate:${room.id}`) : undefined;
          await tx.roomType.update({
            where: { id: room.id },
            data: {
              totalRooms,
              ...(hasRate ? { nightlyRate: ratePaise === null || ratePaise === undefined ? null : paiseToInput(ratePaise) } : {}),
              ...(form.has(`roomDescription:${room.id}`) ? { description: text(form, `roomDescription:${room.id}`, 800) || null } : {}),
            },
          });
        }
        await tx.location.update({
          where: { id: location.id },
          data: {
            address: text(form, `address:${location.id}`, 300) || location.address,
            phones: text(form, `phones:${location.id}`, 120) || location.phones,
            checkInTime: text(form, `checkInTime:${location.id}`, 80) || null,
            ...(form.has(`description:${location.id}`) ? { description: text(form, `description:${location.id}`, 1200) || null } : {}),
            ...(form.has(`policy:${location.id}`) ? { policyNote: text(form, `policy:${location.id}`, 2000) || null } : {}),
            ...(form.has(`upi:${location.id}`) ? { upiId: text(form, `upi:${location.id}`, 120) || null } : {}),
            ...(form.has(`paymentNote:${location.id}`) ? { paymentNote: text(form, `paymentNote:${location.id}`, 600) || null } : {}),
          },
        });
      }
      await tx.auditLog.create({ data: { actorId: actor.id, action: "SETTINGS_UPDATED", entity: "Settings", entityId: "resorts", details: { roomCountChanges: changes } } });
    });
  } catch (error) {
    fail("/dashboard/settings", error);
  }
  revalidatePath("/", "layout");
  redirect("/dashboard/settings?notice=saved");
}

// ------------------------------------------------------------------- ledger

function parseLedger(form: FormData) {
  const date = text(form, "date", 10);
  const type = text(form, "type", 20) as LedgerType;
  const description = text(form, "description", 300);
  const category = (text(form, "customCategory", 80) || text(form, "category", 80)).trim();
  if (!isDateOnly(date)) throw new UserError("Choose a valid date.");
  if (!LEDGER_TYPES.includes(type)) throw new UserError("Choose money in or money out.");
  if (description.length < 2) throw new UserError("Write what this payment was for.");
  if (!category) throw new UserError("Choose or write a category.");
  // Known categories belong to one side of the book; a category staff write
  // themselves may be used on either.
  if (type === "INCOME" && (EXPENSE_CATEGORIES as readonly string[]).includes(category))
    throw new UserError(`“${category}” is a money-out category. Choose a money-in category.`);
  if (type === "EXPENSE" && (INCOME_CATEGORIES as readonly string[]).includes(category))
    throw new UserError(`“${category}” is a money-in category. Choose a money-out category.`);
  const locationId = text(form, "locationId", 80);
  if (!locationId) throw new UserError("Choose the Lambasingi or Araku Valley ledger book.");
  return {
    date: parseDateOnly(date), type, method: methodField(form), description, category,
    amountPaise: requiredPaise(form, "amount"), locationId,
    bookingId: text(form, "bookingId", 80) || null,
    counterparty: text(form, "counterparty", 160) || null,
    reference: text(form, "reference", 160) || null,
    notes: text(form, "notes", 1000) || null,
  };
}

/** Resort and linked booking checked inside the write transaction, under the
 *  booking's lock, so a booking cannot move resort between check and write. */
async function checkLedgerLinks(
  tx: Prisma.TransactionClient,
  input: ReturnType<typeof parseLedger>,
): Promise<string | null> {
  if (input.bookingId) await lock(tx, `booking:${input.bookingId}`);
  if (!(await tx.location.findUnique({ where: { id: input.locationId } })))
    throw new UserError("Choose a valid resort ledger book.");
  if (!input.bookingId) return null;
  const booking = await tx.booking.findUnique({ where: { id: input.bookingId } });
  if (!booking) throw new UserError("Linked booking not found.");
  if (booking.isMaintenance) throw new UserError("A maintenance block has no payments. Enter the cost without a booking link.");
  if (booking.locationId !== input.locationId) throw new UserError("That booking belongs to the other resort book.");
  return booking.reference;
}

function ledgerSnapshot(e: {
  date: Date; type: string; locationId: string; category: string; description: string;
  amountPaise: bigint; method: string; counterparty: string | null; reference: string | null;
  bookingId: string | null; bookingReference?: string | null;
}) {
  return { ...e, date: toDateOnly(e.date), amountPaise: e.amountPaise.toString() };
}

export async function createLedgerAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireFullAccess();
  const key = idempotencyKey(form);
  let locationId = "";
  try {
    const already = key ? await prisma.ledgerEntry.findUnique({ where: { idempotencyKey: key } }) : null;
    if (already) {
      locationId = already.locationId;
    } else {
      const input = parseLedger(form);
      locationId = input.locationId;
      await runTx(async (tx) => {
        const bookingReference = await checkLedgerLinks(tx, input);
        const created = await tx.ledgerEntry.create({
          data: { ...input, bookingReference, idempotencyKey: key, createdById: user.id },
        });
        if (input.bookingId) await refreshUnsentMessages(tx, input.bookingId);
        await tx.auditLog.create({ data: { actorId: user.id, action: "LEDGER_CREATED", entity: "LedgerEntry", entityId: created.id, details: ledgerSnapshot(created) } });
      });
    }
  } catch (error) {
    const already = key && prismaCode(error) === "P2002"
      ? await prisma.ledgerEntry.findUnique({ where: { idempotencyKey: key } }) : null;
    if (already) locationId = already.locationId;
    else return errorState(form, error);
  }
  revalidatePath("/", "layout");
  redirect(`/dashboard/ledger/book/${encodeURIComponent(locationId)}?notice=ledger-added`);
}

export async function updateLedgerAction(id: string, _prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireFullAccess();
  let locationId = "";
  try {
    const input = parseLedger(form);
    locationId = input.locationId;
    const expectedUpdatedAt = text(form, "updatedAt", 60);
    await runTx(async (tx) => {
      await lock(tx, `ledger:${id}`);
      const existing = await tx.ledgerEntry.findUnique({ where: { id } });
      if (!existing) throw new UserError("Ledger entry not found.");
      if (expectedUpdatedAt && existing.updatedAt.toISOString() !== expectedUpdatedAt)
        throw new UserError("Someone else changed this entry while you were editing. Reload the page to see the latest details.");
      if (existing.locationId !== input.locationId)
        throw new UserError("An entry stays in its original resort book. Delete and recreate it in the other book if it was entered in the wrong place.");
      const bookingIdsToLock = [...new Set([existing.bookingId, input.bookingId].filter((b): b is string => Boolean(b)))].sort();
      for (const bId of bookingIdsToLock) await lock(tx, `booking:${bId}`);
      if (!(await tx.location.findUnique({ where: { id: input.locationId } })))
        throw new UserError("Choose a valid resort ledger book.");
      let bookingReference: string | null = null;
      if (input.bookingId) {
        const booking = await tx.booking.findUnique({ where: { id: input.bookingId } });
        if (!booking) throw new UserError("Linked booking not found.");
        if (booking.isMaintenance) throw new UserError("A maintenance block has no payments. Enter the cost without a booking link.");
        if (booking.locationId !== input.locationId) throw new UserError("That booking belongs to the other resort book.");
        bookingReference = booking.reference;
      }
      const updated = await tx.ledgerEntry.update({ where: { id }, data: { ...input, bookingReference } });
      for (const bId of bookingIdsToLock) await refreshUnsentMessages(tx, bId);
      await tx.auditLog.create({
        data: { actorId: user.id, action: "LEDGER_UPDATED", entity: "LedgerEntry", entityId: id,
                details: { before: ledgerSnapshot(existing), after: ledgerSnapshot(updated) } },
      });
    });
  } catch (error) {
    return errorState(form, error);
  }
  revalidatePath("/", "layout");
  redirect(`/dashboard/ledger/book/${encodeURIComponent(locationId)}?notice=saved`);
}

export async function deleteLedgerAction(id: string, form: FormData) {
  const user = await requireFullAccess();
  let locationId = "";
  try {
    requireConfirm(form);
    locationId = await runTx(async (tx) => {
      await lock(tx, `ledger:${id}`);
      const entry = await tx.ledgerEntry.findUnique({ where: { id } });
      if (!entry) throw new UserError("Ledger entry not found.");
      if (entry.bookingId) await lock(tx, `booking:${entry.bookingId}`);
      await tx.auditLog.create({ data: { actorId: user.id, action: "LEDGER_DELETED", entity: "LedgerEntry", entityId: id, details: ledgerSnapshot(entry) } });
      await tx.ledgerEntry.delete({ where: { id } });
      if (entry.bookingId) await refreshUnsentMessages(tx, entry.bookingId);
      return entry.locationId;
    });
  } catch (error) {
    fail(`/dashboard/ledger/${id}`, error);
  }
  revalidatePath("/", "layout");
  redirect(`/dashboard/ledger/book/${encodeURIComponent(locationId)}?notice=ledger-deleted`);
}
