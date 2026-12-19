import { listPis, transitionPi } from "../api/billing";
import { InvoiceRegister, type InvoiceRegisterRow } from "../components/InvoiceRegister";

const load = async (token: string): Promise<InvoiceRegisterRow[]> => (await listPis(token)).map((x) => ({
  id: x.id, number: x.pi_number, date: x.pi_date, scope: x.business_scope, status: x.status, total: x.grand_total, project_id: x.project_id,
  customer: x.customer_snapshot?.trade_name || x.customer_snapshot?.legal_name || "", loa: (x as { loa_number_snapshot?: string | null }).loa_number_snapshot,
}));

export function ProformaInvoiceRegisterPage() {
  return <InvoiceRegister title="Proforma Invoice Register" noun="proforma invoice" detailPath="/proforma-invoices" referenceLabel="LOA / reference" load={load} cancel={{ statuses: ["DRAFT", "SUBMITTED", "APPROVED", "ISSUED"], run: (token, id, reason) => transitionPi(token, id, "CANCEL", reason) }} />;
}
