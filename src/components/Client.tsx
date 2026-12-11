"use client";

import { useEffect, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function SubmitButton({ children, className = "button primary", pendingLabel = "Saving…" }: {
  children: ReactNode; className?: string; pendingLabel?: string;
}) {
  const { pending } = useFormStatus();
  return <button className={className} type="submit" disabled={pending} aria-busy={pending}>{pending ? pendingLabel : children}</button>;
}

/** Destructive actions: ask first, and only then send confirm=yes. */
export function ConfirmForm({ action, message, children, className = "button danger" }: {
  action: (form: FormData) => Promise<void> | void;
  message: string; children: ReactNode; className?: string;
}) {
  return (
    <form action={action} onSubmit={(e) => { if (!window.confirm(message)) e.preventDefault(); }}>
      <input type="hidden" name="confirm" value="yes" />
      <SubmitButton className={className} pendingLabel="Working…">{children}</SubmitButton>
    </form>
  );
}

/** Open the full-year calendar at the current month (unless a #month link was used). */
export function ScrollToMonth({ id }: { id: string }) {
  useEffect(() => {
    if (window.location.hash) return;
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [id]);
  return null;
}
