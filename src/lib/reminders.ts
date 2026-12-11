import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { addDays, formatDate, parseDateOnly, toDateOnly, todayInIndia } from "./dates";
import { formatPaise, paidPaiseForBooking, totalToPaise } from "./ledger";
import { normalizePhoneE164 } from "./phone";

/**
 * Guest WhatsApp outbox — the only messaging channel (no SMS anywhere).
 * Every intended message is a Reminder row with a unique dedupeKey, written
 * in the same transaction as the booking change that caused it:
 *   BOOKING_CONFIRMATION  "<id>:BOOKING_CONFIRMATION"
 *   CHECK_IN_24H          "<id>:CHECK_IN_24H:<check-in date>" 09:00 IST the day before
 *   BOOKING_UPDATED       "<id>:BOOKING_UPDATED:<updatedAt>"
 *   BOOKING_CANCELLED     "<id>:BOOKING_CANCELLED"
 * Tentative bookings are never messaged. Rows are PENDING, SENT, FAILED
 * (retried with backoff, 5 attempts) or DISABLED — waiting for WhatsApp
 * setup, with a wa.me manual fallback. Nothing is marked sent without a
 * real WhatsApp Cloud API response.
 */

export type MessageKind =
  | "BOOKING_CONFIRMATION" | "CHECK_IN_24H" | "BOOKING_UPDATED" | "BOOKING_CANCELLED";

export function messageKindLabel(kind: string): string {
  switch (kind) {
    case "BOOKING_CONFIRMATION": return "Booking confirmation";
    case "CHECK_IN_24H": return "24-hour reminder";
    case "BOOKING_UPDATED": return "Booking updated";
    case "BOOKING_CANCELLED": return "Booking cancelled";
    default: return kind.toLowerCase().replaceAll("_", " ");
  }
}

type DbClient = Prisma.TransactionClient;
const bookingInclude = {
  location: true,
  roomType: true,
  ledgerEntries: { select: { type: true, amountPaise: true } },
} as const;
type BookingForMessage = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

function whatsappToken() {
  return process.env.WHATSAPP_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN || "";
}

/** Approved Meta template for a kind. An updated booking reuses the
 *  confirmation template (same facts, freshly stated) — see README. */
function templateFor(kind: string): string {
  switch (kind) {
    case "BOOKING_CONFIRMATION":
    case "BOOKING_UPDATED": return process.env.WHATSAPP_TEMPLATE_CONFIRMATION || "";
    case "CHECK_IN_24H": return process.env.WHATSAPP_TEMPLATE_REMINDER || "";
    case "BOOKING_CANCELLED": return process.env.WHATSAPP_TEMPLATE_CANCELLED || "";
    default: return "";
  }
}

export function whatsappConfigured(): boolean {
  return Boolean(
    whatsappToken() && process.env.WHATSAPP_PHONE_NUMBER_ID &&
    (process.env.WHATSAPP_TEMPLATE_CONFIRMATION ||
      process.env.WHATSAPP_TEMPLATE_REMINDER ||
      process.env.WHATSAPP_TEMPLATE_CANCELLED),
  );
}

function setupProblem(kind: string): string | null {
  if (!whatsappToken() || !process.env.WHATSAPP_PHONE_NUMBER_ID)
    return "WhatsApp is not set up yet (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID); nothing was sent. Use the WhatsApp button to send it manually.";
  if (!templateFor(kind))
    return `No approved WhatsApp template is configured for ${messageKindLabel(kind).toLowerCase()}; nothing was sent. Use the WhatsApp button to send it manually.`;
  return null;
}

function paymentSummary(booking: BookingForMessage, kind: string): string | null {
  const total = totalToPaise(booking.totalAmount);
  const paid = paidPaiseForBooking(booking.ledgerEntries);
  if (kind === "BOOKING_CANCELLED")
    return paid > 0n
      ? `Advance recorded: ${formatPaise(paid)}. Please contact the resort about the refund.`
      : null;
  if (total === null) return paid > 0n ? `Advance paid: ${formatPaise(paid)}` : null;
  const balance = total - paid;
  return [
    `Total: ${formatPaise(total)}`,
    `Advance paid: ${formatPaise(paid)}`,
    balance > 0n ? `Balance to pay: ${formatPaise(balance)}` : "Fully paid",
  ].join(" · ");
}

