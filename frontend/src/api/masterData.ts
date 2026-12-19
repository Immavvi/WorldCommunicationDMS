import { apiBaseUrl, apiRequest } from "./client";

export type MasterRecord = {
  id: string;
  resource: string;
  data: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

type MasterList = { items: MasterRecord[]; total: number; offset: number; limit: number };

const PAGE_SIZE = 100; // the largest page the API allows

/** Every record of a resource. The API pages at 50 by default, which silently hid the rest. */
export async function listMasterData(token: string, resource: string): Promise<MasterList> {
  const first = await apiRequest<MasterList>(`/master-data/${resource}?limit=${PAGE_SIZE}`, { token });
  const items = [...first.items];
  while (items.length < first.total) {
    const next = await apiRequest<MasterList>(
      `/master-data/${resource}?limit=${PAGE_SIZE}&offset=${items.length}`,
      { token },
    );
    if (next.items.length === 0) break;
    items.push(...next.items);
  }
  return { ...first, items, offset: 0, limit: items.length };
}

export function createMasterData(
  token: string,
  resource: string,
  data: Record<string, unknown>,
): Promise<MasterRecord> {
  return apiRequest<MasterRecord>(`/master-data/${resource}`, {
    method: "POST",
    token,
    body: JSON.stringify(data),
  });
}

export function updateMasterData(
  token: string,
  resource: string,
  id: string,
  data: Record<string, unknown>,
): Promise<MasterRecord> {
  return apiRequest<MasterRecord>(`/master-data/${resource}/${id}`, {
    method: "PATCH",
    token,
    body: JSON.stringify(data),
  });
}

export function setPrimaryOrganization(
  token: string,
  organizationId: string,
): Promise<MasterRecord> {
  return apiRequest<MasterRecord>(`/master-data/organizations/${organizationId}/set-primary`, {
    method: "POST",
    token,
  });
}

export function setMasterDataActive(
  token: string,
  resource: string,
  id: string,
  active: boolean,
): Promise<MasterRecord> {
  return apiRequest<MasterRecord>(`/master-data/${resource}/${id}/active?active=${active}`, {
    method: "PATCH",
    token,
  });
}
export function deleteMasterData(
  token: string,
  resource: string,
  id: string,
): Promise<void> {
  return apiRequest<void>(`/master-data/${resource}/${id}`, { method: "DELETE", token });
}
export type TermsVersion = { id: string; terms_set_id: string; version: number; content: string; set_name?: string; context?: string };
export function listTermsVersions(token: string, termsSetId: string): Promise<TermsVersion[]> {
  return apiRequest<TermsVersion[]>(`/master-data/terms-condition-sets/${termsSetId}/versions`, { token });
}

export function createTermsVersion(
  token: string,
  termsSetId: string,
  content: string,
  effectiveFrom: string,
): Promise<unknown> {
  return apiRequest(`/master-data/terms-condition-sets/${termsSetId}/versions`, {
    method: "POST",
    token,
    body: JSON.stringify({ content, effective_from: effectiveFrom }),
  });
}

export type ModelPrice = { id: string; price: string; effective_from: string; reason?: string | null; changed_by?: string | null; created_at: string };
export const getCurrentModelPrices = (token: string) => apiRequest<Record<string, string>>("/master-data/product-model-prices/current", { token });
export const getModelPriceHistory = (token: string, modelId: string) => apiRequest<ModelPrice[]>(`/master-data/product-models/${modelId}/prices`, { token });
export const changeModelPrice = (token: string, modelId: string, data: { price: string; effective_from: string; reason?: string }) => apiRequest<ModelPrice>(`/master-data/product-models/${modelId}/prices`, { method: "POST", token, body: JSON.stringify(data) });

export type CatalogueImportRow = { row: number; make: string; category: string; model: string; action: "create" | "exists" | "update" | "error"; message: string };
export type CatalogueImportResult = { applied: boolean; counts: Record<"create" | "exists" | "update" | "error", number>; rows: CatalogueImportRow[] };

export function importCatalogue(token: string, file: File, apply: boolean): Promise<CatalogueImportResult> {
  const body = new FormData();
  body.append("file", file);
  return apiRequest<CatalogueImportResult>(`/master-data/product-catalogue/import?apply=${apply}`, { method: "POST", token, body });
}

export async function downloadCatalogueTemplate(token: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/master-data/product-catalogue/template`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error("Unable to download the template.");
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = "product-catalogue-template.xlsx"; anchor.click();
  URL.revokeObjectURL(url);
}
