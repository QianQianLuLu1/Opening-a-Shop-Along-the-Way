import {useEffect,useId,useRef,useState} from 'react'
import {ChevronDown,Sparkles} from 'lucide-react'
import {compareIndustries,industryFocus,type IndustryDigest,type IndustryInputs} from './industryAdvice'
import {amount,yuan} from './project'
import {cents} from './businessMath'
import {api,standAlone,useApp} from './store'
import {profiles,type Industry} from './types'
import './industryAdvisor.css'

type Props=IndustryInputs&{industry:Industry|'',onChoose:(industry:Industry)=>void}
type Target={enabled:boolean,host:string,model:string,revision:string}
type Explanation={focus:string,action:string}
const fundingLabels={short:'一次性投入超过资金',partial:'只核算了部分开销',unknown:'资金或投入待补充'}
const downsideLabels={positive:'有盈余',even:'保本',loss:'亏损',unknown:'结余未知'}

function ModelExplanation({digest}:{digest:IndustryDigest}){
 const [target,verify]=useState<Target>()
 const [advice,show]=useState<Explanation>()
 const [message,note]=useState('')
 const [busy,wait]=useState('')
 const active=useRef<AbortController>()
 useEffect(()=>()=>active.current?.abort(),[])
 function cancel(){
   active.current?.abort()
   active.current=undefined
   verify(undefined);wait('')
 }
 async function request(send?:Target){
   if(active.current)return
   verify(undefined);show(undefined);note('')
   if(!navigator.onLine){note('网络已断开，仍可使用本地试算。');return}
   const ctrl=new AbortController()
   active.current=ctrl
   const signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(send?25000:6000)])
   wait(send?'正在解读本次试算…':'正在核对模型配置…')
   try{
     if(!send){
       const dst=await api<Target>('llm/plan-target',undefined,signal)
       signal.throwIfAborted()
       if(!dst.enabled||!dst.host||!dst.model||!dst.revision)note('尚未配置模型。可在「地图与模型设置」中配置选址助手，或继续本地试算。')
       else verify(dst)
       return
     }
     const response=await fetch('/api/llm/industry-advice',{method:'POST',signal,
       headers:{'Content-Type':'application/json','X-Industry-Consent':'once','X-LLM-Revision':send.revision},
       body:JSON.stringify(digest)})
     signal.throwIfAborted()
     if(response.status===409){note('模型配置已变化，请重新核对后发送。');return}
     if(!response.ok)throw Error()
     const result:Explanation=await response.json()
     signal.throwIfAborted()
     if(typeof result.focus!=='string'||!result.focus.trim()||typeof result.action!=='string'||!result.action.trim())throw Error()
     show(result)
   }catch{
     if(!ctrl.signal.aborted)note((signal.aborted?'请求超时。':'暂时无法获取解读。')+'已保留本地试算，可稍后重试。')
   }finally{
     if(active.current===ctrl){active.current=undefined;wait('')}
   }
 }
 return <div className="ia-model">
   {!target&&!busy&&<button type="button" className="v5-text" onClick={()=>void request()}>
     <Sparkles size={15} aria-hidden="true"/>让模型解读</button>}
   {busy&&<span role="status">{busy}</span>}
   {target&&<div className="ia-preview">
     <strong>核对本次业态摘要</strong>
     <p>将以下分类信息发给 {target.host} 的 {target.model}，可能计费。本次不发送城市、地址、金额或需求原文。</p>
     <p>{digest.rent==='entered'?'已指定月租':'未指定月租'} · {fundingLabels[digest.funding]}。按试算顺序列出订单少 20% 时的结果。</p>
     <ul>{digest.candidates.map(row=><li key={row.industry}>{profiles[row.industry].store} · {downsideLabels[row.downside]} ·
       {row.quotes==='available'?'有核实报价':'暂无核实报价'}</li>)}</ul>
   </div>}
   {(target||busy)&&<button className="v5-text" type="button" onClick={cancel}>取消</button>}
   {target&&<button className="v5-btn main" type="button" onClick={()=>void request(target)}>确认发送本次摘要</button>}
   {message&&<p role="status">{message}</p>}
   {advice&&<div className="ia-preview" role="status">
     <strong>模型解读 · 仅供参考</strong>
     <p>{advice.focus}</p><p>{advice.action}</p>
   </div>}
 </div>
}

