import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { listChallans, transitionChallan, type SupplyChallan } from "../api/dispatch";
import { useAuth } from "../auth/AuthContext";
import { CancelDialog } from "../components/CancelDialog";
import { PageHero } from "../components/PageHero";
import { StatusPill } from "../components/RegisterRow";
import { formatQuantity } from "../utils/format";

const TABS: Array<[string, string, (c: SupplyChallan) => boolean]> = [
  ["all", "All", () => true],
  ["draft", "Draft", (c) => c.status === "DRAFT" || c.status === "READY"],
  ["dispatched", "Dispatched", (c) => c.status === "DISPATCHED"],
  ["delivered", "Delivered", (c) => c.status === "DELIVERED" || c.status === "ACKNOWLEDGED"],
  ["cancelled", "Cancelled", (c) => c.status === "CANCELLED"],
];
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export function SupplyChallanRegisterPage() {
  const { token, user } = useAuth();
  const superAdmin = user?.roles.some((role) => role.name === "SUPER-ADMIN");
  const [items, setItems] = useState<SupplyChallan[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loas, setLoas] = useState<Loa[]>([]);
  const [params, setParams] = useSearchParams();
  const view = TABS.some(([key]) => key === params.get("view")) ? (params.get("view") as string) : "all";
  const inView = TABS.find(([key]) => key === view)![2];
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<SupplyChallan | null>(null);
  const load = useCallback(async () => {
    if (!token) return;
    try { const [c, p, l] = await Promise.all([listChallans(token), listProjects(token), listLoas(token)]); setItems(c); setProjects(p); setLoas(l); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load supply challans."); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  const projectOf = (id: string) => projects.find((p) => p.id === id);
  const loaOf = (id?: string) => loas.find((l) => l.id === id);
  const canDelete = (c: SupplyChallan) => ["DRAFT", "READY"].includes(c.status) || (superAdmin && ["DISPATCHED", "DELIVERED", "ACKNOWLEDGED"].includes(c.status));
  const needle = search.trim().toLowerCase();
  const visible = items.filter((c) => inView(c) && (!needle || [c.challan_number, c.status, projectOf(c.project_id)?.code, projectOf(c.project_id)?.name, loaOf(c.loa_id)?.loa_number, c.consignee_snapshot?.name, ...c.lines.map((l) => l.description_snapshot)].join(" ").toLowerCase().includes(needle)));
  return <section className="module-page">
    <PageHero eyebrow="SUPPLY CHAIN" title="Supply Challan Register" description="Every supply challan issued, newest first." />
    {error && <p role="alert">{error}</p>}
    {deleting && token && <CancelDialog verb="Delete" title={deleting.challan_number} onClose={() => setDeleting(null)} onConfirm={async (reason) => { await transitionChallan(token, deleting.id, "CANCEL", reason); await load(); }} />}
    <nav className="register-tabs" aria-label="Filter supply challans">{TABS.map(([key, text, test]) => <button key={key} type="button" className={key === view ? "active" : ""} aria-pressed={key === view} onClick={() => setParams(key === "all" ? {} : { view: key })}>{text} <span>{items.filter(test).length}</span></button>)}</nav>
    <section className="contract-register">
      <header><h2 className="register-title">Supply challans <span>{items.length}</span></h2><input aria-label="Search supply challans" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, project, LOA, consignee, item or status" /></header>
      <div className="table-container"><table className="contract-table"><thead><tr><th>Challan No.</th><th>Date</th><th>Project</th><th>LOA</th><th>Consignee</th><th>Items</th><th>Status</th><th></th></tr></thead>
        <tbody>{visible.map((c) => { const project = projectOf(c.project_id); return <tr key={c.id}><td><Link className="loa-link" to={`/supply-challans/${c.id}`}>{c.challan_number}</Link></td><td>{date(c.challan_date)}</td><td className="po-project-cell"><strong>{project?.code ?? "—"}</strong>{project?.name && <small>{project.name}</small>}</td><td className="wrap-cell" style={{ maxWidth: 220 }}>{loaOf(c.loa_id)?.loa_number ?? "—"}</td><td className="wrap-cell">{c.consignee_snapshot?.name ?? "—"}</td><td className="wrap-cell">{c.lines.length} item{c.lines.length === 1 ? "" : "s"} · {formatQuantity(c.lines.reduce((sum, l) => sum + Number(l.dispatched_quantity), 0))} qty</td><td><StatusPill status={c.status} /></td><td>{canDelete(c) && <button type="button" className="button-danger" onClick={() => setDeleting(c)}>Delete</button>}</td></tr>; })}</tbody></table>
        {visible.length === 0 && <div className="register-empty-state"><strong>{needle ? "No supply challans match" : "No supply challans yet"}</strong><span>{needle ? "Try a different word." : "Create one from Supply Challans in the left panel."}</span></div>}</div>
    </section>
  </section>;
}
