import {useMemo,useState} from 'react'
import {Download,MapPin,RotateCcw} from 'lucide-react'
import {amount,targets,yuan,type Priority,type Project} from './project'
import {manualPlan,portfolioPool,rankPlans,trialReport,type Trial,type TrialPlan} from './portfolio'
import {download} from './projectReport'
import {ChangeMark,PanelMotion,ReorderGroup,Reveal} from './Feedback'
import {downsideText,trialDecision} from './decisionSummary'
import DecisionNote from './DecisionNote'
import PriorityPicker from './PriorityPicker'
import {priorityRule} from './priority'

function figures(p:Project){
 return {budget:String(p.budget),count:String(Math.max(1,p.count)),cash:String(p.goals.cash??''),
   months:String(p.goals.months??''),strictPayback:!!p.goals.strictPayback}
}
function trial(p:Project):Trial{
 return {budget:p.budget,count:Math.max(1,p.count),cash:p.goals.cash,months:p.goals.months,
   strictPayback:p.goals.strictPayback,priority:p.selection?.priority??'profit'}
}
const names=(plan:TrialPlan)=>plan.sites.map(s=>s.name).join(' + ')

function rankedMetric(plan:TrialPlan,priority:Priority){
 if(priority==='downside')return '订单少 20% 后 '+yuan(plan.downside)
 if(priority==='payback')return '回本 '+(plan.payback==null?'待核实':amount(plan.payback)+' 个月')
 return '月结余 '+yuan(plan.monthly)
}

function Plan({p,limits,plan}:{p:Project,limits:Trial,plan:TrialPlan}){
 const warnings=[...new Set(plan.advice)]
 const problems=[...new Set(plan.problems)].filter(x=>!plan.shortfall||x!=='开店资金缺口 '+yuan(plan.shortfall))
 const payback=plan.payback!=null?amount(plan.payback)+' 个月':plan.monthly!=null&&plan.monthly<=0?'无法回本':'待补充'
 const totals=[
   ['总月租',yuan(plan.rent)],['稳定月结余',yuan(plan.monthly)],['组合回本期',payback],
   ['一次性投入',yuan(plan.investment)],['建议备款',yuan(plan.needed)],
   ['开店资金缺口',limits.cash==null?'未设上限':yuan(plan.shortfall),plan.shortfall?'v5-loss':'']
 ]
 return <div className="v9-plan-summary">
   <div className="v9-heading"><h3>{plan.sites.length} 家试算 · {plan.problems.length?'未通过试算条件':'符合试算条件'}</h3>
    <button className="v5-text" onClick={()=>download(p.city+'多店组合试算.md',trialReport(p,limits,plan))}><Download size={16}/>下载组合报告</button>
   </div>
   <p>{plan.sites.map(x=>x.area+' · '+x.name).join('　+　')}</p>
   <dl className="v9-totals">
    {totals.map(([name,value,className])=><div key={name}><dt>{name}</dt>
      <dd className={className}><ChangeMark value={value}>{value}</ChangeMark></dd></div>)}
   </dl>
   {problems.length>0&&<p className="v5-warn">{problems.join('。')}。</p>}
   <p>{plan.overlap}。按各店已填分流和压力条件计算。</p>
   <DecisionNote decision={trialDecision(plan)} downside={plan.downside}/>
   <details>
    <summary>计算方法与待核实事项{warnings.length?'（'+warnings.length+'）':''}</summary>
    <p>一次性投入合计 ÷ 稳定月结余合计 = 组合回本期。建议备款含可退押金、备货、预付、推广、储备和首年周转缺口。可退押金不计入回本成本。</p>
    {plan.sites.length>1&&plan.sites.map(s=><p key={s.key}>{s.area} · {s.name}，{downsideText(s.downside)}。</p>)}
    {warnings.map(w=><p key={w}>{w}</p>)}
   </details>
 </div>
}

