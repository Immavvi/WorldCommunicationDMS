import { listInvoices } from "../api/invoicing";
import { InvoiceRegister, type InvoiceRegisterRow } from "../components/InvoiceRegister";

const load = async (token: string): Promise<InvoiceRegisterRow[]> => (await listInvoices(token)).map((x) => ({
  id: x.id, number: x.invoice_number, date: x.invoice_date, scope: x.business_scope, status: x.status, total: x.grand_total, project_id: x.project_id,
  customer: x.customer_snapshot?.trade_name || x.customer_snapshot?.legal_name || "", loa: x.loa_number_snapshot,
}));

export function TaxInvoiceRegisterPage() {
  return <InvoiceRegister title="Tax Invoice Register" noun="tax invoice" detailPath="/tax-invoices" referenceLabel="LOA / reference" load={load} />;
}
