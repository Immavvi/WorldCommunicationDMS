import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { GeneralTaxInvoiceForm } from "../components/GeneralTaxInvoiceForm";
import { PageHero } from "../components/PageHero";
import { RailwayTaxInvoiceForm } from "../components/RailwayTaxInvoiceForm";

export function TaxInvoicesPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [kind, setKind] = useState<"RAILWAY" | "GENERAL">("RAILWAY");
  const open = async (invoice: { id: string }) => navigate(`/tax-invoices/${invoice.id}`);
  return <section className="module-page space-y-8">
    <PageHero eyebrow="SALES & FINANCE" title="Tax Invoices & Billing" description="Raise a tax invoice for a Railway LOA or for a general customer." />
    <div className="register-category" role="tablist" aria-label="Customer category">
      <button type="button" role="tab" aria-selected={kind === "RAILWAY"} className={kind === "RAILWAY" ? "active" : ""} onClick={() => setKind("RAILWAY")}>Railways</button>
      <button type="button" role="tab" aria-selected={kind === "GENERAL"} className={kind === "GENERAL" ? "active" : ""} onClick={() => setKind("GENERAL")}>General customers</button>
    </div>
    {token && kind === "RAILWAY" && <RailwayTaxInvoiceForm token={token} onCreated={open} />}
    {token && kind === "GENERAL" && <GeneralTaxInvoiceForm token={token} onCreated={open} />}
    <p className="po-list-link"><Link to="/tax-invoice-register">View the Tax Invoice Register →</Link></p>
  </section>;
}
