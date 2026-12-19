import { FormEvent, useState } from "react";

import { ApiError } from "../api/client";
import { saveInternalProgress, type InternalProgress, type Project } from "../api/contracts";

const fields = [
  ["manual_procurement_percent", "Procurement"],
  ["manual_received_percent", "Received"],
  ["manual_dispatch_percent", "Dispatch"],
  ["manual_billing_percent", "Billing"],
] as const;

/** Internal-only rough progress (whole percent) for projects not fully entered as transactions. */
export function InternalProgressDialog({ project, token, onClose, onSaved }: { project: Project; token: string; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = {} as InternalProgress;
    for (const [key] of fields) {
      const raw = String(data.get(key) ?? "").trim();
      const value = raw === "" ? null : Number(raw);
      if (value !== null && (!Number.isInteger(value) || value < 0 || value > 100)) { setError("Enter whole numbers from 0 to 100."); return; }
      body[key] = value;
    }
    try { await saveInternalProgress(token, project.id, body); onSaved(); onClose(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to save."); }
  }
  return <div className="internal-progress-backdrop" role="dialog" aria-modal="true" aria-label="Internal progress">
    <form className="internal-progress-card" onSubmit={submit}>
      <h3>Internal progress &middot; {project.code}</h3>
      <p>Rough percent complete. Shown on the dashboard together with real transactions (the higher figure wins). Leave blank for none.</p>
      {fields.map(([key, label]) => <label key={key}>{label} %<input name={key} type="number" min={0} max={100} step={1} defaultValue={project[key] ?? ""} /></label>)}
      {error && <p role="alert">{error}</p>}
      <div><button type="button" className="button-secondary" onClick={onClose}>Cancel</button><button className="button-primary">Save</button></div>
    </form>
  </div>;
}
