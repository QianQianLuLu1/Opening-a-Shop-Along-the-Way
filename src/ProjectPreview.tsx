import {useState} from 'react'
import {ArrowRight,Check,Send} from 'lucide-react'
import {api} from './store'
import {type Data,currentPlan,label} from './types'
import {commitPreview,openDialog,saveProject,useBound} from './projectStore'
import {amount,excludedReasons,metrics,periodText,routePreview,today,yuan,type Project,type Rules,readShop,financialAnswer} from './project'
import {cents} from './businessMath'

function Positive({n}:{n:number}){return <>{n>0?'+':''}{amount(n)}</>}
type Trial={before:Data,updated:Project,next?:Data,ids:string[],reasons:Record<string,string[]>,rules:Rules}
export function ConditionPreview({p,data}:{p:Project,data:Data}){
 const links=useBound(p,data)
 const bound=Object.keys(links).length>0
 const [preview,show]=useState<Trial>()
 const [error,fail]=useState('')
 const [busy,lock]=useState(false)
 const [lease,leaseOnly]=useState(p.applied?.rules.availableOnly??false)
 const [weighted,setWeighted]=useState(p.applied?.rules.weighted??false)
 const [months,setMonths]=useState(p.applied?.rules.maxPayback?.toString()??p.goals.months?.toString()??'')
 const [cash,setCash]=useState(p.applied?.rules.maxCapital?.toString()??p.goals.cash?.toString()??'')
 const measures=metrics(p)
 const {evidence,manual:manualExclusions}=routePreview(p,data,links,{})
 const original=currentPlan(data)
 const [manual,keep]=useState<string[]>([])
 async function simulate(){
  const rules={weighted:bound&&weighted,availableOnly:lease,maxPayback:months?Number(months):undefined,maxCapital:cash?Number(cash):undefined}
  lock(true);fail('')
  try{
    const reasons:Record<string,string[]>={}
    for(const m of measures){
      const id=links[m.shop.id]
      const issues=excludedReasons(m,rules)
      if((m.shop.rent??0)>p.budget)issues.push('月租超预算')
      if(bound&&!id)issues.push('未关联地图')
      if(bound&&id&&manualExclusions.includes(id))issues.push('已在工作台排除')
      reasons[m.shop.id]=issues
    }
    const ids=measures.filter(m=>!reasons[m.shop.id].length).map(m=>m.shop.id)
    let next:Data|undefined
    const {settings,routeBase}=routePreview(p,data,links,rules)
    if(bound){
      if(!evidence.used.length)rules.weighted=false
      const result=await api<Data['result']>('simulate',{network:data.network,settings})
      next={network:data.network,settings,result}
    }
    show({before:data,next,updated:{...p,routeBase:bound?routeBase:undefined,applied:{rules,ids,at:today()}},ids,reasons,rules})
    keep([])
  }catch(e){fail((e as Error).message)}finally{lock(false)}
 }
 function apply(){
   if(!preview)return
   try{
     commitPreview(p,preview.updated,preview.next?preview.before:undefined,preview.next)
   }catch(e){fail((e as Error).message)}
 }
 const chosen=preview?.next&&currentPlan(preview.next)
 const tally=measures.filter(m=>manual.includes(m.shop.id))
 const sum=tally.reduce((n,m)=>n+cents(m.finance!.rent),0)
 const hasCash=tally.every(m=>m.finance?.capital!=null)
 const need=hasCash?tally.reduce((n,m)=>n+cents(m.finance!.capital!),0):null
 const invalid=manual.length>p.count||sum>cents(p.budget)||cash!==''&&(need==null||need>cents(+cash))
 return <form onSubmit={e=>{e.preventDefault();if(!busy){if(preview)apply();else void simulate()}}}>
   {!preview?<><p>{bound?'将用当前铺位报价、等待、经营假设和预算重新计算。预览不会覆盖现有方案。':'当前为独立比铺，仅筛选有月租报价的铺位。联网核对路线后可计算多店路线覆盖。'}</p>
    <label className="v5-check"><input type="checkbox" checked={lease} onChange={e=>leaseOnly(e.target.checked)}/>仅考虑确认在租的铺位</label>
    {bound&&<><label className="v5-check"><input type="checkbox" checked={weighted} onChange={e=>setWeighted(e.target.checked)}/>按起点实测客流加权</label>
       {weighted&&<div className="v5-note">{evidence.used.length?'共同采样 '+evidence.common.length+' 个时段，按平均客流归一化。':'至少两个起点需有同日同时段采样，且合计大于 0。当前保留原权重。'}
       <div>{data.network.exits.map(x=>x.id+' '+x.name+' × '+(evidence.weights[x.id]??1)+(evidence.used.includes(x.id)?'':'（保留）')).join('　')}</div>
       <small>请核实起点编号与本次地图一致，铺位门前人次不替代起点人次。</small></div>}</>}
    <div className="v5-grid">
     <label>最长回本期（月）<input value={months} type="number" min={1} max={1200} onChange={e=>setMonths(e.target.value)} placeholder="不限"/></label>
     <label>总启动资金上限（元）<input value={cash} type="number" min={0} step={.01} max={2e10} onChange={e=>setCash(e.target.value)} placeholder="不限"/></label>
    </div>
    <p>回本期按单店基准月结余判断。启动资金包含全部入选店的投入与可退押金。上限留空表示不限，设限时缺少必要数据的铺位将列为待补充。</p>
    <div className="v5-note">最多 {p.count} 家 · 月租预算 {yuan(p.budget)} · {p.shops.length} 处铺位</div>
   </>:<>
    {chosen&&preview.next?<div className="v5-summary">
      <small>原方案 {label(original)}　→　预览方案</small>
      <h2>{label(chosen)}</h2>
      <p>新增 {chosen.gain} 条路线（变化 <Positive n={chosen.gain-original.gain}/> 条）　月租 {yuan(chosen.rent)}（变化 <Positive n={(cents(chosen.rent)-cents(original.rent))/100}/> 元）</p>
      <p>{preview.rules.weighted?'已按 '+evidence.used.length+' 个起点的共同采样加权。':weighted?'没有可比采样，保留原权重。':''}在限制内比较了 {preview.next.result.checked} 组方案。{chosen.ids.length?'按'+(data.settings.strategy==='balanced'?'覆盖、竞品和配套':'新增覆盖权重、低租金和短绕行')+'排序。':'没有符合条件且能新增覆盖的组合。'}</p>
    </div>:<div className="v5-summary"><small>实勘资料 · 独立比铺</small><h2>{p.shops.length} 处 → {preview.ids.length} 处通过</h2><p>可勾选多店试算合计资金，不推断路线覆盖。</p></div>}
    <div className="v5-preview-list">{measures.map(m=><div key={m.shop.id}>
       <label className="v5-check">{!bound&&!preview.reasons[m.shop.id].length&&<input type="checkbox" checked={manual.includes(m.shop.id)} onChange={e=>keep(e.target.checked?[...manual,m.shop.id]:manual.filter(k=>k!==m.shop.id))}/>}
       <b>{m.shop.id} · {m.shop.name}</b></label>
       <span>{preview.reasons[m.shop.id].join('、')||[chosen?(chosen.ids.includes(links[m.shop.id])?'入选':'可选，未入选'):'通过',periodText(m.finance)].join(' · ')}</span>
    </div>)}</div>
    {!!manual.length&&<div className={invalid?'v5-warn':'v5-note'}>勾选 {manual.length} 家，月租 {yuan(sum/100)}，合计资金 {need==null?'待补充':yuan(need/100)}。{invalid?'超出限制，请减少勾选。':'在已知限制内。'}</div>}
    <p>应用后保留原始资料。{!bound?'仅应用单店筛选条件，勾选只供总额试算。':''}可以撤销本次变动。</p>
   </>}
   {error&&<div className="v5-warn" role="alert">{error}</div>}
   <div className="v5-cta">
     <button type="button" disabled={busy} onClick={()=>preview?show(undefined):openDialog()}>{preview?'修改条件':'取消'}</button>
     <button type="submit" className="v5-btn main" disabled={busy||!p.shops.length||invalid}>{busy?'正在试算…':preview?'确认应用':'查看预览'}<ArrowRight size={16}/></button>
   </div>
 </form>
}

