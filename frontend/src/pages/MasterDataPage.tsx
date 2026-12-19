import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import {
  createMasterData,
  deleteMasterData,
  listMasterData,
  setMasterDataActive,
  updateMasterData,
  type MasterRecord,
} from "../api/masterData";
import { ApiError } from "../api/client";
import { MasterCreatePanel } from "../components/MasterCreatePanel";
import { TERMS_CONTEXTS } from "../components/masterOptions";
import { AuthorityAddresses } from "../components/AuthorityAddresses";
import { PartyCreateForm } from "../components/PartyCreateForm";
import { PartyGstRegistrations } from "../components/PartyGstRegistrations";
import { useAuth } from "../auth/AuthContext";

const resources = [
  ["organizations", "Organizations"],
  ["parties", "Customers / Vendors / OEMs"],
  ["railway-zones", "Railway Zones"],
  ["railway-divisions", "Railway Divisions"],
  ["railway-authorities", "Railway Authorities"],
  ["product-categories", "Product Categories"],
  ["products", "Products"],
  ["units", "Units"],
  ["gst-states", "GST States"],
  ["payment-terms", "Payment Terms"],
  ["terms-condition-sets", "Terms & Conditions"],
] as const;

const masterMenu: ReadonlyArray<readonly [string, string]> = [
  ...resources.filter(([value]) => !value.startsWith("railway-")).slice(0, 2),
  ["railways", "Railways"],
  ...resources.filter(([value]) => !value.startsWith("railway-")).slice(2),
  ["loa-authorities", "Consignee & Bill-to Authority"],
  ["loa-agreements", "LOA Agreement Nos."],
  ["product-catalogue", "Product Catalogue"],
];
const menuValue = (resource: string) => (resource.startsWith("railway-") ? "railways" : resource);

function displayName(record: MasterRecord): string {
  return String(record.data.name ?? record.data.legal_name ?? record.data.loa_number ?? record.id);
}

