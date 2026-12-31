import {useEffect,useId,useMemo,useState} from 'react'
import {CalendarClock,ChevronDown,RefreshCw} from 'lucide-react'
import {BusyLabel,Reveal} from './Feedback'
import {amount,today,yuan,type Project} from './project'
import {localRead,localWrite,openDialog,useProjects} from './projectStore'
import {historyLimit,monitorSnapshot,readReviews,recordReview,reviewStatus,trendRows,trendSeries,type AreaSnapshot} from './areaMonitor.ts'
import './areaMonitor.css'

function limits(s:AreaSnapshot){
 const area=s.minArea!=null&&s.maxArea!=null?amount(s.minArea)+'–'+amount(s.maxArea)+' ㎡':
   s.minArea!=null?'至少 '+amount(s.minArea)+' ㎡':s.maxArea!=null?'至多 '+amount(s.maxArea)+' ㎡':'不限面积'
 return yuan(s.budget)+' / 月 · '+area
}
const figures=[
 {name:'预算内在租',key:'affordable',unit:' 处'},
 {name:'有效报价',key:'available',unit:' 处'},
 {name:'月租中位数',key:'median',unit:'元'},
 {name:'营业中竞品样本',key:'rivals',unit:' 家'}
] as const
type Figure=typeof figures[number]
function figure(s:AreaSnapshot,f:Figure){
 const value=s[f.key]
 return value==null?'待核实':f.key==='median'?yuan(value):amount(value)+f.unit
}
function difference(now:AreaSnapshot,last:AreaSnapshot,f:Figure,criteriaChanged:boolean){
 if(criteriaChanged&&f.key!=='rivals')return ''
 const a=now[f.key],b=last[f.key]
 if(a==null||b==null)return ''
 if(a===b)return ' · 持平'
 const delta=Math.round((a-b)*100)/100
 return ' · '+(delta>0?'增加 ':'减少 ')+amount(Math.abs(delta))+f.unit
}
function TrendChart({rows,f,index}:{rows:AreaSnapshot[],f:Figure,index:number}){
 const {peak,runs}=trendSeries(rows,f.key)
 const x=(n:number)=>5+170*n/(rows.length-1)
 const y=(n:number)=>51-46*n/(peak||1)
 const name=f.key==='available'?'有效报价样本数':f.name
 return <div>
   <span>{name}</span>
   <b>{figure(rows[index],f)}</b>
   {runs.length?<svg viewBox="0 0 180 56" role="img"
     aria-label={name+'，'+rows.map(row=>row.date+' '+figure(row,f)).join('，')}>
     <path d="M5 5H175M5 28H175M5 51H175" stroke="#dae6e1" strokeDasharray="3 2"/>
     <path d={'M'+x(index)+' 2V54'} stroke="#af7950" strokeDasharray="2 2"/>
     {runs.map(run=><g key={run[0].index}>
       {run.length>1&&<polyline points={run.map(p=>x(p.index)+','+y(p.value)).join(' ')} fill="none"
         stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/>}
       {run.map(p=><circle key={p.index} cx={x(p.index)} cy={y(p.value)} r={index===p.index?3.6:2}
         stroke="currentColor" fill={index===p.index?'white':'currentColor'}>
         <title>{rows[p.index].date+' · '+figure(rows[p.index],f)}</title>
       </circle>)}
     </g>)}
   </svg>:<small>这段时间暂无记录</small>}
 </div>
}
function Trends({history,now}:{history:AreaSnapshot[],now:AreaSnapshot}){
 const rows=trendRows(history,now)
 const [date,choose]=useState('')
 if(rows.length<2)return <p className="am-no-trend">商圈趋势 · 已保存 {rows.length} 个复查日。用相同的月租预算和面积条件，在至少两个不同日期保存复查后即可查看趋势。</p>
 const index=rows.findIndex(s=>s.date===date)
 const selected=index<0?rows.length-1:index
 return <section className="am-trends" aria-label="商圈趋势">
   <div className="v5-line">
     <div><strong>商圈趋势</strong> · {rows.length} 个复查日
       <p>{rows[0].date} 至 {rows.at(-1)!.date}</p>
     </div>
     <label>查看复查日 <select value={rows[selected].date} onChange={e=>choose(e.target.value)}>
       {rows.map(s=><option key={s.date}>{s.date}</option>)}
     </select></label>
   </div>
   <div className="am-charts">{figures.map(f=><TrendChart key={f.key} rows={rows} f={f} index={selected}/>)}</div>
   <small>只看与当前预算、面积条件相同的已保存记录，同日取最后一次。按复查日等距排列，竖虚线标出所选日期。各图从零起算，缺少样本时断开。</small>
 </section>
}
function History({rows}:{rows:AreaSnapshot[]}){
 return <details className="am-history">
  <summary>复查历史 · {rows.length} 次</summary>
  <div className="v5-scroll" tabIndex={0} role="region" aria-label="本机复查历史">
   <table><thead><tr><th>复查日期</th><th>月租预算与面积</th>{figures.map(f=><th key={f.name}>{f.name}</th>)}<th>过期报价</th></tr></thead>
   <tbody>{rows.map((s,i)=><tr key={i}>
    <td>{s.date}</td><td>{limits(s)}</td>{figures.map(f=><td key={f.name}>{figure(s,f)}</td>)}<td>{s.expired} 处</td>
   </tr>)}</tbody></table>
  </div>
 </details>
}

