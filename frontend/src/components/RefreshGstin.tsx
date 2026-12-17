import { useState } from "react";

import { ApiError, apiRequest } from "../api/client";

/** Shows the customer GSTIN and, on a draft, re-picks it for the bill-to state. Issued documents stay as issued. */
export function RefreshGstin({ token, path, gstin, draft, onDone, hideValue }: { token: string; path: string; gstin?: string; draft: boolean; hideValue?: boolean; onDone: () => Promise<void> | void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setBusy(true);
    try { await apiRequest(`${path}/refresh-gstin`, { method: "POST", token }); setError(null); await onDone(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to refresh the GSTIN."); } finally { setBusy(false); }
  }
  return <div className="refresh-gstin">{!hideValue && <span>Customer GSTIN: <strong>{gstin ?? "Not recorded for this state"}</strong></span>}
    {draft && <button type="button" className="button-secondary" disabled={busy} onClick={() => void refresh()}>{busy ? "Refreshing…" : "Refresh GSTIN"}</button>}
    {error && <span role="alert" className="po-error"> {error}</span>}</div>;
}
