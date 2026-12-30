import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { acknowledgeChallan, getChallan, transitionChallan, updateChallanLine, type ChallanLine, type SupplyChallan } from "../api/dispatch";
import { useAuth } from "../auth/AuthContext";
import { StatusPill } from "../components/RegisterRow";
import { formatQuantity } from "../utils/format";

const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const addressLine = (a?: Record<string, string> | null) => a ? [a.label, a.address_line_1, a.address_line_2, a.city, a.state, a.postal_code].filter(Boolean).join(", ") : "—";

function Field({ label, children }: { label: string; children?: React.ReactNode }) {
  return <div className="po-field"><dt>{label}</dt><dd>{children || "—"}</dd></div>;
}

export function ChallanDetailPage() {
  const { challanId = "" } = useParams();
  const { token, user } = useAuth();
  const [challan, setChallan] = useState<SupplyChallan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => { if (token) setChallan(await getChallan(token, challanId)); }, [token, challanId]);
  useEffect(() => { void load(); }, [load]);
  const superAdmin = Boolean(user?.roles.some((role) => role.name === "SUPER-ADMIN"));

  async function run(work: () => Promise<unknown>, fallback: string) {
    try { await work(); setError(null); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : fallback); }
  }
  const act = (action: string) => token && run(() => transitionChallan(token, challanId, action, `${action} from Challan detail`), "The action could not be completed.");
  function acknowledge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const data = new FormData(event.currentTarget);
    void run(() => acknowledgeChallan(token, challanId, { acknowledged_date: data.get("date"), receiving_authority_text: data.get("authority"), acknowledgement_reference: data.get("reference") || undefined }), "Unable to record the acknowledgement.");
  }
  function editLine(event: FormEvent<HTMLFormElement>, line: ChallanLine) {
    event.preventDefault();
    if (!token) return;
    const quantity = new FormData(event.currentTarget).get("quantity");
    void run(() => updateChallanLine(token, challanId, line.id, { dispatched_quantity: quantity, loa_item_id: line.loa_item_id ?? undefined, variation_line_id: line.variation_line_id ?? undefined }), "The quantity could not be saved.");
  }

  if (!challan) return <section className="po-detail"><p>{error ?? "Loading…"}</p></section>;
  const status = challan.status;
  return <section className="po-detail">
    <Link className="po-back" to="/supply-challan-register">← Supply challan register</Link>
    <header className="po-detail-head">
      <div><span className="po-eyebrow">SUPPLY CHALLAN</span><h1>{challan.challan_number}</h1><p>{challan.consignee_snapshot?.name ?? challan.customer_snapshot.legal_name}</p></div>
      <div className="po-detail-status"><StatusPill status={status} /><small>{date(challan.challan_date)}</small></div>
    </header>
    {error && <p role="alert" className="po-error">{error}</p>}

    <div className="po-actions">
      {status === "DRAFT" && <button className="button-primary" onClick={() => void act("READY")}>Mark ready</button>}
      {status === "READY" && <button className="button-primary" onClick={() => void act("DISPATCH")}>Dispatch</button>}
      {status === "DISPATCHED" && <button className="button-primary" onClick={() => void act("DELIVER")}>Mark delivered</button>}
      {["DRAFT", "READY"].includes(status) && <button className="button-secondary" onClick={() => void act("CANCEL")}>Cancel</button>}
      {["DISPATCHED", "DELIVERED", "ACKNOWLEDGED"].includes(status) && superAdmin && <button className="button-secondary" onClick={() => void act("CANCEL")}>Protected cancel</button>}
    </div>

    <div className="po-grid">
      <section className="po-card"><h2>Delivery</h2><dl>
        <Field label="Deliver to">{[challan.consignee_snapshot?.name ?? challan.customer_snapshot.legal_name, addressLine(challan.delivery_address_snapshot)].filter((x) => x && x !== "—").join(" — ")}</Field>
        <Field label="Dispatch from">{addressLine(challan.dispatch_from_snapshot)}</Field>
        <Field label="Transporter">{challan.transporter}</Field><Field label="Vehicle number">{challan.vehicle_number}</Field>
      </dl></section>
      <section className="po-card"><h2>Acknowledgement</h2><dl>
        <Field label="Received on">{challan.acknowledged_date ? date(challan.acknowledged_date) : undefined}</Field>
        <Field label="Receiving authority">{challan.receiving_authority_text}</Field>
        <Field label="Reference">{challan.acknowledgement_reference}</Field>
      </dl></section>
    </div>

    <section className="po-card po-items"><h2>Dispatched material</h2>
      <div className="table-container"><table className="contract-table"><thead><tr><th>#</th><th>Description</th><th>HSN</th><th className="num">Quantity</th><th>UOM</th>{status === "DRAFT" && <th>Edit</th>}</tr></thead>
        <tbody>{challan.lines.map((line) => <tr key={line.id}>
          <td>{line.line_number}</td><td>{line.description_snapshot}</td><td>{line.hsn_snapshot ?? "—"}</td>
          <td className="num">{formatQuantity(line.dispatched_quantity)}</td><td>{line.unit_snapshot}</td>
          {status === "DRAFT" && <td><form onSubmit={(event) => editLine(event, line)} className="line-edit"><input name="quantity" aria-label={`Dispatch quantity line ${line.line_number}`} type="number" step="0.0001" min="0.0001" defaultValue={Number(line.dispatched_quantity)} required /><button>Save quantity</button></form></td>}
        </tr>)}</tbody></table></div>
    </section>

    {status === "DELIVERED" && <form onSubmit={acknowledge} className="po-card ack-form"><h2>Record acknowledgement</h2>
      <div className="ack-grid"><input name="date" type="date" aria-label="Acknowledgement date" required /><input name="authority" placeholder="Receiving authority" required /><input name="reference" placeholder="Acknowledgement reference" /></div>
      <button className="button-primary">Record acknowledgement</button>
    </form>}
  </section>;
}
