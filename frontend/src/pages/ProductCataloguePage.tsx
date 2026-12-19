import { FormEvent, Fragment, useCallback, useEffect, useMemo, useState } from "react";

import { Link } from "react-router-dom";

import { ApiError } from "../api/client";
import { changeModelPrice, downloadCatalogueTemplate, importCatalogue, type CatalogueImportResult, createMasterData, getCurrentModelPrices, getModelPriceHistory, listMasterData, setMasterDataActive, updateMasterData, type MasterRecord, type ModelPrice } from "../api/masterData";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";

const text = (record: MasterRecord | undefined, key: string) => String(record?.data[key] ?? "");
const money = (value: unknown) => (value === null || value === undefined || value === "" ? "—" : Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

const typeOf = (name: string) => name.split(" – ")[0];
const variantOf = (name: string) => (name.includes(" – ") ? name.split(" – ").slice(1).join(" – ") : name);

/** Category (one HSN each) → Make (OEM) → Models with a reference price. */
export function ProductCataloguePage() {
  const { token } = useAuth();
  const [categories, setCategories] = useState<MasterRecord[]>([]);
  const [makes, setMakes] = useState<MasterRecord[]>([]);
  const [parties, setParties] = useState<MasterRecord[]>([]);
  const [models, setModels] = useState<MasterRecord[]>([]);
  const [hsnCodes, setHsnCodes] = useState<MasterRecord[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [makeId, setMakeId] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [pricing, setPricing] = useState<string | null>(null);
  const [history, setHistory] = useState<{ id: string; rows: ModelPrice[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ file: File; result: CatalogueImportResult } | null>(null);
  const [uploadDone, setUploadDone] = useState<string | null>(null);

  async function chooseFile(file: File | undefined) {
    setUpload(null); setUploadDone(null); setError(null);
    if (!file || !token) return;
    try { setUpload({ file, result: await importCatalogue(token, file, false) }); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to read that file."); }
  }
  async function confirmUpload() {
    if (!upload || !token) return;
    try {
      const done = await importCatalogue(token, upload.file, true);
      setUploadDone(`Imported: ${done.counts.create} new, ${done.counts.update} price updates, ${done.counts.exists} already present.`);
      setUpload(null); await load();
    } catch (e) { setError(e instanceof ApiError ? e.message : "Import failed."); }
  }

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [c, m, p, mo, h] = await Promise.all(["product-categories", "oem-profiles", "parties", "product-models", "hsn-codes"].map((resource) => listMasterData(token, resource)));
      setPrices(await getCurrentModelPrices(token));
      setCategories(c.items); setMakes(m.items); setParties(p.items); setModels(mo.items); setHsnCodes(h.items); setError(null);
    } catch (e) { setError(e instanceof ApiError ? e.message : "Unable to load the catalogue."); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const makeName = (id: string) => text(parties.find((party) => party.id === text(makes.find((make) => make.id === id), "party_id")), "legal_name") || "—";
  const categoryName = (id: string) => text(categories.find((item) => item.id === id), "name") || "—";
  const hsnOf = (id: string) => { const category = categories.find((item) => item.id === id); return text(hsnCodes.find((hsn) => hsn.id === text(category, "hsn_code_id")), "code"); };
  const activeModels = models.filter((model) => model.is_active);
  // Cascading: the Make list only offers makes that have models in the chosen category, and vice versa.
  const makeOptions = makes.filter((make) => make.is_active && (!categoryId || activeModels.some((model) => text(model, "oem_profile_id") === make.id && text(model, "category_id") === categoryId)));
  const categoryOptions = categories.filter((item) => item.is_active && (!makeId || activeModels.some((model) => text(model, "category_id") === item.id && text(model, "oem_profile_id") === makeId)));
  const visible = useMemo(() => models.filter((model) => (!categoryId || text(model, "category_id") === categoryId) && (!makeId || text(model, "oem_profile_id") === makeId)), [models, categoryId, makeId]);
  const grouped = useMemo(() => {
    const byMake = new Map<string, Map<string, MasterRecord[]>>();
    for (const model of visible) {
      const make = makeName(text(model, "oem_profile_id")); const type = typeOf(categoryName(text(model, "category_id")));
      if (!byMake.has(make)) byMake.set(make, new Map());
      const types = byMake.get(make)!; if (!types.has(type)) types.set(type, []); types.get(type)!.push(model);
    }
    return [...byMake.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([make, types]) => [make, [...types.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([type, list]) => [type, [...list].sort((a, b) => categoryName(text(a, "category_id")).localeCompare(categoryName(text(b, "category_id")), undefined, { numeric: true }) || text(a, "model_number").localeCompare(text(b, "model_number"), undefined, { numeric: true }))] as const)] as const);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, makes, parties, categories]);
  const categoryGroups = (list: MasterRecord[]) => [...new Set(list.map((item) => typeOf(text(item, "name"))))].sort((a, b) => a.localeCompare(b)).map((type) => [type, list.filter((item) => typeOf(text(item, "name")) === type).sort((a, b) => text(a, "name").localeCompare(text(b, "name"), undefined, { numeric: true }))] as const);
  const selectedCategory = categories.find((item) => item.id === categoryId);

  async function run(action: () => Promise<unknown>, done?: () => void) {
    try { await action(); done?.(); await load(); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Unable to save."); }
  }
  const submit = (handler: (data: FormData) => Promise<unknown>) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
    void run(() => handler(data), () => form.reset());
  };

  const addCategory = submit((d) => createMasterData(token!, "product-categories", { code: String(d.get("code")).toUpperCase(), name: d.get("name"), hsn_code_id: d.get("hsn") || null }));
  const addHsn = submit((d) => createMasterData(token!, "hsn-codes", { code: d.get("code"), description: d.get("description") }));
  const addMake = submit(async (d) => {
    const party = await createMasterData(token!, "parties", { code: String(d.get("code")).toUpperCase(), legal_name: d.get("name"), roles: ["OEM"] });
    await createMasterData(token!, "oem-profiles", { party_id: party.id });
  });
  const addModel = submit(async (d) => {
    const model = await createMasterData(token!, "product-models", { category_id: d.get("category"), oem_profile_id: d.get("make"), model_number: d.get("model"), name: d.get("name") || null });
    if (d.get("price")) await changeModelPrice(token!, model.id, { price: String(d.get("price")), effective_from: new Date().toISOString().slice(0, 10), reason: "Initial price" });
  });
  const savePrice = submit((d) => changeModelPrice(token!, pricing!, { price: String(d.get("price")), effective_from: String(d.get("effective_from")), reason: String(d.get("reason") ?? "") || undefined }).then(() => setPricing(null)));
  async function showHistory(modelId: string) { if (history?.id === modelId) { setHistory(null); return; } setHistory({ id: modelId, rows: await getModelPriceHistory(token!, modelId) }); }
  const saveModel = submit((d) => updateMasterData(token!, "product-models", editing!, { name: d.get("name") || null }).then(() => setEditing(null)));

  return <section className="module-page">
    <PageHero eyebrow="MASTER DATA" title="Product Catalogue" description="Make → Type → Category (one HSN each) → Models with price history. Challans and invoices take Make, Model and HSN from here." />
    <Link className="po-back" to="/master-data">← Master Data</Link>
    {error && <p role="alert">{error}</p>}
    <form className="sc-form" onSubmit={(event) => event.preventDefault()}>
      <fieldset className="sc-section"><legend>Upload catalogue</legend>
<div style={{ gridColumn: "1 / -1", display: "grid", gap: 12 }}>
        <p className="page-note">Fill the template (Make, Type, Category, Model, Description, HSN, Price) and upload it. You see a preview before anything is saved; re-uploading never duplicates.</p>
        <div className="import-actions">
          <button className="button-secondary" type="button" onClick={() => token && void downloadCatalogueTemplate(token)}>Download template</button>
          <label className="button-primary" style={{ cursor: "pointer" }}>Choose Excel / CSV file<input type="file" accept=".xlsx,.csv" hidden onChange={(e) => { void chooseFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
        </div>
        {uploadDone && <p className="settings-feedback" role="status">{uploadDone}</p>}
        {upload && <div>
          <p><strong>{upload.file.name}</strong>: {upload.result.counts.create} to add, {upload.result.counts.update} price changes, {upload.result.counts.exists} already present, {upload.result.counts.error} with errors.</p>
          <div style={{ overflowX: "auto", maxHeight: 360 }}><table className="catalogue-table"><thead><tr><th>Row</th><th>Make</th><th>Category</th><th>Model</th><th>Result</th></tr></thead><tbody>
            {upload.result.rows.map((row) => <tr key={row.row} style={row.action === "error" ? { color: "#b91c1c" } : undefined}><td>{row.row}</td><td>{row.make}</td><td>{row.category || "—"}</td><td>{row.model}</td><td className="wrap-cell">{row.action}{row.message ? ` — ${row.message}` : ""}</td></tr>)}
          </tbody></table></div>
          <div className="import-actions"><button className="button-primary" type="button" disabled={upload.result.counts.error > 0} onClick={() => void confirmUpload()}>Import {upload.result.counts.create + upload.result.counts.update} item(s)</button><button className="button-secondary" type="button" onClick={() => setUpload(null)}>Cancel</button></div>
          {upload.result.counts.error > 0 && <p className="settings-feedback error">Fix the rows marked as errors in your file and choose it again.</p>}
        </div>}
</div>
      </fieldset>
      <fieldset className="sc-section"><legend>Browse</legend>
        <label className="sc-field">Category<select aria-label="Category filter" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">All categories</option>{categoryGroups(categoryOptions).map(([type, list]) => <optgroup key={type} label={type}>{list.map((item) => <option key={item.id} value={item.id}>{variantOf(text(item, "name"))}</option>)}</optgroup>)}</select></label>
        <label className="sc-field">Make<select aria-label="Make filter" value={makeId} onChange={(e) => setMakeId(e.target.value)}><option value="">All makes</option>{makeOptions.map((item) => <option key={item.id} value={item.id}>{makeName(item.id)}</option>)}</select></label>
        <div className="sc-field">HSN code of the category<div className="sc-readonly">{selectedCategory ? (hsnOf(selectedCategory.id) || "Not set — choose one below") : "Select a category"}</div></div>
        {selectedCategory && <label className="sc-field">Set HSN for {text(selectedCategory, "name")}<select aria-label="Category HSN" value={text(selectedCategory, "hsn_code_id")} onChange={(e) => void run(() => updateMasterData(token!, "product-categories", selectedCategory.id, { hsn_code_id: e.target.value || null }))}><option value="">No HSN</option>{hsnCodes.filter((item) => item.is_active).map((item) => <option key={item.id} value={item.id}>{text(item, "code")} — {text(item, "description")}</option>)}</select></label>}
      </fieldset>
    </form>
    <section className="contract-register">
      <header><h2 className="register-title">Models <span>{visible.length}</span></h2></header>
      <div className="table-container"><table className="contract-table catalogue-table"><thead><tr><th></th><th>Category / variant</th><th>Model</th><th>Description</th><th>HSN</th><th>Price (₹)</th><th></th></tr></thead>
        <tbody>{grouped.map(([make, types]) => <Fragment key={make}><tr className="cat-make"><td colSpan={7}>{make}</td></tr>{types.map(([type, list]) => <Fragment key={type}><tr className="cat-type"><td colSpan={7}>{type}</td></tr>{list.map((model) => editing === model.id
          ? <tr key={model.id}><td></td><td>{variantOf(categoryName(text(model, "category_id")))}</td><td>{text(model, "model_number")}</td>
            <td colSpan={3}><form className="sc-inline" onSubmit={saveModel}><input name="name" aria-label="Description" defaultValue={text(model, "name")} /><button className="button-primary">Save</button><button type="button" className="button-secondary" onClick={() => setEditing(null)}>Cancel</button></form></td><td></td></tr>
          : <Fragment key={model.id}><tr style={model.is_active ? undefined : { opacity: 0.5 }}><td></td><td>{variantOf(categoryName(text(model, "category_id")))}</td><td><strong>{text(model, "model_number")}</strong></td><td className="wrap-cell">{text(model, "name") || "—"}</td><td>{hsnOf(text(model, "category_id")) || "—"}</td><td>{money(prices[model.id])}</td>
            <td><button type="button" className="button-secondary" onClick={() => setEditing(model.id)}>Edit</button> <button type="button" className="button-secondary" onClick={() => setPricing(model.id)}>Change price</button> <button type="button" className="button-secondary" onClick={() => void showHistory(model.id)}>{history?.id === model.id ? "Hide history" : "History"}</button> <button type="button" className="button-secondary" onClick={() => void run(() => setMasterDataActive(token!, "product-models", model.id, !model.is_active))}>{model.is_active ? "Deactivate" : "Activate"}</button></td></tr>
            {pricing === model.id && <tr><td colSpan={7}><form className="sc-inline" onSubmit={savePrice}><strong>New price for {text(model, "model_number")}:</strong><input name="price" aria-label="New price" type="number" step="0.01" min="0" required placeholder="Price ₹" /><input name="effective_from" aria-label="Effective from" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} /><input name="reason" aria-label="Reason" placeholder="Reason (optional)" maxLength={500} /><button className="button-primary">Save price</button><button type="button" className="button-secondary" onClick={() => setPricing(null)}>Cancel</button></form></td></tr>}
            {history?.id === model.id && <tr><td colSpan={7}><div className="sc-history"><strong>Price history</strong>{history.rows.length === 0 ? <span>No price set yet.</span> : <table><thead><tr><th>From</th><th>Price (₹)</th><th>Reason</th><th>Changed by</th></tr></thead><tbody>{history.rows.map((row) => <tr key={row.id}><td>{new Date(row.effective_from).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</td><td>{money(row.price)}</td><td>{row.reason ?? "—"}</td><td>{row.changed_by ?? "—"}</td></tr>)}</tbody></table>}</div></td></tr>}</Fragment>)}</Fragment>)}</Fragment>)}</tbody></table>
        {visible.length === 0 && <div className="register-empty-state"><strong>No models yet</strong><span>Add a category and a make, then add models below.</span></div>}</div>
    </section>
    <form className="sc-form" onSubmit={addModel}>
      <h2>Add model</h2>
      <fieldset className="sc-section"><legend>New model</legend>
        <label className="sc-field">Category<select name="category" required defaultValue=""><option value="" disabled>Select category</option>{categoryGroups(categories.filter((i) => i.is_active)).map(([type, list]) => <optgroup key={type} label={type}>{list.map((item) => <option key={item.id} value={item.id}>{variantOf(text(item, "name"))}</option>)}</optgroup>)}</select></label>
        <label className="sc-field">Make<select name="make" required defaultValue=""><option value="" disabled>Select make</option>{makes.filter((i) => i.is_active).map((item) => <option key={item.id} value={item.id}>{makeName(item.id)}</option>)}</select></label>
        <label className="sc-field">Model / part number<input name="model" required maxLength={100} /></label>
        <label className="sc-field sc-wide">Description<input name="name" maxLength={255} placeholder="e.g. 8-Port Gigabit Switch" /></label>
        <label className="sc-field">Initial price (₹)<input name="price" type="number" step="0.01" min="0" /></label>
      </fieldset>
      <div className="sc-actions"><button className="button-primary">Add model</button></div>
    </form>
    <div className="sc-triple">
      <form className="sc-form" onSubmit={addCategory}><h2>Add category</h2><fieldset className="sc-section" style={{ gridTemplateColumns: "1fr" }}><label className="sc-field">Code<input name="code" required maxLength={30} /></label><label className="sc-field">Name<input name="name" required maxLength={255} /></label><label className="sc-field">HSN<select name="hsn" defaultValue=""><option value="">No HSN yet</option>{hsnCodes.filter((i) => i.is_active).map((item) => <option key={item.id} value={item.id}>{text(item, "code")}</option>)}</select></label></fieldset><div className="sc-actions"><button className="button-primary">Add category</button></div></form>
      <form className="sc-form" onSubmit={addMake}><h2>Add make (OEM)</h2><fieldset className="sc-section" style={{ gridTemplateColumns: "1fr" }}><label className="sc-field">Code<input name="code" required maxLength={50} /></label><label className="sc-field">Make name<input name="name" required maxLength={255} placeholder="e.g. TP-Link" /></label></fieldset><div className="sc-actions"><button className="button-primary">Add make</button></div></form>
      <form className="sc-form" onSubmit={addHsn}><h2>Add HSN code</h2><fieldset className="sc-section" style={{ gridTemplateColumns: "1fr" }}><label className="sc-field">HSN code<input name="code" required maxLength={20} /></label><label className="sc-field">Description<input name="description" required maxLength={500} /></label></fieldset><div className="sc-actions"><button className="button-primary">Add HSN</button></div></form>
    </div>
    <section className="contract-register">
      <header><h2 className="register-title">HSN codes <span>{hsnCodes.length}</span></h2></header>
      <div className="table-container"><table className="contract-table"><thead><tr><th>HSN code</th><th>Description</th><th>Used by categories</th><th></th></tr></thead>
        <tbody>{hsnCodes.map((hsn) => <tr key={hsn.id} style={hsn.is_active ? undefined : { opacity: 0.5 }}><td><strong>{text(hsn, "code")}</strong></td><td className="wrap-cell">{text(hsn, "description")}</td><td>{categories.filter((c) => text(c, "hsn_code_id") === hsn.id).length}</td><td><button type="button" className="button-secondary" onClick={() => void run(() => setMasterDataActive(token!, "hsn-codes", hsn.id, !hsn.is_active))}>{hsn.is_active ? "Deactivate" : "Activate"}</button></td></tr>)}</tbody></table>
        {hsnCodes.length === 0 && <div className="register-empty-state"><strong>No HSN codes yet</strong><span>Add one above.</span></div>}</div>
    </section>
  </section>;
}
