import { FormEvent, useState } from "react";

import { ApiError } from "../api/client";

/** Asks for a reason, then confirms. The record is cancelled (kept for the audit trail), never deleted. */
export function CancelDialog({ title, onConfirm, onClose }: { title: string; onConfirm: (reason: string) => Promise<void>; onClose: () => void }) {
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
      <h3>Cancel {title}?</h3>
      <p>The record is kept in the register as Cancelled and the reason is audited. This cannot be undone.</p>
      <label className="cancel-reason">Reason *<textarea aria-label="Cancellation reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} autoFocus /></label>
      {error && <p role="alert" className="cancel-error">{error}</p>}
      <div><button type="button" className="button-secondary" onClick={onClose} disabled={busy}>Keep it</button><button className="button-danger" disabled={busy}>Yes, cancel it</button></div>
    </form>
  </div>;
}
