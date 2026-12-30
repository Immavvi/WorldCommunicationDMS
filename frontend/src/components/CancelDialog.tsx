import { FormEvent, useState } from "react";

import { ApiError } from "../api/client";

/** Asks for a reason, then confirms. The record is cancelled (kept for the audit trail), never deleted. */
export function CancelDialog({ title, verb = "Cancel", onConfirm, onClose }: { title: string; verb?: string; onConfirm: (reason: string) => Promise<void>; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = reason.trim();
    if (text.length < 3) { setError("Enter a reason (at least 3 characters)."); return; }
    setBusy(true);
    try { await onConfirm(text); onClose(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to cancel."); setBusy(false); }
  }
  return <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-label="Cancel record">
    <form className="dialog-card cancel-card" onSubmit={submit}>
      <h3>{verb} {title}?</h3>
      <p>{verb === "Delete" ? "It moves to the Deleted section of the register. The record is kept (business records are never erased) and the reason is audited." : "The record stays in the register marked Cancelled (business records are never erased) and the reason is audited. This cannot be undone."}</p>
      <label className="cancel-reason">Reason *<textarea aria-label="Cancellation reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} autoFocus /></label>
      {error && <p role="alert" className="cancel-error">{error}</p>}
      <div><button type="button" className="button-secondary" onClick={onClose} disabled={busy}>Keep it</button><button className="button-danger" disabled={busy}>Yes, {verb.toLowerCase()} it</button></div>
    </form>
  </div>;
}
