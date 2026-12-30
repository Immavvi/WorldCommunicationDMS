import { apiRequest } from "./client";

export type Allocation = { id: string; tax_invoice_id: string; allocated_amount: string; invoice_number_snapshot: string };
export type Payment = { id: string; receipt_number: string; receipt_date: string; customer_party_id: string; organization_id: string; payment_mode: string; transaction_reference: string | null; amount_received: string; status: string; customer_snapshot: Record<string, string>; allocations: Allocation[]; allocated_amount: string; unallocated_amount: string };
export type EligibleInvoice = { tax_invoice_id: string; invoice_number: string; outstanding_amount: string; project_name: string | null };

export const listPayments = (token: string) => apiRequest<Payment[]>("/payments", { token });
export const eligibleInvoices = (token: string, id: string) => apiRequest<EligibleInvoice[]>(`/payments/${id}/eligible-invoices`, { token });
export const createPayment = (token: string, body: unknown) => apiRequest<Payment>("/payments", { method: "POST", token, body: JSON.stringify(body) });
export const allocatePayment = (token: string, id: string, body: unknown) => apiRequest<Payment>(`/payments/${id}/allocations`, { method: "POST", token, body: JSON.stringify(body) });
export const paymentAction = (token: string, id: string, action: string, reason: string) => apiRequest<Payment>(`/payments/${id}/actions`, { method: "POST", token, body: JSON.stringify({ action, reason }) });
export type InvoicePosition = { tax_invoice_id: string; invoice_total: string; received_amount: string; outstanding_amount: string; payment_status: string };
export type InvoicePaymentRow = { payment_id: string; receipt_number: string; receipt_date: string; payment_status: string; allocated_amount: string };
export const getInvoicePosition = (token: string, invoiceId: string) => apiRequest<InvoicePosition>(`/receivables/${invoiceId}`, { token });
export const getInvoicePayments = (token: string, invoiceId: string) => apiRequest<InvoicePaymentRow[]>(`/tax-invoices/${invoiceId}/payments`, { token });
export const recordInvoicePayment = (token: string, invoiceId: string, body: Record<string, unknown>) =>
  apiRequest<Payment>(`/tax-invoices/${invoiceId}/payments`, { method: "POST", token, body: JSON.stringify(body) });