function Monitor({p}:{p:Project}){
 const id=useId(),key='monitor/'+p.id
 const [open,show]=useState(false)
 const [revision,reload]=useState(0)
 const [history,remember]=useState<AreaSnapshot[]>([])
 const [state,setState]=useState<'reading'|'ready'|'saving'|'error'>('reading')
 const [notice,tell]=useState('')
 const asOf=today()
 const now=useMemo(()=>monitorSnapshot(p,asOf),[p,asOf])
 const previous=history[0],interval=p.reviewDays??30
 const {nextDate,changed,criteriaChanged,duplicate,due,future}=reviewStatus(now,previous,interval)
 const busy=state==='reading'||state==='saving'
 useEffect(()=>{
   let active=true
   localRead('meta',key).then(data=>{
     if(!active)return
     remember(readReviews(data,p.demo))
     setState('ready')
   }).catch(()=>{
     if(!active)return
     tell('无法读取本机复查历史，仍可查看当前资料。请检查浏览器存储后重试。')
     setState('error')
   })
   return ()=>{active=false}
 },[key,p.demo,revision])
 function refresh(){
   tell('')
   setState('reading')
   reload(n=>n+1)
 }
 async function save(){
   if(state!=='ready'||duplicate||future)return
   setState('saving')
   tell('')
   async function commit(){
     const stored=readReviews(await localRead('meta',key),p.demo)
     if(JSON.stringify(stored)!==JSON.stringify(history)){
       remember(stored)
       tell('其他页面更新了复查历史，请核对后再次保存。')
       return
     }
     if(useProjects.getState().projects[p.id]?.value!==p||today()!==asOf){
       tell('项目或日期发生变化，请重新核对当前资料。')
       return
     }
     const next=recordReview(stored,now)
     await localWrite('meta',key,next)
     remember(next)
     tell('已保存到本机。')
   }
   try{
     if(navigator.locks)await navigator.locks.request(key,commit)
     else await commit()
     setState('ready')
   }catch{
     tell('未能保存复查，请检查浏览器存储空间后重新读取。')
     setState('error')
   }
 }
 const updates=[due&&'已到复查日',now.expired>0&&now.expired+' 处报价过期',now.reviewable>0&&now.reviewable+' 处需复核',
   criteriaChanged?'筛选条件有变化':changed&&'商圈资料有变化'].filter(Boolean)
 const status=state==='error'?'本机存储异常':future?'请核对本机日期':state==='reading'?'正在读取本机记录…':
   updates.join(' · ')||(previous?'下次复查 '+nextDate:'保存首次记录后可追踪变化')
 const urgent=due||now.expired>0||now.reviewable>0||future||state==='error'
 return <section className="area-monitor" aria-label="商圈复查">
  <div className="am-header">
   <strong><CalendarClock size={16} aria-hidden="true"/>商圈复查</strong>
   <span className={urgent?'am-warning':''} role="status">{status}</span>
   <button className="v5-text" aria-expanded={open} aria-controls={id} disabled={busy} onClick={()=>{
     if(!open)refresh()
     show(!open)
   }}>{open?'收起复查':'刷新并查看'}<ChevronDown size={15} aria-hidden="true"/></button>
  </div>
  <div id={id}><Reveal>{open&&<div className="am-body">
   <p>{p.demo?'模拟练习 · ':''}{p.area} · {asOf} · {limits(now)}。只比较本项目的本机资料。</p>
   {criteriaChanged&&previous&&<p className="am-warning">上次条件为 {limits(previous)}。预算或面积已变，请分别核对两次结果。</p>}
   <div className="am-figures">
    {figures.map(f=><div key={f.name}><span>{f.name}</span>
     <b>{figure(now,f)}</b>
     {previous&&<small>上次 {figure(previous,f)}{difference(now,previous,f,criteriaChanged)}</small>}
    </div>)}
   </div>
   <p>近 30 天确认在租且面积相符的报价计入中位数，含超预算报价。
    {now.quoteDate?'最近有效报价 '+now.quoteDate+'。':'暂无有效报价。'}
    {previous?.quoteDate&&previous.quoteDate!==now.quoteDate&&'上次报价日期 '+previous.quoteDate+'。'}
    {now.reviewable>0&&now.reviewable+' 处仍计入统计，已超过项目设定的 '+interval+' 天复核间隔。'}
    {now.expired>0&&now.expired+' 处需刷新报价。'}{now.unverified>0&&now.unverified+' 处需核对租金、日期或出租条件。'}</p>
   <p>竞品按分店标识合并，未填标识时按店名合并，取最近调查的营业状态。样本变化不能证明实际开店或停业。
    {now.surveyDate&&'最近调查 '+now.surveyDate+'。'}
    {previous?.surveyDate&&previous.surveyDate!==now.surveyDate&&'上次调查日期 '+previous.surveyDate+'。'}
    {now.unknownRivals>0&&now.unknownRivals+' 家状态待核实。'}</p>
   {previous&&<p>上次复查 {previous.date}，每 {interval} 天提醒一次。{future?'请先核对本机日期。':due?'请核对报价和竞品再保存。':''}</p>}
   {state!=='error'&&state!=='reading'&&<Trends history={history} now={now}/>}
   {!!history.length&&<History rows={history}/>}
   <div className="am-footer">
    <small>本机保留最近 {historyLimit} 次摘要，项目备份和团队同步不含这些记录。</small>
    <div className="v5-actions">
     {!p.demo&&<button className="v5-text" disabled={busy} onClick={()=>openDialog('sources','listings')}>更新招租资料</button>}
     <button className="v5-btn" disabled={busy} onClick={refresh}><RefreshCw size={14} aria-hidden="true"/>重新读取</button>
     <button className="v5-btn main" disabled={state!=='ready'||duplicate||future} aria-busy={state==='saving'} onClick={()=>void save()}>
      <BusyLabel busy={state==='saving'} label="正在保存…">{duplicate?'今日已保存相同记录':'确认保存复查'}</BusyLabel>
     </button>
    </div>
   </div>
   {notice&&<p role={state==='error'?'alert':'status'} className={state==='error'?'am-warning':''}>{notice}</p>}
  </div>}</Reveal></div>
 </section>
}

export default function AreaMonitor({p}:{p:Project}){
 const stored=useProjects(s=>!!s.projects[p.id])
 return stored?<Monitor key={p.id} p={p}/>:null
}
