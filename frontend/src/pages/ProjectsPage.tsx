import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { createLoa, createProject, listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { uploadRailwayLoa } from "../api/loaImports";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { PageHero } from "../components/PageHero";
import { StatusPill } from "../components/RegisterRow";

export function ProjectsPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loas, setLoas] = useState<Loa[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const location = useLocation();
  const [parties, setParties] = useState<MasterRecord[]>([]);
  const [divisions, setDivisions] = useState<MasterRecord[]>([]);
  const [view, setView] = useState<"loas" | "projects">("loas");
  const [search, setSearch] = useState("");
  const [added, setAdded] = useState<{ loaId: string; loaNumber: string; projectCode: string; items: number } | null>(
    (location.state as { added?: { loaId: string; loaNumber: string; projectCode: string; items: number } } | null)?.added ?? null,
  );
  useEffect(() => { if (added) window.history.replaceState({}, ""); }, [added]);
  const load = useCallback(async () => {
    if (!token) return;
    try {
      setProjects(await listProjects(token)); setLoas(await listLoas(token));
      const [partyList, divisionList] = await Promise.all([listMasterData(token, "parties"), listMasterData(token, "railway-divisions")]);
      setParties(partyList.items); setDivisions(divisionList.items);
    }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load contracts."); }
  }, [token]);
  useEffect(() => void load(), [load]);

  async function addProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token) return; const form = event.currentTarget; const d = new FormData(form);
    try { await createProject(token, { code: d.get("code"), name: d.get("name"), customer_party_id: d.get("customer_party_id"), business_scope: d.get("business_scope"), railway_division_id: d.get("railway_division_id") || null }); form.reset(); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to create project."); }
  }
  async function addLoa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token) return; const form = event.currentTarget; const d = new FormData(form);
    try { await createLoa(token, { project_id: d.get("project_id"), loa_number: d.get("loa_number"), loa_date: d.get("loa_date"), description: d.get("description"), original_contract_value: d.get("original_contract_value") }); form.reset(); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to create LOA."); }
  }
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token) return; const form = event.currentTarget; const data = new FormData(form); const file = data.get("loa_file");
    if (!(file instanceof File) || !file.size) return;
    try { setError(null); setUploading(true); const result = await uploadRailwayLoa(token, file); navigate(`/loa-imports/${result.id}`); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to upload Railway LOA."); }
    finally { setUploading(false); }
  }
  const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const projectOf = (id: string) => projects.find((project) => project.id === id);
  const partyName = (id?: string) => String(parties.find((party) => party.id === id)?.data.legal_name ?? "—");
  const divisionName = (id?: string) => String(divisions.find((division) => division.id === id)?.data.name ?? "—");
  const needle = search.trim().toLowerCase();
  const visibleLoas = loas.filter((loa) => !needle || [loa.loa_number, projectOf(loa.project_id)?.code, projectOf(loa.project_id)?.name, partyName(projectOf(loa.project_id)?.customer_party_id)].join(" ").toLowerCase().includes(needle));
  const visibleProjects = projects.filter((project) => !needle || [project.code, project.name, partyName(project.customer_party_id)].join(" ").toLowerCase().includes(needle));
  const totalValue = loas.reduce((sum, loa) => sum + Number(loa.original_contract_value || 0), 0);
  const customers = parties.filter((party) => Array.isArray(party.data.roles) && party.data.roles.includes("CUSTOMER"));
  return <section className="module-page contracts-page"><PageHero eyebrow="CONTRACTS" title={"Projects & LOAs"} description="Upload a Railway LOA, review it, and register it as a contract." />
    {added && <div className="success-banner" role="status"><span className="success-tick">✓</span><div><strong>LOA {added.loaNumber} has been added</strong><p>Registered under project {added.projectCode} with {added.items} item{added.items === 1 ? "" : "s"}.</p></div><div className="success-actions"><Link className="button-primary" to={`/loas/${added.loaId}`}>View LOA</Link><button type="button" className="button-secondary" onClick={() => setAdded(null)}>Dismiss</button></div></div>}
    {error && <p role="alert">{error}</p>}
    <div className="contract-stats"><div><span>Projects</span><strong>{projects.length}</strong></div><div><span>LOAs</span><strong>{loas.length}</strong></div><div><span>Total contract value</span><strong>{money(String(totalValue))}</strong></div></div>
    <form onSubmit={upload} className="loa-upload-card"><div><h2>Upload Railway LOA</h2><p>Select a PDF or XLSX. WCDMS preserves the original, extracts contract details and BOQ rows, then opens a mandatory review.</p></div><input aria-label="Railway LOA file" name="loa_file" type="file" accept=".pdf,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required disabled={uploading}/><button className="button-primary" disabled={uploading}>{uploading ? "Extracting Railway LOA…" : "Upload Railway LOA"}</button>{uploading && <p role="status">Original saved. Extracting document structure and BOQ items…</p>}</form>
    <section className="contract-register"><header><nav className="register-tabs" aria-label="Register view"><button type="button" className={view === "loas" ? "active" : ""} onClick={() => setView("loas")}>LOA Register <span>{loas.length}</span></button><button type="button" className={view === "projects" ? "active" : ""} onClick={() => setView("projects")}>Projects <span>{projects.length}</span></button></nav><input aria-label="Search register" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search LOA, project or customer" /></header>
      <div className="table-container"><table className="contract-table">{view === "loas"
        ? <><thead><tr><th>LOA No.</th><th>LOA date</th><th>Project</th><th>Customer</th><th>Division</th><th className="num">Contract value</th><th>Status</th></tr></thead><tbody>{visibleLoas.map((loa) => { const project = projectOf(loa.project_id); return <tr key={loa.id}><td><Link to={`/loas/${loa.id}`} className="loa-link">{loa.loa_number}</Link></td><td>{loa.loa_date ? new Date(loa.loa_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</td><td><strong>{project?.code ?? "—"}</strong>{project?.name && <small>{project.name}</small>}</td><td>{partyName(project?.customer_party_id)}</td><td>{project?.business_scope === "RAILWAY" ? <span className="scope-badge">Railway</span> : null} {divisionName(project?.railway_division_id)}</td><td className="num">{money(loa.original_contract_value)}</td><td><StatusPill status={loa.status} /></td></tr>; })}</tbody></>
        : <><thead><tr><th>Project</th><th>Customer</th><th>Scope</th><th>Division</th><th className="num">LOAs</th><th>Status</th></tr></thead><tbody>{visibleProjects.map((project) => <tr key={project.id}><td><strong>{project.code}</strong><small>{project.name}</small></td><td>{partyName(project.customer_party_id)}</td><td><span className="scope-badge">{project.business_scope === "RAILWAY" ? "Railway" : "Non-Railway"}</span></td><td>{divisionName(project.railway_division_id)}</td><td className="num">{loas.filter((loa) => loa.project_id === project.id).length}</td><td><StatusPill status={project.status} /></td></tr>)}</tbody></>}</table>
        {(view === "loas" ? visibleLoas.length : visibleProjects.length) === 0 && <div className="register-empty-state"><strong>{needle ? "No records match your search" : view === "loas" ? "No LOAs registered yet" : "No projects yet"}</strong><span>{needle ? "Try a different word." : "Upload a Railway LOA above to register your first contract."}</span></div>}</div></section>
    <details className="manual-contracts"><summary className="button-secondary">Create LOA Manually</summary>
      <form onSubmit={addProject}><h2>Create Project</h2><input name="code" placeholder="Project code" required/><input name="name" placeholder="Work title" required/><select name="customer_party_id" aria-label="Customer" required defaultValue=""><option value="">Select customer</option>{customers.map((party) => <option key={party.id} value={party.id}>{String(party.data.legal_name)}</option>)}</select><select name="business_scope" aria-label="Business scope"><option value="NON_RAILWAY">Non-Railway</option><option value="RAILWAY">Railway</option></select><select name="railway_division_id" aria-label="Railway division" defaultValue=""><option value="">No Railway division</option>{divisions.map((division) => <option key={division.id} value={division.id}>{String(division.data.name)}</option>)}</select><button type="submit">Create project</button></form>
      <form onSubmit={addLoa}><h2>Create / Register LOA</h2><select name="project_id" aria-label="Project" required>{projects.map(p => <option value={p.id} key={p.id}>{p.code} — {p.name}</option>)}</select><input name="loa_number" placeholder="LOA number" required/><input name="loa_date" aria-label="LOA Issued Date" type="date" required/><input name="original_contract_value" aria-label="Contract value" type="number" step="0.01" defaultValue="0.00"/><input name="description" placeholder="Work description"/><button type="submit">Create LOA Manually</button></form></details></section>;
}
