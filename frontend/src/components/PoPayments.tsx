import { FormEvent, useCallback, useEffect, useState } from "react";

import { ApiError } from "../api/client";
import { getPoPayments, PAYMENT_MODES, recordPoPayment, voidPoPayment, type PoPayments } from "../api/vendorPayments";
import { CancelDialog } from "./CancelDialog";

const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Vendor payments for one PO. SUPER-ADMIN only; rendered by the PO page for issued orders. */
export function PoPaymentsPanel({ token, poId, onChange }: { token: string; poId: string; onChange?: () => void }) {
  const [data, setData] = useState<PoPayments | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await getPoPayments(token, poId)); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load payments."); }
  }, [token, poId]);
  useEffect(() => { void load(); }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget; const d = new FormData(form);
    try {
      await recordPoPayment(token, poId, { amount: String(d.get("amount")), paid_on: String(d.get("paid_on")), payment_mode: String(d.get("payment_mode")), reference: String(d.get("reference") ?? "") || undefined, notes: String(d.get("notes") ?? "") || undefined });
      form.reset(); await load(); onChange?.();
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to record the payment."); }
  }

  return <section className="po-card"><h2>Payments to vendor</h2>
    {error && <p role="alert" className="settings-feedback error">{error}</p>}
    {data && <dl><div className="po-field"><dt>PO total (incl. GST)</dt><dd>{money(data.po_total)}</dd></div><div className="po-field"><dt>Paid</dt><dd>{money(data.paid)}</dd></div><div className="po-field"><dt>Still payable</dt><dd><strong>{money(data.payable)}</strong></dd></div></dl>}
    {data && data.payments.length > 0 && <div style={{ overflowX: "auto" }}><table className="catalogue-table"><thead><tr><th>Date</th><th>Amount</th><th>Mode</th><th>Reference</th><th>Status</th><th></th></tr></thead><tbody>
      {data.payments.map((p) => <tr key={p.id} style={p.status === "VOID" ? { opacity: 0.5, textDecoration: "line-through" } : undefined}><td>{new Date(p.paid_on).toLocaleDateString("en-IN")}</td><td>{money(p.amount)}</td><td>{p.payment_mode.replaceAll("_", " ")}</td><td className="wrap-cell">{p.reference ?? "—"}{p.notes ? ` · ${p.notes}` : ""}</td><td>{p.status === "VOID" ? `Void: ${p.void_reason}` : "Paid"}</td><td>{p.status === "ACTIVE" && <button type="button" className="button-secondary" onClick={() => setVoiding(p.id)}>Void</button>}</td></tr>)}
    </tbody></table></div>}
    {data && Number(data.payable) <= 0 ? <p className="muted" style={{ marginTop: 12 }}><strong>Fully paid.</strong> Void a payment above if it was entered by mistake.</p> :
    <form onSubmit={(e) => void submit(e)} className="sc-form" style={{ marginTop: 12 }}>
      <fieldset className="sc-section"><legend>Record a payment</legend>
        <label className="sc-field">Amount (₹)<input name="amount" type="number" step="0.01" min="0.01" required /></label>
        <label className="sc-field">Paid on<input name="paid_on" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} /></label>
        <label className="sc-field">Mode<select name="payment_mode" defaultValue="NEFT">{PAYMENT_MODES.map((m) => <option key={m} value={m}>{m.replaceAll("_", " ")}</option>)}</select></label>
        <label className="sc-field">Reference / UTR / cheque no.<input name="reference" maxLength={100} /></label>
        <label className="sc-field">Notes<input name="notes" maxLength={500} /></label>
        <div className="sc-field"><button className="button-primary" type="submit">Record payment</button></div>
      </fieldset>
    </form>}
    {voiding && <CancelDialog verb="Void" title="this payment" onClose={() => setVoiding(null)} onConfirm={async (reason) => { await voidPoPayment(token, poId, voiding, reason); await load(); onChange?.(); }} />}
  </section>;
}
