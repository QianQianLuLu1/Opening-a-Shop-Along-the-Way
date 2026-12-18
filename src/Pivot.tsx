import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowRight,ArrowUpRight,Check,ChevronDown,ClipboardPenLine,Clock3,Footprints,
  MapPin,Minus,Play,Plus,Route as RouteIcon,Undo2,X,Target,Settings,ArrowLeft} from 'lucide-react'
import {currentPlan,label,profiles} from './types'
import type {Data,Inspection} from './types'
import {ui,useApp,standAlone} from './store'
import {OfferButton} from './OfferPanel'
import {scenarioSummary,yuan} from './scenarios'
import {changedWalks,changeTrace} from './changeTrace'

function routeEnds(d:Data,item:Inspection){
  return [d.network.exits.find(p=>p.id===item.exit)?.name||item.exit,d.network.offices.find(p=>p.id===item.office)?.name||item.office]
}

export function useInspection(){
  const data=useApp(s=>s.data)!
  const probe=useApp(s=>s.probe)
  if(data.settings.count===0)return undefined
  const row=probe&&data.result.routes.find(r=>r.id===probe.routeId)
  if(row&&probe&&probe.site in row.via&&!row.old&&!row.unknown)return probe
  return data.result.inspections[0]
}

export function PivotCard(){
  const {data,draft,previewScenario,traceRoute,pending,busy,openReview,history}=useApp()
  const {network:n,settings:s,result:r}=data!
  const item=useInspection()
  const [more,setMore]=useState(false)
  const root=useRef<HTMLElement>(null)
  if(s.count===0)return null
  if(!item)return <div className="no-pivot"><Target size={19}/><span>暂未找到值得试算的路线。核查可用点位、出发点和预算后再次比较。</span></div>
  const {site,routeId}=item
  const row=r.routes.find(row=>row.id===routeId)!
  const [from,to]=routeEnds(data!,item)
  const walk=row.walkVia[site]
  const budget=s.limit
  const wait=(draft??s).waitSeconds?.[site]??0
  const used=walk==null?null:walk+wait
  const slack=used==null?null:budget-used
  const critical=walk==null?null:Math.floor(budget-walk)+1
  const next=critical!==null&&critical>0&&critical<=3600?(wait>=critical?critical-1:critical):null
  const upper=Math.min(3600,Math.max(60,(critical??0)+30,Math.ceil(wait/60)*60))
  const finance=r.finance.find(x=>x.id===site)
  const active=currentPlan(data!)
  const threshold=finance?.threshold
  const canOffer=threshold!=null&&threshold>=0&&!!finance&&threshold<finance.rent&&!r.best.ids.includes(site)
  const status=slack===null?'到店用时待核实':slack<0?site+' 店超时 '+yuan(-slack)+' 秒':slack===0?site+' 店刚好用满 '+budget+' 秒':site+' 店还可以等 '+yuan(slack)+' 秒'
  const fallback=r.inspections.filter(x=>x.routeId!==routeId||x.site!==site)
  const update=(v:number)=>previewScenario(site,Math.min(3600,Math.max(0,v)))
  const blocked=busy||pending
  const last=history.at(-1)?.data
  const delta=last?scenarioSummary(currentPlan(last),active):null
  const max=Math.max(1,budget,used??0)
  const candidate=n.candidates.some(p=>p.id===site)
  const existing=n.stores.some(p=>p.id===site)
  return <section aria-label="关键路线试算" className={'pivot-card'+(slack!=null&&slack<0?' over-limit':'')} ref={root}>
    <div className="pivot-feature" data-surface="dark">
      <div className="pivot-kicker"><Clock3 size={15}/><span>临界路线</span>
        <span>{row.reviewed.includes(site)?'已采用复核':n.source==='live'?'高德步行测距':'合成试算'}</span></div>
      <h3>{status}</h3>
      <p className="pivot-ends" title={from+' → '+to}>{from}<ArrowRight size={13}/>{to}</p>
      {walk!=null&&used!=null&&<>
        <div className="time-meter" aria-hidden="true">
          <i style={{width:(Math.min(budget,walk)/max*100)+'%'}}/><b style={{width:Math.max(0,(used-walk)/max*100)+'%'}}/>
          <span style={{left:(budget/max*100)+'%'}}/>
        </div>
        <div className="pivot-formula"><span>绕行 {yuan(walk)} 秒</span><span>＋</span><label htmlFor="trial-wait">等待 {wait} 秒</label><strong>{yuan(used)} 秒</strong></div>
        <div className="wait-adjust">
          <button aria-label="等待减少一秒" disabled={busy||!wait} onClick={()=>update(wait-1)}><Minus size={14}/></button>
          <input id="trial-wait" aria-label={site+' 店等待秒数'} aria-valuetext={wait+' 秒'} type="range" min={0} max={upper} step={1}
            disabled={busy} value={wait} onChange={e=>update(Number(e.target.value))} style={{'--wait':wait/upper*100+'%'} as React.CSSProperties}/>
          <button aria-label="等待增加一秒" disabled={busy||wait>=3600} onClick={()=>update(wait+1)}><Plus size={14}/></button>
        </div>
      </>}
      {walk==null&&<p className="pivot-hint">缺失路段会影响判断，先核对同一入口的直达和经店路线。</p>}
      <div className="pivot-buttons">
        <button disabled={blocked} className="trace-button" onClick={()=>traceRoute(routeId,site)}><Footprints size={15}/>核对路线</button>
        {next!=null&&<button disabled={blocked} aria-label={'试算等待 '+next+' 秒'} className="try-button" onClick={()=>update(next)}>试算 {next} 秒<ArrowRight size={15}/></button>}
      </div>
      {delta?.changed&&<p className="pivot-result" role="status">{label(currentPlan(last!))} → {label(active)}，{delta.rent}</p>}
      {canOffer&&<button disabled={blocked} className="pivot-offer" onClick={()=>previewScenario(site,wait,threshold)}>
        试谈到整元上限 {yuan(threshold)} 元<ArrowUpRight size={15}/></button>}
    </div>
    <div className="pivot-tail">
      {(candidate||existing)&&<button disabled={blocked} aria-label={'记录 '+site+' 店实勘'} onClick={()=>openReview(site)}>
        <ClipboardPenLine size={15}/>{existing?'记录等待与备注':'实勘与报价'}</button>}
      {!!fallback.length&&<button aria-expanded={more} onClick={()=>setMore(!more)}>另 {fallback.length} 条待查<ChevronDown size={14}/></button>}
    </div>
    {candidate&&<OfferButton site={site}/>}
    {more&&<div className="more-pivots">{fallback.map(x=><button key={x.site+x.routeId} disabled={blocked} onClick={()=>{
      ui({probe:x,focusSite:x.site});setMore(false);root.current?.scrollIntoView({block:'nearest'})
    }}>
      <b>{x.site}</b><span>{routeEnds(data!,x).join(' → ')}<small>{x.reason}</small></span><ArrowUpRight size={16}/>
    </button>)}</div>}
  </section>
}

