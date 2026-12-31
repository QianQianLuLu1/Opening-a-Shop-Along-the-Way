import {useLayoutEffect,useMemo,useRef} from 'react'
import {ArrowRight,CheckCircle2,ClipboardList,PenLine,Plus,TriangleAlert} from 'lucide-react'
import {amount,yuan,type Project} from './project'
import {explainScore,scoreLabel,scoreMethod,scoreSites,scoreText,paybackText,verification,type SiteScore} from './scoreSites'
import {go,openDialog,saveProject,selectSite,useProjects} from './projectStore'
import {reviewState,checkNames} from './opening'
import {shopFinance} from './businessMath'
import type {Data} from './types'
import {ChangeMark,PanelMotion,ReorderGroup} from './Feedback'
import {isReduced,segment} from './motion'
import {downsideText,scoreDecision} from './decisionSummary'
import DecisionNote from './DecisionNote'

function Review({p,row:r,comparison}:{p:Project,row:SiteScore,comparison:string}){
 const {shop:s,opening}=r
 const {pending,failed}=reviewState(p,s)
 const questions=verification(r)
 const scenario=s.rent==null?null:shopFinance(s.id,s.rent,p.ops,s)
 const keyStats=[
   ['每日保本',opening.breakEven==null?s.rent==null?'待补充':'不可达':amount(opening.breakEven)+' 单'],
   ['稳定月结余',yuan(r.monthly)],[r.estimated?'预估回本期':'回本期',paybackText(r)],['建议备款',yuan(r.needed)],
   ['实际月租',yuan(s.rent)],['建议月租上限',!r.negotiable?'暂停谈租':opening.offer==null&&!opening.incomplete?'免租仍不足':yuan(opening.offer)]
 ]
 const review=()=>{selectSite(s.id);useProjects.setState({propertyTab:'checks'})}
 return <div className="v8-detail v5-panel">
   <div className="v5-line"><div><h2>{s.name}</h2><p>报价来自 {s.source||'待核实来源'} · {s.date||'日期待补充'}</p></div>
     <button className="v5-btn" onClick={()=>openDialog('shop',s.id)}><PenLine size={15}/>编辑铺位</button></div>
   <DecisionNote decision={scoreDecision(r)} downside={r.downside}/>
   <div className="v8-stats">{keyStats.map(([title,value])=><div key={title}><span>{title}</span><b>{value}</b></div>)}</div>
   <p className="v8-assume">按日均 {amount(s.orders??p.ops.orders)} 单、客单价 {yuan(s.price??p.ops.price)} 估算。稳定结余、订单少 20% 的结余和回本期均计入分流及压力条件，保本单量与月租上限按基准条件测算。</p>
   {scenario&&<details className="v9-scenarios"><summary>查看三种订单情景的月结余</summary>
     <div className="v8-stats">{[scenario.conservative,scenario.base,scenario.optimistic].map((v,i)=>
       <div key={i}><span>订单 {80+20*i}%</span><b>{yuan(v)}</b></div>)}</div>
     <p>仅调整基准订单量，未计入分流和额外压力。{r.estimated&&'回本期暂用开店条件里的单店预估投入。'}</p>
   </details>}
   {comparison&&<p className="v8-diff">{comparison}</p>}
   <div className="v8-parts">{r.parts.map(part=><div className="v8-part" key={part.key}>
     <div><b>{part.title}</b><small>{part.detail}</small></div>
     <div><span>{part.points==null?'未计分':amount(part.points)+' / '+part.weight}</span>
     {part.points!=null&&<div className="score-meter" role="meter" aria-label={part.title+'分数'}
       aria-valuemin={0} aria-valuemax={part.weight} aria-valuenow={part.points}>
       <i style={segment(part.points/part.weight)}/>
     </div>}</div>
   </div>)}</div>
   <div className={'v8-review'+(r.blocked.length?' stop':'')}>
     <h3>{r.blocked.length?<TriangleAlert size={17}/>:<ClipboardList size={17}/>}{r.blocked.length?'暂缓考虑':'下一步核实'}</h3>
     <ul>{questions.map(t=><li key={t}>{t}</li>)}</ul>
     {(failed.length>0||pending.length>0)&&<p>{failed.length?'未通过':'先核对'} · {(failed.length?failed:pending).slice(0,3).map(k=>checkNames[k]).join('、')}</p>}
   </div>
   <div className="v5-actions">
    {r.eligible&&r.flow==null&&<button className="v5-btn" onClick={()=>{selectSite(s.id);openDialog('flow')}}>补录客流</button>}
    <button className="v5-btn" onClick={review}>核查开店条件</button>
    <button className="v5-text" onClick={()=>{selectSite(s.id);go('analysis')}}>查看单店测算 <ArrowRight size={15}/></button>
   </div>
 </div>
}
export default function ScoreBoard({p,data,bound}:{p:Project,data:Data,bound:Record<string,string>}){
 const rows=useMemo(()=>scoreSites(p,data,bound),[p,data,bound])
 const selected=useProjects(s=>s.selected)
 const detail=useRef<HTMLDivElement>(null)
 const scroll=useRef(0)
 useLayoutEffect(()=>()=>cancelAnimationFrame(scroll.current),[])
 const strict=!!(p.goals.strictPayback&&p.goals.months)
 const shown=strict?rows.filter(x=>x.onTime&&x.eligible):rows
 const hidden=rows.filter(x=>!shown.includes(x))
 const current=shown.find(r=>r.shop.id===selected)??shown[0]
 const complete=rows.filter(x=>x.rank!=null)
 const excluded=rows.filter(x=>x.blocked.length)
 const leaders=complete.filter(x=>x.rank===1)
 const first=leaders.map(x=>x.shop.name)
 const choose=(id:string)=>{
   selectSite(id)
   cancelAnimationFrame(scroll.current)
   if(matchMedia('(max-width: 860px)').matches)scroll.current=requestAnimationFrame(()=>{
     if(useProjects.getState().selected!==id)return
     detail.current?.focus({preventScroll:true})
     detail.current?.scrollIntoView({block:'start',behavior:isReduced()?'instant':'smooth'})
   })
 }
 return <section className="v8-score">
  <div className="v5-line">
    <div><h2>铺位综合评分</h2>
     <p>{complete.length} 处参与排名 · {rows.length-complete.length-excluded.length} 处待核实或补充 · {excluded.length} 处已排除</p></div>
    <div className="v5-actions">
    {p.selection&&<button className="v5-btn" onClick={()=>useProjects.setState({propertyTab:'trial'})}>多店组合试算</button>}
    <button className="v5-btn" onClick={()=>useProjects.setState({propertyTab:'listings'})}>查看招租线索</button>
    <button className="v5-btn main" disabled={p.shops.length>=20} onClick={()=>openDialog('shop')}><Plus size={16}/>添加铺位</button></div>
  </div>
  {p.goals.months!=null&&<div className="v9-filter">
   <label><input type="checkbox" checked={strict} onChange={e=>{
     const goals={...p.goals}
     if(e.target.checked)goals.strictPayback=true
     else delete goals.strictPayback
     saveProject({...p,goals,applied:undefined})
   }}/>只看 {p.goals.months} 个月内回本且符合条件的铺位</label>
   {strict&&<span>符合 {shown.length} 处 · 超期 {hidden.filter(x=>x.onTime===false).length} 处 · 回本待核 {hidden.filter(x=>x.onTime==null).length} 处</span>}
   {hidden.length>0&&<details><summary>查看未入选原因（{hidden.length}）</summary>{hidden.map(x=><p key={x.shop.id}>{x.shop.name} · {x.blocked[0]||x.pending[0]||'资料待核'} <button className="v5-text" onClick={()=>openDialog('shop',x.shop.id)}>核对资料</button></p>)}</details>}
  </div>}
  {leaders.some(r=>r.alert)?<p className="v5-warn">排名靠前的铺位有招租变化，请先核对「商铺招租」再安排实勘。</p>:
    leaders.some(r=>r.downside!=null&&r.downside<=0)?<p className="v5-warn">排名第一的铺位在订单减少 20% 时可能没有盈余，请先复核淡季销量和成本。</p>:
    first.length?<p className="v8-leader"><CheckCircle2 size={17}/>优先踏勘 · {first.join('、')}　{first.length>1?'并列第一，':''}请先复核报价、客流与开店条件。</p>:
    <p className="v8-leader">{!shown.length&&strict?'没有已核实且回本达标的铺位。':rows.length<2?'至少需要两处候选铺位才能比较。':'暂无两处资料齐全的可比铺位。'}缺项不折算为百分制，补齐后自动更新。</p>}
  {current&&<div className="v8-board">
    <div>
     <ReorderGroup className="v8-sites" order={shown.map(r=>r.shop.id)} role="group" aria-label="选择评分铺位">
       {shown.map(r=><button key={r.shop.id} data-order-id={r.shop.id} aria-pressed={r===current} onClick={()=>choose(r.shop.id)}>
        <span className="v8-row-title"><b>{r.shop.name}</b><strong><ChangeMark value={scoreText(r)}>{scoreText(r)}</ChangeMark></strong></span>
        <span className="v8-row-info"><span className={r.rank===1?'best':r.blocked.length?'excluded':''}>{scoreLabel(r)}</span>
        {r.alert?'招租信息有变化，请复核':r.blocked[0]||r.pending[0]||('月租 '+yuan(r.shop.rent)+' · 回本 '+paybackText(r))}</span>
        {r.eligible&&!r.alert&&<span className="score-downside" data-loss={r.downside!=null&&r.downside<=0}>{downsideText(r.downside)}</span>}
       </button>)}
     </ReorderGroup>
     <details className="v8-method"><summary>分数怎么算</summary>
      <p>{scoreMethod}盈利与回本占 30 分，资金与月租、可比客流各 20 分，步行便利度、周边竞争各 15 分。前两项的两项指标各占一半。</p>
      <p>排除不可租、超预算、经营条件不符或稳定经营无法盈利的铺位。报价待核实的铺位单列。只对五项齐全的铺位排名，单店评分不替代多店组合测算。</p>
      <p>客流只比较同类日期的共同 15 分钟时段。步行优先比较相同起终点的实走绕行，其次使用本次关联地图的共同路线。竞争以实填 500 米内的同业数为准。</p>
     </details>
    </div>
    <div ref={detail} tabIndex={-1} className="v8-detail-wrap">
      <PanelMotion scene={current.shop.id} order={shown.indexOf(current)}><Review p={p} row={current} comparison={explainScore(rows,current)}/></PanelMotion>
    </div>
  </div>}
 </section>
}
