import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { addQuotationLine, createQuotationRevision, deleteQuotation, deleteQuotationLine, getQuotation, quotationHistory, transitionQuotation, updateQuotation, updateQuotationLine, type Quotation, type QuotationLine } from "../api/quotations";
import { useAuth } from "../auth/AuthContext";
import { RefreshGstin } from "../components/RefreshGstin";
import { StatusPill } from "../components/RegisterRow";

const money = (value?: string | null) => `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (value?: string | null) => Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 4 });
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const addressLine = (a?: Record<string, string> | null) => a ? [a.label, a.address_line_1, a.address_line_2, a.city, a.state, a.postal_code].filter(Boolean).join(", ") : "—";

function Field({ label, children }: { label: string; children?: React.ReactNode }) {
  return <div className="po-field"><dt>{label}</dt><dd>{children || "—"}</dd></div>;
}

function linePayload(data: FormData, line?: QuotationLine, rates?: { cgst: string; sgst: string; igst: string }) {
  return {
    product_id: line?.product_id,
    description: line?.product_id ? undefined : data.get("description"),
    model_number: String(data.get("model") ?? "").trim() || undefined,
    hsn_code: String(data.get("hsn") ?? "").trim() || undefined,
    unit_text: line?.product_id ? undefined : data.get("unit_text"),
    quantity: data.get("quantity"), quoted_rate: data.get("rate"), discount_percent: data.get("discount") || "0",
    cgst_percent: line?.cgst_percent ?? rates?.cgst ?? "0", sgst_percent: line?.sgst_percent ?? rates?.sgst ?? "0", igst_percent: line?.igst_percent ?? rates?.igst ?? "0",
  };
}

export function QuotationDetailPage() {
  const { quotationId = "" } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const [quote, setQuote] = useState<Quotation | null>(null);
  const [history, setHistory] = useState<Quotation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!token) return;
    try { setQuote(await getQuotation(token, quotationId)); setHistory(await quotationHistory(token, quotationId)); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load the quotation."); }
  }, [token, quotationId]);
  useEffect(() => { void load(); }, [load]);
  const superAdmin = Boolean(user?.roles.some((r) => r.name === "SUPER-ADMIN"));

  async function run(task: () => Promise<unknown>, failure: string) {
    try { setError(null); await task(); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : failure); }
  }
  const act = (action: string) => token && run(() => transitionQuotation(token, quotationId, action, `${action} from quotation detail`), "The action could not be completed.");
  async function revise() {
    if (!token) return;
    try { const next = await createQuotationRevision(token, quotationId, "Customer requested revision"); navigate(`/quotations/${next.id}`); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to create the revision."); }
  }
  async function remove() {
    if (!token) return;
    try { await deleteQuotation(token, quotationId); navigate("/quotation-register"); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to delete the quotation."); }
  }
  function editHeader(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token) return;
    const d = new FormData(event.currentTarget);
    void run(() => updateQuotation(token, quotationId, { subject: d.get("subject"), validity_date: d.get("validity") || undefined }), "Unable to save.");
  }
  function saveLine(event: FormEvent<HTMLFormElement>, line: QuotationLine) {
    event.preventDefault(); if (!token) return;
    const d = new FormData(event.currentTarget);
    void run(async () => { await updateQuotationLine(token, quotationId, line.id, linePayload(d, line)); setEditing(null); }, "Unable to save the line.");
  }
  function addLine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token || !quote) return;
    const form = event.currentTarget; const d = new FormData(form);
    const first = quote.lines[0];
    const rates = { cgst: first?.cgst_percent ?? "0", sgst: first?.sgst_percent ?? "0", igst: first?.igst_percent ?? "0" };
    void run(async () => { await addQuotationLine(token, quotationId, linePayload(d, undefined, rates)); form.reset(); }, "Unable to add the line.");
  }
  if (!quote) return <section className="po-detail"><p>{error ?? "Loading…"}</p></section>;

  const status = quote.status;
  const draft = status === "DRAFT";
  const canDelete = !["ISSUED", "ACCEPTED"].includes(status) || superAdmin;
  const isRailway = quote.business_scope === "RAILWAY";
  const gst = Number(quote.cgst_amount) + Number(quote.sgst_amount) + Number(quote.igst_amount);
  return <section className="po-detail">
    <Link className="po-back" to="/quotation-register">← Quotation register</Link>
    <header className="po-detail-head">
      <div><span className="po-eyebrow">QUOTATION · REVISION {quote.revision_number}{quote.is_latest ? " · LATEST" : ""}</span><h1>{quote.quotation_number}</h1><p>{quote.subject}</p></div>
      <div className="po-detail-status"><StatusPill status={status} /><strong>{money(quote.grand_total)}</strong><small>Grand total (incl. GST)</small></div>
    </header>
    {error && <p role="alert" className="po-error">{error}</p>}

    <div className="po-actions">
      {draft && <button className="button-primary" onClick={() => void act("SUBMIT")}>Submit for approval</button>}
      {status === "SUBMITTED" && superAdmin && <button className="button-primary" onClick={() => void act("APPROVE")}>Approve</button>}
      {status === "APPROVED" && superAdmin && <button className="button-primary" onClick={() => void act("ISSUE")}>Issue to customer</button>}
      {status === "ISSUED" && <><button className="button-primary" onClick={() => void act("ACCEPT")}>Customer accepted</button><button className="button-secondary" onClick={() => void act("REJECT")}>Customer rejected</button></>}
      {quote.is_latest && ["ISSUED", "ACCEPTED", "REJECTED", "EXPIRED"].includes(status) && <button className="button-secondary" onClick={() => void revise()}>Create revision</button>}
      {["DRAFT", "SUBMITTED", "APPROVED", "ISSUED"].includes(status) && superAdmin && <button className="button-secondary" onClick={() => void act("CANCEL")}>Cancel quotation</button>}
      {canDelete && quote.is_latest && <button type="button" className="danger" onClick={() => setDeleting((v) => !v)}>Delete</button>}
    </div>
    {deleting && <div className="delete-panel" role="alertdialog" aria-label="Delete quotation">
      <strong>Delete {quote.quotation_number} / Revision {quote.revision_number}?</strong>
      <p>It is removed from the system. A copy of its details is kept in the audit log.</p>
      <div className="po-actions"><button className="danger" onClick={() => void remove()}>Yes, delete</button><button className="button-secondary" onClick={() => setDeleting(false)}>Keep it</button></div>
    </div>}

    <div className="po-grid">
      <section className="po-card"><h2>Quotation details</h2>
        {draft ? <form onSubmit={editHeader} className="po-inline-form">
          <label>Subject<input name="subject" aria-label="Edit subject" defaultValue={quote.subject} required /></label>
          <label>Valid until<input name="validity" aria-label="Edit validity date" type="date" defaultValue={quote.validity_date ?? ""} /></label>
          <button className="button-secondary">Save</button></form> : null}
        <dl>
          <Field label="Quotation date">{date(quote.quotation_date)}</Field><Field label="Valid until">{date(quote.validity_date)}</Field>
          <Field label="Place of supply">{`${quote.place_of_supply_state} (${quote.place_of_supply_state_code})`}</Field>
          <Field label="Tax">{quote.tax_mode === "INTER_STATE" ? "Inter-state (IGST)" : "Intra-state (CGST + SGST)"}</Field>
          <Field label="Payment terms">{quote.payment_terms_snapshot?.name}</Field>
        </dl></section>
      <section className="po-card"><h2>Reference</h2><dl>
        <Field label="Reference">{quote.custom_reference}</Field><Field label="LOA number">{quote.loa_number_snapshot}</Field>
        <Field label="Project">{quote.project_name_snapshot}</Field>
        <Field label="Customer's enquiry">{[quote.enquiry_reference, quote.enquiry_date ? date(quote.enquiry_date) : ""].filter(Boolean).join(" · ")}</Field>
      </dl></section>
      <section className="po-card"><h2>Customer</h2><dl>
        <Field label="Name">{quote.customer_snapshot?.legal_name}</Field>
        {isRailway && <><Field label="Division">{quote.division_snapshot?.name}</Field><Field label="Addressed to">{quote.authority_snapshot?.name}</Field></>}
        <Field label="GSTIN">{quote.customer_gst_snapshot?.gstin}</Field>
      </dl>{token && <RefreshGstin token={token} path={`/quotations/${quotationId}`} gstin={quote.customer_gst_snapshot?.gstin} draft={draft} onDone={load} hideValue />}</section>
      <section className="po-card"><h2>Bill to & Ship to</h2><dl>
        <Field label="Bill to">{addressLine(quote.bill_to_snapshot)}</Field><Field label="Ship to">{addressLine(quote.ship_to_snapshot ?? quote.bill_to_snapshot)}</Field>
      </dl></section>
    </div>

    <section className="po-card po-items"><h2>Items quoted</h2>
      <div className="table-container"><table className="contract-table"><thead><tr><th>#</th><th>Description</th><th>Model / Part No.</th><th>HSN / SAC</th><th className="num">Qty</th><th>UOM</th><th className="num">Rate</th><th className="num">Disc %</th><th className="num">Amount</th>{draft && <th />}</tr></thead>
        <tbody>{quote.lines.map((x) => editing === x.id
          ? <tr key={x.id}><td colSpan={10}><form onSubmit={(e) => saveLine(e, x)} className="po-line-edit">
              <input name="description" aria-label={`Description line ${x.line_number}`} defaultValue={x.description_snapshot} required />
              <input name="model" placeholder="Model / Part No." defaultValue={x.model_snapshot ?? ""} />
              <input name="hsn" placeholder="HSN / SAC" defaultValue={x.hsn_snapshot ?? ""} />
              <input name="unit_text" placeholder="UOM" defaultValue={x.unit_snapshot} required />
              <input name="quantity" placeholder="Qty" defaultValue={x.quantity} required />
              <input name="rate" placeholder="Rate" defaultValue={x.quoted_rate} required />
              <input name="discount" placeholder="Disc %" defaultValue={x.discount_percent} />
              <button className="button-primary">Save</button><button type="button" className="button-secondary" onClick={() => setEditing(null)}>Cancel</button></form></td></tr>
          : <tr key={x.id}><td>{x.line_number}</td><td>{x.description_snapshot}</td><td>{x.model_snapshot ?? "—"}</td><td>{x.hsn_snapshot ?? "—"}</td><td className="num">{num(x.quantity)}</td><td>{x.unit_snapshot}</td><td className="num">{money(x.quoted_rate)}</td><td className="num">{num(x.discount_percent)}</td><td className="num">{money(x.taxable_amount)}</td>
            {draft && <td className="po-row-actions"><button type="button" className="button-secondary" onClick={() => setEditing(x.id)}>Edit</button>{quote.lines.length > 1 && <button type="button" className="button-secondary" onClick={() => token && void run(() => deleteQuotationLine(token, quotationId, x.id), "Unable to delete the line.")}>Remove</button>}</td>}</tr>)}</tbody></table></div>
      {draft && <form onSubmit={addLine} className="po-line-edit po-line-add" aria-label="Add line">
        <strong>Add an item</strong>
        <input name="description" placeholder="Description" required />
        <input name="model" placeholder="Model / Part No." />
        <input name="hsn" placeholder="HSN / SAC" />
        <input name="unit_text" placeholder="UOM" required />
        <input name="quantity" placeholder="Quantity" required />
        <input name="rate" placeholder="Rate" required />
        <input name="discount" placeholder="Disc %" />
        <button className="button-primary">Add line</button></form>}
      <dl className="po-totals">
        <div><dt>Subtotal</dt><dd>{money(quote.subtotal)}</dd></div>
        {Number(quote.discount_amount) > 0 && <div><dt>Discount</dt><dd>− {money(quote.discount_amount)}</dd></div>}
        <div><dt>Taxable amount</dt><dd>{money(quote.taxable_amount)}</dd></div>
        <div><dt>GST</dt><dd>{money(String(gst))}</dd></div>
        {Number(quote.round_off) !== 0 && <div><dt>Round-off</dt><dd>{money(quote.round_off)}</dd></div>}
        <div className="grand"><dt>Grand total</dt><dd>{money(quote.grand_total)}</dd></div>
      </dl>
      <p className="po-words">{quote.amount_in_words}</p>
    </section>

    {history.length > 0 && <section className="po-card"><h2>Revision history</h2><ul className="po-history">{history.map((x) => <li key={x.id}><Link to={`/quotations/${x.id}`}>{x.quotation_number} / Revision {x.revision_number}</Link> <StatusPill status={x.status} />{x.is_latest && <small> Latest</small>}</li>)}</ul></section>}
  </section>;
}
