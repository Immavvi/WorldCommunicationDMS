import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { deletePurchaseOrder, getPurchaseOrder, transitionPurchaseOrder, type PurchaseOrder } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { PoPaymentsPanel } from "../components/PoPayments";
import { CancelDialog } from "../components/CancelDialog";
import { StatusPill } from "../components/RegisterRow";

const money = (value?: string | null) => `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (value?: string | null) => Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 4 });
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const addressLine = (a?: Record<string, string> | null) => a ? [a.label, a.address_line_1, a.address_line_2, a.city, a.state, a.postal_code].filter(Boolean).join(", ") : "—";

const unitLabel = (value?: string) => { const [code, name] = (value ?? "").split(" - "); return !value ? "—" : name && code.trim().toLowerCase() === name.trim().toLowerCase() ? code : value; };

function Field({ label, children }: { label: string; children?: React.ReactNode }) {
  return <div className="po-field"><dt>{label}</dt><dd>{children || "—"}</dd></div>;
}

export function PurchaseOrderDetailPage() {
  const { poId = "" } = useParams();
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [po, setPo] = useState<PurchaseOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [cancellingClosed, setCancellingClosed] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmNumber, setConfirmNumber] = useState("");
  const load = useCallback(async () => { if (token) setPo(await getPurchaseOrder(token, poId)); }, [token, poId]);
  useEffect(() => { void load(); }, [load]);
  const superAdmin = Boolean(user?.roles.some((r) => r.name === "SUPER-ADMIN"));

  async function act(action: string) {
    if (!token) return;
    try { setError(null); await transitionPurchaseOrder(token, poId, action, `${action} from PO detail`); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "The action could not be completed."); }
  }
  async function remove(e: FormEvent) {
    e.preventDefault(); if (!token || !po) return;
    try { await deletePurchaseOrder(token, poId, reason, confirmNumber); navigate("/purchase-orders"); }
    catch (err) { setError(err instanceof ApiError ? err.message : "Unable to delete the purchase order."); }
  }
  if (!po) return <section className="po-detail"><p>{error ?? "Loading…"}</p></section>;

  const status = po.status;
  const canDelete = ["DRAFT", "SUBMITTED", "REJECTED", "CANCELLED"].includes(status) || (status === "APPROVED" && superAdmin);
  const gst = Number(po.cgst_amount) + Number(po.sgst_amount) + Number(po.igst_amount);
  return <section className="po-detail">
    <Link className="po-back" to="/purchase-orders">← All purchase orders</Link>
    <header className="po-detail-head">
      <div><span className="po-eyebrow">PURCHASE ORDER</span><h1>{po.po_number}</h1><p>{po.project_name_snapshot ?? ""}</p></div>
      <div className="po-detail-status"><StatusPill status={status} /><strong>{money(po.grand_total)}</strong><small>Grand total (incl. GST)</small></div>
    </header>
    {error && <p role="alert" className="po-error">{error}</p>}

    <div className="po-actions">
      {status === "DRAFT" && <button className="button-primary" onClick={() => void act("SUBMIT")}>Submit for approval</button>}
      {status === "SUBMITTED" && superAdmin && <><button className="button-primary" onClick={() => void act("APPROVE")}>Approve</button><button className="button-secondary" onClick={() => void act("REJECT")}>Reject</button></>}
      {status === "APPROVED" && superAdmin && <button className="button-primary" onClick={() => void act("ISSUE")}>Issue to vendor</button>}
      {(["DRAFT", "SUBMITTED"].includes(status) || (["APPROVED", "ISSUED", "CLOSED"].includes(status) && superAdmin)) && <button className="button-secondary" onClick={() => { if (status === "CLOSED") { setCancellingClosed(true); return; } if (status === "DRAFT" || status === "SUBMITTED" || window.confirm(`Cancel ${po.po_number}? This cannot be undone.`)) void act("CANCEL"); }}>Cancel order</button>}
      {cancellingClosed && token && <CancelDialog title={po.po_number} onClose={() => setCancellingClosed(false)} onConfirm={async (cancelReason) => { await transitionPurchaseOrder(token, poId, "CANCEL", cancelReason); await load(); }} />}
      {["ISSUED", "PARTIALLY_FULFILLED", "FULFILLED"].includes(status) && superAdmin && <button className="button-secondary" onClick={() => { if (window.confirm(`Close ${po.po_number}? Anything not yet received is released, and no more goods can be received against it.`)) void act("CLOSE"); }}>Close order</button>}
      {status === "CLOSED" && superAdmin && token && <button className="button-secondary" onClick={() => setReopening(true)}>Reopen order</button>}
      {reopening && token && <CancelDialog title={po.po_number} verb="Reopen" onClose={() => setReopening(false)} onConfirm={async (reopenReason) => { await transitionPurchaseOrder(token, poId, "REOPEN", reopenReason); await load(); }} />}
      {canDelete && <button type="button" className="danger" onClick={() => setDeleting((v) => !v)}>Delete</button>}
    </div>
    {deleting && <form onSubmit={(e) => void remove(e)} className="delete-panel" role="alertdialog" aria-label="Delete purchase order">
      <strong>Permanently delete {po.po_number}?</strong>
      <p>Use this only for an order entered by mistake. It is removed from the system; the deletion, with the order's details and your reason, is kept in the audit log. The number {po.po_number} is not reused.</p>
      <input aria-label="Reason for deletion" placeholder="Reason (e.g. entered by mistake)" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
      <input aria-label="Type the PO number to confirm" placeholder={`Type ${po.po_number} to confirm`} value={confirmNumber} onChange={(e) => setConfirmNumber(e.target.value)} required />
      <button className="danger" disabled={confirmNumber.trim() !== po.po_number || reason.trim().length < 3}>Delete permanently</button>
    </form>}

    <div className="po-grid">
      <section className="po-card"><h2>Order details</h2><dl>
        <Field label="PO date">{date(po.po_date)}</Field><Field label="Delivery due">{date(po.delivery_date)}</Field>
        <Field label="Payment terms">{po.payment_terms_snapshot?.name}</Field><Field label="Delivery terms">{po.delivery_terms}</Field>
        <Field label="Tax mode">{po.tax_mode === "INTER_STATE" ? "Inter-state (IGST)" : "Intra-state (CGST + SGST)"}</Field><Field label="Currency">INR</Field>
      </dl></section>
      <section className="po-card"><h2>Project & LOA</h2><dl>
        <Field label="Project">{po.project_name_snapshot}</Field><Field label="LOA number">{po.loa_number_snapshot}</Field>
        <Field label="LOA date">{date(po.loa_date_snapshot)}</Field>
        <Field label="Zone / Division">{[po.railway_zone_snapshot, po.railway_division_snapshot].filter(Boolean).join(" · ")}</Field>
      </dl></section>
      <section className="po-card"><h2>Vendor / Supplier</h2><dl>
        <Field label="Name">{po.vendor_snapshot?.legal_name}</Field><Field label="GSTIN">{po.vendor_gstin_snapshot}</Field>
        <Field label="Email">{po.vendor_snapshot?.email}</Field><Field label="Phone">{po.vendor_snapshot?.phone}</Field>
      </dl></section>
      <section className="po-card"><h2>Bill to & Ship to</h2><dl>
        <Field label="Bill to">{addressLine(po.billing_address_snapshot)}</Field><Field label="Ship to">{addressLine(po.shipping_address_snapshot)}</Field>
      </dl></section>
    </div>

    <section className="po-card po-items"><h2>Items</h2>
      <div className="table-container"><table className="contract-table"><thead><tr><th>#</th><th>Description</th><th>Model / Part No.</th><th className="num">Qty</th><th>UOM</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
        <tbody>{po.lines.map((x) => <tr key={x.id}><td>{x.line_number}</td><td>{x.description}</td><td>{x.model_snapshot ?? "—"}</td><td className="num">{num(x.ordered_quantity)}</td><td>{unitLabel(x.unit_snapshot)}</td><td className="num">{money(x.unit_rate)}</td><td className="num">{money(x.line_total)}</td></tr>)}</tbody></table></div>
      <dl className="po-totals">
        <div><dt>Subtotal</dt><dd>{money(po.subtotal)}</dd></div>
        {Number(po.courier_charges) > 0 && <div><dt>Courier / other charges</dt><dd>{money(po.courier_charges)}</dd></div>}
        <div><dt>GST</dt><dd>{money(String(gst))}</dd></div>
        {Number(po.round_off) !== 0 && <div><dt>Round-off</dt><dd>{money(po.round_off)}</dd></div>}
        <div className="grand"><dt>Grand total</dt><dd>{money(po.grand_total)}</dd></div>
      </dl>
    </section>
    {superAdmin && token && ["ISSUED", "PARTIALLY_FULFILLED", "FULFILLED", "CLOSED"].includes(status) && <PoPaymentsPanel token={token} poId={poId} />}
    {po.special_instructions && <section className="po-card"><h2>Special instructions</h2><p>{po.special_instructions}</p></section>}
  </section>;
}
