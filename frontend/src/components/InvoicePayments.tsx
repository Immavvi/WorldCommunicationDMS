import { FormEvent, useCallback, useEffect, useState } from "react";

import { ApiError } from "../api/client";
import { getInvoicePayments, getInvoicePosition, paymentAction, recordInvoicePayment, type InvoicePaymentRow, type InvoicePosition } from "../api/payments";
import { PAYMENT_MODES } from "../api/vendorPayments";
import { todayLocal } from "../utils/today";
import { CancelDialog } from "./CancelDialog";

const money = (value: string | number) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Money received against one issued Tax Invoice, including amounts the customer deducted
 *  (taxes etc.), with a one-step form to record a new payment. */
export function InvoicePayments({ token, invoiceId, superAdmin, onChange }: { token: string; invoiceId: string; superAdmin: boolean; onChange?: () => void }) {
  const [position, setPosition] = useState<InvoicePosition | null>(null);
  const [rows, setRows] = useState<InvoicePaymentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState("NEFT");
  const [amount, setAmount] = useState("");
  const [closeInvoice, setCloseInvoice] = useState(false);
  const [acting, setActing] = useState<{ id: string; action: "CONFIRM" | "CANCEL" | "REVERSE" } | null>(null);
  const load = useCallback(async () => {
    try { const [p, h] = await Promise.all([getInvoicePosition(token, invoiceId), getInvoicePayments(token, invoiceId)]); setPosition(p); setRows(h); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load payments."); }
  }, [token, invoiceId]);
  useEffect(() => { void load(); }, [load]);

  const owed = position ? Number(position.outstanding_amount) : 0;
  const typed = amount.trim() === "" ? owed : Number(amount);
  const deduction = closeInvoice ? Math.max(owed - typed, 0) : 0;
  const balanceAfter = Math.max(owed - typed - deduction, 0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget; const d = new FormData(form);
    try {
      const saved = await recordInvoicePayment(token, invoiceId, {
        receipt_date: String(d.get("date")), payment_mode: mode, transaction_reference: String(d.get("reference") ?? "").trim() || null,
        amount_received: amount.trim() || undefined, notes: String(d.get("notes") ?? "").trim() || null,
        close_invoice: closeInvoice, deduction_note: closeInvoice ? String(d.get("deduction_note") ?? "").trim() || null : null,
      });
      setError(null);
      setNotice(saved.status === "CONFIRMED" ? `Payment ${saved.receipt_number} recorded and confirmed.` : `Payment ${saved.receipt_number} saved as a draft. A SUPER-ADMIN must confirm it before the invoice balance changes.`);
      form.reset(); setMode("NEFT"); setAmount(""); setCloseInvoice(false); await load(); onChange?.();
    } catch (e) { setNotice(null); setError(e instanceof ApiError ? e.message : "Unable to record the payment."); }
  }

  return <section className="po-card"><h2>Payments received</h2>
    {error && <p role="alert" className="settings-feedback error">{error}</p>}
    {notice && <p role="status" className="settings-feedback">{notice}</p>}
    {position && <dl><div className="po-field"><dt>Invoice total</dt><dd>{money(position.invoice_total)}</dd></div><div className="po-field"><dt>Received in bank</dt><dd>{money(position.received_amount)}</dd></div>{Number(position.deducted_amount) > 0 && <div className="po-field"><dt>Deducted by customer</dt><dd>{money(position.deducted_amount)}</dd></div>}<div className="po-field"><dt>Balance due</dt><dd><strong>{money(position.outstanding_amount)}</strong></dd></div></dl>}
    {rows.length > 0 && <div style={{ overflowX: "auto" }}><table className="catalogue-table"><thead><tr><th>Receipt</th><th>Date</th><th>Received</th><th>Deducted</th><th>Status</th><th></th></tr></thead><tbody>
      {rows.map((r) => <tr key={r.payment_id}><td>{r.receipt_number}</td><td>{new Date(r.receipt_date).toLocaleDateString("en-IN")}</td><td>{money(r.allocated_amount)}</td><td>{Number(r.deducted_amount) > 0 ? <>{money(r.deducted_amount)}{r.deduction_note ? <small> · {r.deduction_note}</small> : null}</> : "—"}</td><td>{r.payment_status}</td>
        <td>{superAdmin && r.payment_status === "DRAFT" && <><button type="button" className="button-secondary" onClick={() => setActing({ id: r.payment_id, action: "CONFIRM" })}>Confirm</button> <button type="button" className="button-secondary" onClick={() => setActing({ id: r.payment_id, action: "CANCEL" })}>Cancel</button></>}{superAdmin && r.payment_status === "CONFIRMED" && <button type="button" className="button-secondary" onClick={() => setActing({ id: r.payment_id, action: "REVERSE" })}>Reverse</button>}</td></tr>)}
    </tbody></table></div>}
    {position && owed > 0 && <form onSubmit={(e) => void submit(e)} className="sc-form" style={{ marginTop: 12 }} aria-label="Record payment received">
      <fieldset className="sc-section"><legend>Record a payment{superAdmin ? "" : " (a SUPER-ADMIN confirms it)"}</legend>
        <label className="sc-field">Amount received in bank (₹)<input name="amount" type="number" step="0.01" min="0.01" max={owed} placeholder={owed.toFixed(2)} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="sc-field">Received on<input name="date" type="date" required defaultValue={todayLocal()} /></label>
        <label className="sc-field">Mode<select value={mode} onChange={(e) => setMode(e.target.value)}>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{m.replaceAll("_", " ")}</option>)}</select></label>
        <label className="sc-field">Reference / UTR (optional)<input name="reference" maxLength={255} /></label>
        <label className="sc-field"><span><input type="checkbox" checked={closeInvoice} onChange={(e) => setCloseInvoice(e.target.checked)} /> Customer deducted the rest — close this invoice</span></label>
        {closeInvoice && <label className="sc-field">What was deducted? (optional)<input name="deduction_note" maxLength={500} placeholder="e.g. TDS and GST TDS" /></label>}
        <label className="sc-field">Notes<input name="notes" maxLength={500} /></label>
        <p className="settings-feedback" aria-live="polite">{closeInvoice && deduction > 0 ? `Deducted by the customer: ${money(deduction)}. ` : ""}Balance after this: <strong>{money(balanceAfter)}</strong>{!closeInvoice && amount.trim() === "" ? " (full balance will be recorded)" : ""}</p>
        <div className="sc-field"><button className="button-primary" type="submit">Record payment</button></div>
      </fieldset>
    </form>}
    {acting && <CancelDialog verb={acting.action === "CONFIRM" ? "Confirm" : acting.action === "CANCEL" ? "Cancel" : "Reverse"} title="this payment" onClose={() => setActing(null)} onConfirm={async (reason) => { await paymentAction(token, acting.id, acting.action, reason); setNotice(null); await load(); onChange?.(); }} />}
  </section>;
}
