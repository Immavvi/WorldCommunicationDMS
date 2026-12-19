import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { listRequirements, transitionRequirement, type Requirement } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { CancelDialog } from "../components/CancelDialog";
import { PageHero } from "../components/PageHero";
import { StatusPill } from "../components/RegisterRow";

const TABS: Array<[string, string, (r: Requirement) => boolean]> = [
  ["all", "All", () => true],
  ["draft", "Draft", (r) => r.status === "DRAFT"],
  ["submitted", "Submitted", (r) => r.status === "SUBMITTED"],
  ["approved", "Approved", (r) => r.status === "APPROVED"],
  ["rejected", "Rejected", (r) => r.status === "REJECTED"],
  ["cancelled", "Cancelled", (r) => r.status === "CANCELLED"],
];
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export function ProcurementRegisterPage() {
  const { token } = useAuth();
  const [items, setItems] = useState<Requirement[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loas, setLoas] = useState<Loa[]>([]);
  const [params, setParams] = useSearchParams();
  const view = TABS.some(([key]) => key === params.get("view")) ? (params.get("view") as string) : "all";
  const inView = TABS.find(([key]) => key === view)![2];
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<Requirement | null>(null);
  const load = useCallback(async () => {
    if (!token) return;
    try { const [r, p, l] = await Promise.all([listRequirements(token), listProjects(token), listLoas(token)]); setItems(r); setProjects(p); setLoas(l); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load requirements."); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  const projectOf = (id: string) => projects.find((p) => p.id === id);
  const loaOf = (id?: string) => loas.find((l) => l.id === id);
  const needle = search.trim().toLowerCase();
  const visible = items.filter((r) => inView(r) && (!needle || [r.requirement_number, r.status, projectOf(r.project_id)?.code, projectOf(r.project_id)?.name, loaOf(r.loa_id)?.loa_number, ...r.lines.map((l) => l.description)].join(" ").toLowerCase().includes(needle)));
  return <section className="module-page">
    <PageHero eyebrow="SUPPLY CHAIN" title="Procurement Register" description="Every procurement requirement raised, newest first." />
    {error && <p role="alert">{error}</p>}
    {cancelling && token && <CancelDialog title={cancelling.requirement_number} onClose={() => setCancelling(null)} onConfirm={async (reason) => { await transitionRequirement(token, cancelling.id, "CANCEL", reason); await load(); }} />}
    <nav className="register-tabs" aria-label="Filter requirements">{TABS.map(([key, text, test]) => <button key={key} type="button" className={key === view ? "active" : ""} aria-pressed={key === view} onClick={() => setParams(key === "all" ? {} : { view: key })}>{text} <span>{items.filter(test).length}</span></button>)}</nav>
    <section className="contract-register">
      <header><h2 className="register-title">Requirements <span>{items.length}</span></h2><input aria-label="Search requirements" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, project, LOA, item or status" /></header>
      <div className="table-container"><table className="contract-table"><thead><tr><th>Requirement No.</th><th>Date</th><th>Project</th><th>LOA</th><th>Items</th><th>Status</th><th></th></tr></thead>
        <tbody>{visible.map((r) => { const project = projectOf(r.project_id); const first = r.lines[0]; return <tr key={r.id}><td><Link className="loa-link" to={`/procurement-requirements/${r.id}`}>{r.requirement_number}</Link></td><td>{date(r.requirement_date)}</td><td className="po-project-cell"><strong>{project?.code ?? "—"}</strong>{project?.name && <small>{project.name}</small>}</td><td className="wrap-cell">{loaOf(r.loa_id)?.loa_number ?? "—"}</td><td className="po-project-cell wrap-cell">{first ? <><strong>{first.description.length > 70 ? `${first.description.slice(0, 70)}…` : first.description}</strong><small>Qty {Number(first.required_quantity)}{r.lines.length > 1 ? ` · +${r.lines.length - 1} more` : ""}</small></> : "—"}</td><td><StatusPill status={r.status} /></td><td>{["DRAFT", "SUBMITTED", "APPROVED"].includes(r.status) && <button type="button" className="row-cancel" onClick={() => setCancelling(r)}>Cancel</button>}</td></tr>; })}</tbody></table>
        {visible.length === 0 && <div className="register-empty-state"><strong>{needle ? "No requirements match" : "No requirements yet"}</strong><span>{needle ? "Try a different word." : "Create one from Procurement in the left panel."}</span></div>}</div>
    </section>
  </section>;
}
