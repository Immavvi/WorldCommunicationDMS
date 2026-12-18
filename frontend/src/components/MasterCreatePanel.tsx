import { FormEvent, useState } from "react";

import { ApiError } from "../api/client";
import { CATEGORY_SUGGESTIONS, PRODUCT_TYPE_SUGGESTIONS, TERMS_CONTEXTS } from "./masterOptions";
import { createMasterData, createTermsVersion, type MasterRecord } from "../api/masterData";
import { todayLocal } from "../utils/today";

// Standard GST Unit Quantity Codes (UQC) with a sensible number of decimals.
const UNITS: ReadonlyArray<readonly [string, string, number]> = [
  ["NOS", "Numbers", 0], ["PCS", "Pieces", 0], ["SET", "Sets", 0], ["PRS", "Pairs", 0], ["UNT", "Units", 0],
  ["MTR", "Meters", 2], ["KME", "Kilometre", 3], ["CMS", "Centimeters", 2], ["YDS", "Yards", 2],
  ["KGS", "Kilograms", 3], ["GMS", "Grammes", 3], ["QTL", "Quintal", 3], ["TON", "Tonnes", 3], ["MTS", "Metric Ton", 3],
  ["KLR", "Kilolitre", 3], ["MLT", "Millilitre", 2], ["CBM", "Cubic Meters", 3], ["SQM", "Square Meters", 2], ["SQF", "Square Feet", 2],
  ["BOX", "Box", 0], ["PAC", "Packs", 0], ["CTN", "Cartons", 0], ["BAG", "Bags", 0], ["BDL", "Bundles", 0], ["ROL", "Rolls", 0],
  ["DRM", "Drums", 0], ["BTL", "Bottles", 0], ["CAN", "Cans", 0], ["TUB", "Tubes", 0], ["DOZ", "Dozens", 0], ["OTH", "Others", 0],
];
const PAYMENT_TERMS: ReadonlyArray<readonly [string, string, number, string]> = [
  ["ADVANCE", "100% Advance", 0, "Full payment in advance before dispatch."],
  ["IMMEDIATE", "Immediate / On Receipt", 0, "Payment due immediately on receipt of invoice."],
  ["NET15", "Net 15 Days", 15, "Payment due within 15 days of the invoice date."],
  ["NET30", "Net 30 Days", 30, "Payment due within 30 days of the invoice date."],
  ["NET45", "Net 45 Days", 45, "Payment due within 45 days of the invoice date."],
  ["NET60", "Net 60 Days", 60, "Payment due within 60 days of the invoice date."],
];
const TRACKING: ReadonlyArray<readonly [string, string, string]> = [
  ["QUANTITY_TRACKED", "Quantity tracked", "Counted by quantity, e.g. cable, connectors"],
  ["SERIALIZED", "Serialized", "Each piece has its own serial number, e.g. a switch or radio"],
  ["NON_STOCK", "Non-stock / service", "Not held in stock, e.g. installation work"],
];
const HSN = /^(\d{4}|\d{6}|\d{8})$/;

const text = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
const optional = (data: FormData, name: string) => text(data, name) || null;
const today = () => todayLocal();

type Props = {
  resource: string;
  token: string;
  categories: MasterRecord[];
  units: MasterRecord[];
  hsnCodes: MasterRecord[];
  onCreated: () => void;
};

