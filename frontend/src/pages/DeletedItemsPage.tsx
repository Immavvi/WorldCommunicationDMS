import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { listInvoices, type TaxInvoice } from "../api/invoicing";
import { listPurchaseOrders, type PurchaseOrder } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";

const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

type Kind = "orders" | "invoices";

/** Everything that was deleted anywhere in the app is kept here, with the date and reason. */
export function DeletedItemsPage() {
  const { token } = useAuth();
  const [kind, setKind] = useState<Kind>("orders");
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [invoices, setInvoices] = useState<TaxInvoice[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const [po, inv] = await Promise.all([listPurchaseOrders(token, true), listInvoices(token, true).catch(() => [] as TaxInvoice[])]);
        setOrders(po); setInvoices(inv); setError(null);
      } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load deleted items."); }
    })();
  }, [token]);
  return <section className="module-page">
    <PageHero eyebrow="RECORDS" title="Deleted Items" description="Nothing is erased. Deleted records are kept here with the date and the reason." />
    {error && <p role="alert">{error}</p>}
    <div className="tab-row" role="tablist">
      <button role="tab" aria-selected={kind === "orders"} className={kind === "orders" ? "button-primary" : "button-secondary"} onClick={() => setKind("orders")}>Purchase Orders ({orders.length})</button>
      <button role="tab" aria-selected={kind === "invoices"} className={kind === "invoices" ? "button-primary" : "button-secondary"} onClick={() => setKind("invoices")}>Tax Invoices ({invoices.length})</button>
    </div>
    <section className="contract-register">
      <div className="table-container">
        {kind === "orders" ? <table className="contract-table"><thead><tr><th>PO No.</th><th>Date</th><th>Vendor</th><th className="num">Total</th><th>Deleted on</th><th>Reason</th></tr></thead>
          <tbody>{orders.map((po) => <tr key={po.id}><td><Link className="loa-link" to={`/purchase-orders/${po.id}`}>{po.po_number}</Link></td><td>{date(po.po_date)}</td><td>{po.vendor_snapshot?.legal_name ?? "—"}</td><td className="num">{money(po.grand_total)}</td><td>{date(po.deleted_at)}</td><td className="wrap-cell">{po.delete_reason || "—"}</td></tr>)}</tbody></table>
        : <table className="contract-table"><thead><tr><th>Invoice No.</th><th>Date</th><th>Customer</th><th className="num">Total</th><th>Deleted on</th><th>Reason</th></tr></thead>
          <tbody>{invoices.map((inv) => <tr key={inv.id}><td><Link className="loa-link" to={`/tax-invoices/${inv.id}`}>{inv.invoice_number}</Link></td><td>{date(inv.invoice_date)}</td><td>{inv.customer_snapshot?.legal_name ?? "—"}</td><td className="num">{money(inv.grand_total)}</td><td>{date(inv.deleted_at)}</td><td className="wrap-cell">{inv.delete_reason || "—"}</td></tr>)}</tbody></table>}
        {(kind === "orders" ? orders : invoices).length === 0 && <div className="register-empty-state"><strong>Nothing deleted here</strong><span>Deleted records of this kind will be kept on this page.</span></div>}
      </div>
    </section>
  </section>;
}
