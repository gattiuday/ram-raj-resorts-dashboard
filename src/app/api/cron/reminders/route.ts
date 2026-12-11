import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { runReminderJob } from "@/lib/reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorised(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function GET(request: Request) {
  if (!authorised(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    // Prepares and sends every due guest WhatsApp message: confirmations,
    // updates, cancellations, 24-hour reminders (with catch-up) and retries.
    return NextResponse.json(await runReminderJob());
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Reminder job failed" }, { status: 500 });
  }
}
