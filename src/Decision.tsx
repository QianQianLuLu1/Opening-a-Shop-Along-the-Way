import {ArrowRight, Check, Target, SlidersHorizontal, Navigation, ChartNoAxesCombined, MapPin, ChevronRight} from 'lucide-react'
import {openDialog,useProject} from './projectStore'
import {yuan,profitOutdated} from './project'
import {ui,useApp} from './store'
import {ChangeMark} from './Feedback'
import {currentPlan, distance, duration, existingSummary, label, money, profileFor, profiles} from './types'
import type {Data,Industry,Point,Strategy} from './types'
import './decision.css'

export function IndustrySwitch(){
 const {data,busy,pending,checking,switchIndustry}=useApp()
 return <select aria-label="开店业态" className="v5-industry" value={data!.network.customProfile?'current':data!.network.industry} disabled={busy||pending||checking}
    onChange={e=>e.target.value==='custom'?openDialog('create','custom'):switchIndustry(e.target.value as Industry)}>
   {data!.network.customProfile&&<option value="current" disabled>{data!.network.customProfile.name}</option>}
   {Object.entries(profiles).map(([k,p])=><option key={k} value={k}>{p.name}</option>)}
   <option value="custom">自定义业态…</option>
 </select>
}
export function StrategySwitch(){
 const {data,draft,show,busy:working,pending,change,tour}=useApp()
 const busy=working||!!tour
 const {settings:s,result:r}=data!
 const stale=profitOutdated(useProject(data!),data!)
 const same=label(r.best)===label(r.balanced)
 const cost=r.balanced.rent-r.best.rent
 const gain=r.balanced.gain-r.best.gain
 return <div className="strategies">
  <div className="strategy-head"><b>推荐策略</b><button type="button" disabled={!!tour} onClick={()=>show('options')}><SlidersHorizontal size={13}/>调整权重</button></div>
  <div role="group" aria-label="推荐策略" data-surface="segment" className="strategy-pair" data-choice={draft?.strategy??s.strategy}>
   {(['coverage','balanced'] as Strategy[]).map(k=>{
    const choice=k==='coverage'?r.best:r.balanced
    return <button type="button" key={k} disabled={busy||pending} aria-pressed={k===s.strategy} onClick={()=>k!==s.strategy&&change({strategy:k})}>
      <span>{k==='coverage'?'覆盖优先':'综合权衡'}{k===s.strategy&&<Check size={14}/>}</span>
      <strong><ChangeMark value={label(choice)}>{label(choice)}</ChangeMark></strong>
      <small>{choice.gain} 条 · {money(choice.rent)}元</small>
    </button>
   })}
  </div>
  <button type="button" disabled={busy||pending} aria-pressed={s.strategy==='profit'} className="strategy-profit" onClick={()=>openDialog('preview','profit')}>
    <span>盈利优先</span><strong>{stale?'重新核对':r.profit.earnings?label(r.profit):'核对收支'}</strong>
    <small>{stale?'假设已更改':r.profit.earnings?'月余 '+yuan(r.profit.earnings.monthly):'按月结余选店'}</small><ChevronRight size={14}/>
  </button>
  {stale?<p className="warn">上次盈利排名按原假设计算，请重新核对。</p>:s.strategy==='profit'?<p className={r.profit.earnings?'strategy-note':'warn'}>{r.profit.earnings?
   '预计月营收 '+yuan(r.profit.earnings.revenue)+' · 建议备款 '+yuan(r.profit.earnings.needed):r.profitReason}</p>:
  <button type="button" className="strategy-note" onClick={()=>ui({deltaAgainst:same?'baseline':'other',topic:'delta',panel:'map',focus:undefined})}>
   {same?'两套方案一致，查看与单店排名的差异':('综合方案'+(gain?'覆盖'+(gain>0?'多 ':'少 ')+Math.abs(gain)+' 条':'覆盖条数相同')+'，'+(cost?'月租'+(cost>0?'增加 ':'节省 ')+Math.abs(cost).toLocaleString('zh-CN')+' 元':'月租相同'))}
   <ArrowRight size={13}/></button>}
  {r.context.notes.length>0&&<p className="warn">{r.context.notes.join('')}</p>}
 </div>
}
export function EarlyResult({data}:{data:Data}){
 const b=data.result.best
 return <section className="early-result" role="status"><Target size={23}/><h3>{data.network.area} · 覆盖测算已完成</h3>
 <strong>{label(b)}</strong><p>{data.settings.count===0?existingSummary(data.result):<>可确认新增 {b.gain} 条，合计月租 {money(b.rent)}元。</>}</p>
 <p>正在核验周边配套和地图授权。完成后可对照综合方案。</p></section>
}
export function QuickEvidence({data}:{data:Data}){
 const {network:n,result:r}=data
 const b=currentPlan(data), ids=b.ids
 if(!ids.length)return null
 const added=b.covered.filter(x=>!r.baseline.covered.includes(x)).length
 const lost=r.baseline.covered.filter(x=>!b.covered.includes(x)).length
 return <section className="quick-evidence">
   <button type="button" onClick={()=>ui({deltaAgainst:'baseline',topic:'delta',panel:'map',focus:undefined})}><ChartNoAxesCombined size={15}/>与单店排名对照<ChevronRight size={14}/></button>
   <div><span>新获得 <b>+{added}</b></span><span>未保留 <b>−{lost}</b></span><span>净变化 <b>{added-lost>0?'+':''}{added-lost}</b></span></div>
   <p>{profileFor(n).from} → {profileFor(n).to} · 共 {r.total} 条样本</p>
 </section>
}
export function SiteEvidence({data,point}:{data:Data,point:Point}){
 const {network:n,result:r}=data, c=r.context.sites[point.id]
 const {show,traceRoute}=useApp()
 const plan=currentPlan(data)
 const solo=plan.ids.includes(point.id)?r.routes.filter(row=>plan.covered.includes(row.id)&&
   plan.ids.every(id=>id===point.id||row.via[id]==null||row.via[id]!>data.settings.limit)):undefined
 const list=(items:Point[])=>items.map(x=>({x,d:distance(x,point)})).filter(({d})=>d<=500).sort((a,b)=>a.d-b.d)
 const rivals=c.rivals==null?[]:list(n.competitors.filter(p=>!p.observed)),amenities=list(n.amenities.filter(x=>x.group&&c.counts[x.group]!=null))
 const brands=new Map<string,number>()
 for(const {x} of rivals) brands.set(x.brand||'未标品牌',(brands.get(x.brand||'未标品牌')??0)+1)
 const reveal=(topic:'amenities'|'rivals'|'value'|'heat',id=point.id,group?:string)=>{
   show()
   ui({focus:{id,site:point.id,group},topic,panel:'map',view:'desk'})
 }
 const directions=Object.entries(c.counts)
 return <section className="site-evidence">
   <div className="evidence-head"><h3>区位评估</h3><button type="button" onClick={()=>reveal('value')}><Navigation size={14}/>定位到街区</button></div>
   <div className="context-stats"><span>最近起点步行<b>{c.walking==null?'待核实':duration(c.walking)}</b></span>
   <span>最近同业直距<b>{c.nearest!=null?c.nearest+' 米':c.rivals==null?'待核实':'圈内未检出'}</b></span>
   <span>综合系数<b>{data.settings.exclude.includes(point.id)?'已排除':c.factor.toFixed(3)}</b></span></div>
   {solo&&<details className="site-impact"><summary>当前组合中，只有 {point.id} 能确认新增的路线 · {solo.length} 条</summary>
     <p>保持其他门店不变，移除 {point.id} 后，确认新增将从 {plan.gain} 条降至 {plan.gain-solo.length} 条。</p>
     {solo.map(row=><button className="context-row" type="button" key={row.id} onClick={()=>traceRoute(row.id,point.id)}>
       <span>{n.exits.find(p=>p.id===row.exit)?.name} → {n.offices.find(p=>p.id===row.office)?.name}</span>
       <small>+{duration(row.via[point.id]!)}</small><ChevronRight size={14}/></button>)}
   </details>}
   <div className="evidence-head"><h3>500 米周边</h3><button type="button" onClick={()=>reveal('heat')}>看需求热力 <ArrowRight size={13}/></button></div>
   <div className="context-chips">{directions.map(([name,count])=><button type="button" key={name} onClick={()=>reveal('amenities',point.id,name)}>{name} <b>{count??'未知'}</b></button>)}
   <button type="button" onClick={()=>reveal('rivals')}>竞品 <b>{c.rivals??'未知'}</b></button></div>
   {!!brands.size&&<p>同业分布　{Array.from(brands,([name,num])=>name+' × '+num).join('，')}</p>}
   {([['同业样本',rivals,'rivals'],['配套样本',amenities,'amenities']] as const).map(([title,items,t])=>
    items.length>0&&<details key={title}><summary>{title} · {items.length} 处</summary>
      {items.map(({x,d})=><button type="button" className="context-row" key={x.id} onClick={()=>reveal(t,x.id)}><MapPin size={13}/><span>{x.name}</span><small>{d} 米</small></button>)}
    </details>)}
   <p>周边按直线半径统计。配套按类别覆盖率计算，竞品越近，对综合系数的影响越大。以实际入口和到店路径为准。</p>
 </section>
}
export function ComparisonTable({data}:{data:Data}){
 const {result:r}=data
 return <div className="compare-grid"><table><thead><tr><th>策略</th><th>组合</th><th>新增</th><th>月租</th><th>综合值</th></tr></thead>
 <tbody>{[r.best,r.balanced].map((p,i)=><tr key={i}><td>{i?'综合权衡':'覆盖优先'}</td><td>{label(p)}</td><td>{p.gain} 条</td><td>{money(p.rent)}</td>
 <td>{(i?r.context.balancedValue:r.context.coverageValue).toFixed(2)}</td></tr>)}
 {r.profit.earnings&&<tr><td>盈利优先</td><td>{label(r.profit)}</td><td>{r.profit.gain} 条</td><td>{money(r.profit.rent)}</td><td>{r.context.profitValue?.toFixed(2)}</td></tr>}
 </tbody></table>
 {r.profit.earnings&&<p>盈利优先按分流后稳定月结余排序，首选组合预计每月结余 {yuan(r.profit.earnings.monthly)}。</p>}
 {data.settings.count===0?<p>开店上限为 0 家，各策略仅评估已有覆盖。{existingSummary(r)}</p>:
 <p>每条新增路线只计一次，取可服务门店的最高综合系数乘以路线权重后求和。有效权重比为 {r.context.weights.join(' / ')}（覆盖、配套、竞争）。</p>}
 {r.context.notes.map(note=><p key={note}>{note}</p>)}</div>
}
