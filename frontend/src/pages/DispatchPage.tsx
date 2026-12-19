import { Link } from "react-router-dom";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { createChallan, getSupplyPosition, type SupplyPositionLine, } from "../api/dispatch";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { useAuth } from "../auth/AuthContext";
import { formatQuantity } from "../utils/format";
import { PageHero } from "../components/PageHero";

const label = (record: MasterRecord) => String(record.data.name ?? record.data.label ?? record.data.legal_name ?? record.id);
const resources = ["product-categories", "oem-profiles", "product-models", "parties", "party-addresses", "organization-addresses", "railway-divisions", "railway-authorities", "railway-authority-addresses"];

export function DispatchPage() {
  const { token } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loas, setLoas] = useState<Loa[]>([]);
  const [masters, setMasters] = useState<Record<string, MasterRecord[]>>({});
  const [projectId, setProjectId] = useState("");
  const [consigneeId, setConsigneeId] = useState("");
  const [loaId, setLoaId] = useState("");
  const [position, setPosition] = useState<SupplyPositionLine[]>([]);
  type Row = { key: string; itemId: string; origin: string; qty: string; categoryId: string; makeId: string; modelId: string; makeText: string; modelText: string };
  const [rows, setRows] = useState<Row[]>([]);
  const patchRow = (key: string, change: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const addRowFor = (row: Row) => setRows((current) => { const at = current.findIndex((item) => item.key === row.key); const copy = { ...row, key: `${row.itemId}-${Date.now()}`, qty: "", categoryId: "", makeId: "", modelId: "", makeText: "", modelText: "" }; return [...current.slice(0, at + 1), copy, ...current.slice(at + 1)]; });
  const addressText = (record: MasterRecord) => ["label", "address_line_1", "address_line_2", "city", "district", "state", "postal_code"].map((key) => record.data[key]).filter(Boolean).join(", ");
  const company = (masters["organization-addresses"] ?? []).find((item) => item.data.is_default) ?? (masters["organization-addresses"] ?? [])[0];
  const catalogue = (masters["product-models"] ?? []).filter((item) => item.is_active);
  const makeLabel = (makeId: string) => { const make = (masters["oem-profiles"] ?? []).find((item) => item.id === makeId); const party = (masters.parties ?? []).find((item) => item.id === make?.data.party_id); return String(party?.data.legal_name ?? "—"); };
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
    const [projectItems, loaItems, ...masterLists] = await Promise.all([
      listProjects(token), listLoas(token), ...resources.map((resource) => listMasterData(token, resource)),
    ]);
    setProjects(projectItems); setLoas(loaItems);
    setMasters(Object.fromEntries(resources.map((resource, index) => [resource, masterLists[index].items])));
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setRows([]); if (token && loaId) void getSupplyPosition(token, loaId).then((items) => { setPosition(items); setRows(items.map((item) => ({ key: item.contractual_item_id, itemId: item.contractual_item_id, origin: item.origin, qty: "", categoryId: "", makeId: "", modelId: "", makeText: "", modelText: "" }))); }); else setPosition([]); }, [token, loaId]);
  const railway = project?.business_scope === "RAILWAY";
  const projectLoas = useMemo(() => loas.filter((item) => item.project_id === projectId), [loas, projectId]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token || !project) return;
    const form = event.currentTarget; const data = new FormData(form);
    const lines = rows.filter((row) => Number(row.qty) > 0).map((row) => ({
      [row.origin === "VARIATION" ? "variation_line_id" : "loa_item_id"]: row.itemId,
      dispatched_quantity: row.qty,
      product_model_id: row.modelId || undefined,
      make_text: row.modelId ? undefined : row.makeText || undefined,
      model_text: row.modelId ? undefined : row.modelText || undefined,
    }));
    if (!lines.length || !company) return;
    await createChallan(token, {
      challan_date: data.get("date"), project_id: project.id, loa_id: loaId,
      business_scope: project.business_scope, customer_party_id: project.customer_party_id ?? (customerId || undefined),
      consignee_authority_id: railway && consigneeAddress ? consigneeId : undefined,
      ship_to_railway_address_id: railway && consigneeAddress ? consigneeAddress.id : undefined,
      manual_consignee: railway && editableConsignee ? {
        name: manualConsignee ? data.get("m_name") : label(consigneeRecord as MasterRecord), address: data.get("m_address"), 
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
        {project && !railway && !project.customer_party_id && <label className="sc-field">Customer<select aria-label="Customer" value={customerId} onChange={(event) => setCustomerId(event.target.value)} required><option value="">Select customer</option>{customers.map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select></label>}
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
            <label className="sc-field">State<input name="m_state" /></label>
            <label className="sc-field">Contact person<input name="m_contact" /></label>
            <label className="sc-field">Email<input name="m_email" type="email" /></label>
            <label className="sc-field">Phone<input name="m_phone" /></label>
          </>}
        </> : <label className="sc-field sc-wide">Customer ship-to address<select name="party_address" aria-label="Customer ship-to" required><option value="">Select customer address</option>{(masters["party-addresses"] ?? []).filter((item) => item.data.party_id === project.customer_party_id).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select></label>}
      </fieldset>}
      {loaId && <fieldset className="sc-section"><legend>LOA material — enter the quantity supplied on this challan (leave blank to skip)</legend>
        <div className="sc-table-wrap"><table className="supply-lines"><thead><tr><th style={{ width: 50 }}>Item</th><th>Description</th><th style={{ width: 66 }}>Unit</th><th style={{ width: 62 }}>LOA qty</th><th style={{ width: 74 }}>Supplied</th><th style={{ width: 68 }}>Pending</th><th style={{ width: 200 }}>Category / Make / Model</th><th style={{ width: 96 }}>This challan</th></tr></thead><tbody>{rows.map((row) => { const item = position.find((p) => p.contractual_item_id === row.itemId)!; const inCategory = catalogue.filter((m) => !row.categoryId || m.data.category_id === row.categoryId); const makes = [...new Set(inCategory.map((m) => String(m.data.oem_profile_id)))]; const models = inCategory.filter((m) => !row.makeId || m.data.oem_profile_id === row.makeId); const categories = (masters["product-categories"] ?? []).filter((c) => c.is_active && catalogue.some((m) => m.data.category_id === c.id && (!row.makeId || m.data.oem_profile_id === row.makeId))); const first = rows.find((r) => r.itemId === row.itemId)?.key === row.key; return <tr key={row.key}><td>{first ? item.item_number : ""}</td><td>{first ? item.description : <em>same item, another make</em>}</td><td>{first ? item.unit ?? "-" : ""}</td><td>{first ? formatQuantity(item.approved_quantity) : ""}</td><td>{first ? formatQuantity(item.supplied_quantity) : ""}</td><td>{first ? formatQuantity(item.pending_quantity) : ""}</td>
            <td><div className="sc-cascade">
              {catalogue.length > 0 ? <><select aria-label={`Category ${item.item_number}`} value={row.categoryId} onChange={(e) => patchRow(row.key, { categoryId: e.target.value, modelId: "" })}><option value="">Category</option>{categories.map((c) => <option key={c.id} value={c.id}>{String(c.data.name)}</option>)}</select>
                <select aria-label={`Make ${item.item_number}`} value={row.makeId} onChange={(e) => patchRow(row.key, { makeId: e.target.value, modelId: "" })}><option value="">Make</option>{makes.map((id) => <option key={id} value={id}>{makeLabel(id)}</option>)}</select>
                <select aria-label={`Model ${item.item_number}`} value={row.modelId} onChange={(e) => { const model = catalogue.find((m) => m.id === e.target.value); patchRow(row.key, { modelId: e.target.value, ...(model ? { categoryId: String(model.data.category_id ?? row.categoryId), makeId: String(model.data.oem_profile_id) } : {}) }); }}><option value="">Model</option>{models.map((m) => <option key={m.id} value={m.id}>{String(m.data.model_number)}</option>)}</select></> : null}
              {!row.modelId && <><input placeholder="Make (type if not listed)" aria-label={`Make text ${item.item_number}`} value={row.makeText} onChange={(e) => patchRow(row.key, { makeText: e.target.value })} /><input placeholder="Model (type if not listed)" aria-label={`Model text ${item.item_number}`} value={row.modelText} onChange={(e) => patchRow(row.key, { modelText: e.target.value })} /></>}
              <button type="button" className="sc-split" onClick={() => addRowFor(row)}>+ another make for this item</button>
            </div></td>
            <td><input type="number" step="0.0001" min="0" aria-label={`Quantity ${item.item_number}`} value={row.qty} onChange={(e) => patchRow(row.key, { qty: e.target.value })} /></td></tr>; })}</tbody></table></div>
      </fieldset>}
      <div className="sc-actions"><button className="button-primary">Create draft Challan</button></div>
    </form><p className="po-list-link"><Link to="/supply-challan-register">View the Supply Challan Register →</Link></p></section>;
}
