import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { myAttention,type Alert } from "../api/attention";
import { listLoas,listProjects,type Loa,type Project } from "../api/contracts";
import { listQuotations } from "../api/quotations";
import { getDashboard,type Dashboard } from "../api/reporting";
import { useAuth } from "../auth/AuthContext";
import { BillingChart } from "../components/BillingChart";
import { Icon } from "../components/Icon";

const indian=(value:string|number)=>`₹${Number(value).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const relative=(value:string)=>{const hours=Math.max(0,Math.floor((Date.now()-new Date(value).getTime())/3600000));return hours<1?"Just now":hours<24?`${hours}h ago`:`${Math.floor(hours/24)}d ago`};
const metricConfig=[
  ["active_projects","Active Projects","projects","/projects","View all projects"],
  ["active_purchase_orders","Open POs","cart","/purchase-orders","View all POs"],
  ["dispatched_quantity","Dispatched Quantity","document","/dispatch","View all challans"],
  ["urgent_alerts","Urgent Alerts","alert","/alerts","View all alerts"],
] as const;

export function DashboardPage(){const {token,user}=useAuth();const [data,setData]=useState<Dashboard|null>(null);const [updated,setUpdated]=useState("");const [alerts,setAlerts]=useState<Alert[]>([]);const [projects,setProjects]=useState<Project[]>([]);const [loas,setLoas]=useState<Loa[]>([]);const [issuedQuotations,setIssuedQuotations]=useState(0);
  useEffect(()=>{if(!token)return;void Promise.all([getDashboard(token),myAttention(token),listProjects(token),listLoas(token)]).then(([d,a,p,l])=>{setData(d);setAlerts(a);setProjects(p);setLoas(l)});listQuotations(token).then((q)=>setIssuedQuotations(q.filter((x)=>["ISSUED","ACCEPTED","REJECTED","EXPIRED"].includes(x.status)&&x.is_latest).length)).catch(()=>setIssuedQuotations(0));},[token]);
  useEffect(()=>{if(!token)return;const refresh=()=>{if(document.visibilityState!=="visible")return;getDashboard(token).then((d)=>{setData(d);setUpdated(new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}))}).catch(()=>undefined)};const timer=window.setInterval(refresh,30000);document.addEventListener("visibilitychange",refresh);return()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange",refresh)}},[token]);
  const now=new Date();const hour=now.getHours();const greeting=hour<12?"Good Morning":hour<17?"Good Afternoon":"Good Evening";const name=user?.display_name?.trim()||user?.email.split("@")[0]||"";
  if(!data)return <div className="dashboard-loading">Loading dashboard…</div>;
  const series=data.monthly_series;const operational=data.operational;const financial=data.financial;return <section className="dashboard"><h1 className="sr-only">Dashboard</h1>
    <header className="dashboard-greeting"><div><h2>{greeting}, {name}</h2><p>Here's what's happening with your business today.</p></div><div className="date-card"><span>▣ {now.toLocaleDateString("en-IN",{day:"2-digit",month:"long",year:"numeric",weekday:"long"})}</span><span>◷ {now.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})}</span></div></header>
    <div className="metric-grid">{metricConfig.map(([key,label,icon,to,action])=><Link className="metric-card" to={to} key={key}><span className="metric-icon"><Icon name={icon}/></span><span className="metric-body"><span>{label}</span><strong>{String(operational[key]??0)}</strong><small>{action}<Icon name="arrow"/></small></span></Link>)}<Link className="metric-card" to="/quotation-register?view=issued"><span className="metric-icon"><Icon name="quote"/></span><span className="metric-body"><span>Issued Quotations</span><strong>{issuedQuotations}</strong><small>View issued quotations<Icon name="arrow"/></small></span></Link></div>
    <div className="dashboard-middle"><section className="panel attention-panel"><h3>MY ATTENTION</h3>{alerts.length===0?<p className="empty-message">No active items require your attention.</p>:alerts.slice(0,4).map(a=><Link to="/alerts" key={a.id} className="attention-row"><i className={`severity ${a.severity.toLowerCase()}`}/><span>{a.title}</span><time>{relative(a.triggered_at)}</time></Link>)}<Link className="panel-action" to="/alerts">View All Alerts <Icon name="arrow"/></Link></section>
      <section className="panel project-panel"><div className="panel-title"><h3>PROJECT OVERVIEW</h3><Link to="/projects">View All Projects <Icon name="arrow"/></Link></div><div className="table-scroll"><table><thead><tr><th>Project Name</th><th>Scope</th><th>LOA No.</th></tr></thead><tbody>{projects.length===0?<tr><td colSpan={3} className="empty-cell">No active projects yet.</td></tr>:projects.slice(0,4).map(p=><tr key={p.id}><td>{p.name}</td><td>{p.business_scope.replace("_"," ")}</td><td>{loas.find(l=>l.project_id===p.id)?.loa_number??"—"}</td></tr>)}</tbody></table></div></section></div>
    <div className="dashboard-bottom">{financial&&(()=>{const n=(k:string)=>Number(financial[k]??0);const pct=(part:number,whole:number)=>whole>0?Math.min(100,Math.round(part/whole*100)):0;const tile=(key:string,label:string,to:string,tone:string)=><Link className={`fin-tile ${tone}`} to={to} key={key}><small>{label}</small><strong>{indian(financial[key]??0)}</strong></Link>;return <section className="panel fin-panel"><h2 className="sr-only">Finance &amp; Collections</h2><div className="fin-head"><h3>FINANCIAL OVERVIEW</h3><small>All time</small></div>
        <div className="fin-group"><div className="fin-title"><span>Money in</span><em>{pct(n("received"),n("invoice_value"))}% collected</em></div><div className="fin-bar"><i style={{width:`${pct(n("received"),n("invoice_value"))}%`}}/></div><div className="fin-tiles">{tile("invoice_value","Tax invoiced","/tax-invoice-register","")}{tile("received","Received","/tax-invoice-register","good")}{tile("outstanding","Outstanding","/tax-invoice-register","warn")}{tile("overdue_outstanding","Overdue","/tax-invoice-register","bad")}</div></div>
        <div className="fin-group"><div className="fin-title"><span>Money out</span><em>{pct(n("paid_to_vendors"),n("purchase_cost"))}% paid to vendors</em></div><div className="fin-bar out"><i style={{width:`${pct(n("paid_to_vendors"),n("purchase_cost"))}%`}}/></div><div className="fin-tiles three">{tile("purchase_cost","Purchase cost (incl. GST)","/project-costs","")}{tile("paid_to_vendors","Paid to vendors","/project-costs","good")}{tile("payable_to_vendors","Payable to vendors","/project-costs","warn")}</div></div>
      </section>;})()}
      {series&&<section className="panel billing-panel"><div className="billing-head"><h3>MONTHLY BILLING VS COLLECTION</h3><span className="live-pill" title="Refreshes by itself every 30 seconds"><i/>Live{updated?` · ${updated}`:""}</span><span className="bc-legend"><i className="billed"/>Billed<i className="collected"/>Collected</span></div>{series.every(x=>Number(x.billed)===0&&Number(x.collected)===0)?<div className="chart-empty"><span className="bar-symbol"/><p>No invoices or receipts in the last 6 months.</p></div>:<BillingChart series={series}/>}</section>}
    </div>
  </section>}
