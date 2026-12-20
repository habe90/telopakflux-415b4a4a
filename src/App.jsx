import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  LayoutDashboard, Users, BriefcaseBusiness, CalendarDays, FileText, ReceiptText,
  Package, Wrench, BarChart3, Settings, Search, Bell, Plus, ChevronDown,
  ArrowUpRight, ArrowDownRight, MoreHorizontal, MapPin, Clock3, CheckCircle2,
  AlertCircle, TrendingUp, WalletCards, Menu, X, Phone, Mail, SlidersHorizontal,
  ArrowRight, Zap, Droplets, Wind, Hammer, UserRound, Check, Circle, ChevronRight, ChevronLeft,
  LogOut, UserCog, ShieldCheck, Ban, Trash2, Send, RotateCcw, Info, Bot, Save, Edit3, Eye, Download,
  Laptop, Smartphone, Globe, AlertTriangle, Building2, Archive, Activity, Database, Server, CreditCard, ScrollText, Play
} from 'lucide-react';
import { Login, Register, ForgotPassword, AcceptInvite, PasswordStrength } from './Auth';
import { ClientsModule, JobsModule, ScheduleModule, OffersModule, InvoicesModule, StockModule, MaintenanceModule, ReportsModule, SettingsModule, exportToPDF, JobForm, ModalShell, Field, InfoGrid } from './Modules';
import AIAssistant from './AIAssistant';
import { OwnerOverview, OwnerCompanies, OwnerUsers, OwnerAudit, OwnerSettings } from './PlatformOwner';
import { AddressSearchFields } from './LocationFields';
import { DataProvider, useData } from './store';
import { parseAppLocation, navigateApp, pageUrl, replaceQuery, requestedInternalUrl } from './router';
import {buildDemoDashboard} from './dashboardDemo';

const navItems = [
  ['Početna', LayoutDashboard], ['Klijenti', Users], ['Poslovi', BriefcaseBusiness],
  ['Raspored', CalendarDays], ['Ponude', FileText], ['Računi', ReceiptText],
  ['Materijal', Package], ['Održavanje', Wrench], ['AI pomoćnik', Bot], ['Izvještaji', BarChart3]
];
const hiddenPagesByRole={
 'Kancelarija':['AI pomoćnik','Izvještaji'],
 'Radnik na terenu':['Klijenti','Ponude','Računi','Materijal','Održavanje','Korisnici','AI pomoćnik','Izvještaji']
};
function hiddenPagesForRole(role){return hiddenPagesByRole[role]||[]}
function navItemsForRole(role){const hidden=hiddenPagesForRole(role);return hidden.length?navItems.filter(([name])=>!hidden.includes(name)):navItems}
const ownerNavItems=[
 ['Owner pregled',LayoutDashboard],['Firme',Building2],['Svi korisnici',Users],
 ['Pretplate',CreditCard],['Sistem',Server],['Audit zapis',ScrollText],['Postavke aplikacije',Settings]
];

const jobs = [
  {time:'08:00', client:'Porodić d.o.o.', task:'Servis bojlera', worker:'Marko Ilić', place:'Sarajevo', status:'U toku', tone:'blue', icon:Droplets},
  {time:'10:30', client:'Novak Stan', task:'Popravka instalacije', worker:'Ivan Kovač', place:'Ilidža', status:'Zakazano', tone:'amber', icon:Zap},
  {time:'13:00', client:'Kovač d.o.o.', task:'Montaža klime', worker:'Petar Jurić', place:'Vogošća', status:'Zakazano', tone:'purple', icon:Wind},
  {time:'15:30', client:'Marić Stan', task:'Curenje vode', worker:'Marko Ilić', place:'Centar', status:'Hitno', tone:'red', icon:Wrench}
];

const clients = [
 {name:'Novak Stan', contact:'novak@email.com', city:'Sarajevo', jobs:8, value:'2.450 €', status:'Aktivan', initials:'NS', color:'#dbeafe'},
 {name:'Porodić d.o.o.', contact:'+387 61 123 456', city:'Banja Luka', jobs:14, value:'7.820 €', status:'Aktivan', initials:'PD', color:'#dcfce7'},
 {name:'Kovač d.o.o.', contact:'info@kovac.ba', city:'Mostar', jobs:5, value:'3.180 €', status:'Novi upit', initials:'KD', color:'#fef3c7'},
 {name:'Ivanović', contact:'+387 62 987 654', city:'Tuzla', jobs:11, value:'4.600 €', status:'Aktivan', initials:'IV', color:'#ede9fe'},
 {name:'Marić Stan', contact:'maric@email.com', city:'Zenica', jobs:3, value:'960 €', status:'Potencijalni', initials:'MS', color:'#fee2e2'}
];

function Logo({brand}){return <div className="logo brand-sidebar-logo">{brand?.logo_data?<img src={brand.logo_data} alt={brand.app_name||'Logo'}/>:<img src={import.meta.env.BASE_URL + 'telopak-flux-logo.svg'} alt="TeloPak Flux"/>}</div>}

class ErrorBoundary extends React.Component{
 constructor(p){super(p);this.state={error:null}}
 static getDerivedStateFromError(error){return {error}}
 componentDidCatch(error,info){console.error('UI greška:',error,info)}
 render(){
  if(this.state.error) return <div className="crash-screen"><AlertTriangle/><h2>Nešto je pošlo po zlu</h2><p>Došlo je do neočekivane greške u ovom dijelu aplikacije. Detalji ispod mogu pomoći pri rješavanju problema.</p><pre>{String(this.state.error?.message||this.state.error)}</pre><button className="primary" onClick={()=>this.setState({error:null})}>Pokušaj ponovo</button></div>;
  return this.props.children;
 }
}
function Badge({children,tone}){return <span className={`badge ${tone||children.toLowerCase().replace(' ','-')}`}>{children}</span>}
function Stat({title,value,meta,up,icon:Icon,tone,onClick}){return <article className={`stat-card ${onClick?'clickable':''}`} onClick={onClick}><div className={`stat-icon ${tone}`}><Icon size={20}/></div><div className="stat-copy"><span>{title}</span><strong>{value}</strong><small className={up===false?'down':up===true?'up':'neutral'}>{up===false?<ArrowDownRight/>:up===true?<ArrowUpRight/>:null}{meta}</small></div></article>}

const DASH_MONTHS=['januar','februar','mart','april','maj','juni','juli','august','septembar','oktobar','novembar','decembar'];
const DASH_DAYS=['nedjelja','ponedjeljak','utorak','srijeda','četvrtak','petak','subota'];
const chartDatasets={
 '7 dana':{total:'5.840 €',trend:'+18,2%',labels:['Pon','Uto','Sri','Čet','Pet','Sub','Ned'],values:[42,58,47,76,67,91,72]},
 '30 dana':{total:'18.420 €',trend:'+12,5%',labels:['S1','S2','S3','S4'],values:[54,68,61,88]}
};

function RowMenu({items}){
 const [open,setOpen]=useState(false); const ref=useRef(null); useClickOutside(ref,()=>setOpen(false));
 return <div className="row-menu-wrap" ref={ref} onClick={e=>e.stopPropagation()}>
  <button className="icon-btn" onClick={()=>setOpen(o=>!o)}><MoreHorizontal/></button>
  {open&&<div className="row-menu-pop">{items.map(it=><button key={it.label} className={it.danger?'danger':''} onClick={()=>{it.onClick();setOpen(false)}}>{it.icon&&<it.icon/>}{it.label}</button>)}</div>}
 </div>;
}

function LegacyDashboard({openNew,go,notify,profile}){
 const {invoices:liveInvoices,downloadInvoicePDF,sendEmail}=useData();
 const invoicesToShow=useMemo(()=>[...liveInvoices].slice(-6).reverse(),[liveInvoices]);
 const handleDownloadPDF=async inv=>{
  try{ await downloadInvoicePDF(inv.id); notify(`PDF za račun ${inv.no} je preuzet.`); }
  catch(e){ exportToPDF(`Račun ${inv.no}`,`Klijent: ${inv.client}`,['Podatak','Vrijednost'],[['Klijent',inv.client],['Datum',inv.issued],['Iznos',inv.amount],['Status',inv.status]]); notify(`PDF za račun ${inv.no} je generisan lokalno (backend nedostupan).`); }
 };
 const handleSendReminder=async inv=>{
  try{
   const r=await sendEmail({to:'klijent@example.com',subject:`Podsjetnik za račun ${inv.no}`,message:`Poštovani, ovo je podsjetnik da je račun ${inv.no} u iznosu od ${inv.amount} na čekanju plaćanja.`});
   notify(r.simulated?`Podsjetnik za ${inv.no} je zabilježen (SMTP nije podešen u OctaCloud postavkama).`:`Podsjetnik za ${inv.no} je uspješno poslan emailom.`);
  }catch(e){ notify(`Podsjetnik za račun ${inv.no} je zabilježen lokalno (backend nedostupan).`); }
 };
 const now=new Date();
 const firstName=(profile?.name||'Marko').split(' ')[0];
 const greeting=now.getHours()<12?'Dobro jutro':now.getHours()<18?'Dobar dan':'Dobro veče';
 const dateLabel=`${DASH_DAYS[now.getDay()].toUpperCase()}, ${now.getDate()}. ${DASH_MONTHS[now.getMonth()].toUpperCase()}`;
 const [chartPeriod,setChartPeriod]=useState('7 dana');
 const chart=chartDatasets[chartPeriod];
 const attention=[
  {title:'Ponuda ističe danas',sub:'Kovač d.o.o. · P-028',tone:'amber',icon:Clock3,page:'Ponude'},
  {title:'Račun kasni 7 dana',sub:'Marić Stan · R-043',tone:'red',icon:AlertCircle,page:'Računi'},
  {title:'Servis za 5 dana',sub:'Novak Stan · Klima uređaj',tone:'green',icon:Wrench,page:'Održavanje'}
 ];
 return <>
  <div className="page-head"><div><p className="eyebrow">{dateLabel}</p><h1>{greeting}, {firstName} 👋</h1><p>Ovo je pregled vašeg poslovanja za danas.</p></div><button className="primary" onClick={openNew}><Plus/> Novi posao</button></div>
  <section className="stats-grid">
   <Stat title="Prihod ovog mjeseca" value="18.420 €" meta="12,5% od prošlog mj." icon={WalletCards} tone="blue" onClick={()=>go('Izvještaji')}/>
   <Stat title="Aktivni poslovi" value="24" meta="4 nova ove sedmice" icon={BriefcaseBusiness} tone="green" onClick={()=>go('Poslovi')}/>
   <Stat title="Otvorene ponude" value="8" meta="2 čekaju odgovor" icon={FileText} tone="orange" onClick={()=>go('Ponude')}/>
   <Stat title="Nenaplaćeno" value="2.150 €" meta="8,2% od prošlog mj." up={false} icon={AlertCircle} tone="red" onClick={()=>go('Računi')}/>
  </section>
  <section className="dashboard-grid">
   <article className="card schedule-card"><CardHead title="Današnji raspored" sub="4 intervencije" action="Otvori raspored" onAction={()=>go('Raspored')}/>
    <div className="timeline">{jobs.map((j,i)=><div className="timeline-row" key={j.client}><div className="time">{j.time}</div><div className={`line-dot ${j.tone}`}></div><div className="job-info"><div><strong>{j.client}</strong><span>{j.task}</span></div><div className="job-meta"><span><UserRound/> {j.worker}</span><span><MapPin/> {j.place}</span></div></div><Badge tone={j.tone}>{j.status}</Badge><RowMenu items={[{label:'Detalji posla',icon:Eye,onClick:()=>go('Poslovi')},{label:'Otvori u rasporedu',icon:CalendarDays,onClick:()=>go('Raspored')},{label:'Kontaktiraj klijenta',icon:Phone,onClick:()=>notify(`Poziv klijentu ${j.client} je zabilježen.`)}]}/></div>)}</div>
   </article>
   <article className="card activity-card"><CardHead title="Aktivnost poslova" sub={`Posljednjih ${chartPeriod}`}>
     <div className="segmented sm"><button className={chartPeriod==='7 dana'?'active':''} onClick={()=>setChartPeriod('7 dana')}>7 dana</button><button className={chartPeriod==='30 dana'?'active':''} onClick={()=>setChartPeriod('30 dana')}>30 dana</button></div>
    </CardHead>
    <div className="chart"><div className="chart-labels"><span>12k</span><span>8k</span><span>4k</span><span>0</span></div><div className="bars">{chart.values.map((h,i)=><div className="bar-col" key={i}><div className="bar" style={{height:`${h}%`}}></div><span>{chart.labels[i]}</span></div>)}</div></div>
    <div className="chart-total"><div><span>UKUPAN PRIHOD</span><strong>{chart.total}</strong></div><div className="trend"><TrendingUp/> {chart.trend}</div></div>
   </article>
   <article className="card tasks-card"><CardHead title="Zahtijeva pažnju" sub="5 stavki"/>
    {attention.map((t,i)=><div className="attention clickable" key={t.title} onClick={()=>go(t.page)}><div className={`attention-icon ${t.tone}`}><t.icon/></div><div><strong>{t.title}</strong><span>{t.sub}</span></div><ChevronRight/></div>)}
    <button className="text-button" onClick={()=>go('AI pomoćnik')}>Prikaži sve obaveze <ArrowRight/></button>
   </article>
  </section>
  <section className="card invoices"><CardHead title="Posljednji računi" sub="Pregled nedavno izdatih računa" action="Svi računi" onAction={()=>go('Računi')}/>
   <div className="table-wrap"><table><thead><tr><th>Broj</th><th>Klijent</th><th>Datum</th><th>Iznos</th><th>Status</th><th></th></tr></thead><tbody>{invoicesToShow.map(r=><tr key={r.id} className="clickable-row" onClick={()=>go('Računi')}><td className="mono">{r.no}</td><td><strong>{r.client}</strong></td><td>{r.issued}</td><td><strong>{r.amount}</strong></td><td><Badge>{r.status}</Badge></td><td><RowMenu items={[{label:'Pregledaj račun',icon:Eye,onClick:()=>go('Računi')},{label:'Preuzmi PDF',icon:Download,onClick:()=>handleDownloadPDF(r)},{label:'Pošalji podsjetnik',icon:Send,onClick:()=>handleSendReminder(r)}]}/></td></tr>)}</tbody></table></div>
  </section>
 </>
}

