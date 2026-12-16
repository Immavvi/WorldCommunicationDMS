import { FormEvent, useState } from "react";

import { createMasterData } from "../api/masterData";
import { ApiError } from "../api/client";

const STATES: ReadonlyArray<readonly [string, string]> = [
  ["01", "Jammu & Kashmir"], ["02", "Himachal Pradesh"], ["03", "Punjab"], ["04", "Chandigarh"],
  ["05", "Uttarakhand"], ["06", "Haryana"], ["07", "Delhi"], ["08", "Rajasthan"],
  ["09", "Uttar Pradesh"], ["10", "Bihar"], ["11", "Sikkim"], ["12", "Arunachal Pradesh"],
  ["13", "Nagaland"], ["14", "Manipur"], ["15", "Mizoram"], ["16", "Tripura"],
  ["17", "Meghalaya"], ["18", "Assam"], ["19", "West Bengal"], ["20", "Jharkhand"],
  ["21", "Odisha"], ["22", "Chhattisgarh"], ["23", "Madhya Pradesh"], ["24", "Gujarat"],
  ["26", "Dadra & Nagar Haveli and Daman & Diu"], ["27", "Maharashtra"], ["29", "Karnataka"],
  ["30", "Goa"], ["31", "Lakshadweep"], ["32", "Kerala"], ["33", "Tamil Nadu"],
  ["34", "Puducherry"], ["35", "Andaman & Nicobar Islands"], ["36", "Telangana"],
  ["37", "Andhra Pradesh"], ["38", "Ladakh"],
];
const ROLES = [["CUSTOMER", "Customer"], ["VENDOR", "Vendor"], ["OEM", "OEM"]] as const;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const suggestCode = (name: string) =>
  name.trim().split(/\s+/).filter(Boolean).map((word) => word[0]).join("").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
const text = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
const optional = (data: FormData, name: string) => text(data, name) || null;

export function PartyCreateForm({ token, canRecordGstin, onCreated }: { token: string; canRecordGstin: boolean; onCreated: (message: string) => void }) {
  const [stateCode, setStateCode] = useState("");
  const [gstin, setGstin] = useState("");
  const [pan, setPan] = useState("");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function changeGstin(value: string) {
    const upper = value.toUpperCase().replace(/\s/g, "");
    setGstin(upper);
    if (upper.length >= 2 && STATES.some(([stateId]) => stateId === upper.slice(0, 2))) setStateCode(upper.slice(0, 2));
    if (upper.length >= 12 && PAN.test(upper.slice(2, 12))) setPan(upper.slice(2, 12));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const roles = data.getAll("roles").map(String);
    const state = STATES.find(([stateId]) => stateId === stateCode);
    const legalName = text(data, "legal_name");
    if (roles.length === 0) return setError("Select at least one type: Customer, Vendor or OEM.");
    if (gstin && !GSTIN.test(gstin)) return setError("GSTIN must be 15 characters in the standard format, e.g. 19ABCDE1234F1Z5.");
    if (pan && !PAN.test(pan)) return setError("PAN must be 10 characters, e.g. ABCDE1234F.");
    if (gstin && state && gstin.slice(0, 2) !== state[0]) return setError("The GSTIN state code does not match the selected state.");
    if (!state) return setError("Select the state.");
    setBusy(true);
    setError(null);
    let partyId = "";
    try {
      const party = await createMasterData(token, "parties", {
        code: code.trim(), legal_name: legalName, trade_name: optional(data, "trade_name"), pan: pan || null,
        email: optional(data, "email"), phone: optional(data, "phone"), roles,
      });
      partyId = party.id;
      await createMasterData(token, "party-addresses", {
        party_id: partyId, address_type: "REGISTERED", label: "Registered Office",
        address_line_1: text(data, "address_line_1"), address_line_2: optional(data, "address_line_2"),
        city: text(data, "city"), district: optional(data, "district"), state: state[1], state_code: state[0],
        postal_code: text(data, "postal_code"), country: "India", contact_name: optional(data, "contact_name"),
        phone: optional(data, "phone"), email: optional(data, "email"), is_default: true,
      });
      if (gstin) {
        await createMasterData(token, "gst-registrations", {
          party_id: partyId, gstin, registered_name: legalName, state: state[1], state_code: state[0],
          effective_from: new Date().toISOString().slice(0, 10), is_default: true,
        });
      }
      form.reset();
      setGstin(""); setPan(""); setStateCode(""); setCode(""); setCodeTouched(false);
      onCreated(`${legalName} was added.`);
    } catch (exception) {
      const reason = exception instanceof ApiError ? exception.message : "Unable to save.";
      setError(partyId
        ? `${legalName} was created, but saving its address or GSTIN failed: ${reason} Check the list below and correct it.`
        : reason);
      if (partyId) onCreated("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="rm-form party-form" onSubmit={submit}>
      <h2>Add Customer / Vendor / OEM</h2>
      <p className="rm-form-hint">Enter the party the way it appears on its invoices. The GSTIN fills in the state and PAN for you.</p>
      {error && <p className="settings-feedback error" role="alert">{error}</p>}
      <fieldset><legend>Type</legend><div className="party-roles">{ROLES.map(([role, label]) => <label className="check-field" key={role}><input type="checkbox" name="roles" value={role} />{label}</label>)}</div></fieldset>
      <div className="party-grid">
        <label className="wide">Legal name<input name="legal_name" required onChange={(event) => { if (!codeTouched) setCode(suggestCode(event.target.value)); }} /></label>
        <label>Trade name (optional)<input name="trade_name" /></label>
        <label>Code<input value={code} required maxLength={30} onChange={(event) => { setCode(event.target.value.toUpperCase()); setCodeTouched(true); }} /></label>
        <label>GSTIN<input value={gstin} maxLength={15} disabled={!canRecordGstin} placeholder={canRecordGstin ? "19ABCDE1234F1Z5" : "SUPER-ADMIN records GSTIN"} onChange={(event) => changeGstin(event.target.value)} /></label>
        <label>PAN<input value={pan} maxLength={10} placeholder="ABCDE1234F" onChange={(event) => setPan(event.target.value.toUpperCase())} /></label>
      </div>
      <h3>Address</h3>
      <div className="party-grid">
        <label className="wide">Address line 1<input name="address_line_1" required /></label>
        <label className="wide">Address line 2 (optional)<input name="address_line_2" /></label>
        <label>City<input name="city" required /></label>
        <label>District (optional)<input name="district" /></label>
        <label>State<select value={stateCode} onChange={(event) => setStateCode(event.target.value)} required><option value="">Select state</option>{STATES.map(([stateId, name]) => <option key={stateId} value={stateId}>{name}</option>)}</select></label>
        <label>PIN code<input name="postal_code" required maxLength={10} /></label>
      </div>
      <h3>Contact</h3>
      <div className="party-grid">
        <label>Contact person (optional)<input name="contact_name" /></label>
        <label>Phone<input name="phone" type="tel" /></label>
        <label>Email<input name="email" type="email" /></label>
      </div>
      <div className="import-actions"><button className="button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button></div>
    </form>
  );
}