export function MobilePivot(){
  const item=useInspection()
  const {data,startTour,tour}=useApp()
  if(tour)return <button className="mobile-pivot" data-surface="bar" onClick={()=>ui({panel:'chat'})}><Play size={14}/>继续演示 · 第 {tour.step+1} 步<ArrowRight size={16}/></button>
  const d=data!
  return <div className="mobile-shelf" data-surface="bar">
    <button className="mobile-pivot" onClick={()=>ui({panel:'chat'})}>
      <Clock3 size={15}/>{item?'核查 '+item.site+' 店':'查看选址分析'}<span>{d.settings.count===0?'已有覆盖 '+d.result.existing+' 条':label(currentPlan(d))+' · 新增 '+currentPlan(d).gain+' 条'}</span><ArrowRight size={15}/></button>
    {d.network.source==='demo'&&<button className="mobile-tour" aria-label="演示决策过程" onClick={startTour}><Play size={13}/>演示</button>}
  </div>
}

export function SessionTools(){
  const {data,busy,pending,show,startTour,tour,endTour,history,undo,checking}=useApp()
  const blocked=busy||pending||checking
  const {network:n}=data!
  return <>
    {tour?<button className="top-tour" onClick={endTour}><X size={15}/>结束演示</button>:
      <div className="session-tools">
        {history.length>0&&<button aria-label="撤销上一步" title="撤销上一步" className="undo-edit" onClick={undo} disabled={blocked}><Undo2 size={16}/><span>撤销</span></button>}
        {n.source==='demo'&&<button aria-label="演示决策过程" className="top-tour" disabled={blocked} onClick={startTour}><Play size={13} fill="currentColor"/>3 分钟演示</button>}
      </div>}
    {!standAlone&&<button className="settings-trigger" disabled={blocked||!!tour} title="设置高德地图、选址助手与外观"
      aria-label="设置" aria-haspopup="dialog" onClick={()=>show('city')}>
      <Settings size={16}/><span>设置</span></button>}
  </>
}

