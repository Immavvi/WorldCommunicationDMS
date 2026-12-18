import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { myAttention,type Alert } from "../api/attention";
import { listLoas,listProjects,type Loa,type Project } from "../api/contracts";
import { listQuotations } from "../api/quotations";
import { getDashboard,type Dashboard } from "../api/reporting";
import { useAuth } from "../auth/AuthContext";
import { Icon } from "../components/Icon";

const indian=(value:string|number)=>`₹${Number(value).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const relative=(value:string)=>{const hours=Math.max(0,Math.floor((Date.now()-new Date(value).getTime())/3600000));return hours<1?"Just now":hours<24?`${hours}h ago`:`${Math.floor(hours/24)}d ago`};
const percent=(value:number|null|undefined)=>value==null?"—":`${value}%`;
const monthLabel=(value:string)=>new Date(`${value}-01T00:00:00`).toLocaleDateString("en-IN",{month:"short"});
const metricConfig=[
  ["active_projects","Active Projects","projects","/projects","View all projects"],
  ["active_purchase_orders","Open POs","cart","/purchase-orders","View all POs"],
  ["dispatched_quantity","Dispatched Quantity","document","/dispatch","View all challans"],
  ["urgent_alerts","Urgent Alerts","alert","/alerts","View all alerts"],
] as const;

export function DashboardPage(){const {token,user}=useAuth();const [data,setData]=useState<Dashboard|null>(null);const [alerts,setAlerts]=useState<Alert[]>([]);const [projects,setProjects]=useState<Project[]>([]);const [loas,setLoas]=useState<Loa[]>([]);const [issuedQuotations,setIssuedQuotations]=useState(0);
  useEffect(()=>{if(!token)return;void Promise.all([getDashboard(token),myAttention(token),listProjects(token),listLoas(token)]).then(([d,a,p,l])=>{setData(d);setAlerts(a);setProjects(p);setLoas(l)});listQuotations(token).then((q)=>setIssuedQuotations(q.filter((x)=>["ISSUED","ACCEPTED","REJECTED","EXPIRED"].includes(x.status)&&x.is_latest).length)).catch(()=>setIssuedQuotations(0));},[token]);
  const now=new Date();const hour=now.getHours();const greeting=hour<12?"Good Morning":hour<17?"Good Afternoon":"Good Evening";const name=user?.display_name?.trim()||user?.email.split("@")[0]||"";
  if(!data)return <div className="dashboard-loading">Loading dashboard…</div>;
  const progress=new Map((data.project_progress??[]).map(x=>[x.project_id,x]));const series=data.monthly_series;const maxSeries=Math.max(1,...(series??[]).flatMap(x=>[Number(x.billed),Number(x.collected)]));const operational=data.operational;const financial=data.financial;return <section className="dashboard"><h1 className="sr-only">Dashboard</h1>
    <header className="dashboard-greeting"><div><h2>{greeting}, {name}</h2><p>Here's what's happening with your business today.</p></div><div className="date-card"><span>▣ {now.toLocaleDateString("en-IN",{day:"2-digit",month:"long",year:"numeric",weekday:"long"})}</span><span>◷ {now.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})}</span></div></header>
    <div className="metric-grid">{metricConfig.map(([key,label,icon,to,action])=><Link className="metric-card" to={to} key={key}><span className="metric-icon"><Icon name={icon}/></span><span className="metric-body"><span>{label}</span><strong>{String(operational[key]??0)}</strong><small>{action}<Icon name="arrow"/></small></span></Link>)}<Link className="metric-card" to="/quotation-register?view=issued"><span className="metric-icon"><Icon name="quote"/></span><span className="metric-body"><span>Issued Quotations</span><strong>{issuedQuotations}</strong><small>View issued quotations<Icon name="arrow"/></small></span></Link></div>
    <div className="dashboard-middle"><section className="panel attention-panel"><h3>MY ATTENTION</h3>{alerts.length===0?<p className="empty-message">No active items require your attention.</p>:alerts.slice(0,4).map(a=><Link to="/alerts" key={a.id} className="attention-row"><i className={`severity ${a.severity.toLowerCase()}`}/><span>{a.title}</span><time>{relative(a.triggered_at)}</time></Link>)}<Link className="panel-action" to="/alerts">View All Alerts <Icon name="arrow"/></Link></section>
      <section className="panel project-panel"><div className="panel-title"><h3>PROJECT OVERVIEW</h3><Link to="/projects">View All Projects <Icon name="arrow"/></Link></div><div className="table-scroll"><table><thead><tr><th>Project Name</th><th>Scope</th><th>LOA No.</th><th>PO Progress</th><th>Received</th><th>Dispatch</th><th>Billing</th></tr></thead><tbody>{projects.length===0?<tr><td colSpan={7} className="empty-cell">No active projects yet.</td></tr>:projects.slice(0,4).map(p=><tr key={p.id}><td>{p.name}</td><td>{p.business_scope.replace("_"," ")}</td><td>{loas.find(l=>l.project_id===p.id)?.loa_number??"—"}</td>{(["po_progress","received","dispatch","billing"] as const).map(k=><td key={k}>{percent(progress.get(p.id)?.[k])}</td>)}</tr>)}</tbody></table></div></section></div>
    <div className="dashboard-bottom">{financial&&<section className="panel financial-panel"><h2 className="sr-only">Finance &amp; Collections</h2><h3>FINANCIAL OVERVIEW <small>(All time)</small></h3><div>{[["invoice_value","Tax Invoiced"],["received","Amount Received"],["outstanding","Outstanding"],["overdue_outstanding","Overdue"]].map(([key,label])=><Link to={key==="received"?"/payments":key==="invoice_value"?"/tax-invoices":"/receivables"} key={key}><span className="finance-icon">₹</span><small>{label}</small><strong>{indian(financial[key]??0)}</strong></Link>)}</div></section>}
      {series&&<section className="panel billing-panel"><h3>MONTHLY BILLING VS COLLECTION</h3>{series.every(x=>Number(x.billed)===0&&Number(x.collected)===0)?<div className="chart-empty"><span className="bar-symbol"/><p>No invoices or receipts in the last 6 months.</p></div>:<div className="month-chart" role="img" aria-label="Monthly billing versus collection">{series.map(x=><div key={x.month} className="month-col"><div className="month-bars"><i className="billed" style={{height:`${Number(x.billed)/maxSeries*100}%`}} title={`Billed ${indian(x.billed)}`}/><i className="collected" style={{height:`${Number(x.collected)/maxSeries*100}%`}} title={`Collected ${indian(x.collected)}`}/></div><small>{monthLabel(x.month)}</small></div>)}<p className="month-legend"><i className="billed"/>Billed <i className="collected"/>Collected</p></div>}</section>}
    </div>
  </section>}