const DASHBOARD_DEMO_MODE=false;
function demoDashboard(days=7){const today=new Date(),date=i=>{const d=new Date(today);d.setDate(d.getDate()+i);return d.toLocaleDateString('bs-BA')},iso=i=>{const d=new Date(today);d.setDate(d.getDate()-i);return d.toISOString().slice(0,10)},chart=Array.from({length:days},(_,idx)=>{const ago=days-1-idx;return{date:iso(ago),amount:[320,780,450,1250,610,940,1180,520,760,390][idx%10]}});return{demo:true,cards:{month_paid:18420,previous_month_paid:16350,active_jobs:24,waiting_offers:5,open_offers:8,outstanding:2150,overdue_amount:780},chart,chart_total:chart.reduce((s,x)=>s+x.amount,0),today_jobs:[{id:'demo-j1',time:'08:00',client:'Hôtel Lumière Paris',service:'Redovni servis ventilacije',worker:'Amir Hadžić',city:'Paris 8e',status:'U toku'},{id:'demo-j2',time:'10:30',client:'Boulangerie Martin',service:'Popravka rashladne vitrine',worker:'Lejla Kovačević',city:'Boulogne-Billancourt',status:'Hitno'},{id:'demo-j3',time:'13:00',client:'Cabinet Dentaire Blanc',service:'Montaža klima uređaja',worker:'Haris Delić',city:'Saint-Denis',status:'Zakazano'},{id:'demo-j4',time:'16:15',client:'Restaurant Le Jardin',service:'Pregled elektroinstalacija',worker:'Adnan Jusić',city:'Versailles',status:'Zakazano'}],alerts:[{type:'invoice',id:'demo-i1',title:'Račun R-2025-041 kasni',sub:'Hôtel Lumière Paris · 780,00 €',page:'Računi'},{type:'offer',id:'demo-o1',title:'Ponuda uskoro ističe',sub:'Restaurant Le Jardin · PN-2025-018',page:'Ponude'},{type:'maintenance',id:'demo-m1',title:'Održavanje dospijeva za 3 dana',sub:'Cabinet Dentaire Blanc · Klima sistem',page:'Održavanje'}],latest_invoices:[{id:'demo-i1',no:'R-2025-041',client:'Hôtel Lumière Paris',issued:date(-2),amount:'1.280,00 €',status:'Kasni'},{id:'demo-i2',no:'R-2025-040',client:'Boulangerie Martin',issued:date(-4),amount:'640,00 €',status:'Plaćen'},{id:'demo-i3',no:'R-2025-039',client:'Cabinet Dentaire Blanc',issued:date(-6),amount:'2.450,00 €',status:'Poslat'},{id:'demo-i4',no:'R-2025-038',client:'Restaurant Le Jardin',issued:date(-8),amount:'890,00 €',status:'Djelimično plaćen'},{id:'demo-i5',no:'R-2025-037',client:'Agence Rivoli',issued:date(-10),amount:'1.720,00 €',status:'Plaćen'}]}}
function FieldWorkerSchedule({openIntent,onIntentHandled}){
 const query=new URLSearchParams(window.location.search),initialView=query.get('view')==='month'?'Mjesec':'Sedmica',parseAnchor=()=>{const raw=query.get('date'),m=raw?.match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?new Date(Number(m[1]),Number(m[2])-1,Number(m[3])):new Date()};
 const[jobs,setJobs]=useState([]),[view,setViewState]=useState(initialView),[anchor,setAnchorState]=useState(parseAnchor),[selected,setSelected]=useState(null),[day,setDay]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[timezone,setTimezone]=useState('Europe/Paris');
 const isoLocal=d=>`${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`,eu=d=>`${pad2(d.getDate())}.${pad2(d.getMonth()+1)}.${d.getFullYear()}.`,jobKey=v=>{const m=String(v||'').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);return m?`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`:''};
 const persist=(nextView,nextAnchor)=>replaceQuery({view:nextView==='Mjesec'?'month':'week',date:isoLocal(nextAnchor)}),setView=next=>{setViewState(next);persist(next,anchor)},setAnchor=next=>{setAnchorState(next);persist(view,next)};
 const load=async()=>{setLoading(true);setError('');try{const r=await fetch('/api/my-day',{credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error||'Raspored nije moguće učitati.');setJobs(Array.isArray(d.jobs)?d.jobs:[]);setTimezone(d.timezone||'Europe/Paris')}catch(e){setError(e.message)}finally{setLoading(false)}};
 useEffect(()=>{load()},[]);
 const fetchJob=async id=>{const r=await fetch(`/api/my-day/jobs/${id}`,{credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error);return d},open=async j=>{try{setSelected(await fetchJob(j.id))}catch(e){setError(e.message)}};
 useEffect(()=>{if(!openIntent?.id)return;(async()=>{try{setSelected(await fetchJob(openIntent.id))}catch(e){setError(e.message)}finally{onIntentHandled?.()}})()},[openIntent?.nonce]);
 const weekStart=new Date(anchor.getFullYear(),anchor.getMonth(),anchor.getDate()-((anchor.getDay()+6)%7)),weekDays=Array.from({length:7},(_,i)=>new Date(weekStart.getFullYear(),weekStart.getMonth(),weekStart.getDate()+i)),first=new Date(anchor.getFullYear(),anchor.getMonth(),1),gridStart=new Date(first.getFullYear(),first.getMonth(),1-((first.getDay()+6)%7)),monthCells=Array.from({length:42},(_,i)=>new Date(gridStart.getFullYear(),gridStart.getMonth(),gridStart.getDate()+i));
 const todayParts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(p=>p.type!=='literal').map(p=>[p.type,p.value])),todayKey=`${todayParts.year}-${todayParts.month}-${todayParts.day}`,forDay=d=>jobs.filter(j=>jobKey(j.date)===isoLocal(d)).sort((a,b)=>(a.time||'').localeCompare(b.time||'')),periodDays=view==='Sedmica'?weekDays:monthCells,periodJobs=periodDays.flatMap(d=>forDay(d).map(j=>({j,d}))),rangeTitle=view==='Mjesec'?new Intl.DateTimeFormat('bs-BA',{month:'long',year:'numeric'}).format(anchor).replace(/^./,c=>c.toUpperCase()):`${eu(weekDays[0])} – ${eu(weekDays[6])}`;
 const move=n=>setAnchor(view==='Mjesec'?new Date(anchor.getFullYear(),anchor.getMonth()+n,Math.min(anchor.getDate(),28)):new Date(anchor.getFullYear(),anchor.getMonth(),anchor.getDate()+n*7)),today=()=>setAnchor(new Date());
 const jobButton=j=><button className="worker-cal-job" key={j.id} onClick={()=>open(j)}><strong>{j.time||'—'}</strong><span><b>{j.client||'—'}</b><small>{j.no||`#${j.id}`} · {j.service||'—'}</small></span><Badge>{j.status}</Badge></button>;
 return <><div className="page-head"><div><p className="eyebrow">TERMINI</p><h1>Moj raspored</h1><p>Samo termini dodijeljeni vašem nalogu.</p></div></div><section className="card worker-schedule"><div className="schedule-toolbar"><div><h2>{rangeTitle}</h2><div className="segmented">{['Sedmica','Mjesec'].map(x=><button className={view===x?'active':''} onClick={()=>setView(x)} key={x}>{x}</button>)}</div></div><div className="schedule-nav"><button aria-label="Prethodni period" onClick={()=>move(-1)}><ChevronLeft/></button><button onClick={today}>Danas</button><button aria-label="Sljedeći period" onClick={()=>move(1)}><ChevronRight/></button></div></div>{loading?<div className="field-day-loading"><Activity className="spin"/>Učitavam raspored…</div>:error?<div className="settings-form-error field-day-error"><AlertTriangle/>{error}<button onClick={load}>Pokušaj ponovo</button></div>:<>{view==='Sedmica'?<div className="worker-week">{weekDays.map(d=>{const list=forDay(d),key=isoLocal(d);return <div className={`worker-day ${key===todayKey?'is-today':''} ${isoLocal(anchor)===key?'is-selected':''}`} key={key}><h3>{new Intl.DateTimeFormat('bs-BA',{weekday:'short',day:'2-digit',month:'2-digit'}).format(d)}</h3>{list.map(jobButton)}{!list.length&&<p>Nema termina.</p>}</div>})}</div>:<><div className="worker-month-weekdays">{['Pon','Uto','Sri','Čet','Pet','Sub','Ned'].map(x=><span key={x}>{x}</span>)}</div><div className="worker-month">{monthCells.map(d=>{const list=forDay(d),key=isoLocal(d),outside=d.getMonth()!==anchor.getMonth();return <div key={key} className={`worker-month-day ${outside?'outside':''} ${key===todayKey?'is-today':''} ${isoLocal(anchor)===key?'is-selected':''}`}><button className="month-day-number" onClick={()=>{setAnchor(d);setDay({date:d,list})}}>{d.getDate()}</button>{list.slice(0,3).map(j=><button className="month-job" key={j.id} onClick={()=>open(j)}><b>{j.time}</b><span>{j.client}</span><small>{j.no} · {j.service}</small></button>)}{list.length>3&&<button className="month-more" onClick={()=>setDay({date:d,list})}>+ još {list.length-3}</button>}</div>})}</div></>}<div className="worker-schedule-mobile">{periodJobs.length?periodDays.map(d=>{const list=forDay(d);return list.length?<section key={isoLocal(d)}><h3>{new Intl.DateTimeFormat('bs-BA',{weekday:'long',day:'2-digit',month:'2-digit',year:'numeric'}).format(d)}</h3>{list.map(jobButton)}</section>:null}):<p>Nema termina u odabranom periodu.</p>}</div>{!periodJobs.length&&<div className="worker-schedule-empty">Nema termina u odabranom periodu.</div>}</>}</section>{day&&<ModalShell title={new Intl.DateTimeFormat('bs-BA',{weekday:'long',day:'2-digit',month:'2-digit',year:'numeric'}).format(day.date)} close={()=>setDay(null)}>{day.list.length?day.list.map(j=><button className="day-job-row" key={j.id} onClick={()=>{setDay(null);open(j)}}>{j.time} · {j.no} · {j.client} · {j.service}</button>):<p>Nemaš termina za ovaj dan.</p>}</ModalShell>}{selected&&<WorkerOrder job={selected} close={closeOrder} refresh={refreshOrder}/>}</>}

