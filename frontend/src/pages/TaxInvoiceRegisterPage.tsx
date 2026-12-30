import { deleteInvoice, listInvoices, type TaxInvoice } from "../api/invoicing";
import { InvoiceRegister, type InvoiceRegisterRow } from "../components/InvoiceRegister";

const toRow = (x: TaxInvoice): InvoiceRegisterRow => ({
  id: x.id, number: x.invoice_number, date: x.invoice_date, scope: x.business_scope, status: x.status, total: x.grand_total, project_id: x.project_id ?? "",
  customer: x.customer_snapshot?.trade_name || x.customer_snapshot?.legal_name || "", loa: x.loa_number_snapshot, deleted_at: x.deleted_at, delete_reason: x.delete_reason,
});
const load = async (token: string) => (await listInvoices(token)).map(toRow);
const loadDeleted = async (token: string) => (await listInvoices(token, true)).map(toRow);
const remove = { run: (token: string, row: InvoiceRegisterRow, reason: string) => deleteInvoice(token, row.id, row.number, reason), loadDeleted };

export function TaxInvoiceRegisterPage() {
  return <InvoiceRegister title="Tax Invoice Register" noun="tax invoice" detailPath="/tax-invoices" referenceLabel="LOA / reference" load={load} remove={remove} generalHasNoContract />;
}
