/** Tiny publish/subscribe channel so non-React code (the API client) can raise pop-ups. */
export type Toast = { id: number; message: string; detail?: string; kind: "success" | "error" };
type Listener = (toast: Toast) => void;

const listeners = new Set<Listener>();
let nextId = 1;

export const subscribeToasts = (listener: Listener) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function publish(kind: Toast["kind"], message: string, detail?: string) {
  const toast = { id: nextId++, message, detail, kind };
  listeners.forEach((listener) => listener(toast));
}

export const notifySuccess = (message: string, detail?: string) => publish("success", message, detail);

let lastError = { message: "", at: 0 };
/** Shows a red pop-up; the same message is not repeated within two seconds. */
export function notifyError(message: string) {
  const now = Date.now();
  if (lastError.message === message && now - lastError.at < 2000) return;
  lastError = { message, at: now };
  publish("error", message);
}

/** Raised when the server rejects the sign-in token, so the app can return to the sign-in page. */
const expiryListeners = new Set<() => void>();
export const onSessionExpired = (listener: () => void) => {
  expiryListeners.add(listener);
  return () => void expiryListeners.delete(listener);
};
export const announceSessionExpired = () => expiryListeners.forEach((listener) => listener());

const NOUNS: Record<string, string> = {
  "tax-invoices": "Tax invoice", "proforma-invoices": "Proforma invoice", "purchase-orders": "Purchase order",
  quotations: "Quotation", "supply-challans": "Supply challan", loas: "LOA", projects: "Project", payments: "Payment",
  users: "User", "procurement-requirements": "Procurement requirement", "railway-loa-imports": "LOA import",
  variations: "Variation", items: "Item", lines: "Line", "railway-lines": "Line", allocations: "Allocation",
  revisions: "Revision", acknowledgement: "Acknowledgement", "material-receipts": "Material receipt",
  "customer-mapping": "Customer mapping", "resolve-masters": "Master mapping",
};
const ACTIONS: Record<string, string> = {
  submit: "submitted", approve: "approved", reject: "rejected", return: "returned", issue: "issued",
  cancel: "cancelled", apply: "applied", retry: "retried", void: "voided", reverse: "reversed",
  confirm: "confirmed", close: "closed", delete: "deleted", activate: "activated", deactivate: "deactivated",
};
const SKIP = [/^\/auth\/(login|refresh|logout)/];
const isId = (segment: string) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(segment) || /^\d+$/.test(segment);
const singular = (value: string) => value.replace(/ies$/, "y").replace(/(ss)es$/, "$1").replace(/([^s])s$/, "$1");
const sentence = (value: string) => { const text = value.replaceAll("-", " "); return text.charAt(0).toUpperCase() + text.slice(1); };

/** Builds the pop-up text for a successful write, or null when nothing should be shown. */
export function describeWrite(method: string, path: string, response: unknown): string | null {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return null;
  const clean = path.split("?")[0];
  if (SKIP.some((pattern) => pattern.test(clean))) return null;
  const segments = clean.split("/").filter(Boolean);
  const named = segments.filter((segment) => !isId(segment));
  let noun = NOUNS[named[0]] ?? "";
  if (named[0] === "master-data") noun = sentence(singular(named[1] ?? "record"));
  const sub = named[named.length - 1];
  const body = (response && typeof response === "object" ? response : {}) as Record<string, unknown>;
  const status = typeof body.status === "string" ? body.status : "";
  const number = String(body.invoice_number ?? body.po_number ?? body.quotation_number ?? body.challan_number ?? body.pi_number ?? body.loa_number ?? "");
  const label = (text: string) => (number ? `${text} ${number}` : text);

  if (method === "DELETE") return `${noun || sentence(sub)} deleted`;
  if (ACTIONS[sub]) return `${noun || "Record"} ${ACTIONS[sub]}`;
  if (sub === "actions") {
    return `${label(noun || "Record")} updated${status ? ` — ${sentence(status.toLowerCase().replaceAll("_", " "))}` : ""}`;
  }
  const nested = named.length > 1 && named[0] !== "master-data" && segments.some(isId);
  const thing = nested ? (NOUNS[sub] ?? sentence(sub)) : noun || sentence(sub);
  const creating = method === "POST" && (nested || !segments.some(isId));
  if (creating) return status === "DRAFT" ? `${label(thing)} saved as draft` : `${label(thing)} saved`;
  return `${label(thing)} updated`;
}
