import {apiBaseUrl,apiRequest} from "./client";
import {notifyError} from "./notify";
export type ProjectProgress={project_id:string;loa_number:string|null;po_progress:number|null;received:number|null;dispatch:number|null;billing:number|null};
export type MonthlyPoint={month:string;billed:string|number;collected:string|number};
export type Dashboard={operational:Record<string,string|number>;financial?:Record<string,string|number>;project_progress?:ProjectProgress[];monthly_series?:MonthlyPoint[]};
export const getDashboard=(token:string)=>apiRequest<Dashboard>("/dashboard",{token});
export const getReport=(token:string,name:string,query="")=>apiRequest<Record<string,unknown>[]>(`/reports/${name}${query?`?${query}`:""}`,{token});
export async function exportReport(token:string,name:string,query=""){
  let response:Response;
  try{response=await fetch(`${apiBaseUrl}/reports/${name}/export.xlsx${query?`?${query}`:""}`,{headers:{Authorization:`Bearer ${token}`}});}
  catch{notifyError("Cannot reach the server. Check your connection and try again.");return;}
  const type=response.headers.get("Content-Type")??"";
  if(!response.ok||!type.includes("spreadsheet")){notifyError("The Excel export could not be created.");return;}
  const url=URL.createObjectURL(await response.blob());const anchor=document.createElement("a");anchor.href=url;anchor.download=`wcdms-${name}.xlsx`;anchor.click();URL.revokeObjectURL(url);
}
