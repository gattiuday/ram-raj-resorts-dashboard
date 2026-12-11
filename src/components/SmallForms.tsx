"use client";

import { useActionState, useEffect, useState } from "react";
import { createMaintenanceBlockAction, recordPaymentAction } from "@/lib/actions";
import type { FormState } from "@/lib/form-state";
import { LEDGER_METHODS } from "@/lib/ledger";
import { addDays, isDateOnly } from "@/lib/dates";
import { SubmitButton } from "./Client";
import type { FormLocation } from "./BookingForm";

function useIdempotencyKey() {
  const [key, setKey] = useState("");
  useEffect(() => { setKey(crypto.randomUUID()); }, []);
  return key;
}

export function PaymentForm({ bookingId, today, dueRupees }: { bookingId: string; today: string; dueRupees?: string }) {
  const [state, action] = useActionState<FormState, FormData>(recordPaymentAction.bind(null, bookingId), {});
  const key = useIdempotencyKey();
  const v = state.values ?? {};
  return (
    <form action={action} key={JSON.stringify(v)}>
      {state.error && <div className="alert error" role="alert">{state.error}</div>}
      <input type="hidden" name="idempotencyKey" value={key} />
      <div className="field-grid">
        <label>Amount (₹)<input name="amount" required inputMode="decimal" defaultValue={v.amount ?? dueRupees ?? ""} /></label>
        <label>Method
          <select name="method" defaultValue={v.method ?? "UPI"}>
            {LEDGER_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
        <label>Date<input name="date" type="date" required defaultValue={v.date ?? today} /></label>
        <label>Transaction / receipt no.<input name="reference" defaultValue={v.reference ?? ""} /></label>
      </div>
      <div className="form-actions"><span className="hint">Goes straight into the resort book.</span><SubmitButton>Record payment</SubmitButton></div>
    </form>
  );
}

export function MaintenanceForm({ locations, today, roomTypeId, date }: {
  locations: FormLocation[]; today: string; roomTypeId?: string; date?: string;
}) {
  const [state, action] = useActionState<FormState, FormData>(createMaintenanceBlockAction, {});
  const key = useIdempotencyKey();
  const v = state.values ?? {};
  const from = v.checkIn ?? date ?? today;
  const fallbackOut = isDateOnly(from) ? addDays(from, 1) : addDays(today, 1);
  return (
    <form action={action} key={JSON.stringify(v)}>
      {state.error && <div className="alert error" role="alert">{state.error}</div>}
      <input type="hidden" name="idempotencyKey" value={key} />
      <div className="field-grid">
        <label>Resort and rooms
          <select name="roomTypeId" required defaultValue={v.roomTypeId ?? roomTypeId ?? ""}>
            <option value="" disabled>Choose</option>
            {locations.map((l) => (
              <optgroup key={l.id} label={l.name}>
                {l.roomTypes.map((r) => <option key={r.id} value={r.id}>{l.name} — {r.name} ({r.totalRooms})</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label>Rooms out of use<input name="rooms" type="number" required min="1" max="50" defaultValue={v.rooms ?? "1"} /></label>
        <label>From<input name="checkIn" type="date" required defaultValue={from} /></label>
        <label>Back in use on<input name="checkOut" type="date" required defaultValue={v.checkOut ?? fallbackOut} /></label>
        <label className="wide">Reason<input name="notes" placeholder="Painting, plumbing, deep cleaning…" defaultValue={v.notes ?? ""} /></label>
      </div>
      <div className="form-actions"><span className="hint">Blocked rooms cannot be booked.</span><SubmitButton>Block rooms</SubmitButton></div>
    </form>
  );
}
