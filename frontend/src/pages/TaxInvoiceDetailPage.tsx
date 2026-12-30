import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { getInvoice, transitionInvoice, updateInvoiceLine, updateRailwayInvoiceLine, type InvoiceLine, type TaxInvoice } from "../api/invoicing";
import { useAuth } from "../auth/AuthContext";
import { InvoicePayments } from "../components/InvoicePayments";
import { RefreshGstin } from "../components/RefreshGstin";
import { StatusPill } from "../components/RegisterRow";

const money = (value?: string | null) => `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (value?: string | null) => Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 4 });
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const addressLine = (a?: Record<string, string> | null) => a ? [a.label, a.address_line_1, a.address_line_2, a.city, a.state, a.postal_code].filter(Boolean).join(", ") : "—";

function Field({ label, children }: { label: string; children?: React.ReactNode }) {
  return <div className="po-field"><dt>{label}</dt><dd>{children || "—"}</dd></div>;
}

export function TaxInvoiceDetailPage() {
  const { invoiceId = "" } = useParams();
  const { token, user } = useAuth();
  const [invoice, setInvoice] = useState<TaxInvoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => { if (token) setInvoice(await getInvoice(token, invoiceId)); }, [token, invoiceId]);
  useEffect(() => { void load(); }, [load]);
  const superAdmin = Boolean(user?.roles.some((role) => role.name === "SUPER-ADMIN"));

  async function act(action: string) {
    if (!token) return;
    try { await transitionInvoice(token, invoiceId, action, `${action} from Invoice detail`); setError(null); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "The action could not be completed."); }
  }
  async function edit(event: FormEvent<HTMLFormElement>, line: InvoiceLine) {
    event.preventDefault();
    if (!token) return;
    const data = new FormData(event.currentTarget);
    try {
      if (!line.supply_challan_line_id) {
        const gst = Number(line.igst_percent ?? 0) + Number(line.cgst_percent ?? 0) + Number(line.sgst_percent ?? 0);
        await updateRailwayInvoiceLine(token, invoiceId, line.id, { hsn_code: line.hsn_snapshot ?? "", unit: line.unit_snapshot, quantity: String(data.get("quantity")), rate: String(data.get("rate")), gst_percent: String(gst) });
      } else {
        await updateInvoiceLine(token, invoiceId, line.id, { supply_challan_line_id: line.supply_challan_line_id, invoiced_quantity: data.get("quantity"), sales_rate: line.sales_rate, discount_percent: line.discount_percent ?? "0", cgst_percent: line.cgst_percent ?? "0", sgst_percent: line.sgst_percent ?? "0", igst_percent: line.igst_percent ?? "0" });
      }
      setError(null); await load();
    } catch (e) { setError(e instanceof ApiError ? e.message : "The line could not be updated."); }
  }

  if (!invoice) return <section className="po-detail"><p>{error ?? "Loading…"}</p></section>;
  const status = invoice.status;
  const draft = status === "DRAFT";
  const railway = invoice.business_scope === "RAILWAY";
  const gstin = invoice.customer_gst_snapshot?.gstin;
  const gst = Number(invoice.cgst_amount) + Number(invoice.sgst_amount) + Number(invoice.igst_amount);
  return <section className="po-detail">
    <Link className="po-back" to="/tax-invoice-register">← Tax invoice register</Link>
    <header className="po-detail-head">
      <div><span className="po-eyebrow">TAX INVOICE</span><h1>{invoice.invoice_number}</h1><p>{invoice.customer_snapshot.legal_name}</p></div>
      <div className="po-detail-status"><StatusPill status={status} /><strong>{money(invoice.grand_total)}</strong><small>Grand total (incl. GST)</small></div>
    </header>
    {error && <p role="alert" className="po-error">{error}</p>}

    <div className="po-actions">
      {draft && <button className="button-primary" onClick={() => void act("SUBMIT")}>Submit</button>}
      {status === "SUBMITTED" && superAdmin && <button className="button-primary" onClick={() => void act("APPROVE")}>Approve</button>}
      {status === "APPROVED" && superAdmin && <button className="button-primary" onClick={() => void act("ISSUE")}>Issue</button>}
      {status !== "CANCELLED" && superAdmin && <button className="button-secondary" onClick={() => void act("CANCEL")}>Cancel</button>}
    </div>

    <div className="po-grid">
      <section className="po-card"><h2>Invoice details</h2><dl>
        <Field label="Invoice date">{date(invoice.invoice_date)}</Field>
        <Field label="Due date">{invoice.due_date ?? "Not derived"}</Field>
        <Field label="Place of supply">{`${invoice.place_of_supply_state} (${invoice.place_of_supply_state_code})`}</Field>
        <Field label="Tax mode">{invoice.tax_mode === "INTER_STATE" ? "Inter-state (IGST)" : "Intra-state (CGST + SGST)"}</Field>
        {invoice.agreement_number_snapshot && <Field label="Agreement No.">{invoice.agreement_number_snapshot}</Field>}
        {invoice.loa_number_snapshot && <Field label="LOA">{invoice.loa_number_snapshot}</Field>}
      </dl></section>
      <section className="po-card"><h2>Customer</h2><dl>
        <Field label="Name">{invoice.customer_snapshot.legal_name}</Field>
        <Field label="GSTIN">{gstin}</Field>
      </dl>
        {token && <RefreshGstin token={token} path={`/tax-invoices/${invoiceId}`} gstin={gstin} draft={draft} onDone={load} hideValue />}
      </section>
      <section className="po-card"><h2>{railway ? "Bill to" : "Bill to & Ship to"}</h2><dl>
        <Field label="Bill to">{addressLine(invoice.bill_to_snapshot)}</Field>
        {!railway && <Field label="Ship to">{addressLine(invoice.ship_to_snapshot)}</Field>}
      </dl></section>
    </div>

    <section className="po-card po-items"><h2>Invoice lines</h2>
      <div className="table-container"><table className="contract-table"><thead><tr><th>#</th><th>Description</th><th>HSN</th><th className="num">Qty</th><th>UOM</th><th className="num">Rate</th><th className="num">Taxable</th><th className="num">Total</th>{draft && <th>Edit</th>}</tr></thead>
        <tbody>{invoice.lines.map((line) => <tr key={line.id}>
          <td>{line.line_number}</td><td>{line.description_snapshot}</td><td>{line.hsn_snapshot ?? "—"}</td>
          <td className="num">{num(line.invoiced_quantity)}</td><td>{line.unit_snapshot}</td><td className="num">{money(line.sales_rate)}</td>
          <td className="num">{money(line.taxable_amount)}</td><td className="num">{money(line.line_total)}</td>
          {draft && <td><form onSubmit={(event) => void edit(event, line)} className="line-edit"><input name="quantity" aria-label={`Invoice quantity line ${line.line_number}`} defaultValue={line.invoiced_quantity} />{!line.supply_challan_line_id && <input name="rate" aria-label={`Rate line ${line.line_number}`} defaultValue={line.sales_rate} />}<button>Recalculate</button></form></td>}
        </tr>)}</tbody></table></div>
      <dl className="po-totals">
        <div><dt>Taxable amount</dt><dd>{money(invoice.taxable_amount)}</dd></div>
        {Number(invoice.cgst_amount) > 0 && <div><dt>CGST</dt><dd>{money(invoice.cgst_amount)}</dd></div>}
        {Number(invoice.sgst_amount) > 0 && <div><dt>SGST</dt><dd>{money(invoice.sgst_amount)}</dd></div>}
        {Number(invoice.igst_amount) > 0 && <div><dt>IGST</dt><dd>{money(invoice.igst_amount)}</dd></div>}
        {gst === 0 && <div><dt>GST</dt><dd>{money("0")}</dd></div>}
        <div className="grand"><dt>Grand total</dt><dd>{money(invoice.grand_total)}</dd></div>
      </dl>
      <p className="amount-words">{invoice.amount_in_words}</p>
    </section>
    {token && status === "ISSUED" && <InvoicePayments token={token} invoiceId={invoiceId} superAdmin={superAdmin} />}
  </section>;
}