export function HistorySummary(){
  const {history,data,undo,busy,pending,tour,traceRoute}=useApp()
  const previous=history.at(-1)?.data
  const delta=useMemo(()=>previous&&data&&!tour?changeTrace(previous,data):undefined,[previous,data,tour])
  const [expanded,setExpanded]=useState(false)
  useLayoutEffect(()=>setExpanded(false),[data])
  const walks=useMemo(()=>expanded&&previous&&data?changedWalks(previous,data):[],[expanded,previous,data])
  if(!previous||!delta||!data)return null
  return <div className="change-summary">
    <div><b>{delta.title}</b>
      <button disabled={busy||pending} onClick={undo} aria-label="撤销上一步"><Undo2 size={15}/>撤销</button></div>
    <p role="status">{delta.reason}</p>
    {delta.gained.length+delta.lost.length>0&&
      <details open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}>
        <summary>{delta.text}<ChevronDown size={14}/></summary>
        {walks.map(w=><button key={w.id} data-change={w.change} disabled={!w.canTrace||busy||pending}
          title={!w.canTrace?'该路线不在当前样本中':data.network.source==='live'?'用高德核对当前路线':'在地图上查看这条路线'}
          onClick={()=>w.site&&traceRoute(w.id,w.site)}>
          <span>{w.change==='lost'?'失去':'获得'}</span><span>{w.name}<small>{w.status}</small></span>
          {w.canTrace&&<ArrowUpRight size={13}/>}
        </button>)}
      </details>}
  </div>
}