export function MasterDataPage() {
  const { token, user } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const requestedReturn = searchParams.get("returnTo");
  const returnTo = requestedReturn?.startsWith("/loa-imports/") ? requestedReturn : null;
  const requestedResource = searchParams.get("type");
  const [resource, setResource] = useState<string>(resources.some(([value]) => value === requestedResource) ? requestedResource! : resources[0][0]);
  const [records, setRecords] = useState<MasterRecord[]>([]);
  const [railwayMasters, setRailwayMasters] = useState<Record<string, MasterRecord[]>>({});
  const [partyAddresses, setPartyAddresses] = useState<MasterRecord[]>([]);
  const [lookups, setLookups] = useState<Record<string, MasterRecord[]>>({});
  const [showPartyForm, setShowPartyForm] = useState(false);
  const [partyGst, setPartyGst] = useState<MasterRecord[]>([]);
  const [divisionGst, setDivisionGst] = useState<MasterRecord[]>([]);
  const [authorityAddresses, setAuthorityAddresses] = useState<MasterRecord[]>([]);
  const [editing, setEditing] = useState<MasterRecord | null>(null);
  const [search, setSearch] = useState("");
  const [railwayZoneFilter, setRailwayZoneFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState<{ oems: MasterRecord[]; parties: MasterRecord[]; models: MasterRecord[] }>({ oems: [], parties: [], models: [] });

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setError(null);
      setRecords((await listMasterData(token, resource)).items);
      if (["products", "units", "hsn-codes", "product-categories"].includes(resource)) {
        const names = ["product-categories", "units", "hsn-codes"];
        const lists = await Promise.all(names.map((name) => listMasterData(token, name)));
        setLookups(Object.fromEntries(names.map((name, index) => [name, lists[index].items])));
      }
      if (resource === "product-categories") {
        const [oems, parties, models] = await Promise.all(["oem-profiles", "parties", "product-models"].map((name) => listMasterData(token, name)));
        setCatalogue({ oems: oems.items, parties: parties.items, models: models.items });
      }
      if (resource === "parties") {
        const [addresses, gst] = await Promise.all([listMasterData(token, "party-addresses"), listMasterData(token, "gst-registrations")]);
        setPartyAddresses(addresses.items);
        setPartyGst(gst.items.filter((item) => item.data.party_id));
      }
      if (resource === "railway-divisions") setDivisionGst((await listMasterData(token, "gst-registrations")).items.filter((item) => item.data.railway_division_id));
      if (resource === "railway-authorities") setAuthorityAddresses((await listMasterData(token, "railway-authority-addresses")).items);
      if (resource.startsWith("railway-")) {
        const related = ["railway-zones", "railway-divisions", "railway-authorities"];
        const lists = await Promise.all(related.map((name) => listMasterData(token, name)));
        setRailwayMasters(Object.fromEntries(related.map((name, index) => [name, lists[index].items])));
      }
    } catch (exception) {
      setError(exception instanceof ApiError ? exception.message : "Unable to load master data.");
    }
  }, [resource, token]);

  useEffect(() => void load(), [load]);
  useEffect(() => setEditing(null), [resource]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const code = String(values.get("code") ?? "");
    const name = String(values.get("name") ?? "");
    const payload: Record<string, unknown> = { code };
    if (resource === "organizations" || resource === "parties") {
      payload.legal_name = name;
      if (resource === "parties") payload.roles = ["CUSTOMER"];
    } else {
      payload.name = name;
    }
    if (resource.startsWith("railway-")) {
      payload.aliases = String(values.get("aliases") ?? "").split(",").map((value) => value.trim()).filter(Boolean);
      if (resource === "railway-divisions") {
        payload.zone_id = String(values.get("zone_id") ?? "");
        payload.short_code = String(values.get("short_code") ?? "").trim().toUpperCase() || null;
      }
      if (["railway-authorities"].includes(resource)) payload.division_id = String(values.get("division_id") ?? "");
      if (resource === "railway-authorities") {
        payload.designation = String(values.get("designation") ?? "") || null;
        payload.roles = values.getAll("roles").map(String);
      }
    }
    try {
      if (editing) await updateMasterData(token, resource, editing.id, payload);
      else await createMasterData(token, resource, payload);
      form.reset();
      setEditing(null);
      await load();
    } catch (exception) {
      setError(exception instanceof ApiError ? exception.message : "Unable to create master record.");
    }
  }

  async function toggle(record: MasterRecord) {
    if (!token) return;
    try {
      await setMasterDataActive(token, resource, record.id, !record.is_active);
      await load();
    } catch (exception) {
      setError(exception instanceof ApiError ? exception.message : "Unable to update master record.");
    }
  }

  async function remove(record: MasterRecord) {
    if (!token || !window.confirm(`Delete ${displayName(record)} permanently?`)) return;
    try {
      setError(null);
      await deleteMasterData(token, resource, record.id);
      if (editing?.id === record.id) setEditing(null);
      await load();
    } catch (exception) {
      setError(
        exception instanceof ApiError
          ? exception.message
          : "Unable to delete Railway master record.",
      );
    }
  }

  const railwayResource = ["railway-zones", "railway-divisions", "railway-authorities"].includes(resource);
  const simpleCreate = ["organizations"].includes(resource);
  const isParties = resource === "parties";
  const isStates = resource === "gst-states";
  const panelResources = ["product-categories", "units", "hsn-codes", "payment-terms", "terms-condition-sets", "products"];
  const hasPanel = panelResources.includes(resource);
  const zones = railwayMasters["railway-zones"] ?? [];
  const divisions = railwayMasters["railway-divisions"] ?? [];
  const authorities = railwayMasters["railway-authorities"] ?? [];
  const filteredRecords = records.filter((record) => {
    if (!JSON.stringify(record.data).toLowerCase().includes(search.toLowerCase())) return false;
    if (!railwayZoneFilter || resource === "railway-zones") return true;
    if (resource === "railway-divisions") return record.data.zone_id === railwayZoneFilter;
    const division = divisions.find((item) => item.id === record.data.division_id);
    return division?.data.zone_id === railwayZoneFilter;
  });
  const suggestedName = editing ? "" : searchParams.get("suggestion") ?? "";
  const suggestedDivision = editing ? "" : searchParams.get("division_id") ?? "";
  const editData = editing?.data ?? (suggestedName ? { name: suggestedName, aliases: [suggestedName], division_id: suggestedDivision } : {});

  const masterNavigation = (
    <nav className="rm-tabs rm-masters" aria-label="Master data type">
      {masterMenu.map(([value, title]) => <button key={value} type="button" className={value === menuValue(resource) ? "active" : ""} aria-pressed={value === menuValue(resource)} onClick={() => (value === "loa-agreements" || value === "loa-authorities" || value === "product-catalogue" ? navigate(`/master-data/${value}`) : setResource(value === "railways" ? "railway-zones" : value))}>{title}</button>)}
    </nav>
  );
  const masterNotes: Record<string, string> = {
    organizations: "Legal entities that issue documents.",
    parties: "Customers, vendors and OEMs you trade with.",
    "product-categories": "Groups used to organise products.",
    products: "Items you buy, supply and track.",
    units: "Units of measure used on quantities.",
    "hsn-codes": "Tax classification codes for products.",
    "gst-states": "States and union territories with their GST state codes, used for place of supply and addresses.",
    "payment-terms": "Standard payment conditions.",
    "terms-condition-sets": "Reusable terms for documents.",
  };

  if (railwayResource) {
    const railwayTabs = [
      ["railway-zones", "Zones", "Top level of the Railway hierarchy"],
      ["railway-divisions", "Divisions", "Each Division belongs to one Zone"],
      ["railway-authorities", "Authorities", "Officers who issue, execute and receive"],
    ] as const;
    const label = resources.find(([value]) => value === resource)?.[1] ?? "Railway Master";
    const activeCount = records.filter((record) => record.is_active).length;
    const parentName = (record: MasterRecord) => {
      if (resource === "railway-divisions") return displayName(zones.find((item) => item.id === record.data.zone_id) ?? record);
      if (resource === "railway-zones") return null;
      const division = divisions.find((item) => item.id === record.data.division_id);
      const zone = zones.find((item) => item.id === division?.data.zone_id);
      return division ? `${displayName(division)}${zone ? ` · ${displayName(zone)}` : ""}` : null;
    };
    const childCount = (record: MasterRecord) => resource === "railway-zones"
      ? divisions.filter((item) => item.data.zone_id === record.id).length
      : resource === "railway-divisions" ? authorities.filter((item) => item.data.division_id === record.id).length : null;
    const childLabel = resource === "railway-zones" ? "Divisions" : "Authorities";
    const renderCard = (record: MasterRecord) => {
                const aliases = Array.isArray(record.data.aliases) ? record.data.aliases.map(String) : [];
                const roles = Array.isArray(record.data.roles) ? record.data.roles.map(String) : [];
                const count = childCount(record);
                const parent = parentName(record);
                return <article key={record.id} className={`rm-card${record.is_active ? "" : " inactive"}`}>
                  <header><span className="rm-code">{String(record.data.code ?? "—")}</span><span className={`rm-status${record.is_active ? " on" : ""}`}>{record.is_active ? "Active" : "Inactive"}</span></header>
                  <h3>{displayName(record)}</h3>
                  {parent && <p className="rm-parent">{parent}</p>}
                  {count !== null && <p className="rm-count"><strong>{count}</strong> {childLabel}</p>}
                  {(aliases.length > 0 || roles.length > 0) && <ul className="rm-chips">{aliases.map((alias) => <li key={`a-${alias}`}>{alias}</li>)}{roles.map((role) => <li className="role" key={`r-${role}`}>{role.replaceAll("_", " ")}</li>)}</ul>}
                  {resource === "railway-divisions" && token && <PartyGstRegistrations token={token} party={record} ownerField="railway_division_id" registrations={divisionGst} canEdit={Boolean(user?.roles.some((role) => role.name === "SUPER-ADMIN"))} onSaved={() => void load()} />}
                  {resource === "railway-authorities" && token && <AuthorityAddresses token={token} authority={record} addresses={authorityAddresses} onChanged={load} />}
                  <footer>
                    <button className="button-secondary" onClick={() => setEditing(record)} type="button">Edit</button>
                    <button className="button-secondary" onClick={() => void toggle(record)} type="button">{record.is_active ? "Deactivate" : "Activate"}</button>
                    <button className="rm-delete" onClick={() => void remove(record)} type="button" aria-label={`Delete ${displayName(record)}`}>Delete</button>
                  </footer>
                </article>;
    };
    const divisionGroups = resource === "railway-authorities"
      ? [...divisions].sort((x, y) => `${displayName(zones.find((z) => z.id === x.data.zone_id) ?? x)}${displayName(x)}`.localeCompare(`${displayName(zones.find((z) => z.id === y.data.zone_id) ?? y)}${displayName(y)}`))
          .map((division) => ({ division, items: filteredRecords.filter((record) => record.data.division_id === division.id) }))
          .filter((group) => group.items.length > 0 || (!search && (!railwayZoneFilter || group.division.data.zone_id === railwayZoneFilter)))
      : null;
    return (
      <section className="rm-page">
        {returnTo && <Link className="button-secondary" to={returnTo}>← Return to LOA Review</Link>}
        <header className="rm-hero">
          <div>
            <p>RAILWAY MASTER</p>
            <h1>{label}</h1>
            <span>{railwayTabs.find(([value]) => value === resource)?.[2]}. Uploaded LOAs are matched to these records automatically by code, name and alias.</span>
          </div>
          <dl>
            <div><dt>Total</dt><dd>{records.length}</dd></div>
            <div><dt>Active</dt><dd>{activeCount}</dd></div>
            <div><dt>Inactive</dt><dd>{records.length - activeCount}</dd></div>
          </dl>
        </header>
        {masterNavigation}
        <nav className="rm-tabs rm-sub" aria-label="Railway master type">
          {railwayTabs.map(([value, title]) => <button key={value} type="button" className={value === resource ? "active" : ""} aria-pressed={value === resource} onClick={() => setResource(value)}>{title}</button>)}
        </nav>
        {error && <p className="settings-feedback error" role="alert">{error}</p>}
        {suggestedName && <p className="settings-feedback">Extracted suggestion — confirm or edit the canonical Railway master data before saving.</p>}
        {resource === "railway-zones" && records.some((record) => record.data.classification_warning) && <div className="settings-feedback error"><strong>Railway hierarchy review required</strong><ul>{records.filter((record) => record.data.classification_warning).map((record) => <li key={record.id}>{displayName(record)}: {String(record.data.classification_warning)}</li>)}</ul></div>}
        <div className="rm-layout">
          <div className="rm-list">
            <div className="rm-toolbar">
              <label>Search<input aria-label="Search master data" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search code, name or alias" /></label>
              {resource !== "railway-zones" && <label>Zone<select aria-label="Filter by Railway Zone" value={railwayZoneFilter} onChange={(event) => setRailwayZoneFilter(event.target.value)}><option value="">All Railway Zones</option>{zones.map((zone) => <option key={zone.id} value={zone.id}>{displayName(zone)}</option>)}</select></label>}
            </div>
            {filteredRecords.length === 0
              ? <div className="rm-empty"><strong>No {label} configured{search ? " for this search" : ""}</strong><span>Add the first record using the form.</span></div>
              : divisionGroups
                ? <div className="rm-list">{divisionGroups.map(({ division, items }) => <section key={division.id} className="rm-division-group"><h2>{displayName(division)} Division<small>{displayName(zones.find((z) => z.id === division.data.zone_id) ?? division)} · {items.length} {items.length === 1 ? "authority" : "authorities"}</small></h2>{items.length === 0 ? <div className="rm-empty"><span>No authorities for this division yet.</span></div> : <div className="rm-grid">{items.map(renderCard)}</div>}</section>)}</div>
            : <div className="rm-grid">{filteredRecords.map(renderCard)}</div>}
            <p className="page-note">Deletion is possible only while no WCDMS record references the master; otherwise deactivate it.</p>
          </div>
          <aside className="rm-side">
            <form key={`${resource}-${editing?.id ?? "new"}`} className="rm-form" onSubmit={create}><h2>{editing ? "Edit" : "Add"} {resources.find(([value]) => value === resource)?.[1]}</h2><p className="rm-form-hint">{editing ? "Update the canonical details used to match uploaded LOAs." : "Names and aliases are used to match every uploaded LOA automatically."}</p><label>Code<input name="code" defaultValue={String(editData.code ?? "")} required /></label><label>Canonical name<input name="name" defaultValue={String(editData.name ?? "")} required /></label><label>Aliases<input name="aliases" defaultValue={Array.isArray(editData.aliases) ? editData.aliases.join(", ") : ""} placeholder="Comma-separated matching aliases" /></label>{resource === "railway-divisions" && <label>Short code (used in Supply Challan numbers, e.g. KIR)<input name="short_code" maxLength={10} pattern="[A-Za-z]{1,10}" defaultValue={String(editData.short_code ?? "")} placeholder="e.g. KIR" /></label>}{resource === "railway-divisions" && <label>Railway Zone<select name="zone_id" defaultValue={String(editData.zone_id ?? "")} required><option value="">Select Railway Zone</option>{zones.filter((item) => item.is_active).map((item) => <option key={item.id} value={item.id}>{displayName(item)}</option>)}</select></label>}{["railway-authorities"].includes(resource) && <label>Railway Division<select name="division_id" defaultValue={String(editData.division_id ?? "")} required><option value="">Select Railway Division</option>{divisions.filter((item) => item.is_active).map((item) => <option key={item.id} value={item.id}>{displayName(item)} — {displayName(zones.find((zone) => zone.id === item.data.zone_id) ?? item)}</option>)}</select></label>}{resource === "railway-authorities" && <><label>Canonical designation<input name="designation" defaultValue={String(editData.designation ?? "")} /></label><fieldset><legend>Role compatibility</legend>{["ISSUING_AUTHORITY", "EXECUTION_AUTHORITY", "CONSIGNEE", "BILL_TO", "SHIP_TO"].map((role) => <label className="check-field" key={role}><input type="checkbox" name="roles" value={role} defaultChecked={Array.isArray(editData.roles) && editData.roles.includes(role)} />{role.replaceAll("_", " ")}</label>)}</fieldset></>}<div className="import-actions"><button className="button-primary" type="submit">{editing ? "Save Changes" : "Add to Railway Master"}</button>{editing && <button className="button-secondary" type="button" onClick={() => setEditing(null)}>Cancel</button>}</div></form>
          </aside>
        </div>
      </section>
    );
  }

  const title = resources.find(([value]) => value === resource)?.[1] ?? "Master Data";
  const activeTotal = records.filter((record) => record.is_active).length;
  return (
    <section className="rm-page">
      {returnTo && <Link className="button-secondary" to={returnTo}>← Return to LOA Review</Link>}
      <header className="rm-hero">
        <div>
          <p>MASTER DATA</p>
          <h1>{title}</h1>
          <span>{masterNotes[resource] ?? "Reference records used across WCDMS."}</span>
        </div>
        <dl>
          <div><dt>Total</dt><dd>{records.length}</dd></div>
          <div><dt>Active</dt><dd>{activeTotal}</dd></div>
          <div><dt>Inactive</dt><dd>{records.length - activeTotal}</dd></div>
        </dl>
      </header>
      {masterNavigation}
      {error && <p className="settings-feedback error" role="alert">{error}</p>}
      {isParties && token && <div className="party-add">
        {showPartyForm
          ? <><PartyCreateForm token={token} canRecordGstin={Boolean(user?.roles.some((role) => role.name === "SUPER-ADMIN"))} onCreated={(message) => { if (message) setShowPartyForm(false); void load(); }} /><button className="button-secondary" type="button" onClick={() => setShowPartyForm(false)}>Cancel</button></>
          : <button className="button-primary" type="button" onClick={() => setShowPartyForm(true)}>＋ Add Customer / Vendor / OEM</button>}
      </div>}
      <div className={simpleCreate || hasPanel || isStates ? "rm-layout" : "rm-layout single"}>
        <div className="rm-list">
          <div className="rm-toolbar"><label>Search<input aria-label="Search master data" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search code or name" /></label></div>
          {filteredRecords.length === 0
            ? <div className="rm-empty"><strong>No {title} configured{search ? " for this search" : ""}</strong><span>{simpleCreate || isParties || hasPanel || isStates ? "Add the first record using the form." : "Records appear here once they are created."}</span></div>
            : resource === "product-categories" ? <div className="make-tree">{(() => {
              const typeOf = (name: string) => name.split(" – ")[0];
              const variantOf = (name: string) => (name.includes(" – ") ? name.split(" – ").slice(1).join(" – ") : name);
              const makeName = (oemId: string) => { const oem = catalogue.oems.find((item) => item.id === oemId); const party = catalogue.parties.find((item) => item.id === oem?.data.party_id); return party ? String(party.data.trade_name ?? party.data.legal_name ?? party.data.name ?? "Make") : "Make"; };
              const groups = new Map<string, Map<string, MasterRecord[]>>();
              const modelsOf = (categoryId: string, oemId?: string) => catalogue.models.filter((model) => model.data.category_id === categoryId && model.is_active && (!oemId || model.data.oem_profile_id === oemId));
              filteredRecords.forEach((category) => {
                const makes = [...new Set(catalogue.models.filter((model) => model.data.category_id === category.id).map((model) => String(model.data.oem_profile_id)))];
                (makes.length ? makes.map(makeName) : ["Not assigned to a make"]).forEach((make) => {
                  const byType = groups.get(make) ?? new Map<string, MasterRecord[]>();
                  const type = typeOf(displayName(category));
                  byType.set(type, [...(byType.get(type) ?? []), category]);
                  groups.set(make, byType);
                });
              });
              return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([make, byType]) => {
                const oemId = catalogue.oems.find((oem) => makeName(oem.id) === make)?.id;
                return <details key={make} className="make-group" open={groups.size === 1}>
                  <summary><strong>{make}</strong> <span>{[...byType.values()].reduce((n, list) => n + list.length, 0)} categories</span></summary>
                  {[...byType.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([type, list]) => <section key={type} className="make-type">
                    <h4>{type}</h4>
                    {list.sort((a, b) => displayName(a).localeCompare(displayName(b), undefined, { numeric: true })).map((record) => <div key={record.id} className="make-cat" style={record.is_active ? undefined : { opacity: 0.55 }}>
                      <div className="make-cat-head"><span className="rm-code">{String(record.data.code ?? "—")}</span><strong>{variantOf(displayName(record))}</strong><span className={`rm-status${record.is_active ? " on" : ""}`}>{record.is_active ? "Active" : "Inactive"}</span><button className="button-secondary" type="button" onClick={() => void toggle(record)}>{record.is_active ? "Deactivate" : "Activate"}</button></div>
                      <p>{modelsOf(record.id, oemId).map((model) => String(model.data.model_number)).join(", ") || "No models yet"}</p>
                    </div>)}
                  </section>)}
                </details>;
              });
            })()}</div>
            : <div className="rm-grid">{filteredRecords.map((record) => {
              const roles = Array.isArray(record.data.roles) ? record.data.roles.map(String) : [];
              return <article key={record.id} className={`rm-card${record.is_active ? "" : " inactive"}`}>
                <header><span className="rm-code">{String(record.data.code ?? "—")}</span><span className={`rm-status${record.is_active ? " on" : ""}`}>{record.is_active ? "Active" : "Inactive"}</span></header>
                <h3>{displayName(record)}</h3>
                {roles.length > 0 && <ul className="rm-chips">{roles.map((role) => <li className="role" key={role}>{role.replaceAll("_", " ")}</li>)}</ul>}
                {hasPanel && (() => {
                  const d = record.data;
                  const lookup = (name: string, id: unknown) => lookups[name]?.find((item) => item.id === id);
                  const facts: Array<[string, string]> = resource === "product-categories" ? [["Description", String(d.description ?? "")]]
                    : resource === "units" ? [["Symbol", String(d.symbol ?? "")], ["Decimals", String(d.decimal_places ?? 0)]]
                    : resource === "hsn-codes" ? [["Description", String(d.description ?? "")]]
                    : resource === "payment-terms" ? [["Due", d.due_days == null ? "—" : d.due_days === 0 ? "Immediately" : `${d.due_days} days`], ["Wording", String(d.description ?? "")]]
                    : resource === "terms-condition-sets" ? [["Used for", TERMS_CONTEXTS.find(([value]) => value === d.context)?.[1] ?? String(d.context ?? "")]]
                    : [["Description", String(d.description ?? "")], ["Category", String(lookup("product-categories", d.category_id)?.data.name ?? "—")], ["Unit", String(lookup("units", d.unit_id)?.data.name ?? "—")], ["Tracking", String(d.tracking_class ?? "").replaceAll("_", " ").toLowerCase()]];
                  return <dl className="party-facts">{facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
                })()}
                {isParties && (() => {
                  const address = partyAddresses.find((item) => item.data.party_id === record.id && item.is_active);
                  const contact = [record.data.phone, record.data.email].filter(Boolean).join(" · ");
                  return <dl className="party-facts">
                    {record.data.pan ? <div><dt>PAN</dt><dd>{String(record.data.pan)}</dd></div> : null}
                    {address && <div><dt>Address</dt><dd>{[address.data.address_line_1, address.data.address_line_2, address.data.city, address.data.state, address.data.postal_code].filter(Boolean).map(String).join(", ")}</dd></div>}
                    {address?.data.contact_name ? <div><dt>Contact</dt><dd>{String(address.data.contact_name)}</dd></div> : null}
                    {contact && <div><dt>Phone / Email</dt><dd>{contact}</dd></div>}
                  </dl>;
                })()}
                {isParties && token && record.data.business_scope !== "RAILWAY" && <PartyGstRegistrations token={token} party={record} registrations={partyGst} canEdit={Boolean(user?.roles.some((role) => role.name === "SUPER-ADMIN"))} onSaved={() => void load()} />}
                <footer>{isStates && <button className="button-secondary" onClick={() => setEditing(record)} type="button">Edit</button>}<button className="button-secondary" onClick={() => void toggle(record)} type="button">{record.is_active ? "Deactivate" : "Activate"}</button>{isStates && <button className="rm-delete" onClick={() => void remove(record)} type="button" aria-label={`Delete ${displayName(record)}`}>Delete</button>}</footer>
              </article>;
            })}</div>}
          {!simpleCreate && !isParties && !hasPanel && !isStates && <p className="page-note">This master uses structured relationships and is managed through its validated API in this foundation release.</p>}
        </div>
        {hasPanel && token && <aside className="rm-side"><MasterCreatePanel key={resource} resource={resource} token={token} categories={lookups["product-categories"] ?? []} units={lookups.units ?? []} hsnCodes={lookups["hsn-codes"] ?? []} onCreated={() => void load()} /></aside>}
        {isStates && <aside className="rm-side">
          <form key={editing?.id ?? "new"} className="rm-form" onSubmit={create}>
            <h2>{editing ? "Edit" : "Add"} GST State</h2>
            <p className="rm-form-hint">{masterNotes[resource]}</p>
            <label>State code<input name="code" maxLength={2} inputMode="numeric" placeholder="e.g. 10" defaultValue={String(editing?.data.code ?? "")} required /></label>
            <label>State / UT name<input name="name" placeholder="e.g. Bihar" defaultValue={String(editing?.data.name ?? "")} required /></label>
            <div className="import-actions"><button className="button-primary" type="submit">{editing ? "Save Changes" : "Add State"}</button>{editing && <button className="button-secondary" type="button" onClick={() => setEditing(null)}>Cancel</button>}</div>
          </form>
        </aside>}
        {simpleCreate && <aside className="rm-side">
          <form className="rm-form" onSubmit={create}>
            <h2>Add {title}</h2>
            <p className="rm-form-hint">{masterNotes[resource]}</p>
            <label>Code<input name="code" placeholder="Code" required /></label>
            <label>Name<input name="name" placeholder="Name" required /></label>
            <div className="import-actions"><button className="button-primary" type="submit">Create</button></div>
          </form>
        </aside>}
      </div>
    </section>
  );
}
