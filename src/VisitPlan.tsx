import {useMemo} from 'react'
import {ArrowUpRight,Download,Footprints,MapPinned} from 'lucide-react'
import {amount,yuan,type Priority,type Project,type Listing} from './project'
import {profiles} from './types'
import {evaluateLeads,selectVisits,visitSummary} from './recommendations'
import {destinations,type Criteria,type Option,type Anchor} from './selectionAreas'
import {regionInfo} from './placeNames'
import {OfficialSources} from './OfficialSources'
import {download} from './projectReport'
import {standAlone} from './store'
import {BusyLabel,ReorderGroup} from './Feedback'
import {visitDecision} from './decisionSummary'
import DecisionNote from './DecisionNote'
import PriorityPicker from './PriorityPicker'
import {priorityNames,priorityRule} from './priority'

function directions(from:Anchor,to:Anchor){
 const place=(x:Anchor)=>[x.lng.toFixed(6),x.lat.toFixed(6),encodeURIComponent(x.name.replace(/,/g,'，'))].join(',')
 return 'https://uri.amap.com/navigation?from='+place(from)+'&to='+place(to)+'&mode=walk&coordinate=gaode&src=shunlu'
}

type Props={items:Project[],originals:Project[],criteria:Criteria,options?:Option[],receipts?:string[],
 saving?:{area:string,lead?:Listing},choose:(area:string,lead?:Listing)=>void,revise:()=>void,onPriority:(value:Priority)=>void}
