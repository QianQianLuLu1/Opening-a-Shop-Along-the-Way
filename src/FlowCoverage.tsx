import {useState} from 'react'
import {amount,type Project} from './project'
import {openDialog,selectSite,useProjects} from './projectStore'
import {flowCoverage,flowTrend,samplingPeriods} from './flowReview'
import FeedBindings from './FeedBindings.tsx'
import './flowCoverage.css'
import './sampleEvidence.css'

function TrafficChange({p,id}:{p:Project,id:string}){
 const {start,previousEnd,recent,end,groups}=flowTrend(p,id)
 const cells=groups.flatMap(g=>g.cells)
 const comparable=cells.filter(cell=>cell.delta!=null).length
 const peak=Math.max(1,...cells.flatMap(c=>[c.before??0,c.after??0]))
 return <details className="flow-change" open={comparable>0}>
   <summary>近 14 天客流变化 · {comparable?'有 '+comparable+' 个时段可比':'待补足同时段采样'}</summary>
   <p>前期 {start} 至 {previousEnd}，近期 {recent} 至 {end}。同一起始时刻两期各采样至少 2 天才纳入，按时刻等权计算每 15 分钟平均人次。未采集不按零人次计算。</p>
   <div className="flow-change-grid">{groups.map(g=>
     <section key={g.label} aria-label={g.label+'客流变化'}>
       <h4>{g.label}</h4>
       {g.cells.map(c=><div key={c.label} className="flow-period">
         <div><b>{c.label}</b>{c.delta==null?<small>缺少可比采样</small>:
           <strong data-loss={c.delta<0}>{c.delta===0?'持平':(c.delta>0?'增加 ':'减少 ')+amount(Math.abs(c.delta))+' 人次'}</strong>}
         </div>
         {c.delta!=null&&<>
           {[c.before,c.after].map((value,index)=><div className="flow-level" key={index}>
             <span>{index?'近期':'前期'}</span>
             <i aria-hidden="true"><i style={{width:(value??0)/peak*100+'%'}}/></i>
             <span>{amount(value)} 人次</span>
           </div>)}
           <small>共同起始时间 {c.common.join('、')} · {c.sources.length>1?'有 '+c.sources.length+' 个来源，请核对统计口径':c.sources[0]}</small>
         </>}
       </div>)}
     </section>)}
   </div>
 </details>
}

export default function FlowCoverage({p}:{p:Project}){
 const selected=useProjects(s=>s.selected)
 const [choice,choose]=useState('')
 const site=p.shops.find(s=>s.id===selected)??p.shops[0]
 if(!site)return <p className="v5-note">添加铺位后，即可查看最近 30 天的门前客流采样情况。</p>
 const {days,count,latest,groups}=flowCoverage(p,site.id)
 const cells=groups.flatMap(group=>group.cells.map(cell=>({
   label:group.label+' '+cell.suggested,time:cell.suggested,days:cell.days,group:group.label
 })))
 const missing=cells.filter(cell=>cell.days<2).sort((a,b)=>a.days-b.days)
 const suggestion=missing.find(x=>x.label===choice)??missing[0]
 return <section className="flow-coverage" aria-label="门前客流采样覆盖">
   <FeedBindings p={p} kind="flow"/>
   <div className="v5-line">
     <h3>近 30 天门前采样{p.demo?' · 模拟':''}</h3>
     <select aria-label="查看铺位采样" value={site.id} onChange={e=>{selectSite(e.target.value);choose('')}}>
       {p.shops.map(s=><option key={s.id} value={s.id}>{s.id} · {s.name}</option>)}
     </select>
   </div>
   <p aria-live="polite"><b>{days} 天 · {count} 次 · 已覆盖 {cells.filter(x=>x.days).length} / {cells.length} 个时段</b>{latest?
     '　最近一次 '+latest.date+' '+latest.time+' · 来源 '+latest.source:'　尚无门前采样记录'}</p>
   <table aria-label="按采样开始时间统计的平均人次">
     <thead><tr><th scope="col">日期</th>{samplingPeriods.map(t=>
       <th scope="col" key={t.label}>{t.label}<small>{t.start.slice(0,2)}–{t.end.slice(0,2)} 时</small></th>)}
     </tr></thead>
     <tbody>{groups.map(group=><tr key={group.label}>
       <th scope="row">{group.label}</th>
       {group.cells.map(cell=><td key={cell.label}>
         {cell.average==null?<span>未采集</span>:<><b>{amount(cell.average)} 人次</b><small>{cell.days} 天 · {cell.count} 次</small></>}
       </td>)}
     </tr>)}</tbody>
   </table>
   <p>按开始时间分组，显示每 15 分钟的平均人次。实测无人经过记为 0，未采集的时段不参与计算。</p>
   {suggestion&&<div className="flow-suggest">
     <label>建议补采
       <select aria-label="建议补采时段" value={suggestion.label} onChange={e=>choose(e.target.value)}>
         {missing.map(x=><option key={x.label} value={x.label}>{x.label} · {x.days?'再补一天':'未采集'}</option>)}
       </select>
     </label>
     <button type="button" className="v5-text" onClick={()=>{
       selectSite(site.id)
       openDialog('flow','sample/'+suggestion.time+'/'+suggestion.group)
     }}>补录已观察的时段</button>
     <small>请按实测日期和开始时间填写。同类日期至少两个时段各满两天，才可比较营业时段。</small>
   </div>}
   <TrafficChange p={p} id={site.id} key={site.id}/>
 </section>
}