function FieldWorkerJobs({openIntent,onIntentHandled,onActiveCount,timezone='Europe/Paris',refreshNotifications}){const queryParams=new URLSearchParams(window.location.search),[jobs,setJobs]=useState([]),[tab,setTabState]=useState(queryParams.get('tab')||'Aktivni'),[q,setQState]=useState(queryParams.get('q')||''),[selected,setSelected]=useState(null),[clientView,setClientView]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),scrollRef=useRef(null),savedScroll=useRef(0);const load=async()=>{setLoading(true);setError('');try{const r=await fetch('/api/jobs',{credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error||'Poslove nije moguće učitati.');const list=Array.isArray(d)?d:[];setJobs(list);onActiveCount?.(list.filter(j=>['Novi','Zakazano','U toku'].includes(j.status)).length);return list}catch(e){setError(e.message);throw e}finally{setLoading(false)}};useEffect(()=>{load()},[]);const setTab=x=>{setTabState(x);replaceQuery({tab:x==='Aktivni'?null:x,q:q||null})},setQ=x=>{setQState(x);replaceQuery({q:x||null,tab:tab==='Aktivni'?null:tab})},normalize=v=>String(v||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('bs-BA'),needle=normalize(q),dateKey=j=>{const m=String(j.date||'').match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);return m?`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}T${j.time||'23:59'}`:'9999-12-31T23:59'},visible=jobs.filter(j=>(tab==='Aktivni'?['Novi','Zakazano','U toku'].includes(j.status):tab==='Završeni'?j.status==='Završeno':j.status==='Otkazano')&&(!needle||normalize(`${j.no} ${j.client} ${j.service}`).includes(needle))).sort((a,b)=>a.status==='U toku'&&b.status!=='U toku'?-1:b.status==='U toku'&&a.status!=='U toku'?1:dateKey(a).localeCompare(dateKey(b))),companyParts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date()).filter(p=>p.type!=='literal').map(p=>[p.type,p.value])),companyMoment=`${companyParts.year}-${companyParts.month}-${companyParts.day}T${companyParts.hour}:${companyParts.minute}`,isPast=j=>['Novi','Zakazano'].includes(j.status)&&dateKey(j)<companyMoment;const fetchJob=async id=>{const r=await fetch(`/api/my-day/jobs/${id}`,{credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error);return d};const open=async j=>{savedScroll.current=window.scrollY;try{setSelected(await fetchJob(j.id))}catch(e){setSelected(null);await load().catch(()=>{});setError(e.message||'Ovaj nalog vam više nije dodijeljen.')}};const closeOrder=()=>{setSelected(null);requestAnimationFrame(()=>window.scrollTo({top:savedScroll.current}))};const refreshOrder=async()=>{const list=await load();try{const fresh=await fetchJob(selected.id);setSelected(fresh)}catch(e){setSelected(null);setError(e.message||'Ovaj nalog vam više nije dodijeljen.');if(!list.some(j=>String(j.id)===String(selected.id)))requestAnimationFrame(()=>window.scrollTo({top:savedScroll.current}))}};const openClient=async(e,j)=>{e.stopPropagation();try{setClientView(await fetchJob(j.id))}catch(e){setError(e.message)}};useEffect(()=>{if(!openIntent?.id)return;(async()=>{try{setSelected(await fetchJob(openIntent.id))}catch(e){setError(e.message||'Ovaj nalog vam više nije dodijeljen.');await load().catch(()=>{});refreshNotifications?.()}finally{onIntentHandled?.()}})()},[openIntent?.nonce]);return <><div className="page-head"><div><p className="eyebrow">RADNI NALOZI</p><h1>Moji poslovi</h1><p>Poslovi dodijeljeni vašem nalogu.</p></div></div>{error&&<div className="settings-form-error">{error}</div>}<section className="card worker-jobs" ref={scrollRef}><div className="worker-jobs-tools"><div className="segmented">{['Aktivni','Završeni','Otkazani'].map(x=><button className={tab===x?'active':''} onClick={()=>setTab(x)} key={x}>{x}</button>)}</div><div className="worker-jobs-search"><Search/><input aria-label="Pretraži moje poslove" placeholder="Broj naloga, klijent ili usluga…" value={q} onChange={e=>setQ(e.target.value)}/>{q&&<button type="button" aria-label="Očisti pretragu" onClick={()=>setQ('')}><X/></button>}</div></div>{loading?<div className="field-day-loading"><Activity className="spin"/>Učitavam poslove…</div>:error?<div className="settings-form-error field-day-error"><AlertTriangle/>{error}<button onClick={load}>Pokušaj ponovo</button></div>:<div className="worker-job-cards">{visible.map(j=><div key={j.id} className="worker-job-card" role="button" tabIndex={0} onClick={()=>open(j)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(j)}}}><div className="worker-job-card-head"><button type="button" className="worker-job-number" onClick={e=>{e.stopPropagation();open(j)}}>{j.no||`#${j.id}`}</button><span className="field-job-tags"><Badge>{j.status}</Badge>{j.priority==='Hitno'&&<span className="priority-badge urgent">Hitno</span>}{isPast(j)&&<span className="field-overdue-badge">Termin prošao</span>}</span></div><h3><button type="button" className="worker-job-client-link" onClick={e=>openClient(e,j)}>{j.client}</button></h3><p className="worker-job-service">{j.service||'Usluga nije unesena'}</p><small><CalendarDays/>{j.date||'—'} · {j.time||'—'}</small><small className="worker-job-address"><MapPin/>{j.intervention_address||j.service_address||j.city||'Adresa intervencije nije unesena'}</small></div>)}{!visible.length&&<div className="worker-jobs-empty"><p>{q?'Nema poslova za odabranu pretragu.':'Nema poslova u odabranom prikazu.'}</p>{q&&<button className="secondary" onClick={()=>setQ('')}>Očisti pretragu</button>}</div>}</div>}</section>{selected&&<WorkerOrder job={selected} close={()=>setSelected(null)} refresh={async()=>{await load();setSelected(await fetchJob(selected.id))}}/>}{clientView&&<ModalShell title={clientView.client} sub="Ograničen pregled klijenta ovog posla" close={()=>setClientView(null)}><InfoGrid items={[["Ime klijenta",clientView.client],["Kontakt",clientView.client_phone],["Adresa intervencije",clientView.intervention_address]]}/><div className="modal-actions"><button type="button" className="primary" onClick={()=>setClientView(null)}>Zatvori</button></div></ModalShell>}</>}
function WorkerOrder({job,close,refresh}){const[note,setNote]=useState(job.work_note||''),[photos,setPhotos]=useState(Array.isArray(job.work_photos)?job.work_photos:[]),[materials,setMaterials]=useState(Array.isArray(job.materials_used)?job.materials_used:[]),[stock,setStock]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[uploadProgress,setUploadProgress]=useState(0),[change,setChange]=useState(null),[office,setOffice]=useState(null);const photoInput=useRef(null),editable=job.status==='U toku',phoneDigits=String(job.client_phone||'').replace(/\D/g,''),validPhone=phoneDigits.length>=7&&!/^0+$/.test(phoneDigits),address=String(job.intervention_address||'').trim(),validAddress=address.length>=5&&!/^0+$/.test(address.replace(/\D/g,''));useEffect(()=>{fetch('/api/worker/company-contact',{credentials:'include'}).then(r=>r.json()).then(setOffice).catch(()=>{});fetch('/api/stock',{credentials:'include'}).then(r=>r.json()).then(d=>setStock(Array.isArray(d)?d:[]))},[]);const payload=()=>({note,photos,materials});const save=async()=>{if(busy)return;setBusy(true);setError('');setUploadProgress(photos.length?20:0);try{const r=await fetch(`/api/my-day/jobs/${job.id}/work-log`,{method:'PUT',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload())});setUploadProgress(photos.length?85:0);const d=await r.json();if(!r.ok)throw new Error(d.error);setUploadProgress(100);await refresh()}catch(e){setError(e.message||'Evidencija nije sačuvana. Unosi su zadržani.')}finally{setBusy(false);setTimeout(()=>setUploadProgress(0),500)}};const transition=async action=>{if(busy)return;setBusy(true);setError('');if(action==='complete')setUploadProgress(photos.length?20:0);try{const options={method:'POST',credentials:'include'};if(action==='complete'){options.headers={'Content-Type':'application/json'};options.body=JSON.stringify(payload())}const r=await fetch(`/api/my-day/jobs/${job.id}/${action}`,options);if(action==='complete')setUploadProgress(photos.length?85:0);const d=await r.json();if(!r.ok)throw new Error(d.error);setUploadProgress(action==='complete'?100:0);await refresh()}catch(e){setError(e.message||'Radnja nije uspjela. Unosi su zadržani.')}finally{setBusy(false);setTimeout(()=>setUploadProgress(0),500)}};const isoToEuDate=iso=>{const m=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?`${m[3]}.${m[2]}.${m[1]}.`:''};const requestChange=async()=>{if(busy)return;setBusy(true);setError('');try{const payload={reason:change.reason,proposed_date:change.proposed_date?isoToEuDate(change.proposed_date):'',proposed_time:change.proposed_time||''};const r=await fetch(`/api/my-day/jobs/${job.id}/schedule-change`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),d=await r.json();if(!r.ok)throw new Error(d.error);setChange(null)}catch(e){setError(e.message)}finally{setBusy(false)}};const addPhotos=e=>{const files=[...(e.target.files||[])];e.target.value='';if(!files.length)return;setError('');const room=Math.max(0,6-photos.length),chosen=files.slice(0,room);if(files.length>room)setError('Možete dodati najviše 6 fotografija.');chosen.forEach(f=>{if(!f.type.startsWith('image/')||f.size>3*1024*1024){setError('Svaka fotografija mora biti slika do 3 MB.');return}const reader=new FileReader();reader.onerror=()=>setError('Fotografiju nije moguće učitati.');reader.onload=()=>setPhotos(x=>x.length<6?[...x,reader.result]:x);reader.readAsDataURL(f)})};return <ModalShell title={`Radni nalog ${job.no}`} sub={job.client} close={busy?()=>{}:close} wide><div className="worker-order"><InfoGrid items={[["Usluga",job.service],["Termin",`${job.date} · ${job.time}`],["Adresa intervencije",address||'Tačna adresa nije unesena'],["Kontakt",job.client_phone||'Nije unesen'],["Status",job.status],["Upute kancelarije",job.description||'Nema posebnih uputa']]}/><div className="worker-contact-actions"><a className={`secondary ${validPhone?'':'disabled'}`} href={validPhone?`tel:${String(job.client_phone).replace(/\s/g,'')}`:undefined} aria-disabled={!validPhone} onClick={e=>!validPhone&&e.preventDefault()}><Phone/>Pozovi klijenta</a><a className={`secondary ${validAddress?'':'disabled'}`} href={validAddress?`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`:undefined} target={validAddress?'_blank':undefined} rel="noreferrer" aria-disabled={!validAddress} onClick={e=>!validAddress&&e.preventDefault()}><MapPin/>Otvori mapu</a>{office?.contact&&<a className="secondary" href={office.href}><Phone/>{office.label}</a>}</div>{editable&&<div className="worker-log-sections"><Field label="Šta je urađeno" full><textarea className="worker-note-input" value={note} onChange={e=>setNote(e.target.value)} placeholder="Opišite izvršene radove..."/></Field><Field label="Fotografije" full><input ref={photoInput} className="worker-photo-input" type="file" accept="image/*" capture="environment" multiple onChange={addPhotos}/><button type="button" className="secondary worker-photo-button" onClick={()=>photoInput.current?.click()} disabled={busy||photos.length>=6}><Plus/>Dodaj fotografije</button><div className="work-photos">{photos.map((p,i)=><figure key={`${p.slice(-20)}-${i}`}><img src={p} alt={`Fotografija ${i+1}`}/><button type="button" aria-label={`Ukloni fotografiju ${i+1}`} onClick={()=>setPhotos(x=>x.filter((_,n)=>n!==i))}><X/></button></figure>)}</div>{uploadProgress>0&&<div className="worker-upload-progress" role="status"><span style={{width:`${uploadProgress}%`}}/><small>Slanje fotografija {uploadProgress}%</small></div>}</Field><Field label="Utrošeni materijal" full><button type="button" className="secondary" onClick={()=>setMaterials(x=>[...x,{stock_id:'',quantity:1}])}><Plus/>Dodaj materijal</button>{materials.map((m,i)=><div className="material-row" key={i}><select value={m.stock_id} onChange={e=>setMaterials(x=>x.map((v,n)=>n===i?{...v,stock_id:e.target.value}:v))}><option value="">Artikal</option>{stock.map(s=><option key={s.id} value={s.id}>{s.name} ({s.stock} {s.unit})</option>)}</select><input aria-label="Količina" type="number" min="0.001" step="0.001" value={m.quantity} onChange={e=>setMaterials(x=>x.map((v,n)=>n===i?{...v,quantity:e.target.value}:v))}/><button type="button" className="icon-btn danger" aria-label="Ukloni materijal" onClick={()=>setMaterials(x=>x.filter((_,n)=>n!==i))}><Trash2/></button></div>)}</Field></div>}{error&&<div className="settings-form-error" role="alert">{error}</div>}{change&&<div className="schedule-change-form"><Field label="Razlog"><textarea value={change.reason||''} onChange={e=>setChange(x=>({...x,reason:e.target.value}))}/></Field><Field label="Predloženi datum (opcionalno)"><input type="date" value={change.proposed_date||''} onChange={e=>setChange(x=>({...x,proposed_date:e.target.value}))}/></Field><Field label="Predloženo vrijeme (opcionalno)"><input type="time" value={change.proposed_time||''} onChange={e=>setChange(x=>({...x,proposed_time:e.target.value}))}/></Field><button className="primary" onClick={requestChange} disabled={busy}>Pošalji zahtjev</button></div>}<div className="modal-actions worker-order-actions"><button className="secondary" onClick={close} disabled={busy}>Zatvori</button>{['Novi','Zakazano'].includes(job.status)&&<button className="secondary" onClick={()=>setChange({reason:'',proposed_date:'',proposed_time:''})} disabled={busy}>Zatraži promjenu termina</button>}{['Novi','Zakazano'].includes(job.status)&&<button className="primary" onClick={()=>transition('start')} disabled={busy}>{busy?'Pokretanje...':'Započni posao'}</button>}{editable&&<><button className="secondary" onClick={save} disabled={busy}>{busy?'Čuvanje...':'Sačuvaj evidenciju'}</button><button className="primary" onClick={()=>transition('complete')} disabled={busy}>{busy?'Čuvanje...':'Završi posao'}</button></>}</div></div></ModalShell>}
function FieldWorkerDay(){
 const[data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[selected,setSelected]=useState(null),[clientView,setClientView]=useState(null),[clock,setClock]=useState(Date.now());
 const load=async()=>{setLoading(true);try{const r=await fetch('/api/my-day',{credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error);setData(d);setError('')}catch(e){setError(e.message||'Moj dan nije moguće učitati.')}finally{setLoading(false)}};
 useEffect(()=>{load();const timer=setInterval(()=>setClock(Date.now()),60000);return()=>clearInterval(timer)},[]);
 const fetchJob=async id=>{const r=await fetch(`/api/my-day/jobs/${id}`,{credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error);return d};
 const open=async j=>{try{setSelected(await fetchJob(j.id))}catch(e){setError(e.message)}};
 const openClient=async(e,j)=>{e.stopPropagation();try{setClientView(await fetchJob(j.id))}catch(e){setError(e.message)}};
 const jobs=data?.jobs||[],tz=data?.timezone||'Europe/Paris',locale=document.documentElement.lang||'bs-BA',now=new Date(clock),parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(now).filter(x=>x.type!=='literal').map(x=>[x.type,x.value])),todayKey=`${parts.year}-${parts.month}-${parts.day}`,nowTime=`${parts.hour}:${parts.minute}`;
 const dateKey=v=>{const m=String(v||'').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);return m?`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`:''},sort=(a,b)=>`${dateKey(a.date)} ${a.time||''}`.localeCompare(`${dateKey(b.date)} ${b.time||''}`),activeJobs=jobs.filter(j=>j.status==='U toku').sort(sort),todayJobs=jobs.filter(j=>dateKey(j.date)===todayKey&&!['Završeno','Otkazano','U toku'].includes(j.status)).sort(sort),highlighted=!activeJobs.length?(todayJobs.find(j=>(j.time||'')>=nowTime)||todayJobs[0]):null,highlightedIds=new Set([...activeJobs,highlighted].filter(Boolean).map(j=>String(j.id))),todayRemaining=todayJobs.filter(j=>!highlightedIds.has(String(j.id))),overdue=jobs.filter(j=>['Novi','Zakazano'].includes(j.status)&&dateKey(j.date)<todayKey).sort(sort),dateLabel=new Intl.DateTimeFormat(locale,{timeZone:tz,weekday:'long',day:'2-digit',month:'2-digit',year:'numeric'}).format(now).replace(/^./,c=>c.toUpperCase());
 const card=(j,late=false)=><button className="field-job-row" key={j.id} onClick={()=>open(j)}><span className="field-job-time"><b>{j.time||'—'}</b><small>{j.date||'—'}</small></span><span className="field-job-copy"><button type="button" className="worker-job-client-link" onClick={e=>openClient(e,j)}>{j.client}</button><small>{j.service||'—'}</small><small><MapPin/>{j.intervention_address||'Adresa intervencije nije unesena'}</small></span><span className="field-job-tags"><Badge>{j.status}</Badge>{j.priority==='Hitno'&&<span className="priority-badge urgent">Hitno</span>}{late&&<span className="field-overdue-badge">Termin prošao</span>}</span><ChevronRight/></button>;
 const top=[...activeJobs,...(highlighted?[highlighted]:[])];
 if(loading&&!data)return <div className="dashboard-loading card"><Activity className="spin"/><strong>Učitavam Moj dan…</strong></div>;
 return <><div className="page-head"><div><p className="eyebrow">RADNIK NA TERENU</p><h1>Moj dan</h1><p>{dateLabel}</p></div></div>{error&&<div className="settings-form-error field-day-error"><AlertTriangle/>{error}<button onClick={load}>Pokušaj ponovo</button></div>}{!error&&<>{top.map(j=><section className="card field-next" key={j.id}><div className="field-next-label">{activeJobs.length?'POSAO U TOKU':'SLJEDEĆI DANAŠNJI POSAO'}</div><div className="field-next-main"><strong className="field-next-time">{j.time||'—'}</strong><div><h2><button className="worker-job-client-link" onClick={e=>openClient(e,j)}>{j.client}</button></h2><p><CalendarDays/>{j.date||'—'} · {j.time||'—'}</p><p><Wrench/>{j.service||'—'}</p><p><MapPin/>{j.intervention_address||'Adresa intervencije nije unesena'}</p></div></div><div className="field-day-actions"><button onClick={()=>open(j)}><ArrowRight/>Otvori posao</button></div></section>)}{!todayJobs.length&&<div className="card field-day-empty">Danas nemaš zakazanih termina.</div>}{todayRemaining.length>0&&<section className="card field-day-list"><CardHead title="Današnji termini" sub={`${todayRemaining.length} termina`}/>{todayRemaining.map(j=>card(j))}</section>}{overdue.length>0&&<section className="card field-day-list field-overdue-list"><CardHead title="Nedovršeni poslovi iz ranijih dana" sub={`${overdue.length} poslova`}/>{overdue.map(j=>card(j,true))}</section>}</>}{selected&&<WorkerOrder job={selected} close={()=>setSelected(null)} refresh={async()=>{await load();const fresh=await fetchJob(selected.id);setSelected(fresh)}}/>}{clientView&&<ModalShell title={clientView.client} sub="Ograničen pregled klijenta ovog posla" close={()=>setClientView(null)}><InfoGrid items={[["Ime klijenta",clientView.client],["Kontakt",clientView.client_phone],["Adresa intervencije",clientView.intervention_address]]}/><div className="modal-actions"><button className="primary" onClick={()=>setClientView(null)}>Zatvori</button></div></ModalShell>}</>}

function Dashboard({openNew,go,profile,refreshKey}){
 const[period,setPeriod]=useState(7),[data,setData]=useState(()=>DASHBOARD_DEMO_MODE?buildDemoDashboard(7):null),[loading,setLoading]=useState(!DASHBOARD_DEMO_MODE),[error,setError]=useState(''),[dateTick,setDateTick]=useState(()=>Date.now()),[allTasksOpen,setAllTasksOpen]=useState(false);
 const load=()=>{if(DASHBOARD_DEMO_MODE){setData(buildDemoDashboard(period));setLoading(false);setError('');return}setLoading(true);setError('');fetch(`/api/dashboard/home?days=${period}`,{credentials:'include'}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Početni pregled trenutno nije moguće učitati.');setData(d)}).catch(e=>setError(e.message)).finally(()=>setLoading(false))};useEffect(load,[period,refreshKey]);useEffect(()=>{const timer=setInterval(()=>setDateTick(Date.now()),60000);return()=>clearInterval(timer)},[]);
 const fmt=formatMoneyEU,formatDashboardDate=value=>{if(!value)return'—';const s=String(value).trim(),iso=s.match(/^(\d{4})-(\d{2})-(\d{2})/);if(iso)return`${iso[3]}.${iso[2]}.${iso[1]}.`;const eu=s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);return eu?`${eu[1].padStart(2,'0')}.${eu[2].padStart(2,'0')}.${eu[3]}.`:s},pct=(current,previous,favorable=true)=>{if(!previous)return{meta:'Nema osnove za poređenje',up:null};const p=(current-previous)/previous*100;return{meta:`${Math.abs(p).toFixed(1)}% u odnosu na prethodni mjesec`,up:favorable?p>=0:p<=0}};
 const companyTZ='Europe/Paris',now=new Date(dateTick),companyParts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:companyTZ,day:'numeric',month:'numeric',hour:'2-digit',hour12:false}).formatToParts(now).filter(x=>x.type!=='literal').map(x=>[x.type,x.value])),companyHour=Number(companyParts.hour||0),firstName=(profile?.name||'Korisniče').split(' ')[0],greeting=companyHour<12?'Dobro jutro':companyHour<18?'Dobar dan':'Dobro veče',monthShort={1:'jan.',2:'feb.',3:'mar.',4:'apr.',5:'maj',6:'jun',7:'jul',8:'aug.',9:'sep.',10:'okt.',11:'nov.',12:'dec.'}[Number(companyParts.month)],dateLabel=`${Number(companyParts.day)}. ${monthShort}`;const cards=data?.cards||{},alerts=data?.alerts||[],chartData=data?.chart||[],paidTrend=pct(cards.month_paid,cards.previous_month_paid,true),chartMax=Math.max(0,...chartData.map(x=>Number(x.amount)||0)),chartScale=niceChartScale(chartMax),hasChartPayments=chartMax>0;
 const openAlert=a=>{if(DASHBOARD_DEMO_MODE)return;setAllTasksOpen(false);go(a.page,{id:a.id})};
 const alertIcon=a=>a.type==='invoice'?<ReceiptText/>:a.type==='offer'?<FileText/>:<Wrench/>;
 if(loading&&!data)return <div className="dashboard-loading card"><Activity className="spin"/><strong>Učitavam poslovni pregled…</strong></div>;
 return <><div className="page-head"><div><p className="eyebrow">{dateLabel}</p><div className="dashboard-title-line"><h1>{greeting}, {firstName} 👋</h1>{DASHBOARD_DEMO_MODE&&<span className="demo-data-badge">Demo podaci</span>}</div><p>Pregled poslovanja, današnjeg rasporeda i obaveza vaše firme.</p></div><button className="primary" onClick={openNew}><Plus/> Novi posao</button></div>{error&&<div className="schedule-warning"><AlertTriangle/><span>{error}</span><button onClick={load}>Pokušaj ponovo</button></div>}
 <section className="stats-grid"><Stat title="Naplaćeno ovog mjeseca" value={data?fmt(cards.month_paid):'—'} meta={DASHBOARD_DEMO_MODE?'12,7% više nego prethodni mjesec':paidTrend.meta} up={DASHBOARD_DEMO_MODE?true:paidTrend.up} icon={WalletCards} tone="blue" onClick={()=>!DASHBOARD_DEMO_MODE&&go('Izvještaji')}/><Stat title="Aktivni poslovi" value={data?String(cards.active_jobs):'—'} meta={DASHBOARD_DEMO_MODE?'6 zakazano za ovu sedmicu':'Svi poslovi koji nisu završeni'} icon={BriefcaseBusiness} tone="green" onClick={()=>!DASHBOARD_DEMO_MODE&&go('Poslovi',{params:{status:'Otvoreni poslovi'}})}/><Stat title="Otvorene ponude" value={data?String(cards.open_offers):'—'} meta={<span className="dashboard-offers-attention">{cards.waiting_offers||0} čekaju odgovor</span>} icon={FileText} tone="orange" onClick={()=>!DASHBOARD_DEMO_MODE&&go('Ponude')}/><Stat title="Nenaplaćeno" value={data?fmt(cards.outstanding):'—'} meta={<span className="dashboard-overdue-attention"><AlertCircle/>{fmt(cards.overdue_amount)} kasni s plaćanjem</span>} icon={AlertCircle} tone="red" onClick={()=>!DASHBOARD_DEMO_MODE&&go('Računi',{params:{status:'Zakašnjeli s dugom'}})}/></section>
 <section className="dashboard-grid"><div className="dashboard-col">
 <article className="card schedule-card"><CardHead title="Današnji raspored" sub={`${data?.today_jobs?.length||0} intervencija`} action="Otvori raspored" onAction={()=>go('Raspored',{params:{view:'week'}})}/><div className="timeline dashboard-schedule-table"><div className="dashboard-schedule-head"><span>Vrijeme</span><span>Klijent i usluga</span><span>Radnik</span><span>Lokacija</span><span>Status</span></div>{data?.today_jobs?.length?data.today_jobs.map(j=><div className="timeline-row dashboard-schedule-row clickable" key={j.id} onClick={()=>!DASHBOARD_DEMO_MODE&&go('Raspored',{id:j.id,params:{view:'week'}})}><div className="time">{j.time||'—'}</div><div className="schedule-client"><strong>{j.client||'—'}</strong><span>{j.service||'—'}</span></div><div className="schedule-worker"><UserRound/> <span>{j.worker||'Nije dodijeljen'}</span></div><div className="schedule-location"><MapPin/> <span>{j.city||'Lokacija nije unesena'}</span></div><div className="schedule-badges"><Badge>{j.status||'—'}</Badge>{j.priority==='Hitno'&&<span className="priority-badge urgent">Hitno</span>}</div></div>):<div className="empty-row">Danas nema zakazanih termina.</div>}</div></article>
 <article className="card invoices"><CardHead title="Posljednji računi" sub="Do pet posljednjih izdatih računa" action="Svi računi" onAction={()=>go('Računi')}/><div className="table-wrap"><table><thead><tr><th>Broj</th><th>Klijent</th><th>Datum</th><th>Iznos</th><th>Status</th></tr></thead><tbody>{data?.latest_invoices?.length?data.latest_invoices.map(r=><tr key={r.id} className="clickable-row" tabIndex={0} role="button" aria-label={`Otvori detalje računa ${r.no||r.id}`} onClick={()=>!DASHBOARD_DEMO_MODE&&go('Računi',{id:r.id})} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();!DASHBOARD_DEMO_MODE&&go('Računi',{id:r.id})}}}><td className="mono"><button type="button" className="invoice-no-link" onClick={e=>{e.stopPropagation();!DASHBOARD_DEMO_MODE&&go('Računi',{id:r.id})}}>{r.no||'—'}</button></td><td><strong>{r.client||'—'}</strong></td><td>{formatDashboardDate(r.issued)}</td><td><strong>{r.amount||fmt(r.total_value)}</strong></td><td><Badge>{r.status||'—'}</Badge></td></tr>):<tr><td colSpan={5} className="empty-row">Još nema izdatih računa.</td></tr>}</tbody></table></div></article>
 </div><div className="dashboard-col">
 <article className="card activity-card"><CardHead title="Naplaćeno po danima" sub={`Posljednjih ${period} kalendarskih dana, uključujući danas`}><div className="segmented sm"><button className={period===7?'active':''} onClick={()=>setPeriod(7)}>7 dana</button><button className={period===30?'active':''} onClick={()=>setPeriod(30)}>30 dana</button></div></CardHead><div className={`chart dashboard-chart period-${period} ${hasChartPayments?'':'is-empty'}`}><div className="chart-y-axis">{chartScale.ticks.map((v,i)=><span key={`${v}-${i}`}>{fmt(v)}</span>)}</div><div className="bars dashboard-payment-bars" style={{'--chart-days':chartData.length||period}}>{chartData.map((x,index)=>{const dateParts=isoDateParts(x.date),amount=Number(x.amount)||0,showLabel=period===7||index%5===0||index===chartData.length-1;return <div className="bar-col" key={x.date} tabIndex="0" data-tooltip={`${dateParts.full} · ${fmt(amount)}`} aria-label={`${dateParts.full}, ${fmt(amount)}`}><div className="bar" style={{height:amount>0&&chartScale.top>0?`${amount/chartScale.top*100}%`:'0%'}}></div><span aria-hidden={!showLabel} className={showLabel?'':'axis-label-hidden'}>{showLabel?dateParts.short:''}</span></div>})}{!hasChartPayments&&!loading&&<div className="dashboard-chart-empty">Nema evidentiranih uplata u odabranom periodu.</div>}</div></div><div className="chart-total"><div><span>UKUPNO U PERIODU</span><strong>{data?fmt(data.chart_total):'—'}</strong></div></div></article>
 <article className="card tasks-card"><CardHead title="Zahtijeva pažnju" sub={alerts.length?`Prikazane ${Math.min(3,alerts.length)} od ${alerts.length} stavki`:'0 stavki'}/>{alerts.length?alerts.slice(0,3).map(a=><button type="button" className="attention clickable dashboard-alert-row" key={`${a.type}-${a.id}`} onClick={()=>openAlert(a)}><div className={`attention-icon ${a.type==='invoice'?'red':a.type==='maintenance'?'green':'amber'}`}>{alertIcon(a)}</div><div><strong>{a.title}</strong><span>{a.sub}</span></div><ChevronRight/></button>):<div className="empty-row">Trenutno nema stavki koje zahtijevaju pažnju.</div>}{profile?.role!=='Radnik na terenu'&&<button className="text-button" onClick={()=>setAllTasksOpen(true)}>Prikaži sve obaveze <ArrowRight/></button>}</article>
 </div></section>{allTasksOpen&&<><div className="drawer-overlay dashboard-tasks-overlay" onClick={()=>setAllTasksOpen(false)}/><section className="detail-drawer dashboard-tasks-drawer" aria-label="Sve obaveze"><div className="drawer-head"><div><span>AKTUELNE OBAVEZE</span><h2>Sve obaveze</h2><p>{alerts.length} aktuelnih stavki firme</p></div><button className="icon-btn" aria-label="Zatvori sve obaveze" onClick={()=>setAllTasksOpen(false)}><X/></button></div><div className="drawer-body dashboard-all-tasks">{alerts.length?alerts.map(a=><button type="button" className="attention clickable dashboard-alert-row" key={`${a.type}-${a.id}`} onClick={()=>openAlert(a)}><div className={`attention-icon ${a.type==='invoice'?'red':a.type==='maintenance'?'green':'amber'}`}>{alertIcon(a)}</div><div><strong>{a.title}</strong><span>{a.sub}</span></div><ChevronRight/></button>):<div className="empty-row">Trenutno nema aktuelnih obaveza.</div>}</div></section></>}</>
}

