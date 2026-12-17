import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { listLoas, listProjects, updateLoa, type Loa, type Project } from "../api/contracts";
import { createMasterData, listMasterData, type MasterRecord } from "../api/masterData";
import { useAuth } from "../auth/AuthContext";

const text = (record: MasterRecord, key: string) => String(record.data[key] ?? "");
const label = (a: MasterRecord) => text(a, "designation") || text(a, "name");
const codeFor = (name: string, taken: Set<string>) => {
  const base = name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 26) || "AUTH";
  let code = base; let n = 2;
  while (taken.has(code)) code = `${base}${n++}`;
  return code;
};

/** Master Data → Consignee & Bill-to Authority: who each LOA bills (Sr.DSTE) and ships to (consignee). */
export function LoaAuthoritiesPage() {
  const { token } = useAuth();
  const [loas, setLoas] = useState<Loa[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [authorities, setAuthorities] = useState<MasterRecord[]>([]);
  const [divisions, setDivisions] = useState<MasterRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [l, p, a, d] = await Promise.all([listLoas(token), listProjects(token), listMasterData(token, "railway-authorities"), listMasterData(token, "railway-divisions")]);
      setLoas(l.filter((x) => x.railway_division_id)); setProjects(p); setAuthorities(a.items.filter((x) => x.is_active)); setDivisions(d.items);
    } catch { setError("Unable to load LOAs."); }
  }, [token]);
  useEffect(() => void load(), [load]);

  async function assign(loa: Loa, field: "bill_to_authority_id" | "consignee_authority_id", value: string) {
    if (!token) return;
    try { await updateLoa(token, loa.id, { [field]: value || null }); setSaved(loa.id); setError(null); await load(); }
    catch (exception) { setError(exception instanceof ApiError ? exception.message : "Unable to save."); }
  }

  async function addManual(event: FormEvent<HTMLFormElement>, loa: Loa, field: "bill_to_authority_id" | "consignee_authority_id") {
    event.preventDefault();
    if (!token || !loa.railway_division_id) return;
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    if (!name) return;
    try {
      const taken = new Set(authorities.map((a) => text(a, "code")));
      const created = await createMasterData(token, "railway-authorities", { code: codeFor(name, taken), name, designation: name, division_id: loa.railway_division_id, roles: [field === "bill_to_authority_id" ? "EXECUTION_AUTHORITY" : "CONSIGNEE"] });
      await updateLoa(token, loa.id, { [field]: created.id });
      form.reset(); setSaved(loa.id); setError(null); await load();
    } catch (exception) { setError(exception instanceof ApiError ? exception.message : "Unable to add the authority."); }
  }

  const picker = (loa: Loa, field: "bill_to_authority_id" | "consignee_authority_id", title: string) => {
    const pool = authorities.filter((a) => text(a, "division_id") === loa.railway_division_id);
    return <div className="loa-authority">
      <label>{title}<select value={loa[field] ?? ""} onChange={(e) => void assign(loa, field, e.target.value)}><option value="">Not set</option>{pool.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}</select></label>
      <form className="loa-authority-add" onSubmit={(e) => void addManual(e, loa, field)}><input name="name" placeholder="Not listed? Type the name" maxLength={255} /><button>Add</button></form>
    </div>;
  };

  return <section className="rm-page">
    <header className="rm-hero"><div><p>MASTER DATA</p><h1>Consignee &amp; Bill-to Authority</h1><span>Filled automatically from each uploaded LOA (Sr.DSTE as Bill to, the named consignee). Change or add one manually if it was not extracted. <Link to="/master-data" style={{ color: "#e5c48f" }}>Back to Master Data</Link></span></div></header>
    {error && <p className="settings-feedback error" role="alert">{error}</p>}
    <div className="rm-grid">
      {loas.length === 0 && <div className="rm-empty"><strong>No Railway LOAs yet</strong></div>}
      {loas.map((loa) => <article key={loa.id} className="rm-card">
        <header><span className="rm-code">LOA {loa.loa_number}</span></header>
        <h3>{projects.find((p) => p.id === loa.project_id)?.name ?? "Project"}</h3>
        <p className="rm-parent">{divisions.find((d) => d.id === loa.railway_division_id)?.data.name as string} Division</p>
        {picker(loa, "bill_to_authority_id", "Bill to authority (Sr.DSTE)")}
        {picker(loa, "consignee_authority_id", "Consignee")}
        {saved === loa.id && <p className="rm-parent">Saved</p>}
      </article>)}
    </div>
  </section>;
}