export function FieldDialog({id,closing}:{id:string,closing:boolean}){
  const {data,saveField,cancelReview,reviewError,pending,busy}=useApp()
  const {settings:s,network:n}=data!
  const [site,choose]=useState(id)
  const candidate=n.candidates.find(p=>p.id===site)
  const [wait,setWait]=useState(String(s.waitSeconds?.[site]??0))
  const [rent,setRent]=useState(String(s.rents[site]??candidate?.rent??''))
  const [note,setNote]=useState(s.fieldNotes?.[site]??'')
  const [closed,setClosed]=useState(s.exclude.includes(site))
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const dlg=ref.current!,prior=document.activeElement as HTMLElement|null
    dlg.inert=closing
    if(closing)return
    dlg.showModal()
    return ()=>{
      dlg.close()
      if(prior?.isConnected&&prior.getClientRects().length)prior.focus({preventScroll:true})
      else document.querySelector<HTMLElement>('#main-panel')?.focus({preventScroll:true})
    }
  },[closing])
  const cap=data!.result.finance.find(f=>f.id===site)?.threshold
  const locked=pending||busy||closing
  return <>{closing&&<div aria-hidden="true" className="dismissed-backdrop"/>}
  <dialog ref={ref} className={'field-dialog'+(closing?' leaving':'')} data-surface="dialog" aria-label="实勘记录" aria-busy={locked}
    onCancel={e=>{e.preventDefault();cancelReview()}}>
    <form onSubmit={e=>{e.preventDefault();if(!locked)saveField(site,+wait,note,candidate?{rent:+rent,closed}:undefined)}}>
      <div className="field-heading"><ClipboardPenLine size={20}/><h2>实勘记录</h2><button type="button" onClick={cancelReview} aria-label="关闭实勘记录"><X size={19}/></button></div>
      <p>{n.source==='demo'?'合成案例 · 实勘演练':'现场录入 · 当前工作台'}　{n.area}</p>
      <fieldset disabled={locked}>
        <label>门店<select value={site} onChange={e=>{
          const k=e.target.value,p=n.candidates.find(p=>p.id===k)
          choose(k);setWait(String(s.waitSeconds?.[k]??0));setNote(s.fieldNotes?.[k]??'')
          setRent(p?String(s.rents[k]??p.rent):'');setClosed(!!p&&s.exclude.includes(k))
          if(reviewError)ui({reviewError:undefined})
        }}>
          {!!n.candidates.length&&<optgroup label="候选点">{n.candidates.map(p=><option key={p.id} value={p.id}>{p.id}　{p.name}</option>)}</optgroup>}
          {!!n.stores.length&&<optgroup label="已有门店">{n.stores.map(p=><option key={p.id} value={p.id}>{p.id}　{p.name}</option>)}</optgroup>}
        </select></label>
        {!candidate&&<p>等待时间计入这家店的每条经店路线。保存后将重新计算已有覆盖。</p>}
        <div className={candidate?'field-values':undefined}>
          <label>等待时间（秒）<input type="number" min="0" max="3600" step="1" required value={wait} onChange={e=>setWait(e.target.value)}/></label>
          {candidate&&<label>月租报价（元）<input type="number" min="0" max="1000000000" step="0.01" required value={rent} onChange={e=>setRent(e.target.value)}/></label>}
        </div>
        {candidate&&cap!=null&&<p className="field-cap">应用前，覆盖优先方案可接受的整元月租上限为 {yuan(cap)} 元。等待变化后会重新计算。</p>}
        {candidate&&<label className="gate-check"><input type="checkbox" checked={closed} onChange={e=>setClosed(e.target.checked)}/>入口受限或铺位不可租，排除这个点</label>}
        <label>现场备注<textarea rows={3} maxLength={160} placeholder={candidate?'记录时段、出入口、过街或报价依据':'记录时段、出入口或排队情况'} value={note} onChange={e=>setNote(e.target.value)}/></label>
      </fieldset>
      <p>记录仅在本页会话中保留，可随报告导出。请勿填写个人信息或密钥。</p>
      {reviewError&&<p role="alert">{reviewError}</p>}
      <div className="field-actions"><button type="button" onClick={cancelReview}>取消</button><button className="primary" type="submit" disabled={locked}><Check size={17}/>{pending?'正在重算…':'应用记录并重算'}</button></div>
    </form>
  </dialog></>
}

