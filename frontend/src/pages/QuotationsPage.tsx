import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { createMasterData, listMasterData, listTermsVersions, type MasterRecord, type TermsVersion } from "../api/masterData";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { createQuotation, previewCustomerGstin, type GstinPreview } from "../api/quotations";
import { useAuth } from "../auth/AuthContext";
import { FormField, FormSection } from "../components/FormField";
import { useGstStates } from "../components/useGstStates";
import { QuickAddAddress } from "../components/QuickAddAddress";
import { PageHero } from "../components/PageHero";
import { todayLocal } from "../utils/today";

const resources = ["parties", "party-addresses", "organizations", "gst-registrations", "payment-terms", "terms-condition-sets", "products", "units", "railway-zones", "railway-divisions", "railway-authorities", "railway-authority-addresses"];
const label = (x?: MasterRecord) => String(x?.data.legal_name ?? x?.data.name ?? x?.data.label ?? x?.data.registered_name ?? x?.data.code ?? x?.id ?? "");
const addressLabel = (x: MasterRecord) => [x.data.label, x.data.address_line_1, x.data.city, x.data.state].filter(Boolean).join(", ") || label(x);
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Row = { productId: string; description: string; model: string; hsn: string; unitId: string; unitText: string; quantity: string; rate: string; discount: string };
const blank = (unitId = ""): Row => ({ productId: "", description: "", model: "", hsn: "", unitId, unitText: "", quantity: "", rate: "", discount: "" });