function OfficeDashboard({openNew,go}){const[data,setData]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');const load=()=>{setLoading(true);setError('');fetch('/api/office/home',{credentials:'include'}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Kancelarijski pregled trenutno nije moguće učitati.');setData(d)}).catch(e=>setError(e.message)).finally(()=>setLoading(false))};useEffect(load,[]);const dateLabel=data?.today?(()=>{const[y,m,d]=data.today.split('-').map(Number),names=['Nedjelja','Ponedjeljak','Utorak','Srijeda','Četvrtak','Petak','Subota'];return`${names[new Date(Date.UTC(y,m-1,d)).getUTCDay()]}, ${String(d).padStart(2,'0')}.${String(m).padStart(2,'0')}.${y}`})():'—',cards=data?.cards||{};if(loading&&!data)return <div className="dashboard-loading card"><Activity className="spin"/><strong>Učitavam kancelarijski pregled…</strong></div>;return <><div className="page-head office-page-head"><div><p className="eyebrow">{dateLabel}</p><h1>Kancelarijski pregled</h1><p>Današnji raspored tima i stavke koje zahtijevaju vašu pažnju.</p></div><button className="primary" onClick={openNew}><Plus/> Novi posao</button></div>{error&&<div className="schedule-warning"><AlertTriangle/><span>{error}</span><button onClick={load}>Pokušaj ponovo</button></div>}{!error&&<><section className="stats-grid office-stats"><Stat title="Današnji termini" value={String(cards.today_jobs??0)} meta="Cijeli tim, bez otkazanih" icon={CalendarDays} tone="blue" onClick={()=>go('Raspored',{filter:'today',params:{date:data.today,view:'week',status:'Bez otkazanih'}})}/><Stat title="Poslovi bez radnika" value={String(cards.unassigned_jobs??0)} meta="Otvoreni i nedodijeljeni" icon={UserRound} tone="orange" onClick={()=>go('Poslovi',{filter:'unassigned',params:{status:'Otvoreni bez radnika'}})}/><Stat title="Ponude koje čekaju odgovor" value={String(cards.waiting_offers??0)} meta="Poslane i još važeće" icon={FileText} tone="purple" onClick={()=>go('Ponude',{filter:'waiting',params:{status:'Poslata'}})}/><Stat title="Računi koji kasne" value={String(cards.overdue_invoices??0)} meta="Dospjeli s preostalim dugom" icon={ReceiptText} tone="red" onClick={()=>go('Računi',{filter:'overdue',params:{status:'Zakašnjeli s dugom'}})}/></section><section className="office-dashboard-grid"><article className="card office-schedule"><CardHead title="Današnji raspored tima" sub={`${data.today_jobs.length} termina`} action="Otvori raspored" onAction={()=>go('Raspored',{filter:'today',params:{date:data.today,view:'week',status:'Bez otkazanih'}})}/><div className="office-schedule-table"><div className="office-schedule-head"><span>Vrijeme</span><span>Klijent i usluga</span><span>Lokacija</span><span>Radnik</span><span>Status</span></div>{data.today_jobs.length?data.today_jobs.map(j=><button className="office-schedule-row" key={j.id} onClick={()=>go('Poslovi',{id:j.id})}><strong>{j.time||'—'}</strong><span><b>{j.client||'—'}</b><small>{j.service||'—'}</small></span><span>{j.location}</span><span>{j.worker||<em>Dodijeli radnika</em>}</span><Badge>{j.status||'—'}</Badge></button>):<div className="empty-row">Danas nema zakazanih termina.</div>}</div></article><article className="card office-tasks"><CardHead title="Za danas riješiti" sub={`${data.tasks.length} otvorenih obaveza`}/>{data.tasks.length?data.tasks.map(t=><div className="office-task" key={`${t.type}-${t.id}`}><div><strong>{t.client||'—'}</strong><span>{t.title} · {t.reason}</span></div><button onClick={()=>go(t.page,{id:t.id})}>{t.action}<ChevronRight/></button></div>):<div className="empty-row">Za danas nema otvorenih obaveza.</div>}</article></section></>}</>}

function CardHead({title,sub,action,onAction,children}){return <div className="card-head"><div><h3>{title}</h3><p>{sub}</p></div>{children}{action&&<button onClick={onAction}>{action}<ChevronRight/></button>}</div>}

function Clients({openNew}){return <><div className="page-head"><div><p className="eyebrow">BAZA KLIJENATA</p><h1>Klijenti</h1><p>Svi kontakti, poslovi i dokumenti na jednom mjestu.</p></div><button className="primary" onClick={openNew}><Plus/> Novi klijent</button></div><section className="card"><div className="toolbar"><div className="search-inner"><Search/><input placeholder="Pretraži klijente..."/></div><button className="secondary"><SlidersHorizontal/> Filteri</button></div><div className="table-wrap"><table><thead><tr><th>Klijent</th><th>Kontakt</th><th>Grad</th><th>Poslovi</th><th>Ukupna vrijednost</th><th>Status</th><th></th></tr></thead><tbody>{clients.map(c=><tr key={c.name}><td><div className="client-cell"><span className="avatar square" style={{background:c.color}}>{c.initials}</span><strong>{c.name}</strong></div></td><td>{c.contact}</td><td>{c.city}</td><td>{c.jobs}</td><td><strong>{c.value}</strong></td><td><Badge>{c.status}</Badge></td><td><MoreHorizontal size={18}/></td></tr>)}</tbody></table></div></section></>}

function GenericPage({page,openNew}){
 const data={
  'Poslovi':['Aktivni poslovi','Organizujte intervencije od upita do završetka.'],
  'Raspored':['Raspored ekipe','Pregled termina i dostupnosti radnika.'],
  'Ponude':['Ponude','Kreirajte, šaljite i pratite ponude klijentima.'],
  'Računi':['Računi i naplata','Potpun pregled izdatih računa i uplata.'],
  'Materijal':['Materijal i zalihe','Pratite potrošnju i stanje skladišta.'],
  'Održavanje':['Planirano održavanje','Automatizujte ponavljajuće servise.'],
  'Izvještaji':['Izvještaji','Pratite prihod, učinak i rast firme.'],
  'Postavke':['Postavke','Upravljajte firmom, timom i aplikacijom.']
 }[page]||[page,''];
 if(page==='Raspored') return <Schedule openNew={openNew}/>;
 return <><div className="page-head"><div><p className="eyebrow">TELOPAK</p><h1>{data[0]}</h1><p>{data[1]}</p></div><button className="primary" onClick={openNew}><Plus/> Dodaj novo</button></div><section className="stats-grid mini"><Stat title="Ukupno" value={page==='Računi'?'42':'24'} meta="Ovaj mjesec" icon={BriefcaseBusiness} tone="blue"/><Stat title="Aktivno" value="18" meta="3 danas" icon={CheckCircle2} tone="green"/><Stat title="Na čekanju" value="6" meta="Potrebna akcija" icon={Clock3} tone="orange"/></section><section className="card empty-feature"><div className="feature-icon"><Package/></div><h2>{data[0]} su spremni</h2><p>Ovaj modul koristi isti profesionalni dizajn sistem i biće povezan sa ostatkom poslovnog procesa.</p><button className="primary" onClick={openNew}><Plus/> Kreiraj prvi zapis</button></section></>
}

function Schedule({openNew}){return <><div className="page-head"><div><p className="eyebrow">ORGANIZACIJA TERENA</p><h1>Raspored ekipe</h1><p>Utorak, 25. mart 2025.</p></div><button className="primary" onClick={openNew}><Plus/> Novi termin</button></div><section className="card calendar"><div className="calendar-top"><button className="secondary">Danas</button><h3>24 — 30. mart</h3><div className="segmented"><button className="active">Sedmica</button><button>Mjesec</button></div></div><div className="week"><div className="hours"><span></span>{['08:00','10:00','12:00','14:00','16:00'].map(x=><span key={x}>{x}</span>)}</div>{['PON 24','UTO 25','SRI 26','ČET 27','PET 28'].map((d,i)=><div className={`day ${i===1?'today':''}`} key={d}><strong>{d}</strong>{i===0&&<div className="cal-job blue" style={{top:65}}>Porodić d.o.o.<small>Servis bojlera</small></div>}{i===1&&<><div className="cal-job green" style={{top:115}}>Novak Stan<small>Popravka instalacije</small></div><div className="cal-job red" style={{top:245}}>Marić Stan<small>Curenje vode</small></div></>}{i===2&&<div className="cal-job purple" style={{top:82}}>Kovač d.o.o.<small>Montaža klime</small></div>}{i===3&&<div className="cal-job amber" style={{top:172}}>Jurić Stan<small>Instalacija grijanja</small></div>}{i===4&&<div className="cal-job green" style={{top:205}}>Horvat Stan<small>Pregled instalacija</small></div>}</div>)}</div></section></>}

function roleClass(role){return role==='Administrator'?'admin':role==='Kancelarija'?'kancelarija':'radnik'}

function NewUserModal({close,onCreate,officeOnly=false}){
 const [name,setName]=useState(''); const [email,setEmail]=useState(''); const [phone,setPhone]=useState(''); const [role,setRole]=useState('Radnik na terenu');
 const [address,setAddress]=useState(''); const [postalCode,setPostalCode]=useState(''); const [city,setCity]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const submit=async e=>{e.preventDefault();setBusy(true);setError('');try{await onCreate({name,email,phone,role,address,postal_code:postalCode,city});close()}catch(x){setError(x.message)}finally{setBusy(false)}}
 return <div className="modal-backdrop" onMouseDown={close}><div className="modal user-modal" onMouseDown={e=>e.stopPropagation()}>
  <div className="modal-head"><div><span className="modal-kicker">NOVI ČLAN TIMA</span><h2>{officeOnly?'Novi radnik':'Kreiraj korisnički račun'}</h2><p>Radnik e-mailom dobija privremenu lozinku koju mora promijeniti pri prvoj prijavi.</p></div><button className="icon-btn" onClick={close}><X/></button></div>
  <form onSubmit={submit}>
   <div className="form-grid">
    <label className="full">Ime i prezime<input value={name} onChange={e=>setName(e.target.value)} placeholder="npr. Amar Selimović" required/></label>
    <label>Email adresa<input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="amar@telopak.ba" required/></label>
    <label>Broj telefona<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+387 6X XXX XXX"/></label>
    <div className="full employee-address-section"><h4>Adresa zaposlenika <small>(opcionalno)</small></h4></div>
    <label className="full">Adresa (ulica i broj)<input value={address} onChange={e=>setAddress(e.target.value)} placeholder="Opcionalno"/></label>
    <div className="full"><AddressSearchFields postalCode={postalCode} city={city} onPostal={setPostalCode} onCity={setCity}/></div>
    <label className="full">Uloga i nivo pristupa
     {officeOnly?<strong className="fixed-role-value">Radnik na terenu</strong>:<select value={role} onChange={e=>setRole(e.target.value)}><option>Administrator</option><option>Kancelarija</option><option>Radnik na terenu</option></select>}
     <span className="field-help">{role==='Administrator'?'Potpuni pristup sistemu, korisnicima i postavkama.':role==='Kancelarija'?'Pristup klijentima, poslovima, ponudama i računima.':'Pristup vlastitom rasporedu i dodijeljenim intervencijama.'}</span>
    </label>
    <div className="modal-note full"><Info/> Sistem šalje privremenu lozinku e-mailom. Radnik je mora promijeniti pri prvoj prijavi.</div>
    {error&&<p className="otp-error full"><AlertTriangle/> {error}</p>}
   </div>
   <div className="modal-actions"><button type="button" className="secondary" onClick={close}>Odustani</button><button type="submit" className="primary" disabled={busy}><Send/> {busy?'Kreiranje...':'Kreiraj i pošalji pristup'}</button></div>
  </form>
 </div></div>
}