export function DecisionTour(){
  const {tour,data,busy,pending,nextTour,endTour,traceRoute}=useApp()
  if(!tour||!data)return null
  const {initial,check,step}=tour
  const {site,routeId,walk}=check
  const [from,to]=routeEnds(initial,check)
  const first=currentPlan(initial),now=currentPlan(data),other=initial.result.baseline
  const route=initial.result.routes.find(r=>r.id===routeId)!
  const trigger=check.testWait!,allowance=trigger-1
  const original=initial.result.finance.find(f=>f.id===site)!
  const finance=data.result.finance.find(f=>f.id===site)!
  const cap=finance.threshold
  const quote=data.settings.rents[site]??original.rent
  const tie=step>=4?quote:cap==null?original.rent:cap+1
  const currentWait=data.settings.waitSeconds?.[site]??0
  const total=walk!+currentWait
  const premium=first.rent-check.after!.rent
  const texts=[
    ['单店第一和第二，一起开最好吗？','单店排名选 '+label(other)+'，两家重复覆盖 '+other.duplicate+' 条。组合选址把重复降到 '+first.duplicate+' 条，同一条上班路只算一次。','看关键路线'],
    ['哪条路决定了第二家店？','从'+from+'到'+to+'，经过 '+site+' 店多走 '+walk+' 秒。顾客只愿多花 '+data.settings.limit+' 秒，还剩多少时间等咖啡？','试等 '+allowance+' 秒'],
    ['刚好赶得上','把排队时间一起计入顾客的时间预算。总共多花 '+total+' 秒，仍在上限内。这次只给 '+site+' 店再加 1 秒。','再多等 1 秒'],
    ['多等一秒，换一家店','这条路线超时，原组合失去独占优势。两组都能新增 '+now.gain+' 条，'+label(now)+' 每月少付 '+yuan(premium)+' 元。','把月租谈到 '+yuan(tie)+' 元'],
    ['同价，为什么还没选它？','当 '+site+' 店降到 '+yuan(quote)+' 元，两组租金相同。'+label(now)+' 平均额外耗时更短，仍排第一。房东愿意再让 1 元吗？','再降 1 元'],
    ['带着底价去谈租','这次 '+site+' 店重新入选。'+yuan(quote)+' 元是当前等待假设下的整元报价上限。接下来去核对门禁、排队时间和真实租约。','阅读决策报告'],
  ]
  return <aside className="chat side tour-steps" data-surface="tour" aria-label="决策演示">
    <div className="tour-caption"><span><Play size={14} fill="currentColor"/>演示　{step+1} / 6</span><button onClick={endTour} aria-label="退出演示">退出演示<X size={15}/></button></div>
    <div className="tour-track" aria-hidden="true">{texts.map((t,i)=><i key={i} className={i<=step?'visited':''}/>)}</div>
    <div className="tour-main" key={step}>
      <small><MapPin size={14}/>杭州钱江新城 · 咖啡 · 合成案例</small>
      <h2>{texts[step][0]}</h2>
      <div className="tour-metric">
        {step===0?<><span>每月 {yuan(initial.settings.budget)} 元，最多开 {initial.settings.count} 家</span>
          <strong>{other.gain} <ArrowRight/> {first.gain} 条</strong><span>扣除已有门店后，新增覆盖多了 {first.gain-other.gain} 条</span></>:
          step<4?<><span>{from} → {site} 店 → {to}</span>
          <strong>{total} 秒</strong><span>绕行 {walk} 秒 ＋ 等待 {currentWait} 秒</span></>:
          <><span>{site} 店的月租报价</span><strong>{yuan(quote)} 元</strong><span>等待 {currentWait} 秒 · 总租金 {yuan(now.rent)} 元</span></>}
      </div>
      <p>{texts[step][1]}</p>
      {step===1&&<><p className="tour-calculation">{initial.network.times[route.exit][site]} ＋ {initial.network.times[site][route.office]} − {route.direct} ＝ {walk} 秒</p>
      <button className="link" onClick={()=>traceRoute(routeId,site)}><RouteIcon size={16}/>在地图核对直达和经店路线</button></>}
      <div className="tour-outcome"><b>{label(now)}</b><span>新增 {now.gain} 条</span><span>{yuan(now.rent)} 元/月</span></div>
    </div>
    <div className="tour-actions">
      <button className="primary" onClick={nextTour} disabled={busy||pending} data-next>{texts[step][2]}<ArrowRight size={17}/></button>
      <small>退出演示后会恢复此前的方案</small>
    </div>
  </aside>
}