export function QuotationsPage() {
  const { token } = useAuth();
  const [masters, setMasters] = useState<Record<string, MasterRecord[]>>({});
  const [versions, setVersions] = useState<TermsVersion[]>([]);
  const [scope, setScope] = useState("RAILWAY");
  const [customer, setCustomer] = useState("");
  const [zoneId, setZoneId] = useState("");
  const [divisionId, setDivisionId] = useState("");
  const [authorityId, setAuthorityId] = useState("");
  const [billId, setBillId] = useState("");
  const [shipId, setShipId] = useState("");
  const [termsId, setTermsId] = useState("");
  const [gstRate, setGstRate] = useState("18");
  const [manualMode, setManualMode] = useState("");
  const gstStates = useGstStates(token);
  const [pos, setPos] = useState({ state: "", code: "" });
  const [ref, setRef] = useState("");
  const [gstinPreview, setGstinPreview] = useState<GstinPreview | null>(null);
  const [contracts, setContracts] = useState<{ loas: Loa[]; projects: Project[] }>({ loas: [], projects: [] });
  const [newCustomer, setNewCustomer] = useState<string | null>(null);
  const [newContact, setNewContact] = useState({ email: "", phone: "" });
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const lists = await Promise.all(resources.map((r) => listMasterData(token, r)));
      try { const [loas, projects] = await Promise.all([listLoas(token), listProjects(token)]); setContracts({ loas, projects }); } catch { /* the reference list is optional */ }
      const mapped = Object.fromEntries(resources.map((r, i) => [r, lists[i].items])) as Record<string, MasterRecord[]>;
      setMasters(mapped);
      const sets = mapped["terms-condition-sets"].filter((x) => ["SALES_QUOTATION", "GENERAL", "RAILWAY", "NON_RAILWAY"].includes(String(x.data.context)));
      setVersions((await Promise.all(sets.map(async (x) => (await listTermsVersions(token, x.id)).map((v) => ({ ...v, set_name: label(x), context: String(x.data.context) }))))).flat());
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load quotations."); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  // World Communication is the issuer; pick it and its GST registration automatically.
  const organization = (masters.organizations ?? []).find((x) => x.data.is_primary) ?? (masters.organizations ?? [])[0];
  const gstRegs = (masters["gst-registrations"] ?? []).filter((x) => x.data.organization_id === organization?.id);
  const gst = gstRegs.find((x) => x.data.is_default) ?? gstRegs[0];

  const hasIndianRailways = (masters.parties ?? []).some((x) => /indian\s+railways?/i.test(label(x)) && Array.isArray(x.data.roles) && x.data.roles.includes("CUSTOMER"));
  async function addCustomer(name: string, code?: string, scope?: string, contact?: { email?: string; phone?: string }) {
    if (!token || !name.trim()) return;
    try {
      const taken = new Set((masters.parties ?? []).map((x) => String(x.data.code).toUpperCase()));
      let made = (code ?? name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 22)) || "CUST";
      for (let n = 2; !code && taken.has(made); n += 1) made = `${made.replace(/-\d+$/, "")}-${n}`;
      const created = await createMasterData(token, "parties", { code: made, legal_name: name.trim(), roles: ["CUSTOMER"], business_scope: scope, email: contact?.email?.trim() || undefined, phone: contact?.phone?.trim() || undefined });
      await load(); setCustomer(created.id); setNewCustomer(null); setError(null);
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to add the customer."); }
  }
  const addIndianRailways = () => addCustomer("Indian Railways", "INDIAN-RLY", "RAILWAY");
  const railway = scope === "RAILWAY";
  // Railway quotations list the Railway body (e.g. Indian Railways); ordinary quotations list every other customer.
  const customers = (masters.parties ?? []).filter((x) => Array.isArray(x.data.roles) && x.data.roles.includes("CUSTOMER") && (railway ? x.data.business_scope === "RAILWAY" : x.data.business_scope !== "RAILWAY"));
  const divisions = (masters["railway-divisions"] ?? []).filter((x) => !zoneId || x.data.zone_id === zoneId);
  const authorities = (masters["railway-authorities"] ?? []).filter((x) => !divisionId || x.data.division_id === divisionId);
  const authorityAddresses = (masters["railway-authority-addresses"] ?? []).filter((x) => !authorityId || x.data.authority_id === authorityId);
  const partyAddresses = (masters["party-addresses"] ?? []).filter((x) => x.data.party_id === customer);
  const addressOptions = railway ? authorityAddresses : partyAddresses;
  const termsOptions = versions.filter((v) => ["SALES_QUOTATION", "GENERAL", scope].includes(v.context ?? ""));
  const selectedTerms = versions.find((v) => v.id === termsId);
  const units = masters.units ?? [];

  const bill = addressOptions.find((x) => x.id === billId);
  const ship = addressOptions.find((x) => x.id === shipId) ?? bill;
  const destCode = String(ship?.data.state_code ?? "");
  const orgCode = String(gst?.data.state_code ?? "");
  const autoMode = destCode && orgCode ? (destCode === orgCode ? "INTRA_STATE" : "INTER_STATE") : "";
  const mode = autoMode || manualMode;
  const rate = Number(gstRate) || 0;
  // Only LOAs of the chosen zone / division (Railway), or non-Railway projects.
  const refLoas = contracts.loas.filter((l) => {
    if (!l.is_active) return false;
    const project = contracts.projects.find((p) => p.id === l.project_id);
    if (!project || project.business_scope !== scope) return false;
    if (!railway) return true;
    if (divisionId) return project.railway_division_id === divisionId;
    if (zoneId) return project.railway_zone_id === zoneId;
    return false;
  });
  const selectedLoa = refLoas.find((l) => l.id === ref);
  const billStateCode = String(bill?.data.state_code ?? "");
  const divisionName = divisions.find((x) => x.id === divisionId)?.data.name as string | undefined;
  useEffect(() => {
    if (!token || !customer || (railway && !divisionId)) { setGstinPreview(null); return; }
    const params: Record<string, string> = { party_id: customer, business_scope: scope };
    if (railway) params.division_id = divisionId;
    if (billStateCode) params.state_code = billStateCode;
    let live = true;
    previewCustomerGstin(token, params).then((r) => { if (live) setGstinPreview(r); }).catch(() => { if (live) setGstinPreview(null); });
    return () => { live = false; };
  }, [token, customer, scope, railway, divisionId, billStateCode]);

  const setRow = (i: number, patch: Partial<Row>) => setRows((c) => c.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const lineNet = (r: Row) => (Number(r.quantity) || 0) * (Number(r.rate) || 0) * (1 - (Number(r.discount) || 0) / 100);
  const taxable = useMemo(() => rows.reduce((s, r) => s + lineNet(r), 0), [rows]);
  const tax = taxable * rate / 100;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !organization || !gst) { setError("World Communication's GST registration is missing. Add it under Master Data → GST Registrations."); return; }
    if (!mode) { setError("Choose the tax type: the state of the bill-to / ship-to address is not known."); return; }
    const form = event.currentTarget;
    const d = new FormData(form);
    setBusy(true);
    try {
      await createQuotation(token, {
        quotation_date: d.get("date"), validity_date: d.get("validity") || undefined, customer_party_id: customer, business_scope: scope,
        railway_zone_id: railway ? zoneId || undefined : undefined, railway_division_id: railway ? divisionId : undefined, railway_authority_id: railway ? authorityId : undefined,
        bill_to_party_address_id: railway ? undefined : billId, ship_to_party_address_id: railway ? undefined : shipId || undefined,
        bill_to_railway_address_id: railway ? billId : undefined, ship_to_railway_address_id: railway ? shipId || undefined : undefined,
        organization_id: organization.id, gst_registration_id: gst.id, payment_term_id: d.get("payment") || undefined, terms_version_id: termsId || undefined,
        project_id: selectedLoa?.project_id, loa_id: selectedLoa?.id, custom_reference: ref === "CUSTOM" ? String(d.get("custom_reference") ?? "").trim() || undefined : undefined,
        subject: d.get("subject"), enquiry_reference: d.get("enquiry") || undefined, enquiry_date: d.get("enquiry_date") || undefined,
        tax_mode: mode, place_of_supply_state: autoMode ? undefined : pos.state || undefined, place_of_supply_state_code: autoMode ? undefined : pos.code || undefined,
        notes: d.get("notes") || undefined, special_instructions: d.get("special_instructions") || undefined,
        lines: rows.map((r) => ({
          product_id: r.productId || undefined, description: r.productId ? undefined : r.description, model_number: r.model.trim() || undefined, hsn_code: r.hsn.trim() || undefined, unit_id: r.unitId || undefined, unit_text: r.unitId ? undefined : r.unitText || undefined,
          quantity: r.quantity, quoted_rate: r.rate, discount_percent: r.discount || "0",
          cgst_percent: mode === "INTRA_STATE" ? String(rate / 2) : "0", sgst_percent: mode === "INTRA_STATE" ? String(rate / 2) : "0", igst_percent: mode === "INTER_STATE" ? String(rate) : "0",
        })),
      });
      form.reset(); setRows([blank(units[0]?.id)]); setBillId(""); setShipId(""); setTermsId(""); setRef(""); setError(null); await load();
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to create the quotation."); } finally { setBusy(false); }
  }

  return <section className="module-page space-y-8"><PageHero eyebrow="SALES & FINANCE" title="Quotation Management" description="Prepare pre-contract Railway and non-Railway commercial offers." />
    {error && <p role="alert">{error}</p>}
    <form onSubmit={(e) => void submit(e)} className="po-form" aria-label="New quotation">
      <header className="po-form-head"><h2>New Quotation</h2><p>Issued by <strong>{label(organization) || "World Communication"}</strong>{gst ? <> · GSTIN <strong>{String(gst.data.gstin)}</strong></> : null}. GST is added at {rate}% below.</p></header>

      <FormSection title="1 · Quotation type & customer" hint="Railway quotations are addressed to a railway authority (for example Sr.DSTE of a division). Other customers are quoted by company.">
        <FormField label="Quotation type *"><select aria-label="Quotation type" value={scope} onChange={(e) => { setScope(e.target.value); setCustomer(""); setBillId(""); setShipId(""); setRef(""); }}><option value="RAILWAY">Railway</option><option value="NON_RAILWAY">Non-Railway (normal customer)</option></select></FormField>
        <FormField label={railway ? "Customer (the Railway body) *" : "Customer *"}>
          <select aria-label="Customer" required value={customer} onChange={(e) => { setCustomer(e.target.value); setBillId(""); setShipId(""); }}><option value="">— Select customer —</option>{customers.map((x) => <option key={x.id} value={x.id}>{label(x)}</option>)}</select></FormField>
        <div className="ship-add wide-block">
          {railway && !hasIndianRailways && <button type="button" onClick={() => void addIndianRailways()}>+ Add “Indian Railways” as a customer (one time)</button>}
          {!railway && <><button type="button" onClick={() => setNewCustomer((x) => x === null ? "" : null)}>{newCustomer === null ? "+ Add a new customer" : "Cancel new customer"}</button>
            {newCustomer !== null && <div className="ship-add-grid"><FormField label="Customer name *"><input aria-label="New customer name" value={newCustomer} onChange={(e) => setNewCustomer(e.target.value)} /></FormField><FormField label="Phone"><input aria-label="New customer phone" inputMode="tel" maxLength={30} value={newContact.phone} onChange={(e) => setNewContact({ ...newContact, phone: e.target.value })} /></FormField><FormField label="Email"><input aria-label="New customer email" type="email" value={newContact.email} onChange={(e) => setNewContact({ ...newContact, email: e.target.value })} /></FormField><button type="button" className="button-primary" onClick={() => void addCustomer(newCustomer, undefined, "NON_RAILWAY", newContact).then(() => setNewContact({ email: "", phone: "" }))}>Save to Customers master and use</button></div>}</>}
        </div>
        {railway && <>
          <FormField label="Railway zone"><select aria-label="Railway zone" value={zoneId} onChange={(e) => { setZoneId(e.target.value); setDivisionId(""); setAuthorityId(""); }}><option value="">— All zones —</option>{(masters["railway-zones"] ?? []).map((x) => <option key={x.id} value={x.id}>{String(x.data.code ?? "")} — {label(x)}</option>)}</select></FormField>
          <FormField label="Railway division *"><select aria-label="Railway division" required value={divisionId} onChange={(e) => { setDivisionId(e.target.value); setAuthorityId(""); }}><option value="">— Select division —</option>{divisions.map((x) => <option key={x.id} value={x.id}>{label(x)}</option>)}</select></FormField>
          <FormField label="Addressed to — Railway authority *" hint="The officer the quotation is addressed to, e.g. Sr.DSTE/Adra."><select aria-label="Railway authority" required value={authorityId} onChange={(e) => { setAuthorityId(e.target.value); setBillId(""); setShipId(""); }}><option value="">— Select authority —</option>{authorities.map((x) => <option key={x.id} value={x.id}>{label(x)}</option>)}</select></FormField>
        </>}
      </FormSection>

      <FormSection title="2 · Quotation details">
        <FormField label="Quotation date *" hint="The date printed on the quotation."><input name="date" type="date" required defaultValue={todayLocal()} /></FormField>
        <FormField label="Valid until" hint="Last date on which these rates can be accepted."><input name="validity" type="date" /></FormField>
        <FormField label="Subject *" hint="The heading of the quotation, e.g. “Supply and installation of CCTV at Adra yard”." wide><input name="subject" required maxLength={500} /></FormField>
        <FormField label="Reference" hint={railway && !zoneId && !divisionId ? "Select the railway zone and division above to see their LOAs, or write your own reference." : "Pick the LOA / project this quotation refers to, or write your own reference."} wide>
          <select aria-label="Reference" value={ref === "CUSTOM" || selectedLoa ? ref : ""} onChange={(e) => setRef(e.target.value)}><option value="">— No reference —</option>
            {refLoas.map((l) => <option key={l.id} value={l.id}>{`LOA ${l.loa_number} — ${contracts.projects.find((p) => p.id === l.project_id)?.name ?? "Project"}`}</option>)}
            <option value="CUSTOM">Custom reference (type my own)</option></select>
          {ref === "CUSTOM" && <input aria-label="Custom reference" name="custom_reference" required maxLength={255} placeholder="e.g. Your letter no. SnT/CCTV/25 dated 12.12.2026" />}</FormField>
        <FormField label="Customer's enquiry / tender reference" hint="The letter, enquiry or tender number you are replying to."><input name="enquiry" maxLength={255} /></FormField>
        <FormField label="Enquiry / tender date" hint="Date of that letter or tender."><input name="enquiry_date" type="date" /></FormField>
      </FormSection>

      <FormSection title="3 · Bill to & Ship to" hint={railway ? "Saved addresses of the selected railway authority." : "Saved addresses of the selected customer."}>
        <FormField label="Bill-to address *"><select aria-label="Bill-to address" required value={billId} onChange={(e) => setBillId(e.target.value)}><option value="">— Select bill-to —</option>{addressOptions.map((x) => <option key={x.id} value={x.id}>{addressLabel(x)}</option>)}</select></FormField>
        <FormField label="Ship-to address" hint="Leave as is if delivery goes to the bill-to address."><select aria-label="Ship-to address" value={shipId} onChange={(e) => setShipId(e.target.value)}><option value="">Same as bill-to</option>{addressOptions.map((x) => <option key={x.id} value={x.id}>{addressLabel(x)}</option>)}</select></FormField>
        {token && <><QuickAddAddress token={token} kind={railway ? "railway" : "party"} ownerId={railway ? authorityId : customer} purpose="BILL_TO" onSaved={async (id) => { await load(); setBillId(id); }} />
          <QuickAddAddress token={token} kind={railway ? "railway" : "party"} ownerId={railway ? authorityId : customer} purpose="SHIP_TO" onSaved={async (id) => { await load(); setShipId(id); }} /></>}
              {customer && (!railway || divisionId) && <p className="form-note wide gstin-preview" role="status">
          {gstinPreview?.gstin
            ? <>Customer GSTIN on this quotation: <strong>{gstinPreview.gstin}</strong> ({railway ? `${divisionName ?? "division"} division, ` : ""}{gstinPreview.state})</>
            : railway
              ? <>No {divisionName ?? "division"} division GSTIN{billStateCode ? ` for ${String(bill?.data.state ?? "this state")}` : ""}. Add it in Master Data → Railways → Divisions, then Refresh GSTIN on the draft.</>
              : <>No GSTIN is recorded for this customer; the quotation will print without one.</>}</p>}
      </FormSection>

      <section className="form-section"><div className="po-items-head"><h3>4 · Items quoted</h3><button type="button" onClick={() => setRows((c) => [...c, blank(units[0]?.id)])}>+ Add item</button></div>
        <div className="po-items-scroll"><table className="po-items"><thead><tr><th>S.No.</th><th>Item *</th><th>Model / Part No.</th><th>HSN / SAC</th><th>UOM *</th><th>Qty *</th><th>Rate (₹) *</th><th>Discount %</th><th className="num">Amount (₹)</th><th aria-label="Remove" /></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}><td>{i + 1}</td>
            <td><textarea aria-label={`Description ${i + 1}`} rows={2} required maxLength={2000} placeholder="Description of goods / services" value={r.description} onChange={(e) => setRow(i, { description: e.target.value })} /></td>
            <td><input aria-label={`Model ${i + 1}`} maxLength={255} value={r.model} onChange={(e) => setRow(i, { model: e.target.value })} /></td>
            <td><input aria-label={`HSN ${i + 1}`} maxLength={20} inputMode="numeric" value={r.hsn} onChange={(e) => setRow(i, { hsn: e.target.value })} /></td>
            <td><select aria-label={`UOM ${i + 1}`} required value={r.unitId} onChange={(e) => setRow(i, { unitId: e.target.value })}><option value="">— Select UOM —</option>{units.map((x) => <option key={x.id} value={x.id}>{label(x)}</option>)}</select></td>
            <td><input aria-label={`Quantity ${i + 1}`} type="number" min="0" step="0.0001" required value={r.quantity} onChange={(e) => setRow(i, { quantity: e.target.value })} /></td>
            <td><input aria-label={`Rate ${i + 1}`} type="number" min="0" step="0.01" required value={r.rate} onChange={(e) => setRow(i, { rate: e.target.value })} /></td>
            <td><input aria-label={`Discount ${i + 1}`} type="number" min="0" max="100" step="0.01" value={r.discount} onChange={(e) => setRow(i, { discount: e.target.value })} /></td>
            <td className="num">{inr(lineNet(r))}</td>
            <td>{rows.length > 1 && <button type="button" className="row-remove" aria-label={`Remove item ${i + 1}`} onClick={() => setRows((c) => c.filter((_, j) => j !== i))}>✕</button>}</td></tr>)}</tbody></table></div>
      </section>

      <div className="po-lower">
        <FormSection title="5 · Terms">
          <FormField label="Payment terms"><select name="payment" defaultValue=""><option value="">— None —</option>{(masters["payment-terms"] ?? []).map((x) => <option key={x.id} value={x.id}>{label(x)}</option>)}</select></FormField>
          <FormField label="Terms & conditions" wide><select value={termsId} onChange={(e) => setTermsId(e.target.value)}><option value="">— None —</option>{termsOptions.map((x) => <option key={x.id} value={x.id}>{x.set_name ? `${x.set_name} — ` : ""}Version {x.version}</option>)}</select></FormField>
          {selectedTerms && <pre className="terms-preview wide">{selectedTerms.content}</pre>}
          <FormField label="Special instructions" wide><textarea name="special_instructions" rows={3} maxLength={10000} /></FormField>
        </FormSection>
        <FormSection title="6 · GST & totals">
          <FormField label="GST rate (%)" hint="18% is the default."><input aria-label="GST rate" type="number" min="0" max="100" step="0.01" value={gstRate} onChange={(e) => setGstRate(e.target.value)} /></FormField>
          <p className="form-note wide">{mode === "INTRA_STATE" ? `Intra-state supply: CGST ${rate / 2}% + SGST ${rate / 2}%.` : mode === "INTER_STATE" ? `Inter-state supply: IGST ${rate}%.` : "The tax type is worked out from the state of the bill-to / ship-to address."}</p>
          {!autoMode && <>
            <FormField label="Tax type *" hint="Needed only because the address has no state recorded."><select aria-label="Tax type" value={manualMode} onChange={(e) => setManualMode(e.target.value)}><option value="">— Select —</option><option value="INTRA_STATE">Intra-state (CGST + SGST)</option><option value="INTER_STATE">Inter-state (IGST)</option></select></FormField>
            <FormField label="Place of supply — state"><select aria-label="Place of supply" value={pos.code} onChange={(e) => setPos({ code: e.target.value, state: gstStates.find((x) => x.code === e.target.value)?.name ?? "" })}><option value="">— Select state —</option>{gstStates.map((x) => <option key={x.code} value={x.code}>{x.name} ({x.code})</option>)}</select></FormField>
          </>}
          <dl className="po-totals"><div><dt>Taxable amount</dt><dd>{inr(taxable)}</dd></div>
            {mode === "INTRA_STATE" ? <><div><dt>CGST @ {rate / 2}%</dt><dd>{inr(tax / 2)}</dd></div><div><dt>SGST @ {rate / 2}%</dt><dd>{inr(tax / 2)}</dd></div></> : <div><dt>IGST @ {rate}%</dt><dd>{inr(tax)}</dd></div>}
            <div className="grand"><dt>Estimated total</dt><dd>{inr(taxable + tax)}</dd></div></dl>
          <p className="form-section-hint wide">Final amounts, round-off and amount in words are calculated by the server when the quotation is saved.</p>
        </FormSection>
      </div>
      <footer className="po-form-actions"><button className="button-primary" disabled={busy}>{busy ? "Saving…" : "Create draft quotation"}</button></footer>
    </form>
    <p className="po-list-link"><Link to="/quotation-register">View the Quotation Register →</Link></p>
    <p className="po-list-link"><Link to="/master-data">Manage customers, authorities and addresses in Master Data →</Link></p>
  </section>;
}