function UserActionModal({user,mode,close,onSave,onToggle,onDelete,onResend,onNotice}){
 const [form,setForm]=useState({...user});
 const set=(key,value)=>setForm(f=>({...f,[key]:value}));
 if(!user) return null;
 const title=mode==='edit'?'Uredi korisnika':mode==='resend'?'Ponovo pošalji pristup':mode==='status'?(user.status==='Aktivan'?'Deaktiviraj korisnika':'Aktiviraj korisnika'):mode==='delete'?'Trajno obriši korisnika':'Profil korisnika';
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const submit=async e=>{e.preventDefault();setBusy(true);setError('');try{if(mode==='edit'){await onSave(form);onNotice('Podaci korisnika su uspješno ažurirani.')}if(mode==='resend'){await onResend(user.id);onNotice(`Novi pristupni podaci poslani su na ${user.email}.`)}if(mode==='status'){await onToggle(user.id);onNotice(user.status==='Aktivan'?'Pristup je odmah deaktiviran. Sve aktivne sesije su odjavljene.':'Korisnički pristup je ponovo aktiviran.')}if(mode==='delete'){await onDelete(user.id);onNotice('Korisnički račun je trajno obrisan.')}close()}catch(x){setError(x.message)}finally{setBusy(false)}};
 return <div className="modal-backdrop" onMouseDown={close}><div className={`modal user-modal ${mode==='delete'?'danger-modal':''}`} onMouseDown={e=>e.stopPropagation()}>
  <div className="modal-head"><div><span className="modal-kicker">UPRAVLJANJE PRISTUPOM</span><h2>{title}</h2><p>{mode==='detail'?'Pregled naloga, pristupa i sigurnosnog statusa.':mode==='edit'?'Izmjene se primjenjuju odmah na cijeli radni prostor.':mode==='resend'?'Generišite novi siguran link za postavljanje lozinke.':mode==='delete'?'Ova radnja je nepovratna i odmah ukida pristup.':'Sigurnosna promjena vrijedi odmah na svim uređajima.'}</p></div><button className="icon-btn" onClick={close}><X/></button></div>
  <form onSubmit={submit}>
   {mode==='detail'&&<div className="user-profile-content">
    <div className="user-profile-hero"><span className="avatar profile-avatar" style={{background:user.color}}>{user.initials}</span><div><h3>{user.name}</h3><div><span className={`role-badge ${roleClass(user.role)}`}>{user.role}</span><Badge>{user.status}</Badge></div></div></div>
    <div className="user-info-grid"><div><span>Email adresa</span><strong>{user.email}</strong></div><div><span>Broj telefona</span><strong>{user.phone||'Nije uneseno'}</strong></div><div><span>Član tima od</span><strong>{user.joined}</strong></div><div><span>Posljednja aktivnost</span><strong>Danas u 14:35</strong></div></div>
    <div className="access-card"><ShieldCheck/><div><strong>Pristup aplikaciji</strong><p>{user.status==='Aktivan'?'Korisnik se može prijaviti i koristiti funkcije dozvoljene njegovom ulogom.':'Pristup je blokiran. Korisnik se ne može prijaviti ni koristiti postojeću sesiju.'}</p></div></div>
    <div className="recent-login"><div><span className="status-dot"></span><div><strong>Posljednja prijava</strong><p>25.03.2025. u 14:35 · Sarajevo, BiH</p></div></div><small>Chrome · Windows</small></div>
   </div>}
   {mode==='edit'&&<div className="form-grid"><label className="full">Ime i prezime<input value={form.name} onChange={e=>set('name',e.target.value)} required/></label><label>Email adresa<input type="email" value={form.email} onChange={e=>set('email',e.target.value)} required/></label><label>Broj telefona<input value={form.phone} onChange={e=>set('phone',e.target.value)}/></label><div className="full employee-address-section"><h4>Adresa zaposlenika <small>(opcionalno)</small></h4></div><label className="full">Adresa (ulica i broj)<input value={form.address||''} onChange={e=>set('address',e.target.value)} placeholder="Opcionalno"/></label><div className="full"><AddressSearchFields postalCode={form.postal_code||''} city={form.city||''} onPostal={v=>set('postal_code',v)} onCity={v=>set('city',v)}/></div><label className="full">Uloga i nivo pristupa<select value={form.role} onChange={e=>set('role',e.target.value)}><option>Administrator</option><option>Kancelarija</option><option>Radnik na terenu</option></select><span className="field-help">Promjena uloge odmah mijenja dozvole korisnika.</span></label></div>}
   {mode==='resend'&&<div className="confirm-content"><div className="confirm-icon blue"><Send/></div><h3>Poslati novu pozivnicu?</h3><p>Novi pristupni link poslat ćemo korisniku <strong>{user.name}</strong> na:</p><div className="confirm-email"><Mail/>{user.email}</div><div className="modal-note"><Info/> Prethodno poslani link automatski će prestati važiti. Nova pozivnica važi 48 sati.</div></div>}
   {mode==='status'&&<div className="confirm-content"><div className={`confirm-icon ${user.status==='Aktivan'?'amber':'green'}`}>{user.status==='Aktivan'?<Ban/>:<RotateCcw/>}</div><h3>{user.status==='Aktivan'?'Odmah ukinuti pristup?':'Ponovo omogućiti pristup?'}</h3><p>{user.status==='Aktivan'?<><strong>{user.name}</strong> će biti odjavljen sa svih uređaja i neće se moći ponovo prijaviti dok ga ne aktivirate.</>:<><strong>{user.name}</strong> će se ponovo moći prijaviti i koristiti aplikaciju prema dodijeljenoj ulozi.</>}</p>{user.status==='Aktivan'&&<label className="full reason-label">Razlog deaktivacije<select><option>Prestanak radnog odnosa</option><option>Privremeno odsustvo</option><option>Sigurnosni razlog</option><option>Drugo</option></select></label>}</div>}
   {mode==='delete'&&<div className="confirm-content"><div className="confirm-icon red"><Trash2/></div><h3>Ovo se ne može poništiti</h3><p>Nalog korisnika <strong>{user.name}</strong> bit će trajno obrisan. Poslovni zapisi koje je kreirao ostaju sačuvani radi evidencije.</p><label className="delete-check"><input type="checkbox" required/> Razumijem da je brisanje trajno i želim nastaviti.</label></div>}
   {error&&<p className="otp-error"><AlertTriangle/> {error}</p>}
   <div className="modal-actions"><button type="button" className="secondary" onClick={close}>{mode==='detail'?'Zatvori':'Odustani'}</button>{mode!=='detail'&&<button disabled={busy} type="submit" className={`primary ${mode==='delete'?'danger-primary':''}`}>{busy?'Obrada...':mode==='edit'?<><Check/> Sačuvaj izmjene</>:mode==='resend'?<><Send/> Pošalji pristup</>:mode==='delete'?<><Trash2/> Trajno obriši</>:user.status==='Aktivan'?<><Ban/> Deaktiviraj pristup</>:<><RotateCcw/> Aktiviraj pristup</>}</button>}</div>
  </form>
 </div></div>
}