export default function StoreTrial({p,members}:{p:Project,members:Project[]}){
 const [input,write]=useState(()=>figures(p))
 const [limits,apply]=useState(()=>trial(p))
 const [picked,select]=useState<string[]|null>(null)
 const [error,fail]=useState('')
 const [dirty,mark]=useState(false)
 const pool=useMemo(()=>portfolioPool(p,members,limits),[p,members,limits])
 const auto=useMemo(()=>rankPlans(pool,limits),[pool,limits])
 const priority=limits.priority??'profit'
 const order=auto.top.map(plan=>JSON.stringify(plan.sites.map(s=>s.key)))
 const keys=picked?.filter(k=>pool.some(x=>x.key===k))??auto.top[0]?.sites.map(s=>s.key)??[]
 const current=keys.length?manualPlan(pool,keys,limits):undefined
 function toggle(key:string){
   if(keys.includes(key))select(keys.filter(k=>k!==key))
   else if(keys.length<limits.count)select([...keys,key])
 }
 function defaults(){
   write(figures(p));apply(trial(p));mark(false);select(null);fail('')
 }
 return <section className="v9-trial" aria-label="多店组合试算">
   <div className="v9-heading"><h3>同城多店组合试算</h3>
    <button className="v5-text" onClick={defaults}><RotateCcw size={15}/>恢复项目条件</button></div>
   <p>从同组 {members.length} 个商圈的 {pool.length} 处候选中选店。共用月租和资金上限，各店沿用自己的经营参数。本次调整仅用于试算。</p>
   <form className="v9-trial-settings v7-shell" onSubmit={e=>{
     e.preventDefault()
     try{
       const {count,budget,goals}=targets({...input,limit:p.limit})
       if(!count)throw Error('至少试算 1 家')
       apply({count,budget,...goals,priority});mark(false);select(null);fail('')
     }catch(e){fail((e as Error).message)}
   }}>
    <div className="v9-limits">
     {(['count','budget','cash','months'] as const).map((k,i)=>{
       const name=['最多开店数','总月租上限（元）','总可用资金（元）','组合回本目标（月）'][i]
       const integer=k==='count'||k==='months'
       return <label key={k}>{name}<input aria-label={name} type="number" min={integer?1:0} max={k==='count'?4:k==='months'?1200:k==='cash'?2e10:1e9}
       required={i<2} step={integer?1:'.01'} value={input[k]} placeholder="不限" onChange={e=>{write({...input,[k]:e.target.value});mark(true);fail('')}}/></label>
     })}
    </div>
    <div className="v9-heading">
     <label className="v9-check"><input type="checkbox" disabled={!input.months} checked={!!input.months&&input.strictPayback}
       onChange={e=>{write({...input,strictPayback:e.target.checked});mark(true)}}/>仅保留组合回本达标的方案</label>
     <button className="v5-btn main" type="submit">自动组合</button>
    </div>
    {error&&<p role="alert" className="v5-warn">{error}</p>}
   </form>
   <PanelMotion scene={dirty?'editing':'results'}>
   {dirty?<p className="v5-note" role="status">条件已修改，点击“自动组合”后查看新结果。</p>:<>
    <div className="v9-heading priority-auto">
     <h3>自动推荐</h3>
     {auto.total>0&&<PriorityPicker value={priority} scope="trial" onChange={value=>apply({...limits,priority:value})}/>}
    </div>
    <ReorderGroup className="v9-ranked" order={order}>
     <p role="status">{auto.total?'有 '+amount(auto.total)+' 种组合符合条件，最多展示 5 种。'+priorityRule(priority,'trial')+'切换排序保留手动选择。':
      pool.length?'暂无满足条件的组合。可调整预算或手动勾选下方候选，查看缺口和未通过的原因。':'还没有候选。请在各商圈的“商铺招租”中加入候选，并补齐开店费用。'}</p>
     {auto.top.map((plan,i)=><button key={order[i]} data-order-id={order[i]} aria-pressed={plan.sites.length===keys.length&&plan.sites.every(s=>keys.includes(s.key))}
      onClick={()=>select(plan.sites.map(s=>s.key))}>
       <span>{i+1}</span><b>{names(plan)}<small>{plan.sites.map(s=>s.area).join('、')}</small></b>
       <span>{rankedMetric(plan,priority)}
        {plan.sites.some(s=>s.downside!=null&&s.downside<=0)&&<small className="priority-warning">订单少 20% 时有店无盈余</small>}
       </span><span>备款 {yuan(plan.needed)}</span>
     </button>)}
    </ReorderGroup>
    <Reveal>{current&&<Plan p={p} limits={limits} plan={current}/>}</Reveal>
    {pool.length>0&&<div className="v9-manual">
     <div className="v9-heading"><h3>手动选店　<ChangeMark value={keys.length}>{keys.length} / {limits.count}</ChangeMark></h3>
      <button className="v5-text" disabled={!keys.length} onClick={()=>select([])}>清空已选</button></div>
     <p>点选铺位后立即合计。变更已满的组合时，先取消一处。未通过自动筛选的铺位也可以手动查看原因。</p>
     <div className="v9-pool">
      {members.map(m=><fieldset key={m.id}>
       <legend><MapPin size={15}/>{m.area}</legend>
       {!m.shops.length&&<small>暂无候选</small>}
       {pool.filter(x=>x.area===m.area).map(x=><label key={x.key}>
        <input type="checkbox" aria-label={x.area+' '+x.name} checked={keys.includes(x.key)} disabled={!keys.includes(x.key)&&keys.length>=limits.count}
          onChange={()=>toggle(x.key)}/>
        <span>{x.name} <small>{x.id} · 月租 {yuan(x.rent)}</small>
         {x.problems.length?<small className="v5-loss">{x.problems.join('，')}</small>:<small>稳定月结余 {yuan(x.estimate?.monthly)}</small>}</span>
       </label>)}
      </fieldset>)}
     </div>
    </div>}
   </>}
   </PanelMotion>
 </section>
}
