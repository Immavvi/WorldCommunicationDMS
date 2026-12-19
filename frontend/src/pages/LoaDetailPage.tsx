import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { createLoaItem, createVariation, getApprovedPosition, getLoa, listLoaItems, listProjects, listVariations, transitionVariation, updateLoa, type ApprovedPosition, type Loa, type LoaItem, type Project, type Variation } from "../api/contracts";
import { ApiError } from "../api/client";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { useAuth } from "../auth/AuthContext";
import { StatusPill } from "../components/RegisterRow";

const money = (value?: string | null) => `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (value?: string | null) => Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const fmtDate = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const name = (record?: MasterRecord) => String(record?.data.name ?? record?.data.code ?? "—");
// Item numbers look like "ORIGINAL_LOAA-1"; show the readable part.
const shortItem = (value: string) => value.replace(/^ORIGINAL_/, "");

type Tab = "items" | "variations";

export function LoaDetailPage() {
  const { loaId = "" } = useParams();
  const { token } = useAuth();
  const [loa, setLoa] = useState<Loa | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [items, setItems] = useState<LoaItem[]>([]);
  const [variations, setVariations] = useState<Variation[]>([]);
  const [position, setPosition] = useState<ApprovedPosition | null>(null);
  const [units, setUnits] = useState<MasterRecord[]>([]);
  const [divisions, setDivisions] = useState<MasterRecord[]>([]);
  const [authorities, setAuthorities] = useState<MasterRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("items");
  const [search, setSearch] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [showVariation, setShowVariation] = useState(false);
  const [descOpen, setDescOpen] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [l, i, v, p] = await Promise.all([getLoa(token, loaId), listLoaItems(token, loaId), listVariations(token, loaId), getApprovedPosition(token, loaId)]);
      setLoa(l); setItems(i); setVariations(v); setPosition(p);
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load LOA."); }
  }, [loaId, token]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!token) return;
    void listMasterData(token, "units").then((r) => setUnits(r.items.filter((u) => u.is_active))).catch(() => undefined);
    void listMasterData(token, "railway-divisions").then((r) => setDivisions(r.items)).catch(() => undefined);
    void listMasterData(token, "railway-authorities").then((r) => setAuthorities(r.items)).catch(() => undefined);
  }, [token]);
  useEffect(() => {
    if (!token || !loa) return;
    void listProjects(token).then((all) => setProject(all.find((p) => p.id === loa.project_id) ?? null)).catch(() => undefined);
  }, [token, loa]);

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token) return;
    const f = event.currentTarget, d = new FormData(f);
    try {
      await createLoaItem(token, loaId, { item_number: d.get("item_number"), description: d.get("description"), unit_id: d.get("unit_id"), original_approved_quantity: d.get("quantity"), contractual_rate: d.get("rate") });
      f.reset(); setError(null); setShowAdd(false); await load();
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to add item."); }
  }
  async function addVariation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token) return;
    const f = event.currentTarget, d = new FormData(f);
    const item = items.find((i) => i.id === d.get("loa_item_id"));
    try {
      await createVariation(token, loaId, { reference_number: d.get("reference_number"), variation_date: d.get("variation_date"), remarks: d.get("remarks"), lines: [{ loa_item_id: d.get("loa_item_id"), description: item?.description ?? "Variation", unit_id: item?.unit_id, direction: d.get("direction"), quantity: d.get("quantity"), rate: item?.contractual_rate ?? "0" }] });
      f.reset(); setError(null); setShowVariation(false); await load();
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to create variation."); }
  }
  async function act(id: string, action: string) {
    if (!token) return;
    try { await transitionVariation(token, id, action, `${action} through contract workspace`); setError(null); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to update variation."); }
  }

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = position?.lines ?? [];
    return q ? all.filter((l) => `${l.item_number} ${l.description}`.toLowerCase().includes(q)) : all;
  }, [position, search]);
  const division = divisions.find((d) => d.id === (loa?.railway_division_id ?? project?.railway_division_id));
  const billTo = authorities.find((a) => a.id === loa?.bill_to_authority_id);
  const consignee = authorities.find((a) => a.id === loa?.consignee_authority_id);
  const long = (loa?.description?.length ?? 0) > 260;

  return (
    <section className="loa-d">
      <Link to="/projects" className="loa-d-back">← Projects &amp; LOAs</Link>
      <header className="loa-d-head wcdms-card">
        <div className="loa-d-title">
          <p className="loa-d-eyebrow">LOA DETAIL</p>
          <h1>{loa?.loa_number ?? "Loading…"}</h1>
          {loa?.description && <p className={`loa-d-desc${long && !descOpen ? " clamp" : ""}`}>{loa.description}</p>}
          {long && <button type="button" className="loa-d-more" onClick={() => setDescOpen((v) => !v)}>{descOpen ? "Show less" : "Show full description"}</button>}
        </div>
        {loa && <StatusPill status={loa.status} />}
        {loa?.status === "DRAFT" && token && <button type="button" className="button-primary" onClick={() => { void updateLoa(token, loa.id, { status: "ACTIVE" }).then(load); }}>Mark LOA active</button>}
        {loa && <dl className="loa-d-meta">
          <div><dt>Project</dt><dd>{project ? <><strong>{project.code}</strong><small>{project.name}</small></> : "—"}</dd></div>
          <div><dt>Division</dt><dd>{name(division)}</dd></div>
          <div><dt>LOA date</dt><dd>{fmtDate(loa.loa_date)}</dd></div>
          <div><dt>Agreement no.</dt><dd>{loa.agreement_number || "—"}</dd></div>
          <div><dt>Bill to</dt><dd>{billTo ? name(billTo) : <span className="muted">Not set</span>}</dd></div>
          <div><dt>Ship to consignee</dt><dd>{consignee ? name(consignee) : <span className="muted">Not set</span>}</dd></div>
        </dl>}
      </header>

      {error && <p role="alert" className="settings-feedback error">{error}</p>}

      <div className="loa-d-stats">
        <div><span>Original contract value</span><strong>{money(position?.original_total)}</strong></div>
        <div><span>Variations</span><strong>{money(position?.variation_total)}</strong></div>
        <div className="accent"><span>Current approved value</span><strong>{money(position?.current_approved_total)}</strong></div>
        <div><span>Items</span><strong>{position?.lines.length ?? 0}</strong></div>
      </div>

      <nav className="loa-d-tabs" aria-label="LOA sections">
        <button type="button" className={tab === "items" ? "active" : ""} onClick={() => setTab("items")}>Items &amp; approved position<span>{position?.lines.length ?? 0}</span></button>
        <button type="button" className={tab === "variations" ? "active" : ""} onClick={() => setTab("variations")}>Variations<span>{variations.length}</span></button>
      </nav>

      {tab === "items" && <div className="wcdms-card loa-d-panel">
        <div className="loa-d-toolbar">
          <input aria-label="Search items" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item number or description" />
          <span className="muted">{rows.length} of {position?.lines.length ?? 0} items</span>
          <button type="button" className="button-secondary" onClick={() => setShowAdd((v) => !v)}>{showAdd ? "Close" : "+ Add original item"}</button>
        </div>
        {showAdd && <form onSubmit={addItem} className="loa-d-form">
          <label className="form-field"><span>Item no.</span><input name="item_number" required /></label>
          <label className="form-field wide-2"><span>Description</span><input name="description" required /></label>
          <label className="form-field"><span>Unit</span><select name="unit_id" required defaultValue=""><option value="" disabled>Select unit</option>{units.map((u) => <option key={u.id} value={u.id}>{String(u.data.code ?? "")} — {String(u.data.name ?? "")}</option>)}</select></label>
          <label className="form-field"><span>Approved qty</span><input name="quantity" type="number" step="0.0001" min="0" required /></label>
          <label className="form-field"><span>Rate (₹)</span><input name="rate" type="number" step="0.01" min="0" required /></label>
          <div className="loa-d-form-actions"><button className="button-primary">Add item</button></div>
        </form>}
        <div className="loa-d-scroll">
          <table className="loa-d-table">
            <thead><tr><th>Item</th><th>Description</th><th className="num">Original qty</th><th className="num">+ Var</th><th className="num">− Var</th><th className="num">Approved qty</th><th className="num">Rate</th><th className="num">Approved value</th></tr></thead>
            <tbody>
              {rows.map((l) => <tr key={l.contractual_item_id}>
                <td className="item-no"><strong>{shortItem(l.item_number)}</strong>{l.origin === "VARIATION" && <span className="loa-d-tag">Variation{l.originating_variation_reference ? ` · ${l.originating_variation_reference}` : ""}</span>}</td>
                <td className="desc">{l.description}</td>
                <td className="num">{qty(l.original_quantity)}</td>
                <td className="num pos">{Number(l.positive_variation_quantity) ? `+${qty(l.positive_variation_quantity)}` : "—"}</td>
                <td className="num neg">{Number(l.negative_variation_quantity) ? `−${qty(l.negative_variation_quantity)}` : "—"}</td>
                <td className="num"><strong>{qty(l.current_approved_quantity)}</strong></td>
                <td className="num">{money(l.contractual_rate)}</td>
                <td className="num"><strong>{money(l.current_approved_value)}</strong></td>
              </tr>)}
              {rows.length === 0 && <tr><td colSpan={8} className="loa-d-empty">{position ? "No items match." : "Loading…"}</td></tr>}
            </tbody>
            {rows.length > 0 && !search && <tfoot><tr><td colSpan={7}>Total approved value</td><td className="num">{money(position?.current_approved_total)}</td></tr></tfoot>}
          </table>
        </div>
      </div>}

      {tab === "variations" && <div className="wcdms-card loa-d-panel">
        <div className="loa-d-toolbar">
          <h2>Variations</h2>
          {items.length > 0 && <button type="button" className="button-secondary" onClick={() => setShowVariation((v) => !v)}>{showVariation ? "Close" : "+ New variation"}</button>}
        </div>
        {showVariation && items.length > 0 && <form onSubmit={addVariation} className="loa-d-form">
          <label className="form-field"><span>Reference</span><input name="reference_number" required /></label>
          <label className="form-field"><span>Date</span><input name="variation_date" type="date" required /></label>
          <label className="form-field"><span>Item</span><select name="loa_item_id">{items.map((i) => <option key={i.id} value={i.id}>{shortItem(i.item_number)}</option>)}</select></label>
          <label className="form-field"><span>Direction</span><select name="direction"><option value="POSITIVE">Increase (+)</option><option value="NEGATIVE">Decrease (−)</option></select></label>
          <label className="form-field"><span>Quantity</span><input name="quantity" type="number" step="0.0001" min="0" required /></label>
          <label className="form-field wide-2"><span>Remarks</span><input name="remarks" /></label>
          <div className="loa-d-form-actions"><button className="button-primary">Create variation</button></div>
        </form>}
        {variations.length === 0 ? <p className="loa-d-empty-block">No variations recorded for this LOA.</p> : <div className="loa-d-vars">
          {variations.map((v) => <article key={v.id}>
            <div className="loa-d-var-head"><strong>{v.reference_number}</strong><span className="muted">{fmtDate(v.variation_date)}</span><StatusPill status={v.status} /></div>
            <p>{v.lines.map((l) => `${l.direction === "POSITIVE" ? "+" : "−"}${qty(l.quantity)} · ${shortItem(items.find((i) => i.id === l.loa_item_id)?.item_number ?? l.description)}`).join("   |   ")}</p>
            {v.remarks && <p className="muted">{v.remarks}</p>}
            <div className="loa-d-var-actions">
              {v.status === "DRAFT" && <><button type="button" className="button-primary" onClick={() => void act(v.id, "APPROVE")}>Approve</button><button type="button" className="button-secondary" onClick={() => void act(v.id, "REJECT")}>Reject</button><button type="button" className="button-secondary button-danger" onClick={() => void act(v.id, "CANCEL")}>Cancel</button></>}
              {v.status === "APPROVED" && <button type="button" className="button-primary" onClick={() => void act(v.id, "APPLY")}>Mark applied</button>}
            </div>
          </article>)}
        </div>}
      </div>}
    </section>
  );
}