export function buildGuestMessage(kind: string, booking: BookingForMessage): string {
  const title =
    kind === "BOOKING_CONFIRMATION" ? "Ram Raj Resorts — booking confirmed"
    : kind === "CHECK_IN_24H" ? "Ram Raj Resorts — we look forward to seeing you"
    : kind === "BOOKING_UPDATED" ? "Ram Raj Resorts — booking updated"
    : "Ram Raj Resorts — booking cancelled";
  const checkIn = `${formatDate(booking.checkIn)}${booking.location.checkInTime ? ` (check-in ${booking.location.checkInTime})` : ""}`;
  const payment = paymentSummary(booking, kind);
  return [
    title,
    `Hello ${booking.guestName},`,
    `Booking reference: ${booking.reference}`,
    `Resort: ${booking.location.name}, ${booking.location.address}`,
    `Check-in: ${checkIn}`,
    `Check-out: ${formatDate(booking.checkOut)}`,
    `${booking.rooms} × ${booking.roomType.name} · ${booking.guests} guest${booking.guests === 1 ? "" : "s"}`,
    ...(payment ? [payment] : []),
    `Resort phone: ${booking.location.phones}`,
  ].join("\n");
}

/** Template body parameters, same order for every template (see README):
 *  1 guest 2 resort+address 3 check-in (+time) 4 check-out 5 rooms/guests
 *  6 reference 7 payment summary 8 resort phone. Meta rejects newlines and
 *  empty parameters, so each is one non-empty line. */
function templateParameters(kind: string, booking: BookingForMessage): string[] {
  const line = (value: string) => value.replace(/\s+/g, " ").trim() || "—";
  return [
    booking.guestName,
    `${booking.location.name}, ${booking.location.address}`,
    `${formatDate(booking.checkIn)}${booking.location.checkInTime ? ` (check-in ${booking.location.checkInTime})` : ""}`,
    formatDate(booking.checkOut),
    `${booking.rooms} x ${booking.roomType.name}, ${booking.guests} guest${booking.guests === 1 ? "" : "s"}`,
    booking.reference,
    paymentSummary(booking, kind) ?? "Payment as agreed with the resort",
    booking.location.phones,
  ].map(line);
}

/** Should this message exist at all, right now? Past stays, tentative
 *  bookings, maintenance blocks and unreachable numbers are never messaged. */
export function guestMessageApplicable(kind: string, booking: BookingForMessage, today: string): boolean {
  if (booking.isMaintenance || !normalizePhoneE164(booking.guestPhone)) return false;
  if (toDateOnly(booking.checkIn) < today) return false;
  return kind === "BOOKING_CANCELLED" ? booking.status === "CANCELLED" : booking.status === "CONFIRMED";
}

/** 09:00 Asia/Kolkata on the day before check-in (03:30 UTC). */
export function reminderTime(checkIn: string): Date {
  return new Date(`${addDays(checkIn, -1)}T03:30:00.000Z`);
}

export function dedupeKeyFor(kind: MessageKind, booking: { id: string; checkIn: Date; updatedAt: Date }): string {
  if (kind === "CHECK_IN_24H") return `${booking.id}:CHECK_IN_24H:${toDateOnly(booking.checkIn)}`;
  if (kind === "BOOKING_UPDATED") return `${booking.id}:BOOKING_UPDATED:${booking.updatedAt.toISOString()}`;
  return `${booking.id}:${kind}`;
}

/**
 * Queue one message if it applies and does not already exist; refresh the
 * text of an unsent row. Safe inside a booking transaction (pass the tx) and
 * safe to re-run: dedupeKey + skipDuplicates make duplicates impossible.
 * Returns the outbox row id, or null when the message does not apply.
 */