export default function VisitPlan({items,originals,criteria:c,options,receipts,saving,choose,revise,onPriority}:Props){
 const reviews=useMemo(()=>evaluateLeads(items,originals),[items,originals])
 const priority=c.priority??'profit'
 const best=selectVisits(reviews,priority)
 const order=best.map(r=>r.p.id+':'+r.lead.id)
 const rule=priorityRule(priority,'visit')
 const skipped=reviews.filter(r=>r.problems.length)
 const profile=profiles[c.industry]
 const demo=items[0].demo
 const routes=items.map(p=>{
   const a=p.selection!.areas.find(a=>a.name===p.area)!
   const walk=options?.find(x=>x.summary.name===a.name)?.walk
   const route=walk?walk.from.name+' → '+walk.to.name:'从附近'+profile.from+'步行至'+destinations[c.industry]+'入口'
   return {a,walk,route}
 })
 const instructions='核对出租公告和物业报价。沿途记录空铺、转让费、同业与过街障碍。工作日和周末各选相同时段，记录每 15 分钟的门前人次。'
 function save(){
   const lines=[(demo?'模拟练习 · ':'')+c.city+' · '+profile.store+'考察清单',
     '最多 '+c.count+' 家，总月租上限 '+yuan(c.budget)+(c.cash!=null?'，可用资金 '+yuan(c.cash):'')+'。',
     '考察排序 · '+priorityNames[priority]+'。'+rule+'排序仅用于安排考察，不改变铺位综合评分。',
     ...(best.length?['稳定结余和订单少 20% 的试算均计入已填分流和已采用的压力条件。']:[]),
     ...best.flatMap((x,i)=>[(i+1)+'  '+visitSummary(x),x.lead.source+' · '+x.lead.date+'　'+x.risk.join('，')]),
     ...(best.length?[]:['暂无符合条件的确认报价，以下为考察方向。']),
     ...routes.map(({a,route})=>a.name+' · '+route+'（'+(a.anchor?'参照地标 '+a.anchor:a.source)+'）'),
     instructions,'仅供考察，先核实租金、合同、开店许可和经营假设。']
   download(c.city+'看铺清单.md',lines.map(x=>x.replace(/[|<>\r\n\\[\]*`]/g,' ')).join('\n\n'))
 }
 return <section className="v9-plan" aria-label="考察建议">
  <div className="v9-heading">
    <h2>{best.length?'优先考察这 '+best.length+' 处铺位':'先去哪里找铺'}</h2>
    {best.length>0&&<PriorityPicker value={priority} scope="visit" onChange={onPriority} disabled={!!saving}/>}
    <button className="v5-text" onClick={save}><Download size={15}/>下载考察清单</button>
  </div>
  {receipts?.length?<p className="v8-note">本次已查询 {receipts.join('、')}</p>:null}
  {best.length?<><p className="v8-note priority-rule" role="status">{rule}{c.strictPayback?'仅展示按当前假设可按期回本的铺位。':''}已计入分流和采用的压力条件。考察顺序不改变综合评分。</p>
   <ReorderGroup className="v9-choices" order={order}>{best.map((r,i)=><article key={order[i]} data-order-id={order[i]}>
     <div className="v9-choice-name"><span>{i+1}</span><h3>{r.lead.name}</h3></div>
     <p>{r.p.area} · {r.lead.area==null?'面积待核实':amount(r.lead.area)+' ㎡'} · 月租 {yuan(r.lead.rent)} · 日均 {amount(r.daily)} 单试算</p>
     <div className="v9-money"><div>稳定月结余<b>{yuan(r.monthly)}</b></div><div>日保本<b>{r.breakEven==null?'待核':r.breakEven+' 单'}</b></div><div>{r.estimated?'预估回本期':'回本期'}<b>{r.payback==null?'待补投入':amount(r.payback)+' 月'}</b></div></div>
     <DecisionNote decision={visitDecision(r)} downside={r.downside}/>
     <details><summary>测算依据和待核事项</summary>
      <p>{r.lead.address||'地址待补充'} · {r.lead.source} · {r.lead.date}</p>
      <p>{r.estimated?'预估投入':'一次性投入'} {yuan(r.investment)}，含周转的建议备款 {yuan(r.needed)}。按铺位资料或本次条件试算。</p>
      <p>按基准日单量的 80%、100%、120% 试算，月结余依次为 {r.scenarios.map(x=>yuan(x)).join('、')}。这三档和日保本单量均未计入分流与额外压力。</p>
      {r.risk.length>0&&<p>{r.risk.join('，')}。</p>}
     </details>
     <button className="v9-open" disabled={!!saving} aria-busy={saving?.lead===r.lead} onClick={()=>choose(r.p.area,r.lead)}>
      <BusyLabel busy={saving?.lead===r.lead} label="保存中…">{demo?'查看模拟评分':'加入候选并查看'} <ArrowUpRight size={15}/></BusyLabel>
     </button>
   </article>)}</ReorderGroup></>:<p className="v8-note">暂无符合条件的已核实铺位。先按{profile.scene}的场景走一遍，记录在租信息和通行条件。下方地点仅供考察。</p>}
  {skipped.length>0&&<details className="v9-rejected"><summary>有 {skipped.length} 条线索未入选</summary>
   {skipped.slice(0,20).map(r=><p key={r.p.id+r.lead.id}>{r.p.area} · {r.lead.name}　{r.problems.join('，')}</p>)}
   {skipped.length>20&&<p>其余请在对应商圈的商铺招租页查看。</p>}
  </details>}
  <details className="v9-itinerary" open={!best.length}><summary><Footprints size={17}/>找铺路线与核实清单</summary>
   <div className="v9-walks">{routes.map(({a,walk,route})=>{
    const id=regionInfo(c.city).stations[a.name]
    return <div key={a.name}><b><MapPinned size={16}/>{a.name}</b>
      <p>{route}</p>
      {walk&&!standAlone?<a href={directions(walk.from,walk.to)} rel="noopener noreferrer" target="_blank">在高德规划步行 <ArrowUpRight size={13}/></a>:
       <small>{a.anchor?'以'+a.anchor+'为参照，':'建议走法，'}现场核实出入口和路线。{id&&!standAlone&&<a href={'https://www.geonames.org/'+id+'/'} target="_blank" rel="noreferrer">地标资料</a>}</small>}
    </div>
   })}</div>
   <p>{instructions}</p>
   {!demo&&<OfficialSources city={c.city} area={c.district??(items[0].area==='全市待选片区'?'':items[0].area)} offline={standAlone}/>}
  </details>
  {!demo&&!best.length&&<button className="v5-text" onClick={revise} disabled={!!saving}>补充报价或粘贴招租公告</button>}
 </section>
}
