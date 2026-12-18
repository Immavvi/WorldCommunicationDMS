import { FormEvent, useCallback, useEffect, useState } from "react";
import { listLoas, listProjects, type Loa, type Project } from "../api/contracts";
import { ApiError } from "../api/client";
import { listMasterData, type MasterRecord } from "../api/masterData";
import { createRequirement, listRequirements, type Requirement } from "../api/procurement";
import { useAuth } from "../auth/AuthContext";
import { PageHero } from "../components/PageHero";
import { RegisterRow } from "../components/RegisterRow";
import { FormField, FormSection } from "../components/FormField";
import { todayLocal } from "../utils/today";

const label=(r:MasterRecord)=>String(r.data.legal_name??r.data.name??r.data.label??r.id);
export function ProcurementPage(){
 const {token}=useAuth();const [requirements,setRequirements]=useState<Requirement[]>([]);const [projects,setProjects]=useState<Project[]>([]);const [loas,setLoas]=useState<Loa[]>([]);const [units,setUnits]=useState<MasterRecord[]>([]);const [error,setError]=useState<string|null>(null);
 const load=useCallback(async()=>{if(!token)return;try{const [r,pr,l,u]=await Promise.all([listRequirements(token),listProjects(token),listLoas(token),listMasterData(token,"units")]);setRequirements(r);setProjects(pr);setLoas(l);setUnits(u.items);}catch(e){setError(e instanceof ApiError?e.message:"Unable to load procurement.");}},[token]);useEffect(()=>{void load();},[load]);
 async function addRequirement(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!token)return;const f=e.currentTarget,d=new FormData(f);try{await createRequirement(token,{project_id:d.get("project_id"),loa_id:d.get("loa_id")||undefined,requirement_date:d.get("date"),lines:[{description:d.get("description"),unit_id:d.get("unit_id"),required_quantity:d.get("quantity")}]});f.reset();await load();}catch(c){setError(c instanceof ApiError?c.message:"Unable to create requirement.");}}
 return <section className="module-page space-y-8"><PageHero eyebrow="SUPPLY CHAIN" title={"Procurement Requirements"} />{error&&<p role="alert">{error}</p>}
 <form onSubmit={addRequirement} className="po-form"><header className="po-form-head"><h2>New Procurement Requirement</h2><p>Record what needs to be bought.</p></header><FormSection title="Requirement details"><FormField label="Project *"><select name="project_id" aria-label="Requirement project" required>{projects.map(x=><option value={x.id} key={x.id}>{x.code} — {x.name}</option>)}</select></FormField><FormField label="LOA"><select name="loa_id" aria-label="Requirement LOA"><option value="">— No LOA —</option>{loas.map(x=><option value={x.id} key={x.id}>{x.loa_number}</option>)}</select></FormField><FormField label="Requirement date *"><input name="date" type="date" required defaultValue={todayLocal()}/></FormField><FormField label="Description *" wide><input name="description" required/></FormField><FormField label="UOM *"><select name="unit_id" aria-label="Requirement unit" required>{units.map(x=><option value={x.id} key={x.id}>{label(x)}</option>)}</select></FormField><FormField label="Quantity *"><input name="quantity" type="number" step="0.0001" min="0" required/></FormField></FormSection><footer className="po-form-actions"><button className="button-primary">Create requirement</button></footer></form>
 <section className="module-register"><h2>Requirements</h2>{requirements.map(x=><RegisterRow key={x.id} to={`/procurement-requirements/${x.id}`} title={x.requirement_number} status={x.status} />)}</section>
</section>;
}
