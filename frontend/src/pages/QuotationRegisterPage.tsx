import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ApiError } from "../api/client";
import { listQuotations, type Quotation } from "../api/quotations";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";
import { StatusPill } from "../components/RegisterRow";

const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value?: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export function QuotationRegisterPage() {
  const { token } = useAuth();
  const [items, setItems] = useState<Quotation[]>([]);
  const [params, setParams] = useSearchParams();
  const issuedOnly = params.get("view") === "issued";
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!token) return;
    try { setItems(await listQuotations(token)); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load quotations."); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  const needle = search.trim().toLowerCase();
  const visible = items.filter((q) => (!issuedOnly || (q.is_latest && ["ISSUED", "ACCEPTED", "REJECTED", "EXPIRED"].includes(q.status))) && (!needle || [q.quotation_number, q.customer_snapshot?.legal_name, q.subject, q.status, q.project_name_snapshot, q.loa_number_snapshot].join(" ").toLowerCase().includes(needle)));
  return <section className="module-page">
    <PageHero eyebrow="SALES & FINANCE" title="Quotation Register" description="Every quotation prepared, newest first." />
    {error && <p role="alert">{error}</p>}
    {issuedOnly && <p className="po-list-link">Showing quotations that were <strong>issued to the customer</strong> (issued, accepted, rejected or expired). <button type="button" className="button-secondary" onClick={() => setParams({})}>Show all</button></p>}
    <section className="contract-register">
      <header><h2 className="register-title">Quotations <span>{items.length}</span></h2><input aria-label="Search quotations" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, customer, subject or status" /></header>
      <div className="table-container"><table className="contract-table"><thead><tr><th>Quotation No.</th><th>Date</th><th>Customer</th><th>Subject</th><th>Valid until</th><th className="num">Total</th><th>Status</th></tr></thead>
        <tbody>{visible.map((q) => <tr key={q.id}><td><Link className="loa-link" to={`/quotations/${q.id}`}>{q.quotation_number} / Rev {q.revision_number}</Link>{q.is_latest && <small className="po-latest"> Latest</small>}</td><td>{date(q.quotation_date)}</td><td>{q.customer_snapshot?.legal_name ?? "—"}</td><td className="po-project-cell"><strong>{q.subject}</strong>{q.loa_number_snapshot && <small>{q.loa_number_snapshot}</small>}</td><td>{date(q.validity_date)}</td><td className="num">{money(q.grand_total)}</td><td><StatusPill status={q.status} /></td></tr>)}</tbody></table>
        {visible.length === 0 && <div className="register-empty-state"><strong>{needle ? "No quotations match" : "No quotations yet"}</strong><span>{needle ? "Try a different word." : "Create one from Quotations in the left panel."}</span></div>}</div>
    </section>
  </section>;
}
