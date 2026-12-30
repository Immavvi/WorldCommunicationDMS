import { apiRequest } from "./client";

export type Payment = { id: string; receipt_number: string; status: string };

export const paymentAction = (token: string, id: string, action: string, reason: string) => apiRequest<Payment>(`/payments/${id}/actions`, { method: "POST", token, body: JSON.stringify({ action, reason }) });
export type InvoicePosition = { tax_invoice_id: string; invoice_total: string; received_amount: string; deducted_amount: string; outstanding_amount: string; payment_status: string };
export type InvoicePaymentRow = { payment_id: string; receipt_number: string; receipt_date: string; payment_status: string; allocated_amount: string; deducted_amount: string; deduction_note: string | null };
export const getInvoicePosition = (token: string, invoiceId: string) => apiRequest<InvoicePosition>(`/receivables/${invoiceId}`, { token });
export const getInvoicePayments = (token: string, invoiceId: string) => apiRequest<InvoicePaymentRow[]>(`/tax-invoices/${invoiceId}/payments`, { token });
export const recordInvoicePayment = (token: string, invoiceId: string, body: Record<string, unknown>) =>
  apiRequest<Payment>(`/tax-invoices/${invoiceId}/payments`, { method: "POST", token, body: JSON.stringify(body) });
