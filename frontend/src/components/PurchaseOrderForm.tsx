import { FormEvent, useEffect, useMemo, useState } from "react";
import { type Loa, type Project } from "../api/contracts";
import { createMasterData, type MasterRecord, type TermsVersion } from "../api/masterData";
import { ApiError } from "../api/client";
import { getCommitments, type Commitment } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { FormField, FormSection } from "./FormField";
import { todayLocal } from "../utils/today";

export type PoFormLookups = {
  vendors: MasterRecord[]; organizations: MasterRecord[]; addresses: MasterRecord[]; units: MasterRecord[];
  paymentTerms: MasterRecord[]; termsVersions: TermsVersion[]; projects: Project[]; loas: Loa[];
  hsnCodes?: MasterRecord[]; catalogue?: { models: MasterRecord[]; makes: MasterRecord[]; parties: MasterRecord[]; categories: MasterRecord[]; prices: Record<string, string> };
  requirements?: { id: string; requirement_number: string; project_id: string; status: string }[];
};
type Row = { modelId: string; description: string; model: string; unit_id: string; quantity: string; rate: string; source: string; hsn: string; discount: string };
const blankRow = (unit: string): Row => ({ modelId: "", description: "", model: "", unit_id: unit, quantity: "", rate: "", source: "", hsn: "", discount: "" });
const label = (r: MasterRecord) => String(r.data.legal_name ?? r.data.name ?? r.data.label ?? r.id);
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const addressText = (r: MasterRecord) => [r.data.address_line_1, r.data.address_line_2, r.data.city, r.data.state, r.data.postal_code].filter(Boolean).join(", ") || label(r);

