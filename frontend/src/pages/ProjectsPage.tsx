import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { createLoa, createProject, listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { uploadRailwayLoa } from "../api/loaImports";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { InternalProgressDialog } from "../components/InternalProgressDialog";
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
  const [zones, setZones] = useState<MasterRecord[]>([]);
  const [zoneId, setZoneId] = useState("");
  const [divisionId, setDivisionId] = useState("");
  const [search, setSearch] = useState("");
  const [progressFor, setProgressFor] = useState<Project | null>(null);
  const [added, setAdded] = useState<{ loaId: string; loaNumber: string; projectCode: string; items: number } | null>(
    (location.state as { added?: { loaId: string; loaNumber: string; projectCode: string; items: number } } | null)?.added ?? null,
  );
  useEffect(() => { if (added) window.history.replaceState({}, ""); }, [added]);
  const load = useCallback(async () => {
    if (!token) return;
    try {
      setProjects(await listProjects(token)); setLoas(await listLoas(token));
      const [partyList, divisionList, zoneList] = await Promise.all([listMasterData(token, "parties"), listMasterData(token, "railway-divisions"), listMasterData(token, "railway-zones")]);
      setParties(partyList.items); setDivisions(divisionList.items); setZones(zoneList.items);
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
  // Only zones/divisions that have a registered (approved) LOA are offered.
  const shortCode = (record?: MasterRecord) => String(record?.data.code ?? record?.data.name ?? "—").split("/")[0].toUpperCase();
  const zoneOf = (loa: Loa) => projectOf(loa.project_id)?.railway_zone_id ?? "";
  const divisionOf = (loa: Loa) => projectOf(loa.project_id)?.railway_division_id ?? "";
  const zoneTabs = zones.map((zone) => ({ zone, count: loas.filter((loa) => zoneOf(loa) === zone.id).length })).filter((tab) => tab.count > 0);
  const divisionTabs = divisions.map((division) => ({ division, count: loas.filter((loa) => zoneOf(loa) === zoneId && divisionOf(loa) === division.id).length })).filter((tab) => tab.count > 0);
  const unassigned = loas.filter((loa) => !zoneOf(loa)).length;
  const activeZone = zoneId === "" ? "" : zoneTabs.some((tab) => tab.zone.id === zoneId) || zoneId === "none" ? zoneId : "";
  const visibleLoas = loas.filter((loa) => (!activeZone || (activeZone === "none" ? !zoneOf(loa) : zoneOf(loa) === activeZone)) && (!divisionId || divisionOf(loa) === divisionId)).filter((loa) => !needle || [loa.loa_number, projectOf(loa.project_id)?.code, projectOf(loa.project_id)?.name, partyName(projectOf(loa.project_id)?.customer_party_id)].join(" ").toLowerCase().includes(needle));
  const totalValue = loas.reduce((sum, loa) => sum + Number(loa.original_contract_value || 0), 0);
  const customers = parties.filter((party) => Array.isArray(party.data.roles) && party.data.roles.includes("CUSTOMER"));
  return <section className="module-page contracts-page"><PageHero eyebrow="CONTRACTS" title={"Projects & LOAs"} description="Upload a Railway LOA, review it, and register it as a contract." />
    {added && <div className="success-banner" role="status"><span className="success-tick">✓</span><div><strong>LOA {added.loaNumber} has been added</strong><p>Registered under project {added.projectCode} with {added.items} item{added.items === 1 ? "" : "s"}.</p></div><div className="success-actions"><Link className="button-primary" to={`/loas/${added.loaId}`}>View LOA</Link><button type="button" className="button-secondary" onClick={() => setAdded(null)}>Dismiss</button></div></div>}
    {progressFor && token && <InternalProgressDialog project={progressFor} token={token} onClose={() => setProgressFor(null)} onSaved={() => void load()} />}
    {error && <p role="alert">{error}</p>}
    <div className="contract-stats"><div><span>LOAs</span><strong>{loas.length}</strong></div><div><span>Total contract value</span><strong>{money(String(totalValue))}</strong></div></div>
    <form onSubmit={upload} className="loa-upload-card"><div><h2>Upload Railway LOA</h2><p>Select a PDF or XLSX. WCDMS preserves the original, extracts contract details and BOQ rows, then opens a mandatory review.</p></div><input aria-label="Railway LOA file" name="loa_file" type="file" accept=".pdf,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required disabled={uploading}/><button className="button-primary" disabled={uploading}>{uploading ? "Extracting Railway LOA…" : "Upload Railway LOA"}</button>{uploading && <p role="status">Original saved. Extracting document structure and BOQ items…</p>}</form>
    <section className="contract-register"><header><h2 className="register-title">LOA Register <span>{loas.length}</span></h2><input aria-label="Search register" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search LOA, project or customer" /></header>
      <nav className="zone-tabs" aria-label="Railway zones"><button type="button" className={activeZone === "" ? "zone-tab active" : "zone-tab"} aria-pressed={activeZone === ""} onClick={() => { setZoneId(""); setDivisionId(""); }}>All zones<span>{loas.length}</span></button>{zoneTabs.map(({ zone, count }) => <button type="button" key={zone.id} title={String(zone.data.name ?? "")} className={activeZone === zone.id ? "zone-tab active" : "zone-tab"} aria-pressed={activeZone === zone.id} onClick={() => { setZoneId(zone.id); setDivisionId(""); }}>{shortCode(zone)}<span>{count}</span></button>)}{unassigned > 0 && <button type="button" className={activeZone === "none" ? "zone-tab active" : "zone-tab"} onClick={() => { setZoneId("none"); setDivisionId(""); }}>No zone<span>{unassigned}</span></button>}</nav>
      {activeZone && activeZone !== "none" && <nav className="division-tabs" aria-label="Railway divisions"><span className="division-label">{String(zones.find((zone) => zone.id === activeZone)?.data.name ?? "")} · Divisions</span><button type="button" className={divisionId === "" ? "division-tab active" : "division-tab"} aria-pressed={divisionId === ""} onClick={() => setDivisionId("")}>All</button>{divisionTabs.map(({ division, count }) => <button type="button" key={division.id} title={String(division.data.name ?? "")} className={divisionId === division.id ? "division-tab active" : "division-tab"} aria-pressed={divisionId === division.id} onClick={() => setDivisionId(division.id)}>{shortCode(division)}<span>{count}</span></button>)}</nav>}
      <div className="table-container"><table className="contract-table"><thead><tr><th>LOA No.</th><th>LOA date</th><th>Project</th><th>Customer</th><th>Division</th><th className="num">Contract value</th><th>Status</th><th aria-hidden="true"></th></tr></thead><tbody>{visibleLoas.map((loa) => { const project = projectOf(loa.project_id); return <tr key={loa.id}><td><Link to={`/loas/${loa.id}`} className="loa-link">{loa.loa_number}</Link></td><td>{loa.loa_date ? new Date(loa.loa_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</td><td><strong>{project?.code ?? "—"}</strong>{project?.name && <small>{project.name}</small>}</td><td>{partyName(project?.customer_party_id)}</td><td>{divisionName(project?.railway_division_id)}</td><td className="num">{money(loa.original_contract_value)}</td><td><StatusPill status={loa.status} /></td><td>{project && <button type="button" className="quiet-progress" aria-label={`Internal progress for ${project.code}`} title="Internal progress" onClick={() => setProgressFor(project)}>◔</button>}</td></tr>; })}</tbody></table>
        {visibleLoas.length === 0 && <div className="register-empty-state"><strong>{needle ? "No records match your search" : "No LOAs registered yet"}</strong><span>{needle ? "Try a different word." : "Upload a Railway LOA above to register your first contract."}</span></div>}</div></section>
    <details className="manual-contracts"><summary className="button-secondary">Create LOA Manually</summary>
      <form onSubmit={addProject}><h2>Create Project</h2><input name="code" placeholder="Project code" required/><input name="name" placeholder="Work title" required/><select name="customer_party_id" aria-label="Customer" required defaultValue=""><option value="">Select customer</option>{customers.map((party) => <option key={party.id} value={party.id}>{String(party.data.legal_name)}</option>)}</select><select name="business_scope" aria-label="Business scope"><option value="NON_RAILWAY">Non-Railway</option><option value="RAILWAY">Railway</option></select><select name="railway_division_id" aria-label="Railway division" defaultValue=""><option value="">No Railway division</option>{divisions.map((division) => <option key={division.id} value={division.id}>{String(division.data.name)}</option>)}</select><button type="submit">Create project</button></form>
      <form onSubmit={addLoa}><h2>Create / Register LOA</h2><select name="project_id" aria-label="Project" required>{projects.map(p => <option value={p.id} key={p.id}>{p.code} — {p.name}</option>)}</select><input name="loa_number" placeholder="LOA number" required/><input name="loa_date" aria-label="LOA Issued Date" type="date" required/><input name="original_contract_value" aria-label="Contract value" type="number" step="0.01" defaultValue="0.00"/><input name="description" placeholder="Work description"/><button type="submit">Create LOA Manually</button></form></details></section>;
}
