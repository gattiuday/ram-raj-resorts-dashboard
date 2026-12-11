"use client";

import { useActionState, useEffect, useState } from "react";
import { createLedgerAction, updateLedgerAction } from "@/lib/actions";
import type { FormState } from "@/lib/form-state";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, LEDGER_METHODS } from "@/lib/ledger";
import { SubmitButton } from "./Client";

export function LedgerForm({ location, bookings, entryId, updatedAt, initial, submitLabel }: {
  location: { id: string; name: string };
  bookings: Array<{ id: string; reference: string; guestName: string }>;
  entryId?: string;
  updatedAt?: string;
  initial: Record<string, string>;
  submitLabel: string;
}) {
  const action = entryId ? updateLedgerAction.bind(null, entryId) : createLedgerAction;
  const [state, formAction] = useActionState<FormState, FormData>(action, {});
  const [v, setV] = useState<Record<string, string>>(initial);
  const [idem, setIdem] = useState("");
  useEffect(() => { setIdem(crypto.randomUUID()); }, []);
  useEffect(() => { if (state.values) setV((c) => ({ ...c, ...state.values })); }, [state]);
  const set = (k: string, value: string) => setV((c) => ({ ...c, [k]: value }));

  const type = v.type === "INCOME" ? "INCOME" : "EXPENSE";
  const categories: string[] = [...(type === "INCOME" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES)];
  const category = categories.includes(v.category) ? v.category : categories[categories.length - 1];

  return (
    <form action={formAction} className="form-card">
      {state.error && <div className="alert error" role="alert" style={{ marginTop: 18 }}>{state.error}</div>}
      <input type="hidden" name="locationId" value={location.id} />
      <input type="hidden" name="idempotencyKey" value={idem} />
      {updatedAt && <input type="hidden" name="updatedAt" value={updatedAt} />}
      <section className="form-section">
        <h2>{location.name} book</h2>
        <div className="field-grid">
          <label>Money in or out
            <select name="type" required value={type} onChange={(e) => setV((c) => ({ ...c, type: e.target.value, category: "", customCategory: "" }))}>
              <option value="EXPENSE">Money out — spending</option>
              <option value="INCOME">Money in — payment received</option>
            </select>
          </label>
          <label>Date<input name="date" type="date" required value={v.date ?? ""} onChange={(e) => set("date", e.target.value)} /></label>
          <label className="wide">What was it for?<input name="description" required value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} /></label>
          <label>Amount (₹)<input name="amount" required inputMode="decimal" placeholder="1250.50" value={v.amount ?? ""} onChange={(e) => set("amount", e.target.value)} /></label>
          <label>Method
            <select name="method" required value={v.method ?? "CASH"} onChange={(e) => set("method", e.target.value)}>
              {LEDGER_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          <label>Category
            <select name="category" value={category} onChange={(e) => set("category", e.target.value)}>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>Or write your own category<input name="customCategory" value={v.customCategory ?? ""} onChange={(e) => set("customCategory", e.target.value)} /></label>
        </div>
      </section>
      <section className="form-section">
        <h2>Details</h2>
        <div className="field-grid">
          <label>{type === "INCOME" ? "Received from" : "Paid to"}<input name="counterparty" value={v.counterparty ?? ""} onChange={(e) => set("counterparty", e.target.value)} /></label>
          <label>Receipt / transaction no.<input name="reference" value={v.reference ?? ""} onChange={(e) => set("reference", e.target.value)} /></label>
          <label className="wide">Link to a booking (optional)
            <select name="bookingId" value={v.bookingId ?? ""} onChange={(e) => set("bookingId", e.target.value)}>
              <option value="">Not a booking payment</option>
              {bookings.map((b) => <option key={b.id} value={b.id}>{b.reference} · {b.guestName}</option>)}
            </select>
          </label>
          <label className="wide">Notes<textarea name="notes" rows={3} value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></label>
        </div>
      </section>
      <div className="form-actions"><span className="hint">This entry stays in the {location.name} book.</span><SubmitButton>{submitLabel}</SubmitButton></div>
    </form>
  );
}
