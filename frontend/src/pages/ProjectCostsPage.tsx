import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { getProjectCosts, type ProjectCost } from "../api/vendorPayments";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";

const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function ProjectCostsPage() {
  const { token } = useAuth();
  const [rows, setRows] = useState<ProjectCost[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!token) return;
    getProjectCosts(token).then(setRows).catch((e) => setError(e instanceof ApiError ? e.message : "Unable to load project costs."));
  }, [token]);
  const sum = (key: "purchase_taxable" | "paid" | "payable" | "billed_taxable" | "margin") => rows.reduce((n, r) => n + Number(r[key]), 0).toFixed(2);
  return <section className="module-page">
    <PageHero eyebrow="SALES & FINANCE" title="Project Costs" description="Purchases against each LOA, counted once the purchase order is issued. Cost excludes GST (reclaimable); payments to vendors are tracked on each purchase order." />
    {error && <p role="alert" className="settings-feedback error">{error}</p>}
    <div className="wcdms-card register-card"><div className="table-container" style={{ overflowX: "auto" }}><table className="contract-table cost-table" style={{ tableLayout: "auto", minWidth: 900 }}><thead><tr><th>Project / LOA</th><th>Cost (excl. GST)</th><th>GST paid</th><th>Paid to vendors</th><th>Payable</th><th>Billed (excl. GST)</th><th>Margin</th></tr></thead><tbody>
      {rows.length === 0 && <tr><td colSpan={7}>No issued purchase orders yet.</td></tr>}
      {rows.map((r) => { const key = `${r.project_id}-${r.loa_id}`; return <Fragment key={key}>
        <tr className="num-row" style={{ cursor: "pointer" }} onClick={() => setOpen(open === key ? null : key)}><td className="wrap-cell" style={{ minWidth: 220, width: "28%" }}><strong style={{ overflowWrap: "anywhere" }}>{r.loa_number ?? "No LOA"}</strong><br /><small style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }} title={r.project}>{r.project}</small></td><td>{money(r.purchase_taxable)}</td><td>{money(r.purchase_gst)}</td><td>{money(r.paid)}</td><td>{money(r.payable)}</td><td>{money(r.billed_taxable)}</td><td style={{ color: Number(r.margin) < 0 ? "#b91c1c" : undefined }}><strong>{money(r.margin)}</strong></td></tr>
        {open === key && r.purchase_orders.map((p) => <tr key={p.po_id} style={{ background: "#faf7f2" }}><td className="wrap-cell">&nbsp;&nbsp;↳ <Link to={`/purchase-orders/${p.po_id}`}>{p.po_number}</Link> · {p.vendor}</td><td>{money(p.taxable)}</td><td>{money(p.gst)}</td><td>{money(p.paid)}</td><td>{money(p.payable)}</td><td colSpan={2}>{p.status.replaceAll("_", " ")}</td></tr>)}
      </Fragment>; })}
      {rows.length > 0 && <tr><td><strong>Total</strong></td><td><strong>{money(sum("purchase_taxable"))}</strong></td><td></td><td><strong>{money(sum("paid"))}</strong></td><td><strong>{money(sum("payable"))}</strong></td><td><strong>{money(sum("billed_taxable"))}</strong></td><td><strong>{money(sum("margin"))}</strong></td></tr>}
    </tbody></table></div></div>
  </section>;
}
