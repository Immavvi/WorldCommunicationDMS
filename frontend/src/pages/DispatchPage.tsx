import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { createChallan, getSupplyPosition, listChallans, type SupplyPositionLine, type SupplyChallan } from "../api/dispatch";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";
import { RegisterRow } from "../components/RegisterRow";

const label = (record: MasterRecord) => String(record.data.name ?? record.data.label ?? record.data.legal_name ?? record.id);
const resources = ["parties", "party-addresses", "organization-addresses", "railway-divisions", "railway-authorities", "railway-authority-addresses"];

export function DispatchPage() {
  const { token } = useAuth();
  const [challans, setChallans] = useState<SupplyChallan[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loas, setLoas] = useState<Loa[]>([]);
  const [masters, setMasters] = useState<Record<string, MasterRecord[]>>({});
  const [projectId, setProjectId] = useState("");
  const [consigneeId, setConsigneeId] = useState("");
  const [loaId, setLoaId] = useState("");
  const [position, setPosition] = useState<SupplyPositionLine[]>([]);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const addressText = (record: MasterRecord) => ["label", "address_line_1", "address_line_2", "city", "district", "state", "postal_code"].map((key) => record.data[key]).filter(Boolean).join(", ");
  const company = (masters["organization-addresses"] ?? []).find((item) => item.data.is_default) ?? (masters["organization-addresses"] ?? [])[0];
  const manualConsignee = consigneeId === "__manual__";
  const consigneeAddress = (masters["railway-authority-addresses"] ?? []).find((item) => item.data.authority_id === consigneeId && item.is_active);
  const consigneeRecord = (masters["railway-authorities"] ?? []).find((item) => item.id === consigneeId);
  const editableConsignee = manualConsignee || (consigneeId !== "" && !consigneeAddress);
  const customers = (masters.parties ?? []).filter((item) => item.is_active && Array.isArray(item.data.roles) && item.data.roles.includes("CUSTOMER"));
  const [customerId, setCustomerId] = useState("");
  const project = projects.find((item) => item.id === projectId);
  const loa = loas.find((item) => item.id === loaId);
  const division = (masters["railway-divisions"] ?? []).find((item) => item.id === (loa?.railway_division_id ?? project?.railway_division_id));
  const load = useCallback(async () => {
    if (!token) return;
    const [items, projectItems, loaItems, ...masterLists] = await Promise.all([
      listChallans(token), listProjects(token), listLoas(token), ...resources.map((resource) => listMasterData(token, resource)),
    ]);
    setChallans(items); setProjects(projectItems); setLoas(loaItems);
    setMasters(Object.fromEntries(resources.map((resource, index) => [resource, masterLists[index].items])));
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setQuantities({}); if (token && loaId) void getSupplyPosition(token, loaId).then(setPosition); else setPosition([]); }, [token, loaId]);
  const railway = project?.business_scope === "RAILWAY";
  const projectLoas = useMemo(() => loas.filter((item) => item.project_id === projectId), [loas, projectId]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token || !project) return;
    const form = event.currentTarget; const data = new FormData(form);
    const lines = position.filter((item) => Number(quantities[item.contractual_item_id]) > 0).map((item) => ({
      [item.origin === "VARIATION" ? "variation_line_id" : "loa_item_id"]: item.contractual_item_id,
      dispatched_quantity: quantities[item.contractual_item_id],
    }));
    if (!lines.length || !company) return;
    await createChallan(token, {
      challan_date: data.get("date"), project_id: project.id, loa_id: loaId,
      business_scope: project.business_scope, customer_party_id: project.customer_party_id ?? (customerId || (customers.length === 1 ? customers[0].id : undefined)),
      consignee_authority_id: railway && consigneeAddress ? consigneeId : undefined,
      ship_to_railway_address_id: railway && consigneeAddress ? consigneeAddress.id : undefined,
      manual_consignee: railway && editableConsignee ? {
        name: manualConsignee ? data.get("m_name") : label(consigneeRecord as MasterRecord), address: data.get("m_address"), gstin: data.get("m_gstin") || undefined,
        state: data.get("m_state") || undefined, contact_person: data.get("m_contact") || undefined,
        email: data.get("m_email") || undefined, phone: data.get("m_phone") || undefined, site: data.get("m_site") || undefined,
      } : undefined,
      purchase_order_reference: railway ? undefined : data.get("po_reference") || undefined,
      ship_to_party_address_id: railway ? undefined : data.get("party_address"),
      dispatch_from_address_id: company.id,
      lines,
    });
    form.reset(); setConsigneeId(""); setProjectId(""); setLoaId(""); setCustomerId(""); await load();
  }
  return <section className="module-page space-y-8"><PageHero eyebrow="SUPPLY CHAIN" title={"Supply Challan & Dispatch"} description="Supply LOA material to the consignee. Commercial purchase data is not shown." />
    <form onSubmit={create} className="sc-form">
      <h2>Create supply challan</h2>
      <fieldset className="sc-section"><legend>Challan details</legend>
        <label className="sc-field">Project<select aria-label="Project" value={projectId} onChange={(event) => { setProjectId(event.target.value); setLoaId(""); setConsigneeId(""); }} required><option value="">Select project</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</select></label>
        <label className="sc-field">LOA<select aria-label="LOA" value={loaId} onChange={(event) => { setLoaId(event.target.value); setConsigneeId(""); }} required><option value="">Select LOA</option>{projectLoas.map((item) => <option key={item.id} value={item.id}>{item.loa_number}</option>)}</select></label>
        <label className="sc-field">Challan date<input name="date" type="date" aria-label="Challan date" required /></label>
        {project && !project.customer_party_id && <label className="sc-field">Customer<select aria-label="Customer" value={customerId || (customers.length === 1 ? customers[0].id : "")} onChange={(event) => setCustomerId(event.target.value)} required><option value="">Select customer</option>{customers.map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select></label>}
        {railway && <div className="sc-field">Railway division<div className="sc-readonly" aria-label="Railway division">{division ? `${label(division)}${division.data.short_code ? ` (${String(division.data.short_code)})` : " — no short code set"}` : loaId ? "The LOA / project has no division" : "Follows the selected LOA"}</div></div>}
        {project && !railway && <label className="sc-field">Our PO number (reference)<input name="po_reference" maxLength={100} /></label>}
        <div className="sc-field sc-wide">Dispatch from<div className="sc-readonly" aria-label="Dispatch from">{company ? `${String(company.data.label ?? "World Communication")} — ${addressText(company)}` : "No company address in Master Data"}</div></div>
      </fieldset>
      {project && <fieldset className="sc-section"><legend>Consignee / ship to</legend>
        {railway ? <>
          <label className="sc-field">Consignee<select name="consignee" aria-label="Railway consignee" value={consigneeId} onChange={(event) => setConsigneeId(event.target.value)} required><option value="">Select consignee</option>{(masters["railway-authorities"] ?? []).filter((item) => !division || item.data.division_id === division.id).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}<option value="__manual__">Other — not in masters (enter manually)</option></select></label>
          {consigneeId !== "" && consigneeAddress && <div className="sc-field sc-wide">Consignee address<div className="sc-readonly">{addressText(consigneeAddress)}</div></div>}
          {consigneeId !== "" && !consigneeAddress && <>
            <p className="sc-note">{manualConsignee ? "Enter the consignee details." : "No address is saved for this consignee — fill it in here."}</p>
            {manualConsignee && <label className="sc-field">Consignee / company name<input name="m_name" required /></label>}
            <label className="sc-field sc-wide">Delivery address<input name="m_address" aria-label="Consignee address" required /></label>
            <label className="sc-field">Site / location<input name="m_site" /></label>
            <label className="sc-field">GSTIN<input name="m_gstin" maxLength={15} /></label>
            <label className="sc-field">State<input name="m_state" /></label>
            <label className="sc-field">Contact person<input name="m_contact" /></label>
            <label className="sc-field">Email<input name="m_email" type="email" /></label>
            <label className="sc-field">Phone<input name="m_phone" /></label>
          </>}
        </> : <label className="sc-field sc-wide">Customer ship-to address<select name="party_address" aria-label="Customer ship-to" required><option value="">Select customer address</option>{(masters["party-addresses"] ?? []).filter((item) => item.data.party_id === project.customer_party_id).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select></label>}
      </fieldset>}
      {loaId && <fieldset className="sc-section"><legend>LOA material — enter the quantity supplied on this challan (leave blank to skip)</legend>
        <div className="sc-table-wrap"><table className="supply-lines"><thead><tr><th style={{ width: 60 }}>Item</th><th>Description</th><th style={{ width: 84 }}>Unit</th><th style={{ width: 80 }}>LOA qty</th><th style={{ width: 90 }}>Supplied</th><th style={{ width: 80 }}>Pending</th><th style={{ width: 130 }}>This challan</th></tr></thead><tbody>{position.map((item) => <tr key={item.contractual_item_id}><td>{item.item_number}</td><td>{item.description}</td><td>{item.unit ?? "-"}</td><td>{item.approved_quantity}</td><td>{item.supplied_quantity}</td><td>{item.pending_quantity}</td><td><input type="number" step="0.0001" min="0" max={item.pending_quantity} aria-label={`Quantity ${item.item_number}`} value={quantities[item.contractual_item_id] ?? ""} onChange={(event) => setQuantities({ ...quantities, [item.contractual_item_id]: event.target.value })} /></td></tr>)}</tbody></table></div>
      </fieldset>}
      <div className="sc-actions"><button className="button-primary">Create draft Challan</button></div>
    </form><section className="module-register"><h2>Supply challans</h2>{challans.map((item) => <RegisterRow key={item.id} to={`/supply-challans/${item.id}`} title={item.challan_number} meta={[item.customer_snapshot.legal_name]} status={item.status} />)}</section></section>;
}
