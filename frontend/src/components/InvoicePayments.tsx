import { FormEvent, useCallback, useEffect, useState } from "react";

import { ApiError } from "../api/client";
import { getInvoicePayments, getInvoicePosition, recordInvoicePayment, type InvoicePaymentRow, type InvoicePosition } from "../api/payments";
import { PAYMENT_MODES } from "../api/vendorPayments";
import { todayLocal } from "../utils/today";

const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Payments received against one issued Tax Invoice, with a one-step form to record a new one. */
export function InvoicePayments({ token, invoiceId, superAdmin, onChange }: { token: string; invoiceId: string; superAdmin: boolean; onChange?: () => void }) {
  const [position, setPosition] = useState<InvoicePosition | null>(null);
  const [rows, setRows] = useState<InvoicePaymentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState("NEFT");
  const load = useCallback(async () => {
    try { const [p, h] = await Promise.all([getInvoicePosition(token, invoiceId), getInvoicePayments(token, invoiceId)]); setPosition(p); setRows(h); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load payments."); }
  }, [token, invoiceId]);
  useEffect(() => { void load(); }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget; const d = new FormData(form);
    const amount = String(d.get("amount") ?? "").trim();
    try {
      const saved = await recordInvoicePayment(token, invoiceId, {
        receipt_date: String(d.get("date")), payment_mode: mode, transaction_reference: String(d.get("reference") ?? "").trim() || null,
        amount_received: amount || undefined, notes: String(d.get("notes") ?? "").trim() || null,
      });
      setError(null);
      setNotice(saved.status === "CONFIRMED" ? `Payment ${saved.receipt_number} recorded and confirmed.` : `Payment ${saved.receipt_number} saved as a draft. A SUPER-ADMIN must confirm it before the invoice balance changes.`);
      form.reset(); setMode("NEFT"); await load(); onChange?.();
    } catch (e) { setNotice(null); setError(e instanceof ApiError ? e.message : "Unable to record the payment."); }
  }

  const owed = position ? Number(position.outstanding_amount) : 0;
  return <section className="po-card"><h2>Payments received</h2>
    {error && <p role="alert" className="settings-feedback error">{error}</p>}
    {notice && <p role="status" className="settings-feedback">{notice}</p>}
    {position && <dl><div className="po-field"><dt>Invoice total</dt><dd>{money(position.invoice_total)}</dd></div><div className="po-field"><dt>Received</dt><dd>{money(position.received_amount)}</dd></div><div className="po-field"><dt>Outstanding</dt><dd><strong>{money(position.outstanding_amount)}</strong></dd></div></dl>}
    {rows.length > 0 && <div style={{ overflowX: "auto" }}><table className="catalogue-table"><thead><tr><th>Receipt</th><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>
      {rows.map((r) => <tr key={`${r.payment_id}`}><td>{r.receipt_number}</td><td>{new Date(r.receipt_date).toLocaleDateString("en-IN")}</td><td>{money(r.allocated_amount)}</td><td>{r.payment_status}</td></tr>)}
    </tbody></table></div>}
    {position && owed > 0 && <form onSubmit={(e) => void submit(e)} className="sc-form" style={{ marginTop: 12 }} aria-label="Record payment received">
      <fieldset className="sc-section"><legend>Record a payment{superAdmin ? "" : " (a SUPER-ADMIN confirms it)"}</legend>
        <label className="sc-field">Amount (₹)<input name="amount" type="number" step="0.01" min="0.01" max={owed} placeholder={owed.toFixed(2)} /></label>
        <label className="sc-field">Received on<input name="date" type="date" required defaultValue={todayLocal()} /></label>
        <label className="sc-field">Mode<select value={mode} onChange={(e) => setMode(e.target.value)}>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{m.replaceAll("_", " ")}</option>)}</select></label>
        <label className="sc-field">Reference / UTR / cheque no.{["CASH", "OTHER"].includes(mode) ? "" : " *"}<input name="reference" maxLength={255} required={!["CASH", "OTHER"].includes(mode)} /></label>
        <label className="sc-field">Notes<input name="notes" maxLength={500} /></label>
        <div className="sc-field"><button className="button-primary" type="submit">Record payment</button><small>Leave the amount empty to record the full outstanding {money(position.outstanding_amount)}.</small></div>
      </fieldset>
    </form>}
  </section>;
}