export async function queueGuestMessage(
  client: DbClient,
  bookingId: string,
  kind: MessageKind,
  options: { now?: Date; ignoreLegacy?: boolean } = {},
): Promise<string | null> {
  const now = options.now ?? new Date();
  const booking = await client.booking.findUnique({ where: { id: bookingId }, include: bookingInclude });
  if (!booking || !guestMessageApplicable(kind, booking, todayInIndia(now))) return null;
  const dedupeKey = dedupeKeyFor(kind, booking);
  const recipient = normalizePhoneE164(booking.guestPhone) ?? booking.guestPhone;
  const message = buildGuestMessage(kind, booking);
  const scheduledFor = kind === "CHECK_IN_24H" ? reminderTime(toDateOnly(booking.checkIn)) : now;
  const problem = setupProblem(kind);

  let existing = await client.reminder.findUnique({ where: { dedupeKey } });
  if (!existing && kind === "CHECK_IN_24H" && !options.ignoreLegacy) {
    // Pre-outbox rows were backfilled as "<id>:CHECK_IN_24H"; treat one as
    // this booking's reminder instead of sending a second.
    existing = await client.reminder.findUnique({ where: { dedupeKey: `${bookingId}:CHECK_IN_24H` } });
  }
  if (existing) {
    if (existing.status !== "SENT")
      await client.reminder.update({ where: { id: existing.id }, data: { recipient, message, scheduledFor } });
    return existing.id;
  }
  await client.reminder.createMany({
    data: [{ bookingId, kind, dedupeKey, scheduledFor, recipient, message,
             status: problem ? "DISABLED" : "PENDING", error: problem }],
    skipDuplicates: true,
  });
  const created = await client.reminder.findUnique({ where: { dedupeKey } });
  return created?.id ?? null;
}

