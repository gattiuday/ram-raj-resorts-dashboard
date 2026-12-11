"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { createBookingAction, updateBookingAction } from "@/lib/actions";
import type { FormState } from "@/lib/form-state";
import { availabilityForStay, type InventoryBooking } from "@/lib/availability";
import { addDays, formatDate, isDateOnly, nightsBetween } from "@/lib/dates";
import { LEDGER_METHODS, formatPaise, parseAmountToPaise } from "@/lib/ledger";
import { SubmitButton } from "./Client";
import { STATUS_OPTIONS } from "./shared";

export type FormLocation = { id: string; name: string; roomTypes: Array<{ id: string; name: string; totalRooms: number }> };
const SOURCES = ["Walk-in", "Phone", "WhatsApp", "MakeMyTrip", "Goibibo", "Other"];

export function BookingForm({ locations, inventory, initial, bookingId, updatedAt, full }: {
  locations: FormLocation[];
  inventory: InventoryBooking[];
  initial: Record<string, string>;
  bookingId?: string;
  updatedAt?: string;
  full: boolean;
}) {
  const action = bookingId ? updateBookingAction.bind(null, bookingId) : createBookingAction;
  const [state, formAction] = useActionState<FormState, FormData>(action, {});
  const [v, setV] = useState<Record<string, string>>(initial);
  const [idem, setIdem] = useState("");
  useEffect(() => { setIdem(crypto.randomUUID()); }, []);
  // A rejected save comes back with everything that was typed.
  useEffect(() => { if (state.values) setV((cur) => ({ ...cur, ...state.values })); }, [state]);

  const set = (k: string, value: string) =>
    setV((cur) => {
      const next = { ...cur, [k]: value };
      if (k === "checkIn" && isDateOnly(value) && (!cur.checkOut || cur.checkOut <= value)) next.checkOut = addDays(value, 1);
      return next;
    });

  const room = useMemo(
    () => locations.flatMap((l) => l.roomTypes.map((r) => ({ ...r, locationName: l.name }))).find((r) => r.id === v.roomTypeId),
    [locations, v.roomTypeId],
  );
  const nights = nightsBetween(v.checkIn ?? "", v.checkOut ?? "");
  const avail = room && nights.length
    ? availabilityForStay({ bookings: inventory, roomTypeId: room.id, totalRooms: room.totalRooms, checkIn: v.checkIn, checkOut: v.checkOut, excludeBookingId: bookingId })
    : null;
  const wanted = Number(v.rooms) || 0;
  const guestCount = Number(v.guests) || 0;
  const short = avail !== null && wanted > avail.minimumAvailable;
  const tight = avail?.nights.filter((n) => n.available === avail.minimumAvailable) ?? [];
  const parseOptional = (raw?: string): bigint | null => {
    const trimmed = (raw ?? "").trim();
    if (!trimmed) return null;
    if (/^₹?\s*0+(\.0{1,2})?$/.test(trimmed)) return 0n;
    try { return parseAmountToPaise(trimmed); } catch { return null; }
  };
  const totalPaise = parseOptional(v.totalAmount);
  const advancePaise = parseOptional(v.amountPaid) ?? 0n;
  const balancePaise = totalPaise !== null && totalPaise > 0n
    ? (totalPaise > advancePaise ? totalPaise - advancePaise : 0n)
    : null;
  const statuses = STATUS_OPTIONS.filter(([s]) =>
    full ? (bookingId ? true : ["TENTATIVE", "CONFIRMED", "CHECKED_IN"].includes(s))
         : ["TENTATIVE", "CONFIRMED"].includes(s) || s === initial.status);
  const sources = v.source && !SOURCES.includes(v.source) ? [v.source, ...SOURCES] : SOURCES;

  return (
    <form action={formAction} className="form-card">
      {state.error && <div className="alert error" role="alert" style={{ marginTop: 18 }}>{state.error}</div>}
      <input type="hidden" name="idempotencyKey" value={idem} />
      {updatedAt && <input type="hidden" name="updatedAt" value={updatedAt} />}

      <section className="form-section">
        <h2>Guest</h2>
        <div className="field-grid">
          <label>Guest name<input name="guestName" required value={v.guestName ?? ""} onChange={(e) => set("guestName", e.target.value)} autoComplete="off" /></label>
          <label>Mobile number (WhatsApp)
            <input name="guestPhone" required type="tel" inputMode="tel" placeholder="+91 98765 43210" value={v.guestPhone ?? ""} onChange={(e) => set("guestPhone", e.target.value)} />
          </label>
          <label>Booked through
            <select name="source" value={v.source ?? "Phone"} onChange={(e) => set("source", e.target.value)}>
              {sources.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>MakeMyTrip / Goibibo booking ID (if any)
            <input name="otaReference" value={v.otaReference ?? ""} onChange={(e) => set("otaReference", e.target.value)} autoComplete="off" />
          </label>
        </div>
      </section>

      <section className="form-section">
        <h2>Stay</h2>
        <div className="field-grid">
          <label>Resort and rooms
            <select name="roomTypeId" required value={v.roomTypeId ?? ""} onChange={(e) => set("roomTypeId", e.target.value)}>
              <option value="" disabled>Choose</option>
              {locations.map((l) => (
                <optgroup key={l.id} label={l.name}>
                  {l.roomTypes.map((r) => <option key={r.id} value={r.id}>{l.name} — {r.name} ({r.totalRooms})</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <label>Status
            <select name="status" value={v.status ?? "CONFIRMED"} onChange={(e) => set("status", e.target.value)}>
              {statuses.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
            </select>
          </label>
          <label>Check-in<input name="checkIn" type="date" required value={v.checkIn ?? ""} onChange={(e) => set("checkIn", e.target.value)} /></label>
          <label>Check-out<input name="checkOut" type="date" required min={isDateOnly(v.checkIn ?? "") ? addDays(v.checkIn, 1) : undefined} value={v.checkOut ?? ""} onChange={(e) => set("checkOut", e.target.value)} /></label>
          <label>Rooms<input name="rooms" type="number" required min="1" max={room ? Math.min(50, room.totalRooms) : 50} value={v.rooms ?? "1"} onChange={(e) => set("rooms", e.target.value)} /></label>
          <label>Guests<input name="guests" type="number" required min="1" max="60" value={v.guests ?? "2"} onChange={(e) => set("guests", e.target.value)} /></label>
        </div>
        <div className="stay-summary" aria-live="polite">
          {nights.length
            ? <span><strong>{nights.length} night{nights.length === 1 ? "" : "s"}</strong> · {formatDate(v.checkIn)} to {formatDate(v.checkOut)}</span>
            : <span className="bad">Check-out must be after check-in.</span>}
          {room && avail && (short
            ? <span className="bad">Only {avail.minimumAvailable} of {room.totalRooms} {room.name.toLowerCase()} free{tight.length ? ` on ${tight.map((n) => formatDate(n.date, { year: undefined })).join(", ")}` : ""} — this booking needs {wanted}.</span>
            : <span className="good">{avail.minimumAvailable} of {room.totalRooms} {room.name.toLowerCase()} free for every night.</span>)}
          {wanted > 0 && guestCount > wanted * 6 && <span className="bad">At most 6 guests per room ({wanted * 6} max).</span>}
        </div>
      </section>

      <section className="form-section">
        <h2>Payment</h2>
        <div className="field-grid">
          <label>Total amount (₹)<input name="totalAmount" inputMode="decimal" placeholder="Leave blank if not agreed yet" value={v.totalAmount ?? ""} onChange={(e) => set("totalAmount", e.target.value)} /></label>
          {!bookingId && <>
            <label>Advance received now (₹)<input name="amountPaid" inputMode="decimal" placeholder="0" value={v.amountPaid ?? ""} onChange={(e) => set("amountPaid", e.target.value)} /></label>
            <label>Advance paid by
              <select name="paymentMethod" value={v.paymentMethod ?? "UPI"} onChange={(e) => set("paymentMethod", e.target.value)}>
                {LEDGER_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </label>
          </>}
          <label className={bookingId ? "" : "wide"}>Notes<textarea name="notes" rows={3} placeholder="Early check-in, extra bed, food…" value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></label>
        </div>
        {!bookingId && balancePaise !== null && (
          <div className="stay-summary"><span>Balance to collect: <strong>{formatPaise(balancePaise)}</strong></span></div>
        )}
        {bookingId && <p className="hint" style={{ marginTop: 12 }}>Payments are recorded on the booking page, so the book always matches.</p>}
      </section>

      <div className="form-actions">
        <span className="hint">{short ? "Not enough rooms for these dates." : "Rooms are checked again when you save."}</span>
        <SubmitButton>{bookingId ? "Save booking" : "Add booking"}</SubmitButton>
      </div>
    </form>
  );
}
