import {useState,useLayoutEffect,useRef,type ComponentType} from 'react'
import {BusyLabel,PanelMotion,Segments} from './Feedback'
import {ProfitSummary} from './ProfitSummary'
import {editSite,independentRanking,missingCosts,trialRent,type Shop} from './project'
import {forecastInput} from './forecast'
import {ArrowRight,Check,Send} from 'lucide-react'
import {api} from './store'
import {type Data,currentPlan,label} from './types'
import {commitPreview,openDialog,saveProject,useBound} from './projectStore'
import {amount,excludedReasons,metrics,periodText,routePreview,today,yuan,type Project,type Rules,financialAnswer} from './project'
import {cents} from './businessMath'

function Positive({n}:{n:number}){return <>{n>0?'+':''}{amount(n)}</>}
type Trial={local?:ReturnType<typeof independentRanking>,before:Data,updated:Project,next?:Data,ids:string[],reasons:Record<string,string[]>,rules:Rules}
export function ConditionPreview({p,data,profitFirst,ShopEditor}:{
 p:Project,data:Data,profitFirst?:boolean,ShopEditor:ComponentType<{p:Project,shop:Shop,back:()=>void}>
}){
 const links=useBound(p,data)
 const bound=Object.keys(links).length>0
 const [preview,show]=useState<Trial>()
 const [profit,chooseProfit]=useState(!!profitFirst||!!p.applied?.rules.profit)
 const [confirmed,confirm]=useState(false)
 const [limit,cap]=useState(p.applied?.rules.maxNeeded?.toString()??'')
 const [editing,edit]=useState<string>()
 const shop=p.shops.find(s=>s.id===editing)
 const frame=useRef<HTMLDivElement>(null)
 const returning=useRef<string>()
 useLayoutEffect(()=>{
   const dialog=frame.current?.closest('dialog')
   if(!dialog)return
   dialog.scrollTo(0,0)
   if(!editing&&returning.current){
     const row=frame.current?.querySelector<HTMLButtonElement>('[data-edit-shop="'+returning.current+'"]')
     row?.focus({preventScroll:true})
     row?.scrollIntoView({block:'center'})
     returning.current=undefined
   }
 },[preview,editing])
 const [error,fail]=useState('')
 const [busy,lock]=useState(false)
 const [lease,leaseOnly]=useState(p.applied?.rules.availableOnly??false)
 const [fullCapital,useFull]=useState(p.applied?.rules.fullCapital??false)
 const [weighted,setWeighted]=useState(p.applied?.rules.weighted??false)
 const [months,setMonths]=useState(p.applied?.rules.maxPayback?.toString()??(!p.selection||p.goals.strictPayback?p.goals.months?.toString():'')??'')
 const [cash,setCash]=useState(p.applied?.rules.maxCapital?.toString()??p.goals.cash?.toString()??'')
 const measures=metrics(p)
 const {evidence,manual:manualExclusions}=routePreview(p,data,links,{})
 const original=currentPlan(data)
 const [manual,keep]=useState<string[]>([])
 const rules={profit,maxNeeded:profit&&limit!==''?Number(limit):undefined,fullCapital,weighted:bound&&weighted,availableOnly:lease,maxPayback:months?Number(months):undefined,maxCapital:cash?Number(cash):undefined}
 async function simulate(){
  if(profit&&!confirmed)return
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
    const local=profit&&!bound?independentRanking(p,rules):undefined
    show({before:data,next,local,updated:{...p,routeBase:bound?routeBase:undefined,applied:{rules,ids,at:today()}},ids,reasons,rules})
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
 const key=fullCapital?'fullCash':'capital'
 const hasCash=tally.every(m=>m.finance?.[key]!=null)
 const need=hasCash?tally.reduce((n,m)=>n+cents(m.finance![key]!),0):null
 const invalid=manual.length>p.count||sum>cents(p.budget)||cash!==''&&(need==null||need>cents(+cash))
 if(shop)return <div ref={frame}>
   <h3>修改 {shop.id} · {shop.name}</h3>
   <p>保存会更新铺位资料，返回后请重新确认经营假设。预览条件会保留。</p>
   <ShopEditor p={p} shop={shop} back={()=>{returning.current=shop.id;edit(undefined)}}/>
 </div>
 return <div ref={frame}><form onSubmit={e=>{e.preventDefault();if(!busy){if(preview)apply();else void simulate()}}}>
   <PanelMotion scene={Number(!!preview)} order={Number(!!preview)}>
   {!preview?<><p>{bound?'将用当前铺位报价、等待、经营假设和预算重新计算。预览不会覆盖现有方案。':'独立比铺可按经营条件筛选或比较盈利。真实步行路线需要连接高德核对。'}</p>
    <Segments className="v5-switch" aria-label="推荐目标" selection={Number(profit)} multiline>
      <button type="button" aria-pressed={!profit} onClick={()=>chooseProfit(false)}>{bound&&data.settings.strategy==='balanced'?'综合权衡':bound?'覆盖优先':'条件筛选'}</button>
      <button type="button" aria-pressed={profit} onClick={()=>chooseProfit(true)}>盈利优先</button>
    </Segments>
    <label className="v5-check"><input type="checkbox" checked={lease} onChange={e=>leaseOnly(e.target.checked)}/>仅考虑确认在租的铺位</label>
    {bound&&<><label className="v5-check"><input type="checkbox" checked={weighted} onChange={e=>setWeighted(e.target.checked)}/>按起点实测客流加权</label>
       {weighted&&<div className="v5-note">{evidence.used.length?'共同采样 '+evidence.common.length+' 个时段，按平均客流归一化。':'至少两个起点需有同日同时段采样，且合计大于 0。当前保留原权重。'}
       <div>{data.network.exits.map(x=>x.id+' '+x.name+' × '+(evidence.weights[x.id]??1)+(evidence.used.includes(x.id)?'':'（保留）')).join('　')}</div>
       <small>请核实起点编号与本次地图一致，铺位门前人次不替代起点人次。</small></div>}</>}
    <div className="v5-grid">
     <label>最长回本期（月）<input value={months} type="number" min={1} max={1200} onChange={e=>setMonths(e.target.value)} placeholder="不限"/></label>
     <label>总启动资金上限（元）<input value={cash} type="number" min={0} step={.01} max={2e10} onChange={e=>setCash(e.target.value)} placeholder="不限"/></label>
    </div>
    <label className="v5-check"><input type="checkbox" checked={fullCapital} onChange={e=>useFull(e.target.checked)}/>按完整开店资金筛选</label>
    <p>回本上限按单店基准月结余筛选。完整开店资金含押金、推广、进货、预付租金和周转储备。上限留空表示不限。</p>
    {profit&&<>
      <label>建议备款上限（元）<input type="number" value={limit} min={0} max={1e15} step=".01" onChange={e=>cap(e.target.value)} placeholder="完整开店资金加首年缺口，可留空"/></label>
      <h3>核对每家店的预计收支</h3>
      <p>未单独填写的参数采用项目默认值，可能来自行业示例。每店按填写的分流比例试算，含单店组合。</p>
      <div className="confirmation-rows">{measures.map(({shop:s})=>{
        const input=forecastInput(s,p.ops)
        const costs=missingCosts(s,rules)
        return <div key={s.id}><b>{s.id} · {s.name}</b><button type="button" data-edit-shop={s.id} disabled={busy} onClick={()=>{confirm(false);edit(s.id);fail('')}}>修改</button>
          <small>日均 {input.orders} 单 × {input.days} 天，客单 {yuan(input.price)}，单均成本 {yuan(input.variable)}，月固定支出 {yuan(input.fixed)}，月租 {yuan(s.rent)}，分流 {input.loss}%</small>
          {input.stress&&<small>已采用压力假设 · 第 {input.stress.from} 月起涨租 {input.stress.rentRise}%，月人工加 {yuan(input.stress.labor)}，单均成本涨 {input.stress.unitRise}%，税费占营收 {input.stress.tax}%</small>}
          {!!costs.length&&<small className="costs-needed">按当前条件还缺{costs.join('、')}。</small>}</div>
      })}</div>
      <label className="v5-check"><input type="checkbox" required aria-label="确认经营假设" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>确认经营假设，用于本次盈利排名</label>
    </>}
    <div className="v5-note">最多 {p.count} 家 · 月租预算 {yuan(p.budget)} · {p.shops.length} 处铺位</div>
   </>:<>
    {preview.rules.profit&&(preview.next?<ProfitSummary map plans={preview.next.result.plans} checked={preview.next.result.checked} reason={preview.next.result.profitReason}/>:<ProfitSummary {...preview.local!}/>)}
    {chosen&&preview.next?<div className="v5-summary">
      <small>原方案 {label(original)}　→　预览方案</small>
      <h2>{label(chosen)}</h2>
      <p>新增 {chosen.gain} 条路线（变化 <Positive n={chosen.gain-original.gain}/> 条）　月租 {yuan(chosen.rent)}（变化 <Positive n={(cents(chosen.rent)-cents(original.rent))/100}/> 元）</p>
      <p>{preview.rules.weighted?'已按 '+evidence.used.length+' 个起点的共同采样加权。':weighted?'没有可比采样，保留原权重。':''}在限制内比较了 {preview.next.result.checked} 组方案。{chosen.ids.length?'按'+(profit?'分流后月结余':data.settings.strategy==='balanced'?'覆盖、竞品和配套':'新增覆盖权重、低租金和短绕行')+'排序。':profit?preview.next.result.profitReason:'没有符合条件且能新增覆盖的组合。'}</p>
    </div>:!profit&&<div className="v5-summary"><small>实勘资料 · 独立比铺</small><h2>{p.shops.length} 处 → {preview.ids.length} 处通过</h2><p>可勾选多店试算合计资金，不推断路线覆盖。</p></div>}
    <div className="v5-preview-list">{measures.map(m=><div key={m.shop.id}>
       <label className="v5-check">{!bound&&!profit&&!preview.reasons[m.shop.id].length&&<input type="checkbox" checked={manual.includes(m.shop.id)} onChange={e=>keep(e.target.checked?[...manual,m.shop.id]:manual.filter(k=>k!==m.shop.id))}/>}
       <b>{m.shop.id} · {m.shop.name}</b></label>
       <span>{preview.reasons[m.shop.id].join('、')||[chosen?(chosen.ids.includes(links[m.shop.id])?'入选':'可选，未入选'):preview.local?.plans[0]?.ids.includes(m.shop.id)?'入选':'通过',periodText(m.finance)].join(' · ')}</span>
    </div>)}</div>
    {!!manual.length&&<div className={invalid?'v5-warn':'v5-note'}>勾选 {manual.length} 家，月租 {yuan(sum/100)}，合计资金 {need==null?'待补充':yuan(need/100)}。{invalid?'超出限制，请减少勾选。':'在已知限制内。'}</div>}
    <p>应用后保留原始资料。{!bound&&!profit?'仅应用单店筛选条件，勾选只供总额试算。':''}可以撤销本次变动。</p>
   </>}
   </PanelMotion>
   {error&&<div className="v5-warn" role="alert">{error}</div>}
   <div className="v5-cta">
     <button type="button" disabled={busy} onClick={()=>preview?show(undefined):openDialog()}>{preview?'修改条件':'取消'}</button>
     <button type="submit" className="v5-btn main" aria-busy={busy} disabled={busy||!p.shops.length||invalid||profit&&!confirmed}><BusyLabel busy={busy} label="正在试算…">{preview?'确认应用':'查看预览'}<ArrowRight size={16}/></BusyLabel></button>
   </div>
 </form></div>
}

export function ProjectAssistant({p}:{p:Project}){
 const [q,ask]=useState(''),[answer,respond]=useState(''),[patch,change]=useState<Project>()
 function run(text:string){
  ask(text);change(undefined)
  if(/盈利优先|最赚钱|盈利推荐/.test(text)){openDialog('preview','profit');return}
  const draft=text.trim().normalize('NFKC').match(/^([a-zA-Z0-9_-]+)\s*(?:店|铺位)?\s*(每日订单|日订单|日单量|客单价|月租|变动成本|固定支出|装修费|设备费|加盟费|转让费|押金|首批进货|开业推广|预付租金|周转储备)\s*(?:改为|调整到|改成|为|设为)?\s*(\d+(?:\.\d{1,2})?)\s*(?:元|单)?[。]?$/)
  if(!draft){respond(financialAnswer(p,text));return}
  const [_,id,term,v]=draft
  const m=p.shops.find(x=>x.id.toUpperCase()===id.toUpperCase())
  if(!m){respond('未找到对应的铺位编号。');return}
  const key=({每日订单:'orders',日订单:'orders',日单量:'orders',客单价:'price',月租:'rent',变动成本:'variable',固定支出:'fixed',装修费:'renovation',设备费:'equipment',加盟费:'franchise',转让费:'transfer',押金:'deposit',首批进货:'stock',开业推广:'promotion',预付租金:'prepaid',周转储备:'reserve'} as Record<string,string>)[term]
  try{
    const next=editSite(p,key==='rent'?trialRent(m,+v):{...m,[key]:+v})
    change(next);respond('试算 '+id+' '+term+'改为 '+v+' 后\n'+financialAnswer(next,id+' 回本'))
  }catch(e){respond((e as Error).message)}
 }
 return <><p>基于本项目已填写的资料，在本机回答。选址推荐需另行预览。</p>
   <div className="v5-actions">{['哪家店回本快？','有哪些风险？','对比门前客流','商圈数据','盈利优先','开店需要准备多少钱？','分流 10% 后还能赚钱吗？','实际经营和预测差多少？',(p.shops[0]?.id??'P01')+' 日订单改为 180'].map(t=>
     <button key={t} className="v5-btn" onClick={()=>run(t)}>{t}</button>)}</div>
   {answer&&<div className="v5-response" aria-live="polite">{answer}</div>}
   <form onSubmit={e=>{e.preventDefault();run(q)}}>
     <label>经营问题<input required value={q} onChange={e=>{ask(e.target.value);change(undefined)}} placeholder="例如 P01 何时回本？"/></label>
     <div className="v5-cta">{patch?<button type="button" className="v5-btn" onClick={()=>{saveProject(patch);change(undefined);respond('已更新经营资料，点击预览条件可更新选址推荐。')}}><Check size={16}/>应用到铺位</button>:<span/>}
       <button type="submit" className="v5-btn main"><Send size={15}/>提问</button></div>
   </form></>
}
