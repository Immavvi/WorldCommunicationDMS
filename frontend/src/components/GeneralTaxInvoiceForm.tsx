import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { createGeneralInvoice, type TaxInvoice } from "../api/invoicing";
import { getCurrentModelPrices, listMasterData, type MasterRecord } from "../api/masterData";
import { QuickAddAddress } from "./QuickAddAddress";
import { useGstStates } from "./useGstStates";
import { todayLocal } from "../utils/today";

type Line = { modelId: string; description: string; hsn: string; unit: string; quantity: string; rate: string; gst: string };
const blankLine = (): Line => ({ modelId: "", description: "", hsn: "", unit: "", quantity: "1", rate: "", gst: "18" });
const text = (record: MasterRecord, key: string) => String(record.data[key] ?? "");
const money = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const addressText = (a: MasterRecord) => [text(a, "label"), text(a, "address_line_1"), text(a, "city"), text(a, "state")].filter(Boolean).join(", ");

/**
 * General-customer Tax Invoice. No project and no LOA: the customer and their addresses come from
 * Master Data, goods can be picked from the product catalogue (its current price fills the rate,
 * which stays editable), and the issuer, GST registration and bank are World Communication's.
 * The server recalculates everything.
 */
export function GeneralTaxInvoiceForm({ token, onCreated }: { token: string; onCreated: (invoice: TaxInvoice) => Promise<void> | void }) {
  const states = useGstStates(token);
  const [customers, setCustomers] = useState<MasterRecord[]>([]);
  const [addresses, setAddresses] = useState<MasterRecord[]>([]);
  const [models, setModels] = useState<MasterRecord[]>([]);
  const [categories, setCategories] = useState<MasterRecord[]>([]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [hsnCodes, setHsnCodes] = useState<MasterRecord[]>([]);
  const [units, setUnits] = useState<MasterRecord[]>([]);
  const [paymentTerms, setPaymentTerms] = useState<MasterRecord[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [billId, setBillId] = useState("");
  const [shipId, setShipId] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [termId, setTermId] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, a, m, c, h, u, t, pr] = await Promise.all([listMasterData(token, "parties"), listMasterData(token, "party-addresses"), listMasterData(token, "product-models"), listMasterData(token, "product-categories"), listMasterData(token, "hsn-codes"), listMasterData(token, "units"), listMasterData(token, "payment-terms"), getCurrentModelPrices(token)]);
    setCustomers(p.items.filter((x) => x.is_active && (x.data.roles as string[] | undefined)?.includes("CUSTOMER")));
    setAddresses(a.items.filter((x) => x.is_active)); setModels(m.items.filter((x) => x.is_active)); setCategories(c.items);
    setHsnCodes(h.items.filter((x) => x.is_active)); setUnits(u.items.filter((x) => x.is_active)); setPaymentTerms(t.items.filter((x) => x.is_active)); setPrices(pr);
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const customerAddresses = addresses.filter((x) => text(x, "party_id") === customerId);
  const stateOf = (addressId: string) => text(customerAddresses.find((x) => x.id === addressId) ?? ({ data: {} } as MasterRecord), "state_code");
  function pickCustomer(id: string) {
    setCustomerId(id);
    const own = addresses.filter((x) => text(x, "party_id") === id);
    const first = own.find((x) => x.data.is_default)?.id ?? own[0]?.id ?? "";
    setBillId(first); setShipId(""); setStateCode(text(own.find((x) => x.id === first) ?? ({ data: {} } as MasterRecord), "state_code"));
  }
  function pickModel(index: number, modelId: string) {
    const model = models.find((x) => x.id === modelId);
    if (!model) { patch(index, { modelId: "" }); return; }
    const category = categories.find((c) => c.id === model.data.category_id);
    const hsn = hsnCodes.find((h) => h.id === category?.data.hsn_code_id);
    setLines((current) => current.map((l, i) => (i !== index ? l : {
      ...l, modelId, description: l.description || [text(model, "name") || text(model, "model_number"), text(model, "description")].filter(Boolean).join(" — "),
      hsn: hsn ? text(hsn, "code") : l.hsn, rate: prices[model.id] ?? l.rate,
    })));
  }
  const patch = (index: number, change: Partial<Line>) => setLines((current) => current.map((line, i) => (i === index ? { ...line, ...change } : line)));
  const amount = (line: Line) => (Number(line.quantity) || 0) * (Number(line.rate) || 0);
  const subtotal = lines.reduce((sum, line) => sum + amount(line), 0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const state = states.find((s) => s.code === (stateCode || stateOf(shipId || billId)));
    if (!customerId || !billId) { setError("Choose the customer and the bill-to address."); return; }
    setBusy(true); setError(null);
    try {
      const created = await createGeneralInvoice(token, {
        invoice_date: date, customer_party_id: customerId, bill_to_party_address_id: billId, ship_to_party_address_id: shipId || undefined,
        payment_term_id: termId || undefined,
        place_of_supply_state: state?.name, place_of_supply_state_code: state?.code,
        lines: lines.map((l) => ({ description: l.description, hsn_code: l.hsn, unit: l.unit, quantity: l.quantity, rate: l.rate || "0", gst_percent: l.gst })),
      });
      setCustomerId(""); setBillId(""); setShipId(""); setStateCode(""); setTermId(""); setLines([blankLine()]);
      await onCreated(created);
    } catch (exception) { setError(exception instanceof ApiError ? exception.message : "Unable to create the Tax Invoice."); }
    finally { setBusy(false); }
  }

  return <form onSubmit={(event) => void submit(event)} className="po-form">
    <div className="po-form-head"><h2>Tax Invoice — General customer</h2><p>Issued by World Communication. Customers and their addresses are kept in Master Data → Customers / Vendors / OEMs. GST is intra-/inter-state automatically.</p></div>
    <fieldset className="form-section"><legend>Customer and date</legend>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="md:col-span-2">Customer<select value={customerId} onChange={(e) => pickCustomer(e.target.value)} required><option value="">Select customer</option>{customers.map((c) => <option key={c.id} value={c.id}>{text(c, "legal_name")}</option>)}</select></label>
        <label>Invoice date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        <label>Payment terms (sets the due date)<select value={termId} onChange={(e) => setTermId(e.target.value)}><option value="">— None —</option>{paymentTerms.map((x) => <option key={x.id} value={x.id}>{text(x, "name") || text(x, "code")}</option>)}</select></label>
      </div>
      {customers.length === 0 && <p className="form-section-hint">No customer yet. Add one under <Link to="/master-data">Master Data</Link> (Customers / Vendors / OEMs).</p>}
    </fieldset>
    <fieldset className="form-section"><legend>Bill to and ship to</legend>
      <div className="grid gap-3 md:grid-cols-2">
        <label>Bill to<select value={billId} onChange={(e) => { setBillId(e.target.value); setStateCode(stateOf(shipId || e.target.value)); }} required disabled={!customerId}><option value="">{customerId && customerAddresses.length === 0 ? "No address yet — add one" : "Select address"}</option>{customerAddresses.map((x) => <option key={x.id} value={x.id}>{addressText(x)}</option>)}</select></label>
        <label>Ship to<select value={shipId} onChange={(e) => { setShipId(e.target.value); setStateCode(stateOf(e.target.value || billId)); }} disabled={!customerId}><option value="">Same as bill-to</option>{customerAddresses.map((x) => <option key={x.id} value={x.id}>{addressText(x)}</option>)}</select></label>
      </div>
      {customerId && <QuickAddAddress token={token} kind="party" ownerId={customerId} purpose="ANY" onSaved={async (id) => { await load(); setBillId((current) => current || id); }} />}
      <label className="mt-3 block">Place of supply<select value={stateCode} onChange={(e) => setStateCode(e.target.value)} required><option value="">Select state</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}</select></label>
    </fieldset>
    <fieldset className="form-section"><legend>Description of goods</legend>
      <p className="form-section-hint">Pick a product from the catalogue to fill its description, HSN and current price, or type the line yourself.</p>
      {lines.map((line, index) => <div key={index} className="grid gap-2 md:grid-cols-2">
        <select aria-label="Catalogue model" value={line.modelId} onChange={(e) => pickModel(index, e.target.value)}><option value="">— Type below / pick a catalogue model —</option>{models.map((m) => <option key={m.id} value={m.id}>{text(m, "model_number")}{text(m, "name") ? ` — ${text(m, "name")}` : ""}</option>)}</select>
        <textarea aria-label="Description" rows={2} placeholder="Description of goods / services" value={line.description} onChange={(e) => patch(index, { description: e.target.value })} required />
        <div className="grid gap-2 md:col-span-2 md:grid-cols-[1.2fr_.8fr_.7fr_.8fr_.6fr_1fr_auto]">
          <select aria-label="HSN/SAC" value={line.hsn} onChange={(e) => patch(index, { hsn: e.target.value })} required><option value="">HSN / SAC</option>{hsnCodes.map((h) => <option key={h.id} value={text(h, "code")}>{text(h, "code")} — {text(h, "description")}</option>)}</select>
          <select aria-label="UOM" value={line.unit} onChange={(e) => patch(index, { unit: e.target.value })} required><option value="">— Select UOM —</option>{units.map((u) => <option key={u.id} value={text(u, "name")}>{text(u, "name")}</option>)}</select>
          <input aria-label="Quantity" type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={(e) => patch(index, { quantity: e.target.value })} required />
          <input aria-label="Rate" type="number" min="0" step="0.01" placeholder="Rate" value={line.rate} onChange={(e) => patch(index, { rate: e.target.value })} required />
          <input aria-label="GST %" type="number" min="0" max="100" step="0.01" value={line.gst} onChange={(e) => patch(index, { gst: e.target.value })} required />
          <output aria-label="Amount" className="self-center text-right">₹{money(amount(line))}</output>
          {lines.length > 1 ? <button type="button" onClick={() => setLines((c) => c.filter((_, i) => i !== index))}>Remove</button> : <span />}
        </div>
      </div>)}
      <p className="form-section-hint">Columns: HSN/SAC · UOM · Quantity · Rate · GST % · Amount. Subtotal ₹{money(subtotal)} (display only; the server calculates the invoice).</p>
      <button type="button" onClick={() => setLines((c) => [...c, blankLine()])}>+ Add line</button>
    </fieldset>
    <div className="form-section sticky-actions">{error && <p className="settings-feedback error" role="alert">{error}</p>}<button disabled={busy || !customerId}>{busy ? "Creating…" : "Create draft Tax Invoice"}</button></div>
  </form>;
}
