import { apiRequest } from "./client";

export type VendorPayment = { id: string; amount: string; paid_on: string; payment_mode: string; reference: string | null; notes: string | null; status: "ACTIVE" | "VOID"; void_reason: string | null; created_at: string };
export type PoPayments = { po_total: string; paid: string; payable: string; payments: VendorPayment[] };
export type CostPurchaseOrder = { po_id: string; po_number: string; po_date: string; status: string; vendor: string; taxable: string; gst: string; total: string; paid: string; payable: string };
export type ProjectCost = { project_id: string; project: string; loa_id: string | null; loa_number: string | null; purchase_taxable: string; purchase_gst: string; purchase_total: string; paid: string; payable: string; billed_taxable: string; margin: string; purchase_orders: CostPurchaseOrder[] };

export const PAYMENT_MODES = ["BANK_TRANSFER", "NEFT", "RTGS", "IMPS", "UPI", "CHEQUE", "CASH", "OTHER"] as const;

export const getPoPayments = (token: string, poId: string) => apiRequest<PoPayments>(`/purchase-orders/${poId}/payments`, { token });
export const recordPoPayment = (token: string, poId: string, body: { amount: string; paid_on: string; payment_mode: string; reference?: string; notes?: string }) =>
  apiRequest<VendorPayment>(`/purchase-orders/${poId}/payments`, { method: "POST", token, body: JSON.stringify(body) });
export const voidPoPayment = (token: string, poId: string, paymentId: string, reason: string) =>
  apiRequest<VendorPayment>(`/purchase-orders/${poId}/payments/${paymentId}/void`, { method: "POST", token, body: JSON.stringify({ reason }) });
export const getProjectCosts = (token: string) => apiRequest<ProjectCost[]>("/finance/project-costs", { token });