export function ProjectAssistant({p}:{p:Project}){
 const [q,ask]=useState(''),[answer,respond]=useState(''),[patch,change]=useState<Project>()
 function run(text:string){
  ask(text);change(undefined)
  const draft=text.trim().normalize('NFKC').match(/^([a-zA-Z0-9_-]+)\s*(?:店|铺位)?\s*(每日订单|日订单|日单量|客单价|月租|变动成本|固定支出|装修费|设备费|加盟费|转让费|押金)\s*(?:改为|调整到|改成|为|设为)?\s*(\d+(?:\.\d{1,2})?)\s*(?:元|单)?[。]?$/)
  if(!draft){respond(financialAnswer(p,text));return}
  const [_,id,term,v]=draft
  const m=p.shops.find(x=>x.id.toUpperCase()===id.toUpperCase())
  if(!m){respond('未找到对应的铺位编号。');return}
  const key=({每日订单:'orders',日订单:'orders',日单量:'orders',客单价:'price',月租:'rent',变动成本:'variable',固定支出:'fixed',装修费:'renovation',设备费:'equipment',加盟费:'franchise',转让费:'transfer',押金:'deposit'} as Record<string,string>)[term]
  try{
    const modified=readShop({...m,[key]:+v})
    const next={...p,applied:undefined,shops:p.shops.map(t=>t===m?modified:t)}
    change(next);respond('试算 '+id+' '+term+'改为 '+v+' 后\n'+financialAnswer(next,id+' 回本'))
  }catch(e){respond((e as Error).message)}
 }
 return <><p>基于本项目已填写的资料，在本机回答。选址推荐需另行预览。</p>
   <div className="v5-actions">{['哪家店回本快？','有哪些风险？','对比门前客流',(p.shops[0]?.id??'P01')+' 日订单改为 180'].map(t=>
     <button key={t} className="v5-btn" onClick={()=>run(t)}>{t}</button>)}</div>
   {answer&&<div className="v5-response" aria-live="polite">{answer}</div>}
   <form onSubmit={e=>{e.preventDefault();run(q)}}>
     <label>经营问题<input required value={q} onChange={e=>{ask(e.target.value);change(undefined)}} placeholder="例如 P01 何时回本？"/></label>
     <div className="v5-cta">{patch?<button type="button" className="v5-btn" onClick={()=>{saveProject(patch);change(undefined);respond('已更新经营资料，点击预览条件可更新选址推荐。')}}><Check size={16}/>应用到铺位</button>:<span/>}
       <button type="submit" className="v5-btn main"><Send size={15}/>提问</button></div>
   </form></>
}
