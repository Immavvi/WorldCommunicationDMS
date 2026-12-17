import { useState } from "react";

import { ApiError } from "../api/client";
import { deleteMasterData, setMasterDataActive, updateMasterData, type MasterRecord } from "../api/masterData";
import { QuickAddAddress } from "./QuickAddAddress";
import { useGstStates } from "./useGstStates";

const text = (record: MasterRecord, key: string) => String(record.data[key] ?? "");

/** Addresses held by one Railway authority (used as Bill to / Ship to on invoices): add, edit, deactivate. */
export function AuthorityAddresses({ token, authority, addresses, onChanged }: { token: string; authority: MasterRecord; addresses: MasterRecord[]; onChanged: () => Promise<void> | void }) {
  const states = useGstStates(token);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mine = addresses.filter((x) => text(x, "authority_id") === authority.id);

  async function save(event: React.FormEvent<HTMLFormElement>, record: MasterRecord) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const state = states.find((x) => x.code === get("state_code"));
    if (!get("label") || !get("address_line_1") || !get("city") || !state || !get("postal_code")) { setError("Enter an address name, address line 1, city, state and PIN."); return; }
    try {
      await updateMasterData(token, "railway-authority-addresses", record.id, {
        label: get("label"), address_line_1: get("address_line_1"), address_line_2: get("address_line_2") || null, city: get("city"),
        state: state.name, state_code: state.code, postal_code: get("postal_code"),
        contact_name: get("contact_name") || null, phone: get("phone") || null, email: get("email") || null,
      });
      setEditingId(null); setError(null); await onChanged();
    } catch (exception) { setError(exception instanceof ApiError ? exception.message : "Unable to save the address."); }
  }

  async function toggle(record: MasterRecord) {
    try { await setMasterDataActive(token, "railway-authority-addresses", record.id, !record.is_active); setError(null); await onChanged(); }
    catch (exception) { setError(exception instanceof ApiError ? exception.message : "Unable to update the address."); }
  }

  async function remove(record: MasterRecord) {
    if (!window.confirm(`Delete "${text(record, "label")}" permanently? This cannot be undone.`)) return;
    try { await deleteMasterData(token, "railway-authority-addresses", record.id); setError(null); await onChanged(); }
    catch (exception) { setError(exception instanceof ApiError && exception.status === 409 ? "This address is used by an existing document. Deactivate it instead." : exception instanceof ApiError ? exception.message : "Unable to delete the address."); }
  }

  return <div className="authority-addresses">
    <h4>Addresses ({mine.length})</h4>
    {mine.length === 0 && <p className="rm-parent">No address yet.</p>}
    {mine.map((record) => editingId === record.id
      ? <form key={record.id} className="authority-address-edit" onSubmit={(event) => void save(event, record)}>
        <label><span>Address name</span><input name="label" defaultValue={text(record, "label")} placeholder="Address name" aria-label="Address name" /></label>
        <label><span>Address line 1</span><input name="address_line_1" defaultValue={text(record, "address_line_1")} placeholder="Address line 1" aria-label="Address line 1" /></label>
        <label><span>Address line 2</span><input name="address_line_2" defaultValue={text(record, "address_line_2")} placeholder="Address line 2" aria-label="Address line 2" /></label>
        <label><span>City</span><input name="city" defaultValue={text(record, "city")} placeholder="City" aria-label="City" /></label>
        <label><span>State</span><select name="state_code" defaultValue={text(record, "state_code")} aria-label="State"><option value="">— State —</option>{states.map((x) => <option key={x.code} value={x.code}>{x.name} ({x.code})</option>)}</select></label>
        <label><span>PIN</span><input name="postal_code" defaultValue={text(record, "postal_code")} placeholder="PIN" aria-label="PIN" /></label>
        <label><span>Contact person</span><input name="contact_name" defaultValue={text(record, "contact_name")} placeholder="Contact person" aria-label="Contact person" /></label>
        <label><span>Phone</span><input name="phone" defaultValue={text(record, "phone")} placeholder="Phone" aria-label="Phone" /></label>
        <label><span>Email</span><input name="email" defaultValue={text(record, "email")} placeholder="Email" aria-label="Email" /></label>
        <div className="authority-address-actions"><button>Save</button><button type="button" className="button-secondary" onClick={() => { setEditingId(null); setError(null); }}>Cancel</button></div>
      </form>
      : <div key={record.id} className={`authority-address${record.is_active ? "" : " inactive"}`}>
        <div><strong>{text(record, "label")}</strong><span>{[text(record, "address_line_1"), text(record, "address_line_2"), text(record, "city"), text(record, "state"), text(record, "postal_code")].filter(Boolean).join(", ")}</span>{!record.is_active && <em> (inactive)</em>}</div>
        <div className="authority-address-actions"><button type="button" className="button-secondary" onClick={() => { setEditingId(record.id); setError(null); }}>Edit</button><button type="button" className="button-secondary" onClick={() => void toggle(record)}>{record.is_active ? "Deactivate" : "Activate"}</button><button type="button" className="rm-delete" onClick={() => void remove(record)}>Delete</button></div>
      </div>)}
    {error && <p className="settings-feedback error" role="alert">{error}</p>}
    <QuickAddAddress token={token} kind="railway" ownerId={authority.id} purpose="ANY" onSaved={async () => { await onChanged(); }} />
  </div>;
}
