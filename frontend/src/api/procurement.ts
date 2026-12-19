import { apiRequest } from "./client";

export type Requirement = {
  id: string; requirement_number: string; project_id: string; loa_id?: string;
  requirement_date: string; required_by_date?: string | null; remarks?: string | null; status: string;
  lines: Array<{ id: string; line_number?: number; description: string; required_quantity: string; unit_id?: string; loa_item_id?: string | null; variation_line_id?: string | null }>;
};
export type PurchaseOrder = {
  id: string; po_number: string; po_date: string; vendor_party_id: string; project_id: string;
  loa_id?: string; tax_mode: string; status: string; subtotal: string; taxable_amount: string;
  cgst_amount: string; sgst_amount: string; igst_amount: string; grand_total: string;
  vendor_snapshot: Record<string, string>; shipping_address_snapshot: Record<string, string>;
  billing_address_snapshot?: Record<string, string>; delivery_date?: string | null; delivery_terms?: string | null;
  payment_terms_snapshot?: Record<string, string> | null; project_name_snapshot?: string | null;
  loa_number_snapshot?: string | null; loa_date_snapshot?: string | null; railway_zone_snapshot?: string | null;
  railway_division_snapshot?: string | null; courier_charges?: string; round_off?: string;
  special_instructions?: string | null; created_by_user_id?: string; discount_amount?: string; vendor_gstin_snapshot?: string | null;
  lines: Array<{ id: string; line_number: number; description: string; unit_id: string;
    ordered_quantity: string; unit_rate: string; discount_percent: string; cgst_percent: string;
    sgst_percent: string; igst_percent: string; taxable_amount: string; line_total: string;
    unit_snapshot?: string; model_snapshot?: string | null; hsn_snapshot?: string | null }>;
};
export type Commitment = { contractual_item_id: string; origin: string; item_number?: string | null; description?: string | null; unit_id?: string | null; hsn_code_id?: string | null;
  approved_quantity: string; committed_quantity: string; remaining_quantity: string };

export const listRequirements = (token: string) =>
  apiRequest<Requirement[]>("/procurement-requirements", { token });
export const createRequirement = (token: string, data: Record<string, unknown>) =>
  apiRequest<Requirement>("/procurement-requirements", { method: "POST", token, body: JSON.stringify(data) });
export const getRequirement = (token: string, id: string) =>
  apiRequest<Requirement>(`/procurement-requirements/${id}`, { token });
export const transitionRequirement = (token: string, id: string, action: string, reason: string) =>
  apiRequest<Requirement>(`/procurement-requirements/${id}/actions`, { method: "POST", token, body: JSON.stringify({ action, reason }) });
export const listPurchaseOrders = (token: string) =>
  apiRequest<PurchaseOrder[]>("/purchase-orders", { token });
export const createPurchaseOrder = (token: string, data: Record<string, unknown>) =>
  apiRequest<PurchaseOrder>("/purchase-orders", { method: "POST", token, body: JSON.stringify(data) });
export const getPurchaseOrder = (token: string, id: string) =>
  apiRequest<PurchaseOrder>(`/purchase-orders/${id}`, { token });
export const transitionPurchaseOrder = (token: string, id: string, action: string, reason: string) =>
  apiRequest<PurchaseOrder>(`/purchase-orders/${id}/actions`, { method: "POST", token, body: JSON.stringify({ action, reason }) });
export const updatePurchaseOrderLine = (token: string, poId: string, lineId: string, data: Record<string, unknown>) =>
  apiRequest<PurchaseOrder>(`/purchase-orders/${poId}/lines/${lineId}`, { method: "PUT", token, body: JSON.stringify(data) });
export const getCommitments = (token: string, loaId: string) =>
  apiRequest<Commitment[]>(`/loas/${loaId}/procurement-commitments`, { token });

export const deletePurchaseOrder = (token: string, id: string, reason: string, confirmPoNumber: string) =>
  apiRequest<void>(`/purchase-orders/${id}/delete`, { method: "POST", token, body: JSON.stringify({ reason, confirm_po_number: confirmPoNumber }) });
