import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { listPurchaseOrders, type PurchaseOrder } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";
import { StatusPill } from "../components/RegisterRow";

const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export function PurchaseOrdersPage() {
  const { token } = useAuth();
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const load = useCallback(async () => {
    if (!token) return;
    try { setOrders(await listPurchaseOrders(token)); } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load purchase orders."); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  const needle = search.trim().toLowerCase();
  const visible = orders.filter((po) => !needle || [po.po_number, po.vendor_snapshot?.legal_name, po.project_name_snapshot, po.loa_number_snapshot, po.status].join(" ").toLowerCase().includes(needle));
  return <section className="module-page">
    <PageHero eyebrow="SUPPLY CHAIN" title="Purchase Orders" description="Every purchase order raised, newest first." />
    {error && <p role="alert">{error}</p>}
    <section className="contract-register">
      <header><h2 className="register-title">Purchase Orders <span>{orders.length}</span></h2><input aria-label="Search purchase orders" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PO number, vendor, project or status" /></header>
      <div className="table-container"><table className="contract-table"><thead><tr><th>PO No.</th><th>Date</th><th>Vendor</th><th>Project / LOA</th><th>Delivery due</th><th className="num">Total</th><th>Status</th></tr></thead>
        <tbody>{visible.map((po) => <tr key={po.id}><td><Link className="loa-link" to={`/purchase-orders/${po.id}`}>{po.po_number}</Link></td><td>{date(po.po_date)}</td><td>{po.vendor_snapshot?.legal_name ?? "—"}</td><td className="po-project-cell"><strong>{po.project_name_snapshot ?? "—"}</strong>{po.loa_number_snapshot && <small>{po.loa_number_snapshot}</small>}</td><td>{date(po.delivery_date)}</td><td className="num">{money(po.grand_total)}</td><td><StatusPill status={po.status} /></td></tr>)}</tbody></table>
        {visible.length === 0 && <div className="register-empty-state"><strong>{needle ? "No purchase orders match" : "No purchase orders yet"}</strong><span>{needle ? "Try a different word." : "Create one from the Procurement page."}</span></div>}</div>
    </section>
    <p className="po-list-link"><Link to="/procurement">+ Create a purchase order</Link></p>
  </section>;
}
