import { FormEvent, useState } from "react";

import { ApiError } from "../api/client";
import { createMasterData, type MasterRecord } from "../api/masterData";
import { useGstStates } from "./useGstStates";

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** GSTINs of a customer, or of a railway division (KIR, ADRA, CKP, ...) when ownerField is railway_division_id. */
export function PartyGstRegistrations({ token, party, registrations, canEdit, onSaved, ownerField = "party_id" }: { token: string; party: MasterRecord; registrations: MasterRecord[]; canEdit: boolean; onSaved: () => void; ownerField?: "party_id" | "railway_division_id" }) {
  const states = useGstStates(token);
  const [open, setOpen] = useState(false);
  const [stateCode, setStateCode] = useState("");
  const [gstin, setGstin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mine = registrations.filter((x) => x.data[ownerField] === party.id).sort((a, b) => String(a.data.state_code).localeCompare(String(b.data.state_code)));

  async function save(event: FormEvent) {
    event.preventDefault();
    const value = gstin.trim().toUpperCase();
    const state = states.find((x) => x.code === stateCode);
    if (!state) return setError("Select the state.");
    if (!GSTIN.test(value)) return setError("Enter a valid 15-character GSTIN.");
    if (value.slice(0, 2) !== state.code) return setError(`A ${state.name} GSTIN starts with ${state.code}.`);
    try {
      await createMasterData(token, "gst-registrations", { [ownerField]: party.id, gstin: value, registered_name: String(party.data.legal_name ?? party.data.name), state: state.name, state_code: state.code, effective_from: "2017-07-01", is_default: mine.length === 0 });
      setOpen(false); setGstin(""); setStateCode(""); setError(null); onSaved();
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to save the GSTIN."); }
  }

  return <div className="party-gst">
    <strong>{ownerField === "railway_division_id" ? "Division GSTIN" : "GST registrations (by state)"}</strong>
    {mine.length === 0 ? <p>No GSTIN recorded.</p> : <ul>{mine.map((x) => <li key={x.id}><span>{String(x.data.state)} ({String(x.data.state_code)})</span> <code>{String(x.data.gstin)}</code></li>)}</ul>}
    {canEdit && <><button type="button" className="button-secondary" onClick={() => setOpen((v) => !v)}>{open ? "Cancel" : ownerField === "railway_division_id" ? "+ Add GSTIN for this division" : "+ Add GSTIN for a state"}</button>
      {open && <form onSubmit={(e) => void save(e)} className="party-gst-form">
        <select aria-label="GSTIN state" value={stateCode} onChange={(e) => setStateCode(e.target.value)}><option value="">— State —</option>{states.map((x) => <option key={x.code} value={x.code}>{x.name} ({x.code})</option>)}</select>
        <input aria-label="GSTIN" placeholder="15-character GSTIN" maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />
        <button className="button-primary">Save GSTIN</button>
        {error && <p role="alert" className="po-error">{error}</p>}</form>}</>}
  </div>;
}