async function sendWhatsAppTemplate(kind: string, e164: string, parameters: string[]) {
  const version = process.env.WHATSAPP_API_VERSION || "v22.0";
  const response = await fetch(
    `https://graph.facebook.com/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${whatsappToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: e164.replace(/^\+/, ""),
        type: "template",
        template: {
          name: templateFor(kind),
          language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en" },
          components: [{ type: "body", parameters: parameters.map((text) => ({ type: "text", text })) }],
        },
      }),
    },
  );
  const body = (await response.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>; error?: { message?: string };
  };
  if (!response.ok) throw new Error(body.error?.message || `WhatsApp returned ${response.status}.`);
  return body.messages?.[0]?.id ?? null;
}

export type SendOutcome = "sent" | "failed" | "disabled" | "skipped";

/**
 * Attempt one outbox row now. Re-checks the booking first (a cancelled or
 * past booking's stale row is dropped, never sent) and rebuilds the text
 * from current facts. Without credentials/template it stays DISABLED.
 */
export async function attemptSendMessage(
  id: string,
  options: { now?: Date; force?: boolean } = {},
): Promise<SendOutcome> {
  const now = options.now ?? new Date();
  const row = await prisma.reminder.findUnique({
    where: { id }, include: { booking: { include: bookingInclude } },
  });
  if (!row || row.status === "SENT") return "skipped";
  if (!guestMessageApplicable(row.kind, row.booking, todayInIndia(now))) {
    await prisma.reminder.deleteMany({ where: { id, status: { in: ["PENDING", "DISABLED", "FAILED"] } } });
    return "skipped";
  }
  if (!options.force && row.scheduledFor > now) return "skipped";

  const recipient = normalizePhoneE164(row.booking.guestPhone) ?? row.booking.guestPhone;
  const message = buildGuestMessage(row.kind, row.booking);
  const problem = setupProblem(row.kind);
  if (problem) {
    await prisma.reminder.update({ where: { id }, data: { recipient, message, status: "DISABLED", error: problem } });
    return "disabled";
  }
  try {
    const providerId = await sendWhatsAppTemplate(row.kind, recipient, templateParameters(row.kind, row.booking));
    await prisma.reminder.update({
      where: { id },
      data: { recipient, message, status: "SENT", providerId, sentAt: now, error: null, nextAttemptAt: null },
    });
    return "sent";
  } catch (error) {
    const attempts = row.attempts + 1;
    // 15m, 30m, 1h, 2h, then stop at 5 attempts for a human to look at.
    const backoffMs = Math.min(15 * 60_000 * 2 ** (attempts - 1), 12 * 60 * 60_000);
    await prisma.reminder.update({
      where: { id },
      data: {
        recipient, message, status: "FAILED", attempts,
        nextAttemptAt: attempts < 5 ? new Date(now.getTime() + backoffMs) : null,
        error: (error instanceof Error ? error.message : "Send failed.").slice(0, 500),
      },
    });
    return "failed";
  }
}

/**
 * Refresh recipient and text on any unsent outbox rows for a booking (for
 * example after a payment is recorded or guest details are corrected).
 */
export async function refreshUnsentMessages(
  client: DbClient,
  bookingId: string,
  now = new Date(),
): Promise<void> {
  const unsent = await client.reminder.findMany({
    where: { bookingId, status: { in: ["PENDING", "DISABLED", "FAILED"] } },
  });
  if (!unsent.length) return;
  const booking = await client.booking.findUnique({ where: { id: bookingId }, include: bookingInclude });
  if (!booking) return;
  const today = todayInIndia(now);
  const recipient = normalizePhoneE164(booking.guestPhone) ?? booking.guestPhone;
  for (const row of unsent) {
    if (!guestMessageApplicable(row.kind, booking, today)) {
      await client.reminder.deleteMany({ where: { id: row.id, status: { in: ["PENDING", "DISABLED", "FAILED"] } } });
      continue;
    }
    await client.reminder.update({
      where: { id: row.id },
      data: { recipient, message: buildGuestMessage(row.kind, booking) },
    });
  }
}

/**
 * Prepare the outbox: every upcoming confirmed booking gets its confirmation
 * and 24-hour reminder rows (catching up anything a missed run or an older
 * database never queued), and stale unsent rows are dropped. Idempotent.
 */
export async function ensureGuestMessages(now = new Date()): Promise<void> {
  const today = todayInIndia(now);
  const bookings = await prisma.booking.findMany({
    where: { status: "CONFIRMED", isMaintenance: false, checkIn: { gte: parseDateOnly(today) } },
    select: { id: true },
  });
  for (const booking of bookings) {
    await queueGuestMessage(prisma, booking.id, "BOOKING_CONFIRMATION", { now });
    await queueGuestMessage(prisma, booking.id, "CHECK_IN_24H", { now });
  }
  const unsent = await prisma.reminder.findMany({
    where: { status: { in: ["PENDING", "DISABLED", "FAILED"] } },
    include: { booking: { include: bookingInclude } },
  });
  for (const row of unsent) {
    if (!guestMessageApplicable(row.kind, row.booking, today))
      await prisma.reminder.deleteMany({ where: { id: row.id, status: { in: ["PENDING", "DISABLED", "FAILED"] } } });
  }
}

/** Is an outbox row due for an attempt now? Scheduled time reached, and a
 *  FAILED row only once its backoff has elapsed and under 5 attempts. */
export function isMessageDue(
  row: { status: string; scheduledFor: Date; attempts: number; nextAttemptAt: Date | null },
  now: Date,
): boolean {
  if (!["PENDING", "DISABLED", "FAILED"].includes(row.status) || row.scheduledFor > now) return false;
  if (row.status === "FAILED" && (row.attempts >= 5 || (row.nextAttemptAt !== null && row.nextAttemptAt > now)))
    return false;
  return true;
}

/**
 * Cron/manual job: prepare rows, then send everything due — confirmations,
 * updates, cancellations, 24-hour reminders (including catch-up on the
 * check-in day itself if a run was missed), DISABLED rows once WhatsApp is
 * set up, and FAILED rows whose backoff has elapsed (under 5 attempts).
 */
export async function runReminderJob(now = new Date()) {
  await ensureGuestMessages(now);
  const due = await prisma.reminder.findMany({
    where: {
      scheduledFor: { lte: now },
      OR: [
        { status: { in: ["PENDING", "DISABLED"] } },
        { status: "FAILED", attempts: { lt: 5 }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      ],
    },
    orderBy: { scheduledFor: "asc" },
    take: 200,
  });
  const result = { sent: 0, failed: 0, disabled: 0, skipped: 0 };
  for (const row of due) {
    if (!isMessageDue(row, now)) {
      result.skipped++;
      continue;
    }
    result[await attemptSendMessage(row.id, { now })]++;
  }
  return {
    date: todayInIndia(now),
    targetDate: addDays(todayInIndia(now), 1),
    due: due.length,
    ...result,
    providerConfigured: whatsappConfigured(),
  };
}