export function PurchaseOrderForm({ lookups, onCreate, onAddressAdded }: { lookups: PoFormLookups; onCreate: (payload: Record<string, unknown>) => Promise<boolean | void>; onAddressAdded?: () => Promise<void> }) {
  const { token } = useAuth();
  const { vendors, organizations, addresses, units, paymentTerms, termsVersions, projects, loas } = lookups;
  const hsnCodes = lookups.hsnCodes ?? [];
  const catalogue = lookups.catalogue;
  const catalogueModels = (catalogue?.models ?? []).filter((m) => m.is_active);
  const makeName = (makeId: string) => { const make = catalogue?.makes.find((m) => m.id === makeId); return String(catalogue?.parties.find((p) => p.id === make?.data.party_id)?.data.legal_name ?? "—"); };
  const makeIds = [...new Set(catalogueModels.map((m) => String(m.data.oem_profile_id)))];
  const [requirementId, setRequirementId] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [loaId, setLoaId] = useState("");
  const [projectId, setProjectId] = useState("");
  const requirements = (lookups.requirements ?? []).filter((r) => r.status === "APPROVED" && (!projectId || r.project_id === projectId));
  const [rows, setRows] = useState<Row[]>([blankRow("")]);
  const [taxMode, setTaxMode] = useState("INTER_STATE");
  const [courier, setCourier] = useState("");
  const [gstRate, setGstRate] = useState("18");
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [busy, setBusy] = useState(false);
  const [organizationId, setOrganizationId] = useState("");
  const [shipId, setShipId] = useState("");
  const [billId, setBillId] = useState("");
  const [termsId, setTermsId] = useState("");
  const [addingShip, setAddingShip] = useState(false);
  const [shipError, setShipError] = useState<string | null>(null);
  const [newShip, setNewShip] = useState({ label: "", line1: "", line2: "", city: "", state: "", pin: "", contact: "", phone: "", email: "" });
  useEffect(() => { if (!organizationId && organizations[0]) setOrganizationId(organizations[0].id); }, [organizations, organizationId]);
  const selectedTerms = termsVersions.find((x) => x.id === termsId);
  const vendor = vendors.find((v) => v.id === vendorId);
  const loa = loas.find((l) => l.id === loaId);

  useEffect(() => { if (token && loaId) void getCommitments(token, loaId).then(setCommitments); else setCommitments([]); }, [token, loaId]);
  useEffect(() => { if (loa) setProjectId(loa.project_id); }, [loa]);
  useEffect(() => { if (units[0]) setRows((current) => current.map((r) => (r.unit_id ? r : { ...r, unit_id: units[0].id }))); }, [units]);

  const setRow = (index: number, patch: Partial<Row>) => setRows((current) => current.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  function pickModel(index: number, modelId: string) {
    const model = catalogueModels.find((m) => m.id === modelId);
    if (!model) { setRow(index, { modelId: "" }); return; }
    const category = catalogue?.categories.find((c) => c.id === model.data.category_id);
    // The model's current catalogue price pre-fills the rate; it stays editable for a negotiated rate.
    setRows((current) => current.map((r, i) => (i !== index ? r : {
      ...r, modelId, model: String(model.data.model_number),
      description: r.description || String(model.data.name ?? model.data.model_number),
      hsn: String(category?.data.hsn_code_id ?? r.hsn),
      rate: catalogue?.prices[model.id] ?? r.rate,
    })));
  }
  function pickSource(index: number, value: string) {
    const found = commitments.find((x) => `${x.origin}:${x.contractual_item_id}` === value);
    setRows((current) => current.map((r, i) => (i !== index ? r : {
      ...r, source: value,
      description: r.description || found?.description || "",
      unit_id: found?.unit_id ?? r.unit_id,
      hsn: found?.hsn_code_id ?? r.hsn,
    })));
  }
  const amount = (r: Row) => (Number(r.quantity) || 0) * (Number(r.rate) || 0);
  const subtotal = useMemo(() => rows.reduce((sum, r) => sum + amount(r), 0), [rows]);
  const rate = Number(gstRate) || 0;
  const courierAmount = Number(courier) || 0;
  const COURIER_GST = 18;
  const itemGst = subtotal * rate / 100;
  const courierGst = courierAmount * COURIER_GST / 100;
  const gst = itemGst + courierGst;
  const billTo = addresses.filter((a) => ["BILL_TO", "OFFICE", "REGISTERED"].includes(String(a.data.address_type)) && (!organizationId || a.data.organization_id === organizationId));
  const shipTo = addresses.filter((a) => ["SHIP_TO", "OFFICE", "REGISTERED"].includes(String(a.data.address_type)) && (!organizationId || a.data.organization_id === organizationId));

  async function saveShipTo() {
    if (!token || !organizationId) return;
    const { label: name, line1, line2, city, state, pin, contact, phone, email } = newShip;
    if (!name.trim() || !line1.trim() || !city.trim() || !state.trim() || !pin.trim()) { setShipError("Enter a name, address line 1, city, state and PIN."); return; }
    try {
      const created = await createMasterData(token, "organization-addresses", { organization_id: organizationId, address_type: "SHIP_TO", label: name.trim(), address_line_1: line1.trim(), address_line_2: line2.trim() || undefined, city: city.trim(), state: state.trim(), postal_code: pin.trim(), country: "India", contact_name: contact.trim() || undefined, phone: phone.trim() || undefined, email: email.trim() || undefined });
      await onAddressAdded?.();
      setShipId(created.id); setAddingShip(false); setShipError(null); setNewShip({ label: "", line1: "", line2: "", city: "", state: "", pin: "", contact: "", phone: "", email: "" });
    } catch (e) { setShipError(e instanceof ApiError ? e.message : "Unable to save the address."); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, d = new FormData(form), intra = taxMode === "INTRA_STATE";
    setBusy(true);
    try {
      const saved = await onCreate({
        po_date: d.get("po_date"), delivery_date: d.get("delivery_date") || undefined, delivery_terms: d.get("delivery_terms") || undefined,
        vendor_party_id: vendorId, project_id: projectId, loa_id: loaId || undefined, procurement_requirement_id: requirementId || undefined,
        organization_id: d.get("organization_id"), billing_organization_address_id: d.get("billing_id"), ship_to_organization_address_id: shipId || d.get("shipping_id"),
        payment_term_id: d.get("payment_term_id") || undefined, terms_version_id: d.get("terms_version_id") || undefined,
        special_instructions: d.get("special_instructions") || undefined, tax_mode: taxMode,
        round_off: d.get("round_off") || "0", courier_charges: courier || "0",
        lines: rows.map((r) => {
          const [origin, id] = r.source.split(":");
          return { description: r.description, product_model_id: r.modelId || undefined, model_number: r.modelId ? undefined : r.model || undefined, unit_id: r.unit_id, ordered_quantity: r.quantity, unit_rate: r.rate, hsn_code_id: r.hsn || undefined, discount_percent: r.discount || "0",
            cgst_percent: intra ? String(rate / 2) : "0", sgst_percent: intra ? String(rate / 2) : "0", igst_percent: intra ? "0" : String(rate),
            ...(origin === "ORIGINAL_LOA" ? { loa_item_id: id } : origin === "VARIATION" ? { variation_line_id: id } : {}) };
        }),
      });
      if (saved === false) return; // keep everything the user typed when saving fails
      form.reset(); setVendorId(""); setLoaId(""); setProjectId(""); setRequirementId(""); setRows([blankRow(units[0]?.id ?? "")]); setCourier("");
    } finally { setBusy(false); }
  }

  return <form onSubmit={submit} className="po-form" aria-label="New purchase order">
    <header className="po-form-head"><h2>New Purchase Order</h2><p>PO number is generated automatically when you save. Fields marked * are required.</p></header>
    <FormSection title="1 · Order details">
      <FormField label="PO date *"><input name="po_date" type="date" required defaultValue={todayLocal()} /></FormField>
      <FormField label="Delivery due date"><input name="delivery_date" type="date" /></FormField>
      <FormField label="Payment terms"><select name="payment_term_id" defaultValue=""><option value="">— Select —</option>{paymentTerms.map((x) => <option value={x.id} key={x.id}>{label(x)}</option>)}</select></FormField>
      <FormField label="Procurement requirement" hint="Optional; approved requirements of the project"><select aria-label="Procurement requirement" value={requirementId} onChange={(e) => setRequirementId(e.target.value)}><option value="">— None —</option>{requirements.map((x) => <option value={x.id} key={x.id}>{x.requirement_number}</option>)}</select></FormField>
      <FormField label="Delivery terms" hint="e.g. Ex-Works, FOR Destination"><input name="delivery_terms" maxLength={200} placeholder="Ex-Works" /></FormField>
      <FormField label="Currency"><input value="INR" disabled readOnly /></FormField>
    </FormSection>
    <FormSection title="2 · Supplier / Vendor">
      <FormField label="Vendor *" wide><select aria-label="Vendor" value={vendorId} onChange={(e) => setVendorId(e.target.value)} required><option value="">{vendors.length ? "— Select vendor —" : "— No vendor or OEM yet —"}</option>{vendors.map((x) => <option value={x.id} key={x.id}>{label(x)}</option>)}</select></FormField>
      {vendors.length === 0 && <p className="form-note wide">No active Vendor or OEM found. Add one under Master Data → Customers / Vendors / OEMs.</p>}
      {vendor && <dl className="party-summary"><div><dt>Company</dt><dd>{label(vendor)}</dd></div>{vendor.data.email ? <div><dt>Email</dt><dd>{String(vendor.data.email)}</dd></div> : null}{vendor.data.phone ? <div><dt>Phone</dt><dd>{String(vendor.data.phone)}</dd></div> : null}{vendor.data.pan ? <div><dt>PAN</dt><dd>{String(vendor.data.pan)}</dd></div> : null}</dl>}
    </FormSection>
    <FormSection title="3 · Bill to & Ship to" hint="Saved addresses of the buying organization.">
      <FormField label="Buyer organization *"><select name="organization_id" required value={organizationId} onChange={(e) => setOrganizationId(e.target.value)}>{organizations.map((x) => <option value={x.id} key={x.id}>{label(x)}</option>)}</select></FormField>
      <FormField label="Bill to address *"><select name="billing_id" required value={billId || billTo[0]?.id || ""} onChange={(e) => setBillId(e.target.value)}>{billTo.map((x) => <option value={x.id} key={x.id}>{addressText(x)}</option>)}</select></FormField>
      <ContactDetails title="Bill-to contact" address={billTo.find((x) => x.id === (billId || billTo[0]?.id))} />
      {(billTo.length === 0 || shipTo.length === 0) && <p className="form-note wide">The buyer organization has no saved address. Add one under Administration → Organization settings.</p>}
      <FormField label="Ship to address *" hint="Changes with each LOA — pick a saved site or add a new one."><select name="shipping_id" required value={shipId || shipTo[0]?.id || ""} onChange={(e) => setShipId(e.target.value)}>{shipTo.map((x) => <option value={x.id} key={x.id}>{addressText(x)}</option>)}</select></FormField>
      <ContactDetails title="Ship-to contact" address={shipTo.find((x) => x.id === (shipId || shipTo[0]?.id))} />
      <div className="ship-add wide-block"><button type="button" onClick={() => setAddingShip((v) => !v)}>{addingShip ? "Cancel new ship-to" : "+ Add a new ship-to address"}</button>
        {addingShip && <div className="ship-add-grid">
          <FormField label="Site name *"><input aria-label="Ship-to site name" value={newShip.label} onChange={(e) => setNewShip({ ...newShip, label: e.target.value })} placeholder="e.g. SSE/Sig Chakradharpur store" /></FormField>
          <FormField label="Address line 1 *"><input aria-label="Ship-to address line 1" value={newShip.line1} onChange={(e) => setNewShip({ ...newShip, line1: e.target.value })} /></FormField>
          <FormField label="Address line 2"><input aria-label="Ship-to address line 2" value={newShip.line2} onChange={(e) => setNewShip({ ...newShip, line2: e.target.value })} /></FormField>
          <FormField label="City *"><input aria-label="Ship-to city" value={newShip.city} onChange={(e) => setNewShip({ ...newShip, city: e.target.value })} /></FormField>
          <FormField label="State *"><input aria-label="Ship-to state" value={newShip.state} onChange={(e) => setNewShip({ ...newShip, state: e.target.value })} /></FormField>
          <FormField label="PIN *"><input aria-label="Ship-to PIN" inputMode="numeric" maxLength={10} value={newShip.pin} onChange={(e) => setNewShip({ ...newShip, pin: e.target.value })} /></FormField>
          <FormField label="Contact person"><input aria-label="Ship-to contact person" value={newShip.contact} onChange={(e) => setNewShip({ ...newShip, contact: e.target.value })} /></FormField>
          <FormField label="Phone"><input aria-label="Ship-to phone" inputMode="tel" maxLength={30} value={newShip.phone} onChange={(e) => setNewShip({ ...newShip, phone: e.target.value })} /></FormField>
          <FormField label="Email"><input aria-label="Ship-to email" type="email" value={newShip.email} onChange={(e) => setNewShip({ ...newShip, email: e.target.value })} /></FormField>
          {shipError && <p className="form-note wide" role="alert">{shipError}</p>}
          <button type="button" className="button-primary" onClick={() => void saveShipTo()}>Save and use this address</button></div>}</div>
    </FormSection>
    <FormSection title="4 · LOA / project reference" hint="Choose the LOA this purchase is made against. The project and LOA date are filled in from it.">
      <FormField label="LOA"><select aria-label="PO LOA" value={loaId} onChange={(e) => setLoaId(e.target.value)}><option value="">— No LOA (non-contract purchase) —</option>{loas.map((x) => <option value={x.id} key={x.id}>{x.loa_number}</option>)}</select></FormField>
      <FormField label="Project *"><select aria-label="PO project" value={projectId} onChange={(e) => setProjectId(e.target.value)} required disabled={Boolean(loa)}><option value="">— Select project —</option>{projects.map((x) => <option value={x.id} key={x.id}>{x.code} — {x.name}</option>)}</select></FormField>
      {loa && <dl className="party-summary"><div><dt>LOA no.</dt><dd>{loa.loa_number}</dd></div>{loa.loa_date ? <div><dt>LOA date</dt><dd>{new Date(loa.loa_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</dd></div> : null}</dl>}
    </FormSection>
    <section className="form-section">{units.length === 0 && <p className="form-note">No units of measure yet. Add one (e.g. Pairs, Nos) under Master Data → Units.</p>}<div className="po-items-head"><h3>5 · Items</h3><button type="button" onClick={() => setRows((c) => [...c, blankRow(units[0]?.id ?? "")])}>+ Add item</button></div>
      <div className="po-items-scroll"><table className="po-items"><thead><tr><th>S.No.</th><th>Description of goods / services *</th><th>Catalogue model</th><th>Model / Part No.</th><th>UOM *</th><th>Qty *</th><th>HSN</th><th>Rate (₹) *</th><th>Disc. %</th><th className="num">Amount (₹)</th>{loaId && <th>LOA item</th>}<th aria-label="Remove" /></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}><td>{i + 1}</td>
          <td><textarea aria-label={`Description ${i + 1}`} rows={2} required maxLength={2000} value={r.description} onChange={(e) => setRow(i, { description: e.target.value })} /></td>
          <td><select aria-label={`Catalogue model ${i + 1}`} value={r.modelId} onChange={(e) => pickModel(i, e.target.value)}><option value="">{catalogueModels.length ? "— type below —" : "No catalogue yet"}</option>{makeIds.map((makeId) => <optgroup key={makeId} label={makeName(makeId)}>{catalogueModels.filter((m) => m.data.oem_profile_id === makeId).map((m) => <option key={m.id} value={m.id}>{String(m.data.model_number)}{m.data.name ? ` — ${String(m.data.name)}` : ""}</option>)}</optgroup>)}</select></td>
          <td><input aria-label={`Model ${i + 1}`} disabled={!!r.modelId} maxLength={255} value={r.model} onChange={(e) => setRow(i, { model: e.target.value })} /></td>
          <td><select aria-label={`UOM ${i + 1}`} required value={r.unit_id} onChange={(e) => setRow(i, { unit_id: e.target.value })}>{units.map((x) => <option value={x.id} key={x.id}>{label(x)}</option>)}</select></td>
          <td><input aria-label={`Quantity ${i + 1}`} type="number" min="0" step="0.0001" required value={r.quantity} onChange={(e) => setRow(i, { quantity: e.target.value })} /></td>
          <td><select aria-label={`HSN ${i + 1}`} value={r.hsn} onChange={(e) => setRow(i, { hsn: e.target.value })}><option value="">—</option>{hsnCodes.map((x) => <option value={x.id} key={x.id}>{String(x.data.code ?? "")}</option>)}</select></td>
          <td><input aria-label={`Rate ${i + 1}`} type="number" min="0" step="0.01" required value={r.rate} onChange={(e) => setRow(i, { rate: e.target.value })} /></td>
          <td><input aria-label={`Discount ${i + 1}`} type="number" min="0" max="100" step="0.01" value={r.discount} onChange={(e) => setRow(i, { discount: e.target.value })} /></td>
          <td className="num">{inr(amount(r))}</td>
          {loaId && <td><select aria-label={`LOA item ${i + 1}`} value={r.source} onChange={(e) => pickSource(i, e.target.value)}><option value="">Not linked</option>{commitments.map((x) => <option key={x.contractual_item_id} value={`${x.origin}:${x.contractual_item_id}`}>{x.item_number ? `${x.item_number} — ` : ""}{(x.description ?? "").slice(0, 60)} (remaining {x.remaining_quantity} of {x.approved_quantity})</option>)}</select></td>}
          <td>{rows.length > 1 && <button type="button" className="row-remove" aria-label={`Remove item ${i + 1}`} onClick={() => setRows((c) => c.filter((_, j) => j !== i))}>✕</button>}</td></tr>)}</tbody></table></div>
    </section>
    <div className="po-lower">
      <FormSection title="6 · Special instructions / notes">
        <FormField label="Special instructions" wide><textarea name="special_instructions" rows={4} maxLength={10000} placeholder="e.g. RITES fee will be borne by World Communication" /></FormField>
        <FormField label="Terms & conditions" wide><select name="terms_version_id" value={termsId} onChange={(e) => setTermsId(e.target.value)}><option value="">— None —</option>{termsVersions.map((x) => <option value={x.id} key={x.id}>{x.set_name ? `${x.set_name} — ` : ""}Version {x.version}</option>)}</select></FormField>
      {selectedTerms && <pre className="terms-preview wide">{selectedTerms.content}</pre>}
      </FormSection>
      <FormSection title="7 · Tax & totals">
        <FormField label="GST mode"><select aria-label="Tax mode" value={taxMode} onChange={(e) => setTaxMode(e.target.value)}><option value="INTRA_STATE">Intra-state (CGST + SGST)</option><option value="INTER_STATE">Inter-state (IGST)</option></select></FormField>
        <FormField label="GST rate (%)"><input aria-label="GST rate" type="number" min="0" max="100" step="0.01" value={gstRate} onChange={(e) => setGstRate(e.target.value)} /></FormField>
        <FormField label="Courier / other charges (₹)" hint="Taxed at 18% GST"><input aria-label="Courier charges" type="number" min="0" step="0.01" value={courier} onChange={(e) => setCourier(e.target.value)} /></FormField>
        <FormField label="Round off (₹)"><input name="round_off" type="number" step="0.01" min="-0.99" max="0.99" defaultValue="0" /></FormField>
        <dl className="po-totals"><div><dt>Sub total</dt><dd>{inr(subtotal)}</dd></div>
          {courierAmount > 0 && <><div><dt>Courier / other charges</dt><dd>{inr(courierAmount)}</dd></div><div><dt>Taxable amount</dt><dd>{inr(subtotal + courierAmount)}</dd></div></>}
          {taxMode === "INTRA_STATE" ? <><div><dt>CGST (items @ {rate / 2}%{courierAmount > 0 ? ", courier @ 9%" : ""})</dt><dd>{inr(gst / 2)}</dd></div><div><dt>SGST (items @ {rate / 2}%{courierAmount > 0 ? ", courier @ 9%" : ""})</dt><dd>{inr(gst / 2)}</dd></div></> : <div><dt>IGST (items @ {rate}%{courierAmount > 0 ? ", courier @ 18%" : ""})</dt><dd>{inr(gst)}</dd></div>}
          <div className="grand"><dt>Estimated total</dt><dd>{inr(subtotal + courierAmount + gst)}</dd></div></dl>
        <p className="form-section-hint wide">Final amounts, round-off and amount in words are calculated by the server when the PO is saved.</p>
      </FormSection>
    </div>
    <footer className="po-form-actions"><button className="button-primary" disabled={busy}>{busy ? "Saving…" : "Create purchase order"}</button></footer>
  </form>;
}

function ContactDetails({ title, address }: { title: string; address?: MasterRecord }) {
  if (!address) return null;
  const rows = [["Contact person", address.data.contact_name], ["Phone", address.data.phone], ["Email", address.data.email]].filter(([, v]) => v);
  return <div className="contact-details"><strong>{title}</strong>{rows.length ? <dl>{rows.map(([k, v]) => <div key={String(k)}><dt>{String(k)}</dt><dd>{String(v)}</dd></div>)}</dl> : <span>No contact details saved for this address.</span>}</div>;
}
