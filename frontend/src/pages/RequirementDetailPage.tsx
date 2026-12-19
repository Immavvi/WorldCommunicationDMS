import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { listLoaItems, listLoas, listProjects, type Loa, type LoaItem, type Project } from "../api/contracts";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { getRequirement, listPurchaseOrders, transitionRequirement, type PurchaseOrder, type Requirement } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { CancelDialog } from "../components/CancelDialog";
import { StatusPill } from "../components/RegisterRow";

const num = (value?: string | null) => Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 4 });
const money = (value?: string | null) => `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const unitName = (unit?: MasterRecord) => String(unit?.data.symbol ?? unit?.data.name ?? unit?.data.code ?? "—");

function Field({ label, children }: { label: string; children?: React.ReactNode }) {
  return <div className="po-field"><dt>{label}</dt><dd>{children || "—"}</dd></div>;
}

export function RequirementDetailPage() {
  const { requirementId = "" } = useParams();
  const { token } = useAuth();
  const [record, setRecord] = useState<Requirement | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [loa, setLoa] = useState<Loa | null>(null);
  const [items, setItems] = useState<LoaItem[]>([]);
  const [units, setUnits] = useState<MasterRecord[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const requirement = await getRequirement(token, requirementId);
      setRecord(requirement);
      const [projects, loas, unitList, pos] = await Promise.all([listProjects(token), listLoas(token), listMasterData(token, "units"), listPurchaseOrders(token)]);
      setProject(projects.find((p) => p.id === requirement.project_id) ?? null);
      setLoa(loas.find((l) => l.id === requirement.loa_id) ?? null);
      setUnits(unitList.items);
      setOrders(pos.filter((po) => (po as { procurement_requirement_id?: string | null }).procurement_requirement_id === requirement.id));
      setItems(requirement.loa_id ? await listLoaItems(token, requirement.loa_id).catch(() => []) : []);
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load the requirement."); }
  }, [token, requirementId]);
  useEffect(() => { void load(); }, [load]);

  async function act(action: string) {
    if (!token) return;
    try { setError(null); await transitionRequirement(token, requirementId, action, `${action} from requirement detail`); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "The action could not be completed."); }
  }
  if (!record) return <section className="po-detail"><p>{error ?? "Loading…"}</p></section>;

  const status = record.status;
  const totalQuantity = record.lines.reduce((sum, line) => sum + Number(line.required_quantity), 0);
  return <section className="po-detail">
    {cancelling && token && <CancelDialog title={record.requirement_number} onClose={() => setCancelling(false)} onConfirm={async (reason) => { await transitionRequirement(token, requirementId, "CANCEL", reason); await load(); }} />}
    <Link className="po-back" to="/procurement-register">← Procurement register</Link>
    <header className="po-detail-head">
      <div><span className="po-eyebrow">PROCUREMENT REQUIREMENT</span><h1>{record.requirement_number}</h1><p>{project?.name ?? ""}</p></div>
      <div className="po-detail-status"><StatusPill status={status} /><strong>{record.lines.length} item{record.lines.length === 1 ? "" : "s"}</strong><small>Total quantity {num(String(totalQuantity))}</small></div>
    </header>
    {error && <p role="alert" className="po-error">{error}</p>}

    <div className="po-actions">
      {status === "DRAFT" && <button className="button-primary" onClick={() => void act("SUBMIT")}>Submit for approval</button>}
      {status === "SUBMITTED" && <><button className="button-primary" onClick={() => void act("APPROVE")}>Approve</button><button className="button-secondary" onClick={() => void act("REJECT")}>Reject</button></>}
      {["DRAFT", "SUBMITTED", "APPROVED"].includes(status) && <button className="button-secondary" onClick={() => setCancelling(true)}>Cancel requirement</button>}
      {status === "APPROVED" && <small className="po-note">Approved requirements can be cancelled only while no purchase order uses them.</small>}
    </div>

    <div className="po-grid">
      <section className="po-card"><h2>Requirement details</h2><dl>
        <Field label="Requirement date">{date(record.requirement_date)}</Field>
        <Field label="Required by">{date(record.required_by_date)}</Field>
        <Field label="Status"><StatusPill status={status} /></Field>
        <Field label="Remarks">{record.remarks}</Field>
      </dl></section>
      <section className="po-card"><h2>Project & LOA</h2><dl>
        <Field label="Project">{project ? `${project.code} — ${project.name}` : ""}</Field>
        <Field label="LOA number">{loa?.loa_number}</Field>
        <Field label="LOA date">{date(loa?.loa_date)}</Field>
      </dl></section>
    </div>

    <section className="po-card po-items"><h2>Items required</h2>
      <div className="table-container"><table className="contract-table"><thead><tr><th>#</th><th>LOA item</th><th>Description</th><th className="num">Quantity</th><th>UOM</th></tr></thead>
        <tbody>{record.lines.map((line, index) => <tr key={line.id}><td>{line.line_number ?? index + 1}</td><td>{items.find((i) => i.id === line.loa_item_id)?.item_number ?? (line.variation_line_id ? "Variation" : "—")}</td><td className="wrap-cell" style={{ maxWidth: 520 }}>{line.description}</td><td className="num">{num(line.required_quantity)}</td><td>{unitName(units.find((u) => u.id === line.unit_id))}</td></tr>)}</tbody></table></div>
    </section>

    <section className="po-card po-items"><h2>Purchase orders raised</h2>
      {orders.length === 0 ? <p className="empty-message">No purchase order has been raised against this requirement yet.</p> :
        <div className="table-container"><table className="contract-table"><thead><tr><th>PO No.</th><th>Date</th><th className="num">Total</th><th>Status</th></tr></thead>
          <tbody>{orders.map((po) => <tr key={po.id}><td><Link className="loa-link" to={`/purchase-orders/${po.id}`}>{po.po_number}</Link></td><td>{date(po.po_date)}</td><td className="num">{money(po.grand_total)}</td><td><StatusPill status={po.status} /></td></tr>)}</tbody></table></div>}
    </section>
  </section>;
}
