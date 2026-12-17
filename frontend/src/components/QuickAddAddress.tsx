import { useState } from "react";

import { ApiError } from "../api/client";
import { createMasterData } from "../api/masterData";
import { FormField } from "./FormField";
import { useGstStates } from "./useGstStates";

const empty = { label: "", line1: "", line2: "", city: "", stateCode: "", pin: "", contact: "", phone: "", email: "" };

/** Saves an address for a railway authority (Sr.DSTE etc.) or for a customer, without leaving the form. */
export function QuickAddAddress({ token, kind, ownerId, purpose, onSaved }: { token: string; kind: "railway" | "party"; ownerId: string; purpose: "BILL_TO" | "SHIP_TO" | "ANY"; onSaved: (id: string) => Promise<void> | void }) {
  const states = useGstStates(token);
  const noun = purpose === "BILL_TO" ? "bill-to " : purpose === "SHIP_TO" ? "ship-to " : "";
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof empty>) => setV((c) => ({ ...c, ...patch }));

  async function save() {
    const state = states.find((x) => x.code === v.stateCode)?.name;
    if (!v.label.trim() || !v.line1.trim() || !v.city.trim() || !state || !v.pin.trim()) { setError("Enter an address name, address line 1, city, state and PIN."); return; }
    setBusy(true);
    try {
      const body = { label: v.label.trim(), address_line_1: v.line1.trim(), address_line_2: v.line2.trim() || undefined, city: v.city.trim(), state, state_code: v.stateCode, postal_code: v.pin.trim(), country: "India", contact_name: v.contact.trim() || undefined, phone: v.phone.trim() || undefined, email: v.email.trim() || undefined };
      const created = kind === "railway"
        ? await createMasterData(token, "railway-authority-addresses", { authority_id: ownerId, ...body })
        : await createMasterData(token, "party-addresses", { party_id: ownerId, address_type: purpose === "ANY" ? "SHIP_TO" : purpose, ...body });
      await onSaved(created.id);
      setOpen(false); setV(empty); setError(null);
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to save the address."); } finally { setBusy(false); }
  }

  return <div className="ship-add wide-block">
    <button type="button" disabled={!ownerId} onClick={() => setOpen((x) => !x)}>{open ? `Cancel new ${noun}address` : `+ Add ${noun}address`}</button>
    {!ownerId && <small> {kind === "railway" ? "Select the railway authority first." : "Select the customer first."}</small>}
    {open && <div className="ship-add-grid">
      <FormField label="Address name *"><input aria-label="Address name" value={v.label} onChange={(e) => set({ label: e.target.value })} placeholder={kind === "railway" ? "e.g. Sr.DSTE/Adra office" : "e.g. Head office"} /></FormField>
      <FormField label="Address line 1 *"><input aria-label="Address line 1" value={v.line1} onChange={(e) => set({ line1: e.target.value })} /></FormField>
      <FormField label="Address line 2"><input aria-label="Address line 2" value={v.line2} onChange={(e) => set({ line2: e.target.value })} /></FormField>
      <FormField label="City *"><input aria-label="City" value={v.city} onChange={(e) => set({ city: e.target.value })} /></FormField>
      <FormField label="State *" hint="Decides CGST+SGST or IGST."><select aria-label="State" value={v.stateCode} onChange={(e) => set({ stateCode: e.target.value })}><option value="">— Select state —</option>{states.map((x) => <option key={x.code} value={x.code}>{x.name} ({x.code})</option>)}</select></FormField>
      <FormField label="PIN *"><input aria-label="PIN" inputMode="numeric" maxLength={10} value={v.pin} onChange={(e) => set({ pin: e.target.value })} /></FormField>
      <FormField label="Contact person"><input aria-label="Contact person" value={v.contact} onChange={(e) => set({ contact: e.target.value })} /></FormField>
      <FormField label="Phone"><input aria-label="Phone" inputMode="tel" maxLength={30} value={v.phone} onChange={(e) => set({ phone: e.target.value })} /></FormField>
      <FormField label="Email"><input aria-label="Email" type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} /></FormField>
      <button type="button" className="button-primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : `Save ${noun}address`}</button>
      {error && <p className="settings-feedback error wide" role="alert">{error}</p>}
    </div>}
  </div>;
}
