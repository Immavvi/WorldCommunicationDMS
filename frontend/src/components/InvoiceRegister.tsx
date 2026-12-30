import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { listProjects, type Project } from "../api/contracts";
import { useAuth } from "../auth/AuthContext";
import { CancelDialog } from "./CancelDialog";
import { PageHero } from "./PageHero";
import { StatusPill } from "./RegisterRow";

type Row = {
  id: string; number: string; date: string; scope: "RAILWAY" | "NON_RAILWAY"; status: string; total: string; project_id: string;
  customer: string; loa?: string | null; reference?: string | null; deleted_at?: string | null; delete_reason?: string | null;
};
type Remove = { run: (token: string, row: Row, reason: string) => Promise<unknown>; loadDeleted: (token: string) => Promise<Row[]> };
const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "ISSUED", "CANCELLED"];
const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/** One register for a billing document, split into Railway and General-customer categories. */
export function InvoiceRegister({ title, noun, detailPath, referenceLabel, load, cancel, remove, generalHasNoContract }: { title: string; noun: string; detailPath: string; referenceLabel: string; load: (token: string) => Promise<Row[]>; cancel?: { statuses: string[]; run: (token: string, id: string, reason: string) => Promise<unknown> }; remove?: Remove; generalHasNoContract?: boolean }) {
  const { token, user } = useAuth();
  const [cancelling, setCancelling] = useState<Row | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deletedRows, setDeletedRows] = useState<Row[]>([]);
  const [reloads, setReloads] = useState(0);
  const superAdmin = Boolean(user?.roles.some((r) => r.name === "SUPER-ADMIN"));
  const [rows, setRows] = useState<Row[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [params, setParams] = useSearchParams();
  const category = params.get("category") === "general" ? "NON_RAILWAY" : "RAILWAY";
  const status = STATUSES.includes(params.get("status") ?? "") ? (params.get("status") as string) : "";
  useEffect(() => {
    if (!token) return;
    void Promise.all([load(token), listProjects(token), remove ? remove.loadDeleted(token) : Promise.resolve([] as Row[])]).then(([r, p, d]) => { setRows(r); setProjects(p); setDeletedRows(d); setError(null); })
      .catch((e) => setError(e instanceof ApiError ? e.message : `Unable to load ${noun}s.`));
  }, [token, load, remove, noun, reloads]);
  // A general-customer document is not raised against a project or LOA, so those columns are left out.
  const showContract = !(generalHasNoContract && category === "NON_RAILWAY");
  const projectOf = (id: string) => projects.find((p) => p.id === id);
  const inCategory = useMemo(() => rows.filter((r) => r.scope === category), [rows, category]);
  const needle = search.trim().toLowerCase();
  const visible = inCategory.filter((r) => (!status || r.status === status) && (!needle || [r.number, r.customer, r.status, r.loa, r.reference, projectOf(r.project_id)?.code, projectOf(r.project_id)?.name].join(" ").toLowerCase().includes(needle)));
  const setView = (next: Record<string, string>) => setParams({ ...(category === "NON_RAILWAY" ? { category: "general" } : {}), ...next });
  return <section className="module-page">
    <PageHero eyebrow="SALES & FINANCE" title={title} description={`Every ${noun} prepared, newest first.`} />
    {error && <p role="alert">{error}</p>}
    {cancelling && cancel && token && <CancelDialog title={cancelling.number} onClose={() => setCancelling(null)} onConfirm={async (reason) => { await cancel.run(token, cancelling.id, reason); setReloads((n) => n + 1); }} />}
    {deleting && remove && token && <CancelDialog title={deleting.number} verb="Delete" onClose={() => setDeleting(null)} onConfirm={async (reason) => { await remove.run(token, deleting, reason); setReloads((n) => n + 1); }} />}
    <div className="register-category" role="tablist" aria-label="Customer category">
      <button type="button" role="tab" aria-selected={category === "RAILWAY"} className={category === "RAILWAY" ? "active" : ""} onClick={() => setParams({})}>Railways<span>{rows.filter((r) => r.scope === "RAILWAY").length}</span></button>
      <button type="button" role="tab" aria-selected={category === "NON_RAILWAY"} className={category === "NON_RAILWAY" ? "active" : ""} onClick={() => setParams({ category: "general" })}>General customers<span>{rows.filter((r) => r.scope === "NON_RAILWAY").length}</span></button>
    </div>
    <nav className="register-tabs" aria-label={`Filter ${noun}s`}>
      <button type="button" className={status === "" ? "active" : ""} aria-pressed={status === ""} onClick={() => setView({})}>All <span>{inCategory.length}</span></button>
      {STATUSES.map((s) => <button key={s} type="button" className={status === s ? "active" : ""} aria-pressed={status === s} onClick={() => setView({ status: s })}>{s.charAt(0) + s.slice(1).toLowerCase()} <span>{inCategory.filter((r) => r.status === s).length}</span></button>)}
    </nav>
    <section className="contract-register">
      <header><h2 className="register-title">{category === "RAILWAY" ? "Railway" : "General customer"} {noun}s <span>{inCategory.length}</span></h2><input aria-label={`Search ${noun}s`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, customer, project, LOA or status" /></header>
      <div className="table-container"><table className="contract-table"><thead><tr><th>{title.replace(" Register", "")} No.</th><th>Date</th><th>Customer</th>{showContract && <><th>Project</th><th>{referenceLabel}</th></>}<th className="num">Total</th><th>Status</th>{cancel && superAdmin && <th></th>}{remove && superAdmin && <th></th>}</tr></thead>
        <tbody>{visible.map((r) => { const project = projectOf(r.project_id); return <tr key={r.id}><td><Link className="loa-link" to={`${detailPath}/${r.id}`}>{r.number}</Link></td><td>{date(r.date)}</td><td>{r.customer || "—"}</td>{showContract && <><td className="po-project-cell"><strong>{project?.code ?? "—"}</strong>{project?.name && <small>{project.name}</small>}</td><td className="wrap-cell">{r.reference || r.loa || "—"}</td></>}<td className="num">{money(r.total)}</td><td><StatusPill status={r.status} /></td>{cancel && superAdmin && <td>{cancel.statuses.includes(r.status) && <button type="button" className="row-cancel" onClick={() => setCancelling(r)}>Cancel</button>}</td>}{remove && superAdmin && <td><button type="button" className="row-cancel" disabled={r.status !== "CANCELLED"} title={r.status === "CANCELLED" ? "Delete this cancelled invoice" : "Only a cancelled invoice can be deleted"} onClick={() => setDeleting(r)}>Delete</button></td>}</tr>; })}</tbody></table>
        {visible.length === 0 && <div className="register-empty-state"><strong>{needle || status ? `No ${noun}s match` : `No ${category === "RAILWAY" ? "Railway" : "general-customer"} ${noun}s yet`}</strong><span>{needle || status ? "Try a different filter." : `Create one from ${title.replace(" Register", "s")} in the left panel.`}</span></div>}</div>
    </section>
    {remove && <section className="contract-register" aria-label={`Deleted ${noun}s`}>
      <header><h2 className="register-title">Deleted {noun}s <span>{deletedRows.length}</span></h2></header>
      <div className="table-container"><table className="contract-table"><thead><tr><th>{title.replace(" Register", "")} No.</th><th>Date</th><th>Customer</th><th className="num">Total</th><th>Deleted on</th><th>Reason</th></tr></thead>
        <tbody>{deletedRows.map((r) => <tr key={r.id}><td><Link className="loa-link" to={`${detailPath}/${r.id}`}>{r.number}</Link></td><td>{date(r.date)}</td><td>{r.customer || "—"}</td><td className="num">{money(r.total)}</td><td>{date(r.deleted_at)}</td><td className="wrap-cell">{r.delete_reason || "—"}</td></tr>)}</tbody></table>
        {deletedRows.length === 0 && <div className="register-empty-state"><strong>No deleted {noun}s</strong><span>A cancelled {noun} you delete will be kept here.</span></div>}</div>
    </section>}
  </section>;
}
export type { Row as InvoiceRegisterRow };