function Comparison({industry,onChoose,...input}:Props){
 const revision=useApp(s=>s.llmConfig.revision)
 const {city,cash,budget,count,investment,months}=input
 let comparison:ReturnType<typeof compareIndustries>
 try{comparison=compareIndustries(input)}
 catch(e){return <p role="status" className="ia-warning">{(e as Error).message}。请核对后再比较。</p>}
 const {rows,rent,upfront,shortfall,digest}=comparison
 const focus=industryFocus(comparison,count)
 const entered=rent!=null
 // A changed field invalidates even a preview with identical status labels.
 const snapshot=JSON.stringify([revision,industry,city,cash,budget,count,investment,months,rows])
 return <>
   <div className="ia-focus">
     <strong>{focus.title}</strong>
     <p>{focus.text}</p>
   </div>
   <p>{entered?'按每店月租 '+yuan(rent)+' 试算，按订单少 20% 时的月结余从高到低排列。':
     '尚未指定月租，先按可承受月租从高到低比较。手动填写总月租后可查看保本单量和每月结余。'}
     {entered&&count>1&&'总月租由 '+count+' 家店均分，单店成本向上取整到分。'}</p>
   <p className={shortfall?'ia-warning':undefined}>
     {upfront==null?(cash!=null?'每店可分配 '+yuan(Math.floor(cents(cash)/count)/100)+'，含押金、进货和周转金。':'')+'在「更多选址条件」补充单店投入可核对资金。':
       count+' 家店一次性投入合计 '+yuan(upfront)+'。'+(shortfall==null?'补充可用资金后可核对缺口。':
         shortfall?'仅一次性投入就还差 '+yuan(shortfall)+'。':'仍需预留押金、进货款、预付和周转资金。')}
   </p>
   <div className="ia-table" data-trial={entered}>
     <div className="ia-row ia-head" aria-hidden="true">
       <span>店型与场景</span><span>月租上限</span>
       {entered&&<><span>每日保本</span><span>月结余</span><span>订单少 20%</span></>}
       <span>限内 / 已核实</span><span/>
     </div>
     <ul>{rows.map(({industry:id,ceiling,trial,quotes,affordable})=>{
       const profile=profiles[id]
       return <li key={id} className="ia-row" data-selected={industry===id}>
         <div className="ia-name"><strong>{profile.store}</strong><small>{profile.scene}</small></div>
         <span><small>月租上限</small>{ceiling==null?'无可行值':yuan(ceiling)}</span>
         {trial&&<>
           <span><small>每日保本</small>{trial.breakEven==null?'不可达':amount(trial.breakEven)+' 单'}</span>
           <span data-loss={trial.base<0}><small>月结余</small>{yuan(trial.base)}</span>
           <span data-loss={trial.conservative<0}><small>订单少 20%</small><b>{yuan(trial.conservative)}</b></span>
         </>}
         <span><small>限内 / 已核实</small>{quotes?(affordable??'—')+' / '+quotes:'暂无报价'}</span>
         <button type="button" className="ia-choose" disabled={industry===id} aria-label={(industry===id?'已选':'选择')+profile.store}
           onClick={()=>onChoose(id)}>{industry===id?'已选':'选择'}</button>
       </li>
     })}</ul>
   </div>
   <p>{city.trim()?city+'同城报价按地址去重，限内为不超过月租上限和已填单店预算的铺位。':'填写城市后可查看本机同城报价。'}
     报价不能证明有多少顾客，也不能确认铺位适合经营该店型。</p>
   <details className="ia-assumptions">
     <summary>查看业态预设和计算方法</summary>
     <p>统一按每月营业 30 天试算。月租上限按订单减少 20% 时保本计算，已填单店投入与回本期时还需满足回本目标。
       选择业态后可调整经营假设。以下为预设值，实际销量需要实测。</p>
     <ul>{rows.map(({industry:id})=>{
       const {store,finance:f}=profiles[id]
       return <li key={id}><b>{store}</b> · 日均 {f.orders} 单，客单价 {yuan(f.price)}，每单成本 {yuan(f.variable)}，每月固定支出 {yuan(f.fixed)}（不含租金）</li>
     })}</ul>
     <p>仅用本机及暂存资料中近 30 天有来源的确认在租报价。通用招租可供各业态参考，实勘只看同业态。缺地址时按商圈和铺位名去重。模拟项目不计入。</p>
   </details>
   {!standAlone&&<ModelExplanation key={snapshot} digest={digest}/>}
 </>
}

export default function IndustryAdvisor(props:Props){
 const [expanded,expand]=useState(!props.industry)
 const id=useId()
 const toggle=useRef<HTMLButtonElement>(null)
 useEffect(()=>expand(!props.industry),[props.industry])
 return <section className="industry-advisor" aria-label="开店顾问">
   <button type="button" ref={toggle} className="ia-toggle" aria-controls={id} aria-expanded={expanded}
     aria-label="还没想好开什么店" onClick={()=>expand(!expanded)}>
     还没想好开什么店<small>比较 8 种业态</small><ChevronDown aria-hidden="true" size={17}/>
   </button>
   <div id={id} hidden={!expanded}>{expanded&&<Comparison {...props} onChoose={industry=>{
     props.onChoose(industry)
     expand(false)
     toggle.current?.focus()
   }}/>}</div>
 </section>
}
