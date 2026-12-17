import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { listLoas, listProjects, updateLoa, type Loa, type Project } from "../api/contracts";
import { useAuth } from "../auth/AuthContext";

/** Master Data → LOA Agreement Nos.: the agreement number printed on each LOA's Railway Tax Invoice. */
export function LoaAgreementsPage() {
  const { token } = useAuth();
  const [loas, setLoas] = useState<Loa[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!token) return;
    try { const [l, p] = await Promise.all([listLoas(token), listProjects(token)]); setLoas(l); setProjects(p); }
    catch { setError("Unable to load LOAs."); }
  }, [token]);
  useEffect(() => void load(), [load]);

  async function save(event: FormEvent<HTMLFormElement>, loa: Loa) {
    event.preventDefault();
    if (!token) return;
    const value = String(new FormData(event.currentTarget).get("agreement") ?? "").trim();
    try { await updateLoa(token, loa.id, { agreement_number: value || null }); setSaved(loa.id); setError(null); await load(); }
    catch (exception) { setError(exception instanceof ApiError ? exception.message : "Unable to save the agreement number."); }
  }

  return <section className="rm-page">
    <header className="rm-hero"><div><p>MASTER DATA</p><h1>LOA Agreement Nos.</h1><span>The agreement number of each LOA. It prints on that LOA's Railway Tax Invoices. <Link to="/master-data" style={{ color: "#e5c48f" }}>Back to Master Data</Link></span></div></header>
    {error && <p className="settings-feedback error" role="alert">{error}</p>}
    <div className="rm-grid">
      {loas.length === 0 && <div className="rm-empty"><strong>No LOAs yet</strong></div>}
      {loas.map((loa) => <form key={loa.id} className="rm-card" onSubmit={(event) => void save(event, loa)}>
        <header><span className="rm-code">LOA {loa.loa_number}</span></header>
        <h3>{projects.find((p) => p.id === loa.project_id)?.name ?? "Project"}</h3>
        <label className="rm-form" style={{ border: 0, boxShadow: "none", padding: 0, background: "transparent" }}>Agreement No.
          <input name="agreement" defaultValue={loa.agreement_number ?? ""} maxLength={100} placeholder="e.g. SER/CKP/S&T/2023/0016" />
        </label>
        <footer><button>Save</button>{saved === loa.id && <span className="rm-parent">Saved</span>}</footer>
      </form>)}
    </div>
  </section>;
}