export function MasterCreatePanel({ resource, token, categories, units, hsnCodes, onCreated }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [tracking, setTracking] = useState("QUANTITY_TRACKED");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [decimals, setDecimals] = useState("0");
  const [days, setDays] = useState("");
  const [description, setDescription] = useState("");

  function reset() {
    setCode(""); setName(""); setSymbol(""); setDecimals("0"); setDays(""); setDescription(""); setCategoryId(""); setTracking("QUANTITY_TRACKED");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError(null);
    try {
      if (resource === "units") {
        await run(() => createMasterData(token, "units", { code: code.trim().toUpperCase(), name: name.trim(), symbol: symbol.trim(), decimal_places: Number(decimals) }));
      } else if (resource === "hsn-codes") {
        if (!HSN.test(code.trim())) return setError("HSN must be 4, 6 or 8 digits.");
        await run(() => createMasterData(token, "hsn-codes", { code: code.trim(), description: description.trim() }));
      } else if (resource === "payment-terms") {
        await run(() => createMasterData(token, "payment-terms", { code: code.trim().toUpperCase(), name: name.trim(), description: description.trim(), due_days: days === "" ? null : Number(days) }));
      } else if (resource === "terms-condition-sets") {
        const created = await run(() => createMasterData(token, "terms-condition-sets", { code: code.trim().toUpperCase(), name: name.trim(), context: text(data, "context") }));
        try {
          await run(() => createTermsVersion(token, created.id, text(data, "content"), text(data, "effective_from")));
        } catch (exception) {
          setError(`The set was created, but its wording could not be saved: ${message(exception)}`);
          onCreated();
          return;
        }
      } else if (resource === "product-categories") {
        await run(() => createMasterData(token, "product-categories", { code: code.trim().toUpperCase(), name: name.trim(), description: description.trim() || null }));
      } else if (resource === "products") {
        await run(() => createMasterData(token, "products", {
          code: code.trim().toUpperCase(), name: name.trim(), description: description.trim(), category_id: text(data, "category_id"),
          unit_id: text(data, "unit_id"), hsn_code_id: optional(data, "hsn_code_id"), tracking_class: text(data, "tracking_class"),
        }));
      }
      form.reset();
      reset();
      onCreated();
    } catch (exception) {
      setError(message(exception));
    }
  }

  async function run<T>(action: () => Promise<T>): Promise<T> {
    setBusy(true);
    try { return await action(); } finally { setBusy(false); }
  }

  const selectedCategoryCode = String(categories.find((item) => item.id === categoryId)?.data.code ?? "");
  const typeChoices = PRODUCT_TYPE_SUGGESTIONS[selectedCategoryCode] ?? [];
  const missingCategory = resource === "products" && categories.length === 0;
  const missingUnit = resource === "products" && units.length === 0;
  const unitChoices = UNITS.filter(([unitCode]) => !units.some((unit) => String(unit.data.code).toUpperCase() === unitCode));

  return (
    <form className="rm-form" onSubmit={submit}>
      <h2>Add {title(resource)}</h2>
      {error && <p className="settings-feedback error" role="alert">{error}</p>}

      {resource === "units" && <>
        <p className="rm-form-hint">Units follow the GST Unit Quantity Codes printed on invoices. Pick a standard unit or enter your own.</p>
        <label>Standard unit<select value="" onChange={(event) => { const unit = UNITS.find(([unitCode]) => unitCode === event.target.value); if (unit) { setCode(unit[0]); setName(unit[1]); setSymbol(unit[0]); setDecimals(String(unit[2])); } }}><option value="">Choose a standard unit…</option>{unitChoices.map(([unitCode, unitName]) => <option key={unitCode} value={unitCode}>{unitCode} — {unitName}</option>)}</select></label>
        <label>Code (UQC)<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={20} required /></label>
        <label>Name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
        <label>Symbol shown on documents<input value={symbol} onChange={(event) => setSymbol(event.target.value)} maxLength={20} required /></label>
        <label>Decimal places<select value={decimals} onChange={(event) => setDecimals(event.target.value)}>{[0, 1, 2, 3, 4].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      </>}

      {resource === "hsn-codes" && <>
        <p className="rm-form-hint">HSN codes classify goods for GST: 4 digits up to ₹5 crore turnover, 6 digits above it, and 8 digits for some goods. The GST rate is set separately in tax rates.</p>
        <label>HSN code<input value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={8} placeholder="e.g. 8517" required /></label>
        <label>Description of goods<textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} rows={3} required /></label>
      </>}

      {resource === "payment-terms" && <>
        <p className="rm-form-hint">Payment terms set the due date on invoices. Pick a common term or write your own.</p>
        <label>Common terms<select value="" onChange={(event) => { const term = PAYMENT_TERMS.find(([termCode]) => termCode === event.target.value); if (term) { setCode(term[0]); setName(term[1]); setDays(String(term[2])); setDescription(term[3]); } }}><option value="">Choose a common term…</option>{PAYMENT_TERMS.map(([termCode, termName]) => <option key={termCode} value={termCode}>{termName}</option>)}</select></label>
        <label>Code<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={30} required /></label>
        <label>Name<input value={name} onChange={(event) => setName(event.target.value)} required /></label>
        <label>Due days after invoice date<input type="number" min={0} value={days} onChange={(event) => setDays(event.target.value)} /></label>
        <label>Wording<textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} rows={3} required /></label>
      </>}

      {resource === "terms-condition-sets" && <>
        <p className="rm-form-hint">A reusable set of terms. Its wording is saved as version 1 with the date it takes effect; later changes become new versions.</p>
        <label>Code<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={30} required /></label>
        <label>Name<input value={name} onChange={(event) => setName(event.target.value)} required /></label>
        <label>Used for<select name="context" defaultValue="GENERAL">{TERMS_CONTEXTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Terms &amp; conditions<textarea name="content" rows={8} maxLength={50000} placeholder={"1. Prices are exclusive of GST.\n2. Delivery within …"} required /></label>
        <label>Effective from<input name="effective_from" type="date" defaultValue={today()} required /></label>
      </>}

      {resource === "product-categories" && <>
        <p className="rm-form-hint">Categories group your products. Pick a suggestion for networking, cabling, signalling or telecom equipment, or enter your own.</p>
        <label>Suggested category<select value="" onChange={(event) => { const found = CATEGORY_SUGGESTIONS.flatMap((group) => group.items).find(([itemCode]) => itemCode === event.target.value); if (found) { setCode(found[0]); setName(found[1]); setDescription(found[2]); } }}><option value="">Choose a suggestion…</option>{CATEGORY_SUGGESTIONS.map((group) => <optgroup key={group.group} label={group.group}>{group.items.filter(([itemCode, itemName]) => !categories.some((existing) => String(existing.data.code).toUpperCase() === itemCode || String(existing.data.name).toLowerCase() === itemName.toLowerCase())).map(([itemCode, itemName]) => <option key={itemCode} value={itemCode}>{itemName}</option>)}</optgroup>)}</select></label>
        <label>Code<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={30} required /></label>
        <label>Name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={255} required /></label>
        <label>Description (optional)<textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} rows={3} /></label>
      </>}

      {resource === "products" && <>
        <p className="rm-form-hint">A product you buy, supply or track. Its category and unit must exist first.</p>
        {(missingCategory || missingUnit) && <p className="settings-feedback error">Add {missingCategory ? "a Product Category" : ""}{missingCategory && missingUnit ? " and " : ""}{missingUnit ? "a Unit" : ""} first, then come back.</p>}
        <label>Category<select name="category_id" required value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">Select category</option>{categories.filter((item) => item.is_active).map((item) => <option key={item.id} value={item.id}>{String(item.data.name)}</option>)}</select></label>
        {typeChoices.length > 0 && <label>Product type in this category<select value="" onChange={(event) => { const found = typeChoices.find(([typeCode]) => typeCode === event.target.value); if (found) { setCode(found[0]); setName(found[1]); setDescription(found[2]); setTracking(found[3]); } }}><option value="">Choose a type…</option>{typeChoices.map(([typeCode, typeName]) => <option key={typeCode} value={typeCode}>{typeName}</option>)}</select></label>}
        <label>Code<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={50} required /></label>
        <label>Name<input value={name} onChange={(event) => setName(event.target.value)} required /></label>
        <label>Description<textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} required /></label>
        <label>Unit<select name="unit_id" required defaultValue=""><option value="">Select unit</option>{units.filter((item) => item.is_active).map((item) => <option key={item.id} value={item.id}>{String(item.data.name)} ({String(item.data.code)})</option>)}</select></label>
        <label>HSN code (optional)<select name="hsn_code_id" defaultValue=""><option value="">None</option>{hsnCodes.filter((item) => item.is_active).map((item) => <option key={item.id} value={item.id}>{String(item.data.code)} — {String(item.data.description)}</option>)}</select></label>
        <label>Stock tracking<select name="tracking_class" value={tracking} onChange={(event) => setTracking(event.target.value)}>{TRACKING.map(([value, label, hint]) => <option key={value} value={value}>{label} — {hint}</option>)}</select></label>
      </>}

      <div className="import-actions"><button className="button-primary" type="submit" disabled={busy || missingCategory || missingUnit}>{busy ? "Saving…" : "Create"}</button></div>
    </form>
  );
}

function title(resource: string) {
  return ({ units: "Unit", "product-categories": "Product Category", "hsn-codes": "HSN Code", "payment-terms": "Payment Term", "terms-condition-sets": "Terms & Conditions Set", products: "Product" } as Record<string, string>)[resource] ?? "Record";
}
function message(exception: unknown) {
  return exception instanceof ApiError ? exception.message : "Unable to save.";
}