function formatJoinedDate(value){if(!value)return'—';const raw=String(value);const iso=raw.match(/^(\d{4})-(\d{2})-(\d{2})/);if(iso)return`${iso[3]}.${iso[2]}.${iso[1]}`;const d=new Date(value);if(Number.isNaN(d.getTime()))return'—';return new Intl.DateTimeFormat('bs-BA',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(d).replace(/\.$/,'')}

function UsersManagement({openIntent,onIntentHandled,role}){
 const officeOnly=role==='Kancelarija';
 const [users,setUsers]=useState([]); const [openModal,setOpenModal]=useState(false); const [action,setAction]=useState(null); const [notice,setNotice]=useState(''); const [error,setError]=useState(''); const [loading,setLoading]=useState(true);
 const [search,setSearch]=useState(''); const [roleFilter,setRoleFilter]=useState('Sve uloge');
 const teamApi=async(path='',options={})=>{const r=await fetch(`/api/team${path}`,{credentials:'include',headers:options.body?{'Content-Type':'application/json'}:undefined,...options});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Zahtjev nije uspio.');return d};
 const decorate=u=>({...u,joined:formatJoinedDate(u.created_at),initials:initials(u.name),color:'#dbeafe'});
 const load=()=>{setLoading(true);teamApi().then(d=>{setUsers((Array.isArray(d)?d:[]).map(decorate));setError('')}).catch(e=>setError(e.message)).finally(()=>setLoading(false))};
 useEffect(()=>{load()},[]);
 useEffect(()=>{if(!openIntent)return;const found=users.find(x=>String(x.id)===String(openIntent.id));if(found)setAction({user:found,mode:'detail'});onIntentHandled?.()},[openIntent?.nonce,users]);
 const visibleUsers=officeOnly?users.filter(u=>u.role==='Radnik na terenu'):users;
 const filteredUsers=visibleUsers.filter(u=>`${u.name} ${u.email} ${u.phone}`.toLowerCase().includes(search.toLowerCase()) && (officeOnly||roleFilter==='Sve uloge'||u.role===roleFilter));
 const notify=message=>{setNotice(message);window.setTimeout(()=>setNotice(''),4000)};
 const toggleStatus=async id=>{const user=users.find(x=>x.id===id);const saved=await teamApi(`/${id}`,{method:'PUT',body:JSON.stringify({status:user.status==='Aktivan'?'Neaktivan':'Aktivan'})});setUsers(a=>a.map(x=>x.id===id?decorate(saved):x))};
 const removeUser=async id=>{await teamApi(`/${id}`,{method:'DELETE'});setUsers(a=>a.filter(x=>x.id!==id))};
 const saveUser=async user=>{const saved=await teamApi(`/${user.id}`,{method:'PUT',body:JSON.stringify({name:user.name,email:user.email,phone:user.phone,address:user.address,postal_code:user.postal_code,city:user.city,role:user.role,status:user.status})});setUsers(a=>a.map(x=>x.id===user.id?decorate(saved):x))};
 const addUser=async nu=>{const saved=await teamApi('',{method:'POST',body:JSON.stringify(nu)});setUsers(a=>[decorate(saved),...a]);notify(saved.emailDelivered?'Korisnik je kreiran i pristupni podaci su poslani emailom.':`Korisnik je kreiran, ali email nije poslan: ${saved.emailError||'servis je odbio poruku'}. Pristup možete ponovo poslati iz tabele korisnika.`);return saved};
 const total=visibleUsers.length; const active=visibleUsers.filter(u=>u.status==='Aktivan').length; const inactive=total-active;
 const openAction=(user,mode)=>setAction({user,mode});
 return <>
  <div className="page-head"><div><p className="eyebrow">ADMINISTRACIJA TIMA</p><h1>{officeOnly?'Radnici na terenu':'Korisnici i pristup'}</h1><p>{officeOnly?'Pregledajte i dodajte radnike na terenu svoje firme.':'Upravljajte nalozima zaposlenih i njihovim pristupom aplikaciji.'}</p></div><button className="primary" onClick={()=>setOpenModal(true)}><Plus/> {officeOnly?'Novi radnik':'Novi korisnik'}</button></div>
  {!officeOnly&&<section className="security-banner"><div className="security-icon"><ShieldCheck/></div><div><strong>Sigurnost sistema</strong><p>Čim neko napusti firmu, deaktivirajte njegov nalog. Aktivne sesije bit će prekinute, a pristup poslovnim podacima odmah blokiran.</p></div></section>}
  <section className="stats-grid mini"><Stat title={officeOnly?'Ukupno radnika':'Ukupno korisnika'} value={String(total)} meta={officeOnly?'Svi radnici na terenu':'Svi nalozi u sistemu'} icon={UserCog} tone="blue"/><Stat title="Aktivni nalozi" value={String(active)} meta="Trenutno imaju pristup" icon={CheckCircle2} tone="green"/><Stat title="Neaktivni / blokirani" value={String(inactive)} meta="Bez pristupa aplikaciji" icon={Ban} tone="red"/></section>
  {error&&<div className="schedule-warning"><AlertTriangle/> {error}</div>}
  <section className="card"><div className="user-table-head"><div><h3>{officeOnly?'Radnici na terenu':'Svi korisnici'}</h3><p>{filteredUsers.length} od {total} naloga povezanih sa vašom firmom</p></div><div className="user-table-controls"><div className="search-inner"><Search/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Pretraži članove tima..."/></div>{!officeOnly&&<select className="role-filter-select" value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}><option>Sve uloge</option><option>Administrator</option><option>Kancelarija</option><option>Radnik na terenu</option></select>}</div></div>
   <div className="table-wrap"><table className="users-access-table"><thead><tr><th>Korisnik</th><th>Kontakt</th><th className="users-role-col">Uloga</th><th>Pridružen</th><th className="users-status-col">Status</th><th className="users-actions-col">Akcije</th></tr></thead><tbody>{loading&&<tr><td colSpan={6} className="empty-row">Učitavanje korisnika...</td></tr>}{!loading&&!filteredUsers.length&&<tr><td colSpan={6} className="empty-row">Nema korisnika za odabranu pretragu ili filter.</td></tr>}{filteredUsers.map(u=><tr key={u.id} className="clickable-row" onClick={()=>openAction(u,'detail')}><td><div className="client-cell"><span className="avatar square" style={{background:u.color}}>{u.initials}</span><strong>{u.name}</strong></div></td><td><div className="contact-cell"><span>{u.email}</span><small>{u.phone}</small></div></td><td className="users-role-col"><span className={`role-badge ${roleClass(u.role)}`}>{u.role}</span></td><td>{u.joined}</td><td className="users-status-col"><Badge>{u.status}</Badge></td><td className="users-actions-col"><div className="row-actions" onClick={e=>e.stopPropagation()}>{officeOnly?<button className="action-text-btn" onClick={()=>openAction(u,'detail')}><Eye/> Pregled</button>:<><button className="action-text-btn" onClick={()=>openAction(u,'edit')}>Uredi</button><button className="icon-btn sm" title="Pošalji pristup" onClick={()=>openAction(u,'resend')}><Send/></button><button className="icon-btn sm" title={u.status==='Aktivan'?'Deaktiviraj':'Aktiviraj'} onClick={()=>openAction(u,'status')}>{u.status==='Aktivan'?<Ban/>:<RotateCcw/>}</button><button className="icon-btn sm danger" title="Obriši" onClick={()=>openAction(u,'delete')}><Trash2/></button></>}</div></td></tr>)}</tbody></table></div>
  </section>
  {openModal&&<NewUserModal officeOnly={officeOnly} close={()=>setOpenModal(false)} onCreate={addUser}/>} {action&&<UserActionModal {...action} close={()=>setAction(null)} onSave={saveUser} onToggle={toggleStatus} onDelete={removeUser} onResend={id=>teamApi(`/${id}/resend`,{method:'POST'})} onNotice={notify}/>} {notice&&<div className="toast"><CheckCircle2/><div><strong>Uspješno</strong><span>{notice}</span></div><button onClick={()=>setNotice('')}><X/></button></div>}
 </>
}

const MONTHS=['Januar','Februar','Mart','April','Maj','Juni','Juli','August','Septembar','Oktobar','Novembar','Decembar'];
const WEEKDAYS=['Pon','Uto','Sri','Čet','Pet','Sub','Ned'];
const pad2=n=>String(n).padStart(2,'0');
const formatEUDate=d=>`${pad2(d.getDate())}.${pad2(d.getMonth()+1)}.${d.getFullYear()}.`;
function formatMoneyEU(v){const n=Number(v)||0,neg=n<0,abs=Math.abs(n),fixed=abs.toFixed(2),[intPart,decPart]=fixed.split('.'),grouped=intPart.replace(/\B(?=(\d{3})+(?!\d))/g,'.');return `${neg?'-':''}${grouped},${decPart} €`}
function isoDateParts(isoDay){const[y,m,d]=String(isoDay||'').split('-').map(Number);return{full:Number.isFinite(y)?`${pad2(d)}.${pad2(m)}.${y}.`:'—',short:Number.isFinite(y)?`${pad2(d)}.${pad2(m)}.`:'—'}}
function niceChartScale(value){const max=Math.max(0,Number(value)||0);if(max===0)return{top:0,ticks:[0]};const rough=max/4,power=10**Math.floor(Math.log10(rough)),ratio=rough/power,nice=ratio<=1?1:ratio<=2?2:ratio<=5?5:10,step=nice*power,top=Math.ceil(max/step)*step;return{top,ticks:[top,top-step,top-step*2,top-step*3,0].map(v=>Math.max(0,v))}}
const sameDay=(a,b)=>a&&b&&a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();

function useClickOutside(ref,onOutside){
 useEffect(()=>{
  const handler=e=>{ if(ref.current && !ref.current.contains(e.target)) onOutside(); };
  document.addEventListener('mousedown',handler);
  return ()=>document.removeEventListener('mousedown',handler);
 },[ref,onOutside]);
}

function DateField({label,value,onChange}){
 const [open,setOpen]=useState(false);
 const [view,setView]=useState(new Date(value.getFullYear(),value.getMonth(),1));
 const ref=useRef(null);
 useClickOutside(ref,()=>setOpen(false));
 const first=new Date(view.getFullYear(),view.getMonth(),1);
 const offset=(first.getDay()+6)%7;
 const daysInMonth=new Date(view.getFullYear(),view.getMonth()+1,0).getDate();
 const cells=[...Array(offset).fill(null),...Array(daysInMonth).fill(0).map((_,i)=>i+1)];
 const today=new Date();
 const pick=day=>{ onChange(new Date(view.getFullYear(),view.getMonth(),day)); setOpen(false); };
 const nav=dir=>setView(v=>new Date(v.getFullYear(),v.getMonth()+dir,1));
 return <label className="picker-field" ref={ref}>{label} <span className="format-hint">DD.MM.GGGG.</span>
  <div className="field-with-icon" onClick={()=>setOpen(o=>!o)}>
   <CalendarDays/><input readOnly value={formatEUDate(value)} placeholder="DD.MM.GGGG."/>
  </div>
  {open && <div className="picker-pop calendar-pop" onClick={e=>e.stopPropagation()}>
   <div className="picker-pop-head"><button type="button" onClick={()=>nav(-1)}><ChevronRight style={{transform:'rotate(180deg)'}}/></button><strong>{MONTHS[view.getMonth()]} {view.getFullYear()}</strong><button type="button" onClick={()=>nav(1)}><ChevronRight/></button></div>
   <div className="cal-weekdays">{WEEKDAYS.map(w=><span key={w}>{w}</span>)}</div>
   <div className="cal-days">{cells.map((d,i)=>d===null?<span key={i} className="cal-day empty"></span>:
    <button type="button" key={i} className={`cal-day ${sameDay(new Date(view.getFullYear(),view.getMonth(),d),value)?'selected':''} ${sameDay(new Date(view.getFullYear(),view.getMonth(),d),today)?'is-today':''}`} onClick={()=>pick(d)}>{d}</button>)}</div>
   <div className="picker-pop-foot"><button type="button" className="text-link" onClick={()=>{onChange(new Date());setView(new Date(new Date().getFullYear(),new Date().getMonth(),1));setOpen(false);}}>Danas</button></div>
  </div>}
 </label>;
}

function TimeField({label,value,onChange}){
 const [open,setOpen]=useState(false);
 const ref=useRef(null);
 useClickOutside(ref,()=>setOpen(false));
 const times=[]; for(let h=6;h<=21;h++) for(const m of ['00','30']) times.push(`${pad2(h)}:${m}`);
 return <label className="picker-field" ref={ref}>{label} <span className="format-hint">24-SATNI FORMAT</span>
  <div className="field-with-icon" onClick={()=>setOpen(o=>!o)}>
   <Clock3/><input readOnly value={value} placeholder="00:00"/>
  </div>
  {open && <div className="picker-pop time-pop" onClick={e=>e.stopPropagation()}>
   {times.map(t=><button type="button" key={t} className={`time-opt ${t===value?'selected':''}`} onClick={()=>{onChange(t);setOpen(false);}}>{t}</button>)}
  </div>}
 </label>;
}

function EUDateTimeFields({date,setDate,time,setTime}){
 return <><DateField label="Datum" value={date} onChange={setDate}/><TimeField label="Vrijeme" value={time} onChange={setTime}/></>
}



function NotificationCenter({items,setItems,close,go,onRead,onReadAll,onDelete,loading,error,role}){
 const [filter,setFilter]=useState('Sve'); const ref=useRef(null); useClickOutside(ref,close);
 const visible=filter==='Nepročitane'?items.filter(n=>!n.read):items;
 const open=async n=>{if(!n.read)await onRead(n.id);close();if(n.page)go(n.page,{id:n.target_id})};
 const icon=n=>n.type==='payment'?<ReceiptText/>:n.type==='offer'?<FileText/>:n.type==='job'||n.type==='job_status'?<BriefcaseBusiness/>:n.type==='maintenance'||n.type==='schedule'?<CalendarDays/>:<Package/>;
 return <div className="nav-pop notifications-pop" ref={ref}>
  <div className="nav-pop-head"><div><h3>Obavijesti</h3><p>{items.filter(n=>!n.read).length} nepročitane obavijesti</p></div><button className="icon-btn sm" onClick={close}><X/></button></div>
  <div className="notification-tools"><div className="mini-tabs"><button className={filter==='Sve'?'active':''} onClick={()=>setFilter('Sve')}>Sve</button><button className={filter==='Nepročitane'?'active':''} onClick={()=>setFilter('Nepročitane')}>Nepročitane</button></div><button disabled={!items.some(n=>!n.read)} onClick={onReadAll}><Check/> Označi sve pročitano</button></div>
  <div className="notification-list">{loading?<div className="notification-empty"><Bell/><strong>Učitavanje...</strong></div>:error?<div className="notification-empty"><AlertTriangle/><strong>Greška</strong><span>{error}</span></div>:visible.length?visible.map(n=><article key={n.id} className={!n.read?'unread':''} onClick={()=>open(n)}><div className={`notification-icon ${n.type}`}>{icon(n)}</div><div><strong>{n.title}</strong><p>{n.text}</p><span>{relTime(n.created_at)}</span></div>{!n.read&&<i/>}<button title="Ukloni" onClick={e=>{e.stopPropagation();onDelete(n.id)}}><X/></button></article>):<div className="notification-empty"><Bell/><strong>Nema obavijesti</strong><span>Nove obavijesti pojavit će se nakon stvarnih događaja u aplikaciji.</span></div>}</div>
  {role!=='Kancelarija'&&role!=='Radnik na terenu'&&<div className="nav-pop-foot"><button onClick={()=>{close();go('AI pomoćnik')}}>Otvori centar upozorenja <ArrowRight/></button></div>}
 </div>
}

function QuickAddMenu({close,onSelect,role}){
 const ref=useRef(null);useClickOutside(ref,close);
 const common=[['job','Novi posao','Zakažite intervenciju',BriefcaseBusiness,'blue'],['client','Novi klijent','Dodajte kontakt u bazu',Users,'green'],['offer','Nova ponuda','Kreirajte prodajni dokument',FileText,'purple'],['invoice','Novi račun','Izdajte račun klijentu',ReceiptText,'orange'],['term','Novi termin','Izaberite slobodan dan i sat',CalendarDays,'cyan']];
 const actions=role==='Kancelarija'?[...common,['request','Zatraži nabavku','Odaberite artikal i količinu',Package,'amber']]:[...common,['material','Novi materijal','Evidentirajte artikl',Package,'amber']];
 return <div className="nav-pop quick-pop" ref={ref}><div className="nav-pop-head"><div><h3>Brzo dodaj</h3><p>Odaberite šta želite kreirati</p></div><button className="icon-btn sm" onClick={close}><X/></button></div><div className="quick-grid">{actions.map(([id,title,sub,Icon,tone])=><button key={id} onClick={()=>onSelect(id)}><span className={`quick-icon ${tone}`}><Icon/></span><div><strong>{title}</strong><small>{sub}</small></div><ChevronRight/></button>)}</div></div>
}

function QuickCreateModal({type,close,onSave,clients}){
 const config={client:{title:'Novi klijent',sub:'Brzo dodavanje kontakta u bazu.'},offer:{title:'Nova ponuda',sub:'Osnovni podaci za nacrt ponude.'},invoice:{title:'Novi račun',sub:'Kreirajte račun za postojećeg klijenta.'},term:{title:'Novi termin',sub:'Rezervišite vrijeme u rasporedu ekipe.'},material:{title:'Novi materijal',sub:'Dodajte artikl i početno stanje zalihe.'}}[type];
 const [date,setDate]=useState(new Date());const [time,setTime]=useState('10:00');
 const [name,setName]=useState(''); const [contact,setContact]=useState(''); const [phone,setPhone]=useState(''); const [email,setEmail]=useState(''); const [city,setCity]=useState('');
 const [client,setClient]=useState(''); const [amount,setAmount]=useState(''); const [description,setDescription]=useState('');
 const [worker,setWorker]=useState('Marko Ilić');
 const [category,setCategory]=useState(''); const [unit,setUnit]=useState('kom'); const [stockQty,setStockQty]=useState(0); const [minQty,setMinQty]=useState(5);
 const submit=e=>{
  e.preventDefault();
  if(type==='client') onSave('client',{name,contact,phone,email,city});
  else if(type==='offer'){const valid=new Date(date);valid.setDate(valid.getDate()+7);onSave('offer',{client,date:formatEUDate(date),valid:formatEUDate(valid),amount});}
  else if(type==='invoice'){const due=new Date(date);due.setDate(due.getDate()+7);onSave('invoice',{client,issued:formatEUDate(date),due:formatEUDate(due),amount});}
  else if(type==='term') onSave('term',{client,service:description,date:formatEUDate(date),time,worker});
  else if(type==='material') onSave('material',{name,category,unit,stock:Number(stockQty),min:Number(minQty)});
  close();
 };
 return <div className="modal-backdrop" onMouseDown={close}><div className="modal quick-create-modal" onMouseDown={e=>e.stopPropagation()}><div className="modal-head"><div><span className="modal-kicker">BRZO KREIRANJE</span><h2>{config.title}</h2><p>{config.sub}</p></div><button className="icon-btn" onClick={close}><X/></button></div><form onSubmit={submit}><div className="form-grid">
  {type==='client'&&<><label className="full">Naziv / ime klijenta<input value={name} onChange={e=>setName(e.target.value)} required placeholder="npr. Kovač d.o.o."/></label><label>Kontakt osoba<input value={contact} onChange={e=>setContact(e.target.value)} required placeholder="Ime i prezime"/></label><label>Telefon<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+387 6X XXX XXX"/></label><label>Email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="kontakt@firma.ba"/></label><label>Grad<input value={city} onChange={e=>setCity(e.target.value)} placeholder="Sarajevo"/></label></>}
  {(type==='offer'||type==='invoice')&&<><label className="full">Klijent<select required value={client} onChange={e=>setClient(e.target.value)}><option value="" disabled>Odaberite klijenta</option>{clients.map(c=><option key={c.id}>{c.name}</option>)}</select></label><DateField label={type==='offer'?'Datum ponude':'Datum izdavanja'} value={date} onChange={setDate}/><label>Ukupan iznos<input value={amount} onChange={e=>setAmount(e.target.value)} required placeholder="0,00 €"/></label><label className="full">Opis<textarea value={description} onChange={e=>setDescription(e.target.value)} required placeholder="Usluga, materijal i napomena..."/></label></>}
  {type==='term'&&<><label className="full">Klijent<select required value={client} onChange={e=>setClient(e.target.value)}><option value="" disabled>Odaberite klijenta</option>{clients.map(c=><option key={c.id}>{c.name}</option>)}</select></label><EUDateTimeFields date={date} setDate={setDate} time={time} setTime={setTime}/><label className="full">Radnik<select value={worker} onChange={e=>setWorker(e.target.value)}><option>Marko Ilić</option><option>Ivan Kovač</option><option>Petar Jurić</option></select></label><label className="full">Opis termina<textarea value={description} onChange={e=>setDescription(e.target.value)} required placeholder="Vrsta intervencije..."/></label></>}
  {type==='material'&&<><label className="full">Naziv artikla<input value={name} onChange={e=>setName(e.target.value)} required placeholder="Naziv materijala ili opreme"/></label><label>Kategorija<input value={category} onChange={e=>setCategory(e.target.value)} placeholder="npr. Instalacije"/></label><label>Jedinica mjere<select value={unit} onChange={e=>setUnit(e.target.value)}><option>kom</option><option>m</option><option>kg</option><option>l</option></select></label><label>Početna količina<input type="number" min="0" value={stockQty} onChange={e=>setStockQty(e.target.value)}/></label><label>Minimalna zaliha<input type="number" min="0" value={minQty} onChange={e=>setMinQty(e.target.value)}/></label></>}
 </div><div className="modal-actions"><button type="button" className="secondary" onClick={close}>Odustani</button><button className="primary"><Check/> Kreiraj zapis</button></div></form></div></div>
}

function initials(name){return (name||'').trim().split(/\s+/).filter(Boolean).slice(0,2).map(s=>s.charAt(0)).join('').toUpperCase()||'KO'}
function Avatar({profile,className=''}){const[failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[profile?.avatar]);return profile?.avatar&&!failed?<img className={`${className} avatar-image`.trim()} src={profile.avatar} alt={profile.name||'Profilna slika'} onError={()=>setFailed(true)}/>:<span className={`${className} avatar-initials`.trim()} aria-label={profile?.name||'Korisnik'}>{initials(profile?.name)}</span>}

function ProfileMenu({close,onProfile,onLogout,profile}){
 const ref=useRef(null);useClickOutside(ref,close);
 return <div className="nav-pop profile-pop" ref={ref}><div className="profile-pop-hero"><Avatar profile={profile} className="avatar profile-nav-avatar"/><div><strong>{profile.name}</strong><span>{profile.email}</span><em>{profile.role||'Administrator'}</em></div></div><div className="profile-menu-list"><button onClick={()=>{close();onProfile()}}><UserRound/><div><strong>Moj profil</strong><span>Lični podaci i lozinka</span></div><ChevronRight/></button></div><button className="profile-logout" onClick={onLogout}><LogOut/> Odjavi se</button></div>
}

const globalSearchData=[
 {id:'c1',group:'Klijenti',page:'Klijenti',title:'Novak Stan',meta:'Sarajevo · novak@email.com',icon:Users},
 {id:'c2',group:'Klijenti',page:'Klijenti',title:'Porodić d.o.o.',meta:'Banja Luka · +387 61 123 456',icon:Users},
 {id:'c3',group:'Klijenti',page:'Klijenti',title:'Kovač d.o.o.',meta:'Mostar · info@kovac.ba',icon:Users},
 {id:'c4',group:'Klijenti',page:'Klijenti',title:'Marić Stan',meta:'Zenica · maric@email.com',icon:Users},
 {id:'j1',group:'Poslovi',page:'Poslovi',title:'P-1054 · Servis bojlera',meta:'Porodić d.o.o. · Marko Ilić · U toku',icon:BriefcaseBusiness},
 {id:'j2',group:'Poslovi',page:'Poslovi',title:'P-1055 · Popravka instalacije',meta:'Novak Stan · Ivan Kovač · Zakazano',icon:BriefcaseBusiness},
 {id:'j3',group:'Poslovi',page:'Poslovi',title:'P-1056 · Montaža klime',meta:'Kovač d.o.o. · Petar Jurić',icon:BriefcaseBusiness},
 {id:'o1',group:'Ponude',page:'Ponude',title:'PN-028 · Kovač d.o.o.',meta:'1.850,00 € · Poslata',icon:FileText},
 {id:'o2',group:'Ponude',page:'Ponude',title:'PN-027 · Novak Stan',meta:'750,00 € · Prihvaćena',icon:FileText},
 {id:'i1',group:'Računi',page:'Računi',title:'R-041 · Novak Stan',meta:'750,00 € · Plaćen',icon:ReceiptText},
 {id:'i2',group:'Računi',page:'Računi',title:'R-043 · Marić Stan',meta:'350,00 € · Kasni 7 dana',icon:ReceiptText},
 {id:'m1',group:'Materijal',page:'Materijal',title:'MAT-003 · Termostat digitalni',meta:'Grijanje · Niska zaliha',icon:Package},
 {id:'u1',group:'Korisnici',page:'Korisnici',title:'Ivan Kovač',meta:'Radnik na terenu · Aktivan',icon:UserCog}
];

function GlobalSearch({close,go,role,onOpenWorkerJob}){
 const worker=role==='Radnik na terenu';const [query,setQuery]=useState(''),[selected,setSelected]=useState(0),[recent,setRecent]=useState(worker?[]:['Novak Stan','R-043','Montaža klime']),[workerResults,setWorkerResults]=useState([]),[searchLoading,setSearchLoading]=useState(false),[searchError,setSearchError]=useState(''); const inputRef=useRef(null);
 const staticResults=useMemo(()=>{const q=query.trim().toLowerCase();return q?globalSearchData.filter(x=>`${x.title} ${x.meta} ${x.group}`.toLowerCase().includes(q)):[]},[query]),results=worker?workerResults:staticResults;
 const groups=['Klijenti','Poslovi','Ponude','Računi','Materijal','Korisnici'];
 useEffect(()=>inputRef.current?.focus(),[]);
 useEffect(()=>{setSelected(0);if(!worker)return;const q=query.trim().replace(/\s+/g,' ');if(q.length<2){setWorkerResults([]);setSearchError('');setSearchLoading(false);return}const ctrl=new AbortController(),timer=setTimeout(async()=>{setSearchLoading(true);setSearchError('');try{const r=await fetch(`/api/worker/jobs/search?q=${encodeURIComponent(q)}`,{credentials:'include',signal:ctrl.signal}),d=await r.json();if(!r.ok)throw new Error(d.error||'Pretraga nije uspjela.');setWorkerResults((Array.isArray(d)?d:[]).map(j=>({...j,group:'Poslovi',page:'Poslovi',title:`${j.no||`#${j.id}`} · ${j.service||'Posao'}`,meta:`${j.client||'—'} · ${j.service_address||j.city||'Adresa nije unesena'} · ${j.status||'—'}`,icon:BriefcaseBusiness})))}catch(e){if(e.name!=='AbortError')setSearchError(e.message)}finally{setSearchLoading(false)}},250);return()=>{clearTimeout(timer);ctrl.abort()}},[query,worker]);
 const open=item=>{if(worker){onOpenWorkerJob?.(item.id);close();return}setRecent(r=>[item.title,...r.filter(x=>x!==item.title)].slice(0,3));go(item.page);close();};
 const key=e=>{if(e.key==='Escape')close();if(e.key==='ArrowDown'){e.preventDefault();setSelected(s=>Math.min(s+1,results.length-1))}if(e.key==='ArrowUp'){e.preventDefault();setSelected(s=>Math.max(s-1,0))}if(e.key==='Enter'&&results[selected])open(results[selected]);};
 return <div className="command-backdrop" onMouseDown={close}><div className="command-palette" onMouseDown={e=>e.stopPropagation()} onKeyDown={key}>
  <div className="command-input"><Search/><input ref={inputRef} value={query} onChange={e=>setQuery(e.target.value)} placeholder={worker?'Pretraži moje poslove…':'Pretraži klijente, poslove, ponude, račune...'}/>{query&&<button type="button" className="command-clear" aria-label="Očisti pretragu" onClick={()=>setQuery('')}><X/></button>}<kbd>ESC</kbd></div>
  <div className="command-body">
   {!query&&!worker&&<><div className="command-section-title">NEDAVNE PRETRAGE</div><div className="recent-searches">{recent.map(r=><button key={r} onClick={()=>setQuery(r)}><Clock3/>{r}<ArrowRight/></button>)}</div><div className="command-section-title">BRZA NAVIGACIJA</div><div className="command-quick-nav">{navItemsForRole(role).slice(0,8).map(([name,Icon])=><button key={name} onClick={()=>{go(name);close()}}><Icon/><span>{name}</span></button>)}</div></>}
   {worker&&query&&searchLoading&&<div className="command-empty"><Activity className="spin"/><strong>Pretražujem vaše poslove…</strong></div>}
   {worker&&query&&searchError&&<div className="command-empty"><AlertTriangle/><strong>Pretraga nije uspjela</strong><span>{searchError}</span><button className="secondary" onClick={()=>setQuery(x=>`${x} `)}>Pokušaj ponovo</button></div>}
   {query&&!searchLoading&&!searchError&&results.length===0&&<div className="command-empty"><Search/><strong>{worker?'Nema poslova za odabranu pretragu.':`Nema rezultata za „${query}“`}</strong><span>{worker?'Pretražite po broju naloga, klijentu, usluzi ili adresi.':'Pokušajte pretražiti po nazivu, broju dokumenta, klijentu ili radniku.'}</span>{worker&&<button className="secondary" onClick={()=>setQuery('')}>Očisti pretragu</button>}</div>}
   {query&&!searchLoading&&!searchError&&results.length>0&&groups.map(group=>{const list=results.filter(x=>x.group===group);if(!list.length)return null;return <div className="command-group" key={group}><div className="command-section-title">{group.toUpperCase()} <span>{list.length}</span></div>{list.map(item=>{const Icon=item.icon;const index=results.indexOf(item);return <button key={item.id} className={selected===index?'selected':''} onMouseEnter={()=>setSelected(index)} onClick={()=>open(item)}><span className={`command-result-icon ${item.page.toLowerCase()}`}><Icon/></span><div><strong>{item.title}</strong><small>{item.meta}</small></div><span className="command-open">Otvori <ArrowRight/></span></button>})}</div>})}
  </div>
  <div className="command-footer"><span><kbd>↑</kbd><kbd>↓</kbd> navigacija</span><span><kbd>ENTER</kbd> otvori</span><span><kbd>ESC</kbd> zatvori</span></div>
 </div></div>
}

function parseDevice(ua=''){
 if(/iphone/i.test(ua))return 'Safari · iPhone';
 if(/android/i.test(ua))return 'Chrome · Android';
 if(/ipad/i.test(ua))return 'Safari · iPad';
 if(/edg/i.test(ua))return 'Edge · Windows';
 if(/chrome/i.test(ua)&&/windows/i.test(ua))return 'Chrome · Windows';
 if(/chrome/i.test(ua)&&/mac/i.test(ua))return 'Chrome · macOS';
 if(/firefox/i.test(ua))return 'Firefox';
 if(/safari/i.test(ua)&&/mac/i.test(ua))return 'Safari · macOS';
 return ua?ua.slice(0,40):'Nepoznat uređaj';
}
function relTime(iso){
 const d=new Date(iso),diff=(Date.now()-d.getTime())/1000;
 if(diff<60)return 'Upravo sada';
 if(diff<3600)return `Prije ${Math.floor(diff/60)} min`;
 if(diff<86400)return `Prije ${Math.floor(diff/3600)} h`;
 return d.toLocaleString('bs-BA');
}

function ProfileModal({close,onSaved,profile,setProfile}){
 const [tab,setTab]=useState('Podaci');
 const workerOnly=profile.role==='Radnik na terenu';
 const nameLocked=workerOnly||profile.role==='Kancelarija';
 const normalizePhone=v=>String(v||'').replace(/[^0-9+]/g,'').replace(/^00/,'+');
 const validPhone=v=>/^\+?[0-9]{7,15}$/.test(normalizePhone(v));
 const [name,setName]=useState(profile.name),[phone,setPhone]=useState(profile.phone);
 const phoneChanged=normalizePhone(phone)!==normalizePhone(profile.phone),canSaveInfo=workerOnly?phoneChanged&&validPhone(phone):true;
 const [curPw,setCurPw]=useState(''),[newPw,setNewPw]=useState(''),[confirmPw,setConfirmPw]=useState(''),[pwError,setPwError]=useState('');
 const [savingInfo,setSavingInfo]=useState(false),[savingPw,setSavingPw]=useState(false),[processingPhoto,setProcessingPhoto]=useState(false),[profileError,setProfileError]=useState('');
 const [avatarDraft,setAvatarDraft]=useState(profile.avatar||null),[avatarChanged,setAvatarChanged]=useState(false);
 const [sessions,setSessions]=useState([]),[sessionsLoading,setSessionsLoading]=useState(true),[sessionsError,setSessionsError]=useState('');
 const fileRef=useRef(null);
 const pickPhoto=()=>fileRef.current?.click();
 const loadSessions=()=>{setSessionsLoading(true);fetch('/api/auth/sessions',{credentials:'include'}).then(r=>r.json()).then(d=>{setSessions(Array.isArray(d)?d:[]);setSessionsError('')}).catch(()=>setSessionsError('Nije moguće učitati sesije.')).finally(()=>setSessionsLoading(false))};
 useEffect(()=>{if(tab==='Sesije')loadSessions()},[tab]);
 const onPhoto=e=>{
  const file=e.target.files?.[0];if(!file)return;
  setProfileError('');
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)){setProfileError('Dozvoljene su JPG, PNG i WebP slike.');e.target.value='';return}
  if(file.size>5*1024*1024){setProfileError('Originalna slika mora biti manja od 5 MB.');e.target.value='';return}
  setProcessingPhoto(true);
  const img=new Image();
  const objectUrl=URL.createObjectURL(file);
  img.onload=()=>{
   try{
    const size=Math.min(img.naturalWidth,img.naturalHeight),sx=(img.naturalWidth-size)/2,sy=(img.naturalHeight-size)/2;
    const canvas=document.createElement('canvas');canvas.width=512;canvas.height=512;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,sx,sy,size,size,0,0,512,512);
    const data=canvas.toDataURL('image/jpeg',.86);
    setAvatarDraft(data);setAvatarChanged(true);
   }catch{setProfileError('Sliku nije moguće obraditi. Pokušajte sa drugom slikom.')}finally{URL.revokeObjectURL(objectUrl);setProcessingPhoto(false);e.target.value=''}
  };
  img.onerror=()=>{URL.revokeObjectURL(objectUrl);setProcessingPhoto(false);setProfileError('Sliku nije moguće učitati.');e.target.value=''};
  img.src=objectUrl;
 };
 const removePhoto=()=>{setAvatarDraft(null);setAvatarChanged(true);setProfileError('')};
 const submit=async e=>{
  e.preventDefault();
  if(tab==='Podaci'){
   setSavingInfo(true);
   try{
    setProfileError('');
    const payload=nameLocked?{phone}:{name,phone};if(!workerOnly&&avatarChanged)payload.avatar_data=avatarDraft||'';
    const r=await fetch('/api/auth/profile',{method:'PUT',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||`Čuvanje profila nije uspjelo (HTTP ${r.status}).`);
    setProfile(p=>({...p,...d.user}));onSaved('Profil je uspješno ažuriran i sačuvan.');close();
   }catch(err){setProfileError(err.message||'Ažuriranje profila nije uspjelo.')}finally{setSavingInfo(false)}
   return;
  }
  if(tab==='Sigurnost'){
   if(!curPw){setPwError('Unesite trenutnu lozinku.');return;}
   if(newPw.length<12){setPwError('Nova lozinka mora imati najmanje 12 znakova.');return;}
   if(newPw!==confirmPw){setPwError('Nova lozinka i potvrda se ne podudaraju.');return;}
   setPwError('');setSavingPw(true);
   try{
    const r=await fetch('/api/auth/password',{method:'PUT',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({currentPassword:curPw,newPassword:newPw})});
    const d=await r.json();if(!r.ok)throw new Error(d.error||'Greška');
    onSaved('Lozinka je uspješno promijenjena. Ostale sesije su odjavljene.');setCurPw('');setNewPw('');setConfirmPw('');close();
   }catch(err){setPwError(err.message||'Promjena lozinke nije uspjela.')}finally{setSavingPw(false)}
   return;
  }
 };
 const enableAdmin2FA=async()=>{try{const setup=await fetch('/api/auth/2fa/setup',{method:'POST',credentials:'include'}),d=await setup.json();if(!setup.ok)throw new Error(d.error);const w=window.open('','_blank');if(w)w.document.write(`<title>TeloPak 2FA</title><div style="font-family:Arial;padding:30px;text-align:center"><h2>Skenirajte QR kod</h2><img src="${d.qr}" width="240"><p><code>${d.secret}</code></p></div>`);const code=window.prompt('Unesite šestocifreni kod iz autentikator aplikacije:');if(!code)return;const r=await fetch('/api/auth/2fa/enable',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})}),out=await r.json();if(!r.ok)throw new Error(out.error);window.alert(`2FA je uključena. Sačuvajte rezervne kodove:\n\n${(out.backupCodes||[]).join('\n')}`)}catch(e){setPwError(e.message||'2FA nije uključena.')}};
 const endSession=async id=>{try{await fetch(`/api/auth/sessions/${id}`,{method:'DELETE',credentials:'include'});loadSessions()}catch{}};
 const endAllOther=async()=>{try{await fetch('/api/auth/sessions/revoke-others',{method:'POST',credentials:'include'});loadSessions();onSaved('Odjavljeni ste sa svih drugih uređaja.')}catch{}};
 return <div className="modal-backdrop" onMouseDown={close}><div className="modal profile-modal" onMouseDown={e=>e.stopPropagation()}>
  <div className="modal-head"><div><span className="modal-kicker">KORISNIČKI RAČUN</span><h2>Moj profil</h2><p>Upravljajte ličnim podacima i sigurnošću naloga.</p></div><button className="icon-btn" onClick={close}><X/></button></div>
  <div className="profile-modal-top"><div className={`profile-photo ${processingPhoto?'loading':''}`}><Avatar profile={{...profile,avatar:avatarDraft}}/>{processingPhoto&&<span className="profile-photo-loader">...</span>}{!workerOnly&&<><button type="button" onClick={pickPhoto} disabled={processingPhoto} title="Odaberi profilnu sliku"><Edit3/></button><input type="file" accept="image/png,image/jpeg,image/webp" ref={fileRef} style={{display:'none'}} onChange={onPhoto}/></>}</div><div><strong>{name||profile.name}</strong><span>{profile.role||'Administrator'}</span><small><i></i> Aktivan nalog</small>{!workerOnly&&avatarDraft&&<button type="button" className="text-link" onClick={removePhoto} disabled={processingPhoto}>Ukloni sliku</button>}{!workerOnly&&avatarChanged&&<em className="profile-unsaved">Slika je spremna — kliknite „Sačuvaj profil“.</em>}</div></div>
  <div className="profile-tabs"><button className={tab==='Podaci'?'active':''} onClick={()=>setTab('Podaci')}>Lični podaci</button><button className={tab==='Sigurnost'?'active':''} onClick={()=>setTab('Sigurnost')}>Sigurnost</button><button className={tab==='Sesije'?'active':''} onClick={()=>setTab('Sesije')}>Sesije</button></div>
  <form onSubmit={submit}>
   {tab==='Podaci'&&<div className="form-grid"><label className="full">Ime i prezime<input value={name} onChange={e=>{setName(e.target.value);setProfileError('')}} disabled={nameLocked} readOnly={nameLocked} required/>{profile.role==='Kancelarija'&&<span className="field-help">Za ispravku imena obratite se administratoru u modulu Korisnici.</span>}</label><label>Email adresa<input type="email" value={profile.email} disabled/><span className="field-help">Za promjenu email adrese kontaktirajte podršku.</span></label><label>Broj telefona<input value={phone||''} onChange={e=>{setPhone(e.target.value);setProfileError('')}}/>{workerOnly&&phone&&!validPhone(phone)&&<span className="field-help error">Unesite važeći broj telefona.</span>}</label><label className="full">Uloga<input value={profile.role||'Administrator'} disabled/><span className="field-help">Ulogu može promijeniti samo drugi administrator.</span></label>{profileError&&<p className="otp-error full"><AlertTriangle/> {profileError}</p>}</div>}
   {tab==='Sigurnost'&&<div className="form-grid"><label className="full">Trenutna lozinka<input type="password" value={curPw} onChange={e=>{setCurPw(e.target.value);setPwError('')}} placeholder="Unesite trenutnu lozinku" required/></label><label>Nova lozinka<input type="password" value={newPw} onChange={e=>{setNewPw(e.target.value);setPwError('')}} minLength="12" placeholder="Najmanje 12 znakova" required/></label><PasswordStrength value={newPw}/><label>Ponovite novu lozinku<input type="password" value={confirmPw} onChange={e=>{setConfirmPw(e.target.value);setPwError('')}} minLength="12" placeholder="Ponovite lozinku" required/></label>{pwError&&<p className="otp-error full"><AlertTriangle/> {pwError}</p>}<div className="modal-note full"><ShieldCheck/> Nakon promjene lozinke ostat ćete prijavljeni na ovom uređaju, a ostale sesije će biti odjavljene.</div>{profile.role==='Administrator'&&<div className="modal-note full"><ShieldCheck/><div><strong>Dvofaktorska autentifikacija</strong><p>Dodatno zaštitite svoj administratorski nalog.</p><button type="button" className="secondary" onClick={enableAdmin2FA}>Uključi 2FA</button></div></div>}</div>}
   {tab==='Sesije'&&<div className="sessions-body">
     <div className="sessions-head"><div><strong>Aktivni uređaji</strong><span>Uređaji trenutno prijavljeni na vaš nalog</span></div><button type="button" className="secondary" onClick={endAllOther} disabled={sessions.length<=1}>Odjavi sa svih drugih uređaja</button></div>
     {sessionsLoading&&<p className="field-help">Učitavanje sesija...</p>}
     {sessionsError&&<p className="otp-error"><AlertTriangle/> {sessionsError}</p>}
     {!sessionsLoading&&!sessionsError&&<div className="session-list">{sessions.map(s=><div className="session-row" key={s.id}><span className="session-icon">{/iphone|android|ipad/i.test(s.user_agent||'')?<Smartphone/>:<Laptop/>}</span><div><strong>{parseDevice(s.user_agent)} {s.current&&<em className="current-tag">Ovaj uređaj</em>}</strong><span><Globe/> {s.ip_address||'Nepoznata IP'} · {relTime(s.created_at)}</span></div>{!s.current&&<button type="button" className="text-link" onClick={()=>endSession(s.id)}>Odjavi</button>}</div>)}{!sessions.length&&<p className="field-help">Nema aktivnih sesija.</p>}</div>}
   </div>}
   <div className="modal-actions"><button type="button" className="secondary" onClick={close}>{tab==='Sesije'?'Zatvori':'Odustani'}</button>{tab==='Podaci'&&<button className="primary" disabled={savingInfo||processingPhoto||!canSaveInfo}><Save/> {savingInfo?'Čuvanje...':processingPhoto?'Obrada slike...':'Sačuvaj profil'}</button>}{tab==='Sigurnost'&&<button className="primary" disabled={savingPw}><Save/> {savingPw?'Čuvanje...':'Promijeni lozinku'}</button>}</div>
  </form>
 </div></div>
}

function AppShell(){
 const {clients,jobs:liveJobs,addClient,addJob,addOffer,addInvoice,addStock,createJob,loading,backendOnline,reload}=useData();
 const [companyTimezone,setCompanyTimezone]=useState('Europe/Paris');
 const initialRoute=useRef(parseAppLocation());
 const [authed,setAuthed]=useState(false);
 const [authLoading,setAuthLoading]=useState(true);
 const [authView,setAuthView]=useState('login');
 const requestedUrl=useRef(requestedInternalUrl());
 const [inviteView,setInviteView]=useState(null);
 const [page,setPage]=useState(initialRoute.current.page); const previousInternalPage=useRef(null); const [recordIntent,setRecordIntent]=useState(initialRoute.current.id?{id:initialRoute.current.id,filter:initialRoute.current.params.get('filter'),nonce:Date.now()}:null); const [mobile,setMobile]=useState(false); const [modal,setModal]=useState(false);
 const [navPopup,setNavPopup]=useState(null); const [quickCreate,setQuickCreate]=useState(null); const [profileModal,setProfileModal]=useState(false); const [searchOpen,setSearchOpen]=useState(false); const [workerSearchJob,setWorkerSearchJob]=useState(null); const [notifications,setNotifications]=useState([]),[notificationsLoading,setNotificationsLoading]=useState(false),[notificationsError,setNotificationsError]=useState(''); const [notice,setNotice]=useState('');
 const [profile,setProfile]=useState({name:'',email:'',phone:'',avatar:null});
 const [dashboardRefreshNonce,setDashboardRefreshNonce]=useState(0);const [workerActiveCount,setWorkerActiveCount]=useState(null);
 const refreshDashboardData=()=>setDashboardRefreshNonce(n=>n+1);
 const [brand,setBrand]=useState(null);
 const applyBrand=b=>{if(!b)return;setBrand(b);document.documentElement.style.setProperty('--blue',b.primary_color||'#1769d2');document.title=b.app_name||'TeloPak Flux';if(b.favicon_data){let link=document.querySelector("link[rel='icon']");if(!link){link=document.createElement('link');link.rel='icon';document.head.appendChild(link)}link.href=b.favicon_data}};
 useEffect(()=>{fetch('/api/public/settings').then(r=>r.json()).then(applyBrand).catch(()=>{})},[]);
 useEffect(()=>{if(!authed)return;fetch('/api/settings/workspace',{credentials:'include'}).then(r=>r.json()).then(d=>setCompanyTimezone(d.timezone||'Europe/Paris')).catch(()=>{})},[authed]);
 const companyTodayEU=()=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:companyTimezone,day:'2-digit',month:'2-digit',year:'numeric'}).formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));return `${parts.day}.${parts.month}.${parts.year}.`};
 useEffect(()=>{fetch('/api/auth/me',{credentials:'include'}).then(r=>r.ok?r.json():Promise.reject()).then(d=>{setProfile(p=>({...p,...d.user}));setAuthed(true)}).catch(()=>setAuthed(false)).finally(()=>setAuthLoading(false))},[]);
 const loadNotifications=async(silent=false)=>{if(!authed)return;if(!silent)setNotificationsLoading(true);try{const r=await fetch('/api/notifications',{credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error||'Obavijesti nije moguće učitati.');setNotifications(Array.isArray(d)?d:[]);setNotificationsError('')}catch(e){setNotificationsError(e.message)}finally{setNotificationsLoading(false)}};
 useEffect(()=>{if(!authed)return;loadNotifications();const timer=setInterval(()=>loadNotifications(true),60000);return()=>clearInterval(timer)},[authed]);
 const readNotification=async id=>{const r=await fetch(`/api/notifications/${id}/read`,{method:'PATCH',credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error);setNotifications(a=>a.map(n=>String(n.id)===String(id)?{...n,read:true,read_at:new Date().toISOString()}:n))};
 const readAllNotifications=async()=>{try{const r=await fetch('/api/notifications/read-all',{method:'POST',credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error);setNotifications(a=>a.map(n=>({...n,read:true,read_at:n.read_at||new Date().toISOString()})))}catch(e){notify(e.message||'Obavijesti nije moguće ažurirati.')}};
 const deleteNotification=async id=>{try{const r=await fetch(`/api/notifications/${id}`,{method:'DELETE',credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error);setNotifications(a=>a.filter(n=>String(n.id)!==String(id)))}catch(e){notify(e.message||'Obavijest nije moguće ukloniti.')}};
 useEffect(()=>{const handler=e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearchOpen(true)}};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler)},[]);
 const notify=message=>{setNotice(message);window.setTimeout(()=>setNotice(''),3500)};const openWorkerSearchJob=async id=>{try{const r=await fetch(`/api/my-day/jobs/${id}`,{credentials:'include'}),d=await r.json();if(!r.ok)throw new Error(d.error);setWorkerSearchJob(d)}catch(e){notify(e.message||'Radni nalog nije moguće otvoriti.')}};
 const quickSelect=type=>{setNavPopup(null);if(type==='job')setModal(true);else if(type==='term'){go('Raspored',{params:{quick:'term'}})}else if(type==='request'){go('Materijal',{params:{quick:'request'}})}else setQuickCreate(type)};
 const quickSaved=(type,data)=>{
  const map={client:['Novi klijent','Klijenti'],offer:['Nova ponuda','Ponude'],invoice:['Novi račun','Računi'],term:['Novi termin','Poslovi'],material:['Novi materijal','Materijal']};
  const [label,target]=map[type];
  if(type==='client')addClient(data);
  else if(type==='offer')addOffer(data);
  else if(type==='invoice')addInvoice(data);
  else if(type==='term')addJob(data);
  else if(type==='material')addStock(data);
  notify(`${label} je uspješno kreiran.`);
  refreshDashboardData();
  go(target);
 };
 const authSuccess=user=>{setProfile(p=>({...p,...user}));setAuthed(true);setAuthView('login');const route=parseAppLocation(new URL(requestedUrl.current,window.location.origin));setPage(route.page);setRecordIntent(route.id?{id:route.id,filter:route.params.get('filter'),nonce:Date.now()}:null)};
 const logout=async()=>{setNavPopup(null);try{await fetch('/api/auth/logout',{method:'POST',credentials:'include'})}catch{}setAuthed(false);setProfile({name:'',email:'',phone:'',avatar:null});setAuthView('login')};
 const isOwner=profile?.isPlatformOwner||profile?.role==='Platform Owner';
 const go=(p,options={})=>{setPage(current=>{if(p==='AI pomoćnik'&&current!=='AI pomoćnik')previousInternalPage.current=current;return p});setRecordIntent(options.id?{id:String(options.id),filter:options.filter,nonce:Date.now()}:null);navigateApp(p,{id:options.id,params:options.params});setMobile(false)};
 const leaveAssistant=()=>{if(window.history.length>1){window.history.back();return}previousInternalPage.current=null;go('Početna',{replace:true})};
 const openAssistantRecord=(target,id,filter)=>{setRecordIntent({id:id==null?null:String(id),filter,nonce:Date.now()});navigateApp(target,{id,params:filter?{filter}:null});setPage(target);setMobile(false)};
 useEffect(()=>{if(profile?.role==='Radnik na terenu'&&navPopup==='quick')setNavPopup(null)},[profile?.role,navPopup]);
 useEffect(()=>{const sync=()=>{const route=parseAppLocation();setPage(route.page);setRecordIntent(route.id?{id:route.id,filter:route.params.get('filter'),nonce:Date.now()}:route.params.get('filter')?{id:null,filter:route.params.get('filter'),nonce:Date.now()}:null)};window.addEventListener('popstate',sync);return()=>window.removeEventListener('popstate',sync)},[]);
 useEffect(()=>{if(authed&&isOwner&&!ownerNavItems.some(([n])=>n===page)){setPage('Owner pregled');navigateApp('Owner pregled',{replace:true})}if(authed&&!isOwner&&page.startsWith('Owner')){setPage('Početna');navigateApp('Početna',{replace:true})}if(authed&&!isOwner&&hiddenPagesForRole(profile?.role).includes(page)){setPage('Početna');navigateApp('Početna',{replace:true})}},[authed,isOwner,profile?.role,page]);
 const content=useMemo(()=>{
  if(isOwner){
   const ownerScreens={'Owner pregled':<OwnerOverview go={go}/>,'Firme':<OwnerCompanies/>,'Svi korisnici':<OwnerUsers/>,'Pretplate':<OwnerCompanies/>,'Sistem':<OwnerOverview go={go}/>,'Audit zapis':<OwnerAudit/>,'Postavke aplikacije':<OwnerSettings onBrandChange={applyBrand}/>};
   return ownerScreens[page]||ownerScreens['Owner pregled'];
  }
  const screens={
   'Klijenti':<ClientsModule role={profile?.role} openJob={data=>{setPage('Poslovi');setRecordIntent({filter:'create-client',data,nonce:Date.now()});navigateApp('Poslovi')}} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)}/>,
   'Poslovi':profile?.role==='Radnik na terenu'?<FieldWorkerJobs openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)} onActiveCount={setWorkerActiveCount} timezone={companyTimezone} refreshNotifications={()=>loadNotifications(true)}/>:<JobsModule role={profile?.role} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)} timezone={companyTimezone} openClient={id=>{setPage('Klijenti');setRecordIntent({id:String(id),nonce:Date.now()});navigateApp('Klijenti',{id})}}/>,
   'Raspored':profile?.role==='Radnik na terenu'?<FieldWorkerSchedule openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)}/>:<ScheduleModule openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)}/>,
   'Ponude':<OffersModule role={profile?.role} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)} timezone={companyTimezone}/>,
   'Računi':<InvoicesModule role={profile?.role} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)} timezone={companyTimezone}/>,
   'Materijal':<StockModule role={profile?.role} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)}/>,
   'Održavanje':<MaintenanceModule role={profile?.role} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)} timezone={companyTimezone}/>,
   'AI pomoćnik':<AIAssistant onBack={leaveAssistant} onOpenRecord={openAssistantRecord}/>,
   'Izvještaji':<ReportsModule/>,
   'Postavke':<SettingsModule role={profile?.role}/>,
   'Korisnici':<UsersManagement role={profile?.role} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)}/>
  };
  return page==='Početna'?(profile?.role==='Radnik na terenu'?<FieldWorkerDay go={go}/>:profile?.role==='Kancelarija'?<OfficeDashboard openNew={()=>setModal(true)} go={go}/>:<Dashboard openNew={()=>setModal(true)} go={go} notify={notify} profile={profile} refreshKey={dashboardRefreshNonce}/>):screens[page];
 },[page,isOwner,profile,dashboardRefreshNonce,companyTimezone]);

 if(inviteView){
  return <AcceptInvite invite={inviteView} goLogin={()=>{setInviteView(null);setAuthed(false);setAuthView('login');}} brand={brand}/>;
 }

 if(authLoading) return <div className="auth-loading"><ShieldCheck/><strong>Sigurna provjera sesije...</strong></div>;
 if(!authed){
  if(authView==='forgot') return <ForgotPassword goLogin={()=>setAuthView('login')} brand={brand}/>;
  return authView==='login'
   ? <Login onLogin={authSuccess} goRegister={()=>setAuthView('register')} goForgot={()=>setAuthView('forgot')} brand={brand}/>
   : <Register onRegister={authSuccess} goLogin={()=>setAuthView('login')} brand={brand}/>;
 }

 return <div className="app">
  {mobile&&<div className="mobile-overlay" onClick={()=>setMobile(false)}/>}<aside className={`${mobile?'open ':''}${isOwner?'owner-sidebar':''}`}><Logo brand={brand}/><nav><span className="nav-label">{isOwner?'PLATFORMA':'GLAVNI MENI'}</span>{(isOwner?ownerNavItems:navItemsForRole(profile?.role)).map(([name,Icon])=><button className={page===name?'active':''} onClick={()=>go(name)} key={name}><Icon/>{profile?.role==='Radnik na terenu'?(name==='Početna'?'Moj dan':name==='Poslovi'?'Moji poslovi':name==='Raspored'?'Moj raspored':name):name}{!isOwner&&name==='Poslovi'&&(()=>{const count=profile?.role==='Radnik na terenu'?(workerActiveCount??liveJobs.filter(j=>['Novi','Zakazano','U toku'].includes(j.status)).length):liveJobs.filter(j=>j.status!=='Završeno').length;return loading?'':count>0?<em>{count}</em>:null})()}</button>)}</nav><div className="sidebar-bottom">{!isOwner&&<>{profile?.role!=='Radnik na terenu'&&<span className="nav-label">ADMINISTRACIJA</span>}{profile?.role!=='Radnik na terenu'&&<button className={page==='Korisnici'?'active':''} onClick={()=>go('Korisnici')}><UserCog/>Korisnici</button>}{profile?.role!=='Radnik na terenu'&&<button className={page==='Postavke'?'active':''} onClick={()=>go('Postavke')}><Settings/>Postavke firme</button>}{profile?.role!=='Radnik na terenu'&&<div className="help"><div><Zap/></div><strong>Treba vam pomoć?</strong><span>Naš tim je tu za vas.</span><button>Kontaktirajte podršku</button></div>}</>} {isOwner&&<div className="owner-sidebar-note"><ShieldCheck/><div><strong>Owner pristup</strong><span>Globalne ovlasti platforme</span></div></div>}<div className="sidebar-user"><Avatar profile={profile} className="avatar"/><div><strong>{profile.name}</strong><span>{isOwner?'Platform Owner':profile.role||'Administrator'}</span></div><button className="icon-btn logout-btn" title="Odjava" onClick={logout}><LogOut/></button></div></div></aside>
  <main className={isOwner?'owner-main':''}><header><button className="menu-btn" onClick={()=>setMobile(true)}><Menu/></button><button className="global-search global-search-button" onClick={()=>!isOwner&&setSearchOpen(true)}><Search/><span>{isOwner?'Pretraži firme i korisnike...':profile?.role==='Radnik na terenu'?'Pretraži moje poslove…':'Pretraži klijente, poslove, račune...'}</span><kbd>⌘ K</kbd></button><div className="header-actions">
   {!isOwner&&profile?.role!=='Radnik na terenu'&&<div className="header-pop-wrap"><button className={`quick ${navPopup==='quick'?'active':''}`} onClick={()=>setNavPopup(navPopup==='quick'?null:'quick')}><Plus/> Brzo dodaj <ChevronDown/></button>{navPopup==='quick'&&<QuickAddMenu close={()=>setNavPopup(null)} onSelect={quickSelect} role={profile?.role}/>}</div>}
   <div className="header-pop-wrap"><button className={`bell ${navPopup==='notifications'?'active':''}`} onClick={()=>{const next=navPopup==='notifications'?null:'notifications';setNavPopup(next);if(next)loadNotifications()}}><Bell/>{notifications.some(n=>!n.read)&&<i></i>}</button>{navPopup==='notifications'&&<NotificationCenter items={notifications} setItems={setNotifications} close={()=>setNavPopup(null)} go={go} onRead={readNotification} onReadAll={readAllNotifications} onDelete={deleteNotification} loading={notificationsLoading} error={notificationsError} role={profile?.role}/>}</div>
   <div className="header-pop-wrap"><button className={`profile-trigger ${navPopup==='profile'?'active':''}`} onClick={()=>setNavPopup(navPopup==='profile'?null:'profile')}><Avatar profile={profile} className="avatar header-avatar"/><ChevronDown/></button>{navPopup==='profile'&&<ProfileMenu close={()=>setNavPopup(null)} onProfile={()=>setProfileModal(true)} onLogout={logout} profile={profile}/>}</div>
  </div></header>{!loading&&!backendOnline&&<div className="demo-mode-banner"><AlertTriangle/> <span>Nije moguće povezati se na bazu — prikazani podaci možda nisu ažurni, a izmjene se trenutno ne čuvaju trajno.</span><button type="button" className="secondary" onClick={()=>reload().catch(()=>{})}>Pokušaj ponovo</button></div>}<div className="content"><ErrorBoundary key={page}>{content}</ErrorBoundary></div></main>
  {modal&&<JobForm data={{status:'Novi',priority:'Standardno',date:companyTodayEU(),time:'08:00',worker:''}} close={()=>setModal(false)} save={async f=>{const saved=await createJob(f);setModal(false);notify(`Posao ${saved.no||`#${saved.id}`} je sačuvan.`);refreshDashboardData();return saved}}/>} {quickCreate&&<QuickCreateModal type={quickCreate} close={()=>setQuickCreate(null)} onSave={quickSaved} clients={clients}/>} {profileModal&&<ProfileModal close={()=>setProfileModal(false)} onSaved={notify} profile={profile} setProfile={setProfile}/>} {searchOpen&&<GlobalSearch close={()=>setSearchOpen(false)} go={go} role={profile?.role} onOpenWorkerJob={openWorkerSearchJob}/>} {workerSearchJob&&<WorkerOrder job={workerSearchJob} close={()=>setWorkerSearchJob(null)} refresh={async()=>{const r=await fetch(`/api/my-day/jobs/${workerSearchJob.id}`,{credentials:'include'}),d=await r.json();if(!r.ok){setWorkerSearchJob(null);throw new Error(d.error)}setWorkerSearchJob(d)}}/>} {notice&&<div className="toast"><CheckCircle2/><div><strong>Uspješno</strong><span>{notice}</span></div><button onClick={()=>setNotice('')}><X/></button></div>}
 </div>
}

export default function App(){
 return <DataProvider><AppShell/></DataProvider>;
}