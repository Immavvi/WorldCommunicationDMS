import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { ApiError } from "../api/client";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { getCurrentModelPrices, listMasterData, listTermsVersions, type MasterRecord, type TermsVersion } from "../api/masterData";
import { createPurchaseOrder, listRequirements } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";
import { PurchaseOrderForm } from "../components/PurchaseOrderForm";


export function CreatePurchaseOrderPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [lookups, setLookups] = useState<{ vendors: MasterRecord[]; organizations: MasterRecord[]; addresses: MasterRecord[]; units: MasterRecord[]; paymentTerms: MasterRecord[]; termsVersions: TermsVersion[]; projects: Project[]; loas: Loa[]; hsnCodes?: MasterRecord[]; catalogue?: { models: MasterRecord[]; makes: MasterRecord[]; parties: MasterRecord[]; categories: MasterRecord[]; prices: Record<string, string> }; requirements?: { id: string; requirement_number: string; project_id: string; status: string }[] }>({ vendors: [], organizations: [], addresses: [], units: [], paymentTerms: [], termsVersions: [], projects: [], loas: [] });
  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [projects, loas, parties, organizations, addresses, units, termSets, paymentTerms, hsn, requirements] = await Promise.all([listProjects(token), listLoas(token), listMasterData(token, "parties"), listMasterData(token, "organizations"), listMasterData(token, "organization-addresses"), listMasterData(token, "units"), listMasterData(token, "terms-condition-sets"), listMasterData(token, "payment-terms"), listMasterData(token, "hsn-codes"), listRequirements(token)]);
      const [models, makes, categories, prices] = await Promise.all([listMasterData(token, "product-models"), listMasterData(token, "oem-profiles"), listMasterData(token, "product-categories"), getCurrentModelPrices(token)]);
      const sets = termSets.items.filter((x) => ["PURCHASE", "GENERAL"].includes(String(x.data.context)));
      const termsVersions = (await Promise.all(sets.map(async (x) => (await listTermsVersions(token, x.id)).map((v) => ({ ...v, set_name: String(x.data.name ?? x.data.code ?? "") }))))).flat();
      setLookups({ vendors: parties.items.filter((x) => (x.data.roles as string[] | undefined)?.some((r) => r === "VENDOR" || r === "OEM")), organizations: organizations.items, addresses: addresses.items, units: units.items, paymentTerms: paymentTerms.items, hsnCodes: hsn.items.filter((x) => x.is_active), catalogue: { models: models.items, makes: makes.items, parties: parties.items, categories: categories.items, prices }, requirements, termsVersions, projects, loas });
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load the purchase order form."); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  async function addPo(payload: Record<string, unknown>): Promise<boolean> {
    if (!token) return false;
    try { const po = await createPurchaseOrder(token, payload); setError(null); navigate(`/purchase-orders/${po.id}`); return true; }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to create the purchase order."); return false; }
  }
  return <section className="module-page">
    <PageHero eyebrow="SUPPLY CHAIN" title="Create Purchase Order" description="Raise a new purchase order. It opens for review once saved." />
    {error && <p role="alert">{error}</p>}
    <PurchaseOrderForm lookups={lookups} onCreate={addPo} onAddressAdded={load} />
  </section>;
}
