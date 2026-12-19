import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { getCurrentModelPrices, listMasterData, listTermsVersions, type MasterRecord, type TermsVersion } from "../api/masterData";
import { createPurchaseOrder, listPurchaseOrders, listRequirements, type PurchaseOrder } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";
import { PurchaseOrderForm } from "../components/PurchaseOrderForm";
import { StatusPill } from "../components/RegisterRow";

const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export function PurchaseOrdersPage() {
  const { token } = useAuth();
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [lookups, setLookups] = useState<{ vendors: MasterRecord[]; organizations: MasterRecord[]; addresses: MasterRecord[]; units: MasterRecord[]; paymentTerms: MasterRecord[]; termsVersions: TermsVersion[]; projects: Project[]; loas: Loa[]; hsnCodes?: MasterRecord[]; catalogue?: { models: MasterRecord[]; makes: MasterRecord[]; parties: MasterRecord[]; categories: MasterRecord[]; prices: Record<string, string> }; requirements?: { id: string; requirement_number: string; project_id: string; status: string }[] }>({ vendors: [], organizations: [], addresses: [], units: [], paymentTerms: [], termsVersions: [], projects: [], loas: [] });
  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [orderList, projects, loas, parties, organizations, addresses, units, termSets, paymentTerms, hsn, requirements] = await Promise.all([listPurchaseOrders(token), listProjects(token), listLoas(token), listMasterData(token, "parties"), listMasterData(token, "organizations"), listMasterData(token, "organization-addresses"), listMasterData(token, "units"), listMasterData(token, "terms-condition-sets"), listMasterData(token, "payment-terms"), listMasterData(token, "hsn-codes"), listRequirements(token)]);
      const [models, makes, categories, prices] = await Promise.all([listMasterData(token, "product-models"), listMasterData(token, "oem-profiles"), listMasterData(token, "product-categories"), getCurrentModelPrices(token)]);
      setOrders(orderList);
      const sets = termSets.items.filter((x) => ["PURCHASE", "GENERAL"].includes(String(x.data.context)));
      const termsVersions = (await Promise.all(sets.map(async (x) => (await listTermsVersions(token, x.id)).map((v) => ({ ...v, set_name: String(x.data.name ?? x.data.code ?? "") }))))).flat();
      setLookups({ vendors: parties.items.filter((x) => (x.data.roles as string[] | undefined)?.some((r) => r === "VENDOR" || r === "OEM")), organizations: organizations.items, addresses: addresses.items, units: units.items, paymentTerms: paymentTerms.items, hsnCodes: hsn.items.filter((x) => x.is_active), catalogue: { models: models.items, makes: makes.items, parties: parties.items, categories: categories.items, prices }, requirements, termsVersions, projects, loas });
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load purchase orders."); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  async function addPo(payload: Record<string, unknown>): Promise<boolean> {
    if (!token) return false;
    try { await createPurchaseOrder(token, payload); setError(null); setCreating(false); await load(); return true; }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to create the purchase order."); return false; }
  }
  const needle = search.trim().toLowerCase();
  const visible = orders.filter((po) => !needle || [po.po_number, po.vendor_snapshot?.legal_name, po.project_name_snapshot, po.loa_number_snapshot, po.status].join(" ").toLowerCase().includes(needle));
  return <section className="module-page">
    <PageHero eyebrow="SUPPLY CHAIN" title="Purchase Orders" description="Every purchase order raised, newest first." />
    {error && <p role="alert">{error}</p>}
    <div className="po-toolbar"><button type="button" className="button-primary" onClick={() => setCreating((v) => !v)}>{creating ? "Close form" : "+ New Purchase Order"}</button></div>
    {creating && <PurchaseOrderForm lookups={lookups} onCreate={addPo} onAddressAdded={load} />}
    <section className="contract-register">
      <header><h2 className="register-title">Purchase Orders <span>{orders.length}</span></h2><input aria-label="Search purchase orders" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PO number, vendor, project or status" /></header>
      <div className="table-container"><table className="contract-table"><thead><tr><th>PO No.</th><th>Date</th><th>Vendor</th><th>Project / LOA</th><th>Delivery due</th><th className="num">Total</th><th>Status</th></tr></thead>
        <tbody>{visible.map((po) => <tr key={po.id}><td><Link className="loa-link" to={`/purchase-orders/${po.id}`}>{po.po_number}</Link></td><td>{date(po.po_date)}</td><td>{po.vendor_snapshot?.legal_name ?? "—"}</td><td className="po-project-cell"><strong>{po.project_name_snapshot ?? "—"}</strong>{po.loa_number_snapshot && <small>{po.loa_number_snapshot}</small>}</td><td>{date(po.delivery_date)}</td><td className="num">{money(po.grand_total)}</td><td><StatusPill status={po.status} /></td></tr>)}</tbody></table>
        {visible.length === 0 && <div className="register-empty-state"><strong>{needle ? "No purchase orders match" : "No purchase orders yet"}</strong><span>{needle ? "Try a different word." : "Use “New Purchase Order” above to create one."}</span></div>}</div>
    </section>
  </section>;
}
