import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { createChallan, getDispatchAvailability, listChallans, type DispatchAvailability, type SupplyChallan } from "../api/dispatch";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";
import { RegisterRow } from "../components/RegisterRow";

const label = (record: MasterRecord) => String(record.data.name ?? record.data.label ?? record.data.legal_name ?? record.id);
const resources = ["party-addresses", "organization-addresses", "railway-divisions", "railway-authorities", "railway-authority-addresses"];

export function DispatchPage() {
  const { token } = useAuth();
  const [challans, setChallans] = useState<SupplyChallan[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loas, setLoas] = useState<Loa[]>([]);
  const [masters, setMasters] = useState<Record<string, MasterRecord[]>>({});
  const [projectId, setProjectId] = useState("");
  const [manualConsignee, setManualConsignee] = useState(false);
  const [availability, setAvailability] = useState<DispatchAvailability[]>([]);
  const project = projects.find((item) => item.id === projectId);
  const load = useCallback(async () => {
    if (!token) return;
    const [items, projectItems, loaItems, ...masterLists] = await Promise.all([
      listChallans(token), listProjects(token), listLoas(token), ...resources.map((resource) => listMasterData(token, resource)),
    ]);
    setChallans(items); setProjects(projectItems); setLoas(loaItems);
    setMasters(Object.fromEntries(resources.map((resource, index) => [resource, masterLists[index].items])));
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (token && projectId) void getDispatchAvailability(token, projectId).then(setAvailability); else setAvailability([]); }, [token, projectId]);
  const projectLoas = useMemo(() => loas.filter((item) => item.project_id === projectId), [loas, projectId]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token || !project) return;
    const form = event.currentTarget; const data = new FormData(form);
    const material = availability.find((item) => item.material_receipt_line_id === data.get("material"));
    if (!material) return;
    const railway = project.business_scope === "RAILWAY";
    await createChallan(token, {
      challan_date: data.get("date"), project_id: project.id, loa_id: data.get("loa") || undefined,
      business_scope: project.business_scope, customer_party_id: project.customer_party_id,
      railway_division_id: railway ? data.get("division") : undefined,
      consignee_authority_id: railway && !manualConsignee ? data.get("consignee") : undefined,
      ship_to_railway_address_id: railway && !manualConsignee ? data.get("railway_address") : undefined,
      manual_consignee: railway && manualConsignee ? {
        name: data.get("m_name"), address: data.get("m_address"), gstin: data.get("m_gstin") || undefined,
        state: data.get("m_state") || undefined, contact_person: data.get("m_contact") || undefined,
        email: data.get("m_email") || undefined, phone: data.get("m_phone") || undefined, site: data.get("m_site") || undefined,
      } : undefined,
      purchase_order_reference: railway ? undefined : data.get("po_reference") || undefined,
      ship_to_party_address_id: railway ? undefined : data.get("party_address"),
      dispatch_from_address_id: data.get("dispatch_from"), transporter: data.get("transporter") || undefined,
      vehicle_number: data.get("vehicle") || undefined,
      lines: [{ dispatched_quantity: data.get("quantity"), allocations: [{ material_receipt_line_id: material.material_receipt_line_id, allocated_quantity: data.get("quantity") }] }],
    });
    form.reset(); setManualConsignee(false); setProjectId(""); await load();
  }
  return <section className="module-page space-y-8"><PageHero eyebrow="SUPPLY CHAIN" title={"Delivery Challan & Dispatch"} description="Dispatch only verified, accepted material. Commercial purchase data is not shown." />
    <form onSubmit={create} className="grid gap-2 rounded border p-4 md:grid-cols-3"><h2 className="text-xl md:col-span-3">Create delivery challan</h2>
      <select aria-label="Project" value={projectId} onChange={(event) => setProjectId(event.target.value)} required><option value="">Select project</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</select>
      <select name="loa" aria-label="LOA"><option value="">No LOA</option>{projectLoas.map((item) => <option key={item.id} value={item.id}>{item.loa_number}</option>)}</select>
      <input name="date" type="date" aria-label="Challan date" required />
      <select name="material" aria-label="Verified material" required><option value="">Select verified material</option>{availability.filter((item) => Number(item.available_quantity) > 0).map((item) => <option key={item.material_receipt_line_id} value={item.material_receipt_line_id}>{item.description} — available {item.available_quantity} {item.unit}</option>)}</select>
      <input name="quantity" type="number" step="0.0001" min="0.0001" placeholder="Dispatch quantity" required />
      <select name="dispatch_from" aria-label="Dispatch from" required><option value="">Select dispatch origin</option>{(masters["organization-addresses"] ?? []).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select>
      {project?.business_scope === "RAILWAY" ? <><select name="division" aria-label="Railway division" required><option value="">Select division</option>{(masters["railway-divisions"] ?? []).map((item) => <option key={item.id} value={item.id}>{label(item)}{item.data.short_code ? ` (${String(item.data.short_code)})` : " — no short code"}</option>)}</select>
        <label className="flex items-center gap-2 md:col-span-2"><input type="checkbox" checked={manualConsignee} onChange={(event) => setManualConsignee(event.target.checked)} />Consignee not in masters — enter details manually</label>
        {manualConsignee ? <><input name="m_name" placeholder="Consignee / company name" aria-label="Consignee name" required /><input name="m_address" placeholder="Consignee delivery address" aria-label="Consignee address" required /><input name="m_site" placeholder="Site / location" /><input name="m_gstin" placeholder="GSTIN" maxLength={15} /><input name="m_state" placeholder="State" /><input name="m_contact" placeholder="Contact person" /><input name="m_email" type="email" placeholder="Email" /><input name="m_phone" placeholder="Phone" /></>
          : <><select name="consignee" aria-label="Railway consignee" required><option value="">Select consignee</option>{(masters["railway-authorities"] ?? []).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select><select name="railway_address" aria-label="Railway ship-to" required><option value="">Select Railway address</option>{(masters["railway-authority-addresses"] ?? []).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select></>}</> : <select name="party_address" aria-label="Customer ship-to" required><option value="">Select customer address</option>{(masters["party-addresses"] ?? []).filter((item) => item.data.party_id === project?.customer_party_id).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select>}
      {project && project.business_scope !== "RAILWAY" && <input name="po_reference" placeholder="Our PO number (reference)" maxLength={100} />}
      <input name="transporter" placeholder="Transporter" /><input name="vehicle" placeholder="Vehicle number" /><button>Create draft Challan</button>
    </form><section className="module-register"><h2>Delivery challans</h2>{challans.map((item) => <RegisterRow key={item.id} to={`/supply-challans/${item.id}`} title={item.challan_number} meta={[item.customer_snapshot.legal_name]} status={item.status} />)}</section></section>;
}
