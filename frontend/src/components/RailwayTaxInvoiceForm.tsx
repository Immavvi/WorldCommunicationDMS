import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import { ApiError } from "../api/client";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { createRailwayInvoice, type TaxInvoice } from "../api/invoicing";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { QuickAddAddress } from "./QuickAddAddress";
import { useGstStates } from "./useGstStates";
import { todayLocal } from "../utils/today";

type Line = { hsn: string; unit: string; quantity: string; rate: string; gst: string };
const blankLine = (): Line => ({ hsn: "", unit: "LOT", quantity: "1", rate: "", gst: "18" });
const text = (record: MasterRecord, key: string) => String(record.data[key] ?? "");
const money = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Railway Tax Invoice: raised from the LOA. Billed to the division's Sr.DSTE, shipped to the
 * consignee. The description is the LOA's work description; HSN comes from the master, quantity
 * and rate are typed, and the amount is calculated. The server recalculates everything.
 */
export function RailwayTaxInvoiceForm({ token, onCreated }: { token: string; onCreated: (invoice: TaxInvoice) => Promise<void> | void }) {
  const states = useGstStates(token);
  const [loas, setLoas] = useState<Loa[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [authorities, setAuthorities] = useState<MasterRecord[]>([]);
  const [addresses, setAddresses] = useState<MasterRecord[]>([]);
  const [hsnCodes, setHsnCodes] = useState<MasterRecord[]>([]);
  const [units, setUnits] = useState<MasterRecord[]>([]);
  const [paymentTerms, setPaymentTerms] = useState<MasterRecord[]>([]);
  const [paymentTermId, setPaymentTermId] = useState("");
  const [loaId, setLoaId] = useState("");
  const [billAuthority, setBillAuthority] = useState("");
  const [billAddress, setBillAddress] = useState("");
  const [shipAuthority, setShipAuthority] = useState("");
  const [shipAddress, setShipAddress] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [l, p, a, ad, h, u, pt] = await Promise.all([listLoas(token), listProjects(token), listMasterData(token, "railway-authorities"), listMasterData(token, "railway-authority-addresses"), listMasterData(token, "hsn-codes"), listMasterData(token, "units"), listMasterData(token, "payment-terms")]);
    setPaymentTerms(pt.items.filter((x) => x.is_active));
    setLoas(l); setProjects(p); setAuthorities(a.items.filter((x) => x.is_active)); setAddresses(ad.items.filter((x) => x.is_active));
    setHsnCodes(h.items.filter((x) => x.is_active)); setUnits(u.items.filter((x) => x.is_active));
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const railwayLoas = useMemo(() => loas.filter((l) => projects.find((p) => p.id === l.project_id)?.business_scope === "RAILWAY"), [loas, projects]);
  const loa = railwayLoas.find((l) => l.id === loaId);
  const divisionAuthorities = authorities.filter((a) => loa?.railway_division_id && text(a, "division_id") === loa.railway_division_id);
  const addressesOf = (authorityId: string) => addresses.filter((x) => text(x, "authority_id") === authorityId);
  const authorityLabel = (a: MasterRecord) => text(a, "designation") || text(a, "name");

  function pickLoa(id: string) {
    setLoaId(id); setBillAuthority(""); setBillAddress(""); setShipAuthority(""); setShipAddress("");
    const chosen = railwayLoas.find((l) => l.id === id);
    const pool = authorities.filter((a) => chosen?.railway_division_id && text(a, "division_id") === chosen.railway_division_id);
    const sr = pool.find((a) => /sr\.?\s*dste/i.test(authorityLabel(a)));
    const bill = pool.find((a) => a.id === chosen?.bill_to_authority_id) ?? sr;
    if (bill) pickBill(bill.id);
    const consignee = pool.find((a) => a.id === chosen?.consignee_authority_id);
    if (consignee) pickShip(consignee.id);
  }
  function pickBill(id: string) { setBillAuthority(id); setBillAddress(addressesOf(id).find((x) => x.data.is_default)?.id ?? addressesOf(id)[0]?.id ?? ""); }
  function pickShip(id: string) { setShipAuthority(id); const found = addressesOf(id); setShipAddress(found.find((x) => x.data.is_default)?.id ?? found[0]?.id ?? ""); setStateCode((current) => current || text(found[0] ?? ({ data: {} } as MasterRecord), "state_code")); }
  const patch = (index: number, change: Partial<Line>) => setLines((current) => current.map((line, i) => (i === index ? { ...line, ...change } : line)));
  const amount = (line: Line) => (Number(line.quantity) || 0) * (Number(line.rate) || 0);
  const subtotal = lines.reduce((sum, line) => sum + amount(line), 0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loa) return;
    const state = states.find((s) => s.code === stateCode);
    if (!billAddress || !shipAddress || !state) { setError("Choose the bill-to and consignee addresses and the place of supply."); return; }
    setBusy(true); setError(null);
    try {
      const created = await createRailwayInvoice(token, {
        invoice_date: date, loa_id: loa.id, bill_to_railway_address_id: billAddress, ship_to_railway_address_id: shipAddress,
        payment_term_id: paymentTermId || undefined, place_of_supply_state: state.name, place_of_supply_state_code: state.code,
        lines: lines.map((l) => ({ hsn_code: l.hsn, unit: l.unit, quantity: l.quantity, rate: l.rate || "0", gst_percent: l.gst })),
      });
      setLoaId(""); setBillAuthority(""); setBillAddress(""); setShipAuthority(""); setShipAddress(""); setStateCode(""); setPaymentTermId(""); setLines([blankLine()]);
      await onCreated(created);
    } catch (exception) { setError(exception instanceof ApiError ? exception.message : "Unable to create the Railway Tax Invoice."); }
    finally { setBusy(false); }
  }

  const authorityPicker = (value: string, onPick: (id: string) => void, label: string) => (
    <label>{label}<select value={value} onChange={(e) => onPick(e.target.value)} required disabled={!loa}><option value="">Select</option>{divisionAuthorities.map((a) => <option key={a.id} value={a.id}>{authorityLabel(a)}</option>)}</select></label>);
  const addressPicker = (authorityId: string, value: string, onPick: (id: string) => void, purpose: "BILL_TO" | "SHIP_TO") => authorityId ? (
    <div className="railway-address">
      <select aria-label="Address" value={value} onChange={(e) => onPick(e.target.value)} required><option value="">{addressesOf(authorityId).length ? "Select address" : "No address yet — add one"}</option>{addressesOf(authorityId).map((x) => <option key={x.id} value={x.id}>{text(x, "label")} — {text(x, "city")}, {text(x, "state")}</option>)}</select>
      <QuickAddAddress token={token} kind="railway" ownerId={authorityId} purpose={purpose} onSaved={async (id) => { await load(); onPick(id); }} />
    </div>) : null;

  return <form onSubmit={(event) => void submit(event)} className="po-form">
    <div className="po-form-head"><h2>Railway Tax Invoice</h2><p>Raised from the LOA. Billed to the division's Sr.DSTE and shipped to the consignee; GST is intra-/inter-state automatically.</p></div>
    <fieldset className="form-section"><legend>LOA and date</legend>
      <div className="grid gap-3 md:grid-cols-3">
        <label>LOA<select value={loaId} onChange={(e) => pickLoa(e.target.value)} required><option value="">Select LOA</option>{railwayLoas.map((l) => <option key={l.id} value={l.id}>LOA {l.loa_number} — {projects.find((p) => p.id === l.project_id)?.name}</option>)}</select></label>
        <label>Invoice date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        <label>Payment terms (sets the due date)<select value={paymentTermId} onChange={(e) => setPaymentTermId(e.target.value)} aria-label="Payment terms"><option value="">— None —</option>{paymentTerms.map((x) => <option key={x.id} value={x.id}>{text(x, "name") || text(x, "code")}</option>)}</select></label>
        <label>Agreement No.<input value={loa?.agreement_number ?? ""} readOnly placeholder="Set in Master Data → LOA Agreement Nos." /></label>
      </div>
    </fieldset>
    <fieldset className="form-section"><legend>Bill to and ship to</legend>
      <div className="grid gap-3 md:grid-cols-2">
        <div>{authorityPicker(billAuthority, pickBill, "Bill to")}{addressPicker(billAuthority, billAddress, setBillAddress, "BILL_TO")}</div>
        <div>{authorityPicker(shipAuthority, pickShip, "Ship to consignee")}{addressPicker(shipAuthority, shipAddress, setShipAddress, "SHIP_TO")}</div>
      </div>
      <label className="mt-3 block">Place of supply<select value={stateCode} onChange={(e) => setStateCode(e.target.value)} required><option value="">Select state</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}</select></label>
    </fieldset>
    <fieldset className="form-section"><legend>Description of goods</legend>
      <p className="form-section-hint">{loa?.description ? loa.description : loa ? "This LOA has no work description — add it on the LOA first." : "Select an LOA to load its work description."}</p>
      {lines.map((line, index) => <div key={index} className="grid gap-2 md:grid-cols-[1.2fr_.8fr_.7fr_.8fr_.6fr_1fr_auto]">
        <select aria-label="HSN/SAC" value={line.hsn} onChange={(e) => patch(index, { hsn: e.target.value })} required><option value="">HSN / SAC</option>{hsnCodes.map((h) => <option key={h.id} value={text(h, "code")}>{text(h, "code")} — {text(h, "description")}</option>)}</select>
        <select aria-label="UOM" value={line.unit} onChange={(e) => patch(index, { unit: e.target.value })}>{!units.some((u) => text(u, "name") === line.unit) && <option value={line.unit}>{line.unit}</option>}{units.map((u) => <option key={u.id} value={text(u, "name")}>{text(u, "name")}</option>)}</select>
        <input aria-label="Quantity" type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={(e) => patch(index, { quantity: e.target.value })} required />
        <input aria-label="Rate" type="number" min="0" step="0.01" placeholder="Rate" value={line.rate} onChange={(e) => patch(index, { rate: e.target.value })} required />
        <input aria-label="GST %" type="number" min="0" max="100" step="0.01" value={line.gst} onChange={(e) => patch(index, { gst: e.target.value })} required />
        <output aria-label="Amount" className="self-center text-right">₹{money(amount(line))}</output>
        {lines.length > 1 ? <button type="button" onClick={() => setLines((c) => c.filter((_, i) => i !== index))}>Remove</button> : <span />}
      </div>)}
      <p className="form-section-hint">Columns: HSN/SAC · UOM · Quantity · Rate · GST % · Amount. Subtotal ₹{money(subtotal)} (display only; the server calculates the invoice).</p>
      <button type="button" onClick={() => setLines((c) => [...c, blankLine()])}>+ Add line</button>
    </fieldset>
    <div className="form-section">{error && <p className="settings-feedback error" role="alert">{error}</p>}<button disabled={busy || !loa}>{busy ? "Creating…" : "Create draft Railway Tax Invoice"}</button></div>
  </form>;
}
