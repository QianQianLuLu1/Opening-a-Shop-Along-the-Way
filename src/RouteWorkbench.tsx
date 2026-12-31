import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {ArrowRight,ArrowUpRight,CheckCircle2,ChevronDown,ClipboardEdit,ExternalLink,Footprints,MapPinned,Milestone,QrCode,RefreshCw,Route as RouteIcon,X} from 'lucide-react'
import {BusyLabel,ChangeMark,Spinner,useActivity} from './Feedback'
import {Notice} from './MotionUI'
import {compactLayout,onlineApi,standAlone,ui,useApp,type Leg} from './store'
import {currentPlan,duration,label as planName,type Data,type Point,type Route,type RouteReview} from './types'
import {scenarioSummary,yuan} from './scenarios'
import {presentation} from './timing'
import {ms,play} from './motion'
import type {Pair} from './mapScene'
import './routeWorkbench.css'

export type RouteFocus={id:string,label:string,path:Pair[],alternative?:boolean}
type Selection={highlight?:RouteFocus,onHighlight:(focus?:RouteFocus)=>void}
type Trip=[Point,Point,Point]
type TrackPaths={first:Pair[],second:Pair[],direct:Pair[]}

// AMap's walking URI accepts a single origin and destination. The via
// parameter is for driving only. Include both ends even on desktop.
function walkUrl(start:Point,end:Point){
  const place=(p:Point)=>[p.lng.toFixed(6),p.lat.toFixed(6),
    encodeURIComponent(Array.from(p.name.replace(/,/g,'，')).slice(0,36).join(''))].join(',')
  return 'https://uri.amap.com/navigation?from='+place(start)+'&to='+place(end)+
    '&mode=walk&coordinate=gaode&callnative=1&src=shunlu'
}
function tripLink(value:unknown){
  if(typeof value!=='string'||/[\s\\<>]/.test(value))return
  try{
    const url=new URL(value)
    const host=url.host.toLowerCase()
    if(url.username||url.password||url.port||[...url.searchParams.keys()].some(key=>/^(key|jscode|securityCode)$/i.test(key)))return
    if(url.protocol==='https:'&&/(^|\.)amap\.com$/i.test(host))return value
    if(url.protocol==='amapuri:'&&(host==='workmap'||(host==='workinamap'&&url.searchParams.get('polymericId'))))return value
  }catch{/* Invalid links never leave the page or reach the QR encoder. */}
}

function QR({url,label}:{url:string,label:string}){
  const [image,setImage]=useState<string>()
  useEffect(()=>{
    let current=true
    import('qrcode').then(({default:qr})=>qr.toDataURL(url,{
      errorCorrectionLevel:'M',margin:4,scale:6,color:{dark:'#0b2923',light:'#ffffff'}
    })).then(src=>{if(current)setImage(src)}).catch(()=>{if(current)setImage('')})
    return ()=>{current=false}
  },[url])
  return <figure className="field-qr">
    {image?<><img src={image} alt={label+'二维码'}
      onLoad={e=>e.currentTarget.parentElement?.scrollIntoView({block:'nearest'})}/>
      <figcaption>手机扫码打开{label}</figcaption></>:
      <figcaption role="status">{image===undefined?'正在本机生成二维码…':'此链接无法生成二维码，可直接打开。'}</figcaption>}
  </figure>
}

function Handoff({points,walk,blocked}:{points:Point[],walk?:Trip,blocked:boolean}){
  const [link,setLink]=useState('')
  const [qr,setQr]=useState('')
  const [status,setStatus]=useState<'idle'|'busy'|'error'>('idle')
  const request=useRef<AbortController>()
  const working=status==='busy'
  useActivity(working)
  useLayoutEffect(()=>()=>{request.current?.abort()},[])
  async function generate(){
    const before=useApp.getState()
    if(blocked||request.current||before.data?.network.source!=='live'||standAlone)return
    const controller=request.current=new AbortController()
    const reveal=presentation(240,controller.signal)
    setStatus('busy')
    try{
      const stops=points.map(({id,poiId,lng,lat,name})=>({id,poiId,lng,lat,name}))
      const result=await onlineApi<{url:string}>('trip',{points:stops},controller.signal)
      const url=tripLink(result.url)
      if(!url)throw Error()
      await reveal()
      if(controller.signal.aborted)return
      setLink(url)
      setStatus('idle')
    }catch{
      if(!controller.signal.aborted)setStatus('error')
    }finally{
      if(request.current===controller)request.current=undefined
    }
  }
  const toggle=(url:string)=>setQr(qr===url?'':url)
  const button=(url:string,label:string)=><button className="qr-toggle" type="button"
    aria-label={(qr===url?'收起':'显示')+label+'二维码'} title="本机生成二维码"
    aria-expanded={qr===url} onClick={()=>toggle(url)}><QrCode size={16}/><span>扫码</span></button>
  return <>
    <div className="in-trip">
      {link?<a href={link} target="_blank" rel="noopener noreferrer">
        打开高德实勘地图 <ExternalLink size={15}/></a>:
        <button type="button" className="in-btn in-solid" aria-busy={working} disabled={blocked||working} onClick={generate}>
          <BusyLabel busy={working} label="正在生成地图…"><MapPinned size={16}/>生成高德实勘地图</BusyLabel>
        </button>}
      {status==='error'&&<p role="alert">专属地图暂不可用，可重试或打开分段步行路线。</p>}
    </div>
    {link&&<div className="trip-code">{button(link,'专属实勘地图')}
      {qr===link&&<QR key={link} url={link} label="专属实勘地图"/>}</div>}
    {walk&&<details className="walk-links">
      <summary><Footprints size={15}/>分段步行导航与扫码<ChevronDown size={15}/></summary>
      {[0,1].map(i=>{
        const from=walk[i],to=walk[i+1]
        const url=walkUrl(from,to)
        const label='第 '+(i+1)+' 段步行'
        return <div className="walk-pair" key={i}>
          <div><a href={url} target="_blank" rel="noopener noreferrer" aria-label={label+'，'+from.name+'至'+to.name}>
            <span>{from.name} → {to.name}</span><ArrowUpRight size={15}/>
          </a>{button(url,label)}</div>
          {qr===url&&<QR key={url} url={url} label={label}/>}
        </div>
      })}
      <p>二维码由本机生成。手机未唤起高德时，可在系统浏览器打开。实际路线以打开时的规划为准。</p>
    </details>}
  </>
}

// Report hands off all selected sites in a single private map. Its two walking
// links correspond to the most relevant inspection for the selected site.
export function FieldLinks({points,route}:{points:Point[],route?:Trip}){
  const {data,busy,pending,mapEpoch,config}=useApp()
  const [site,setSite]=useState('')
  if(standAlone||!data||data.network.source!=='live'||!points.length||busy||pending)return null
  const {network:n,result:r}=data
  const chosen=points.find(p=>p.id===site)??points[0]
  const inspection=r.inspections?.find(item=>item.site===chosen.id)
  const row=inspection??r.routes.find(item=>!item.old&&!item.unknown&&item.via[chosen.id]!=null&&item.via[chosen.id]!<=data.settings.limit)
  const start=n.exits.find(p=>p.id===row?.exit),end=n.offices.find(p=>p.id===row?.office)
  const walk:Trip|undefined=route??(start&&end?[start,chosen,end]:undefined)
  const signature=JSON.stringify([mapEpoch,config?.amap?.revision,
    ...[...points,...(walk??[])].map(p=>[p.id,p.poiId,p.lng,p.lat,p.name])])
  return <section className="field-links" aria-label="高德实勘">
    {!route&&points.length>1&&<label>步行复核点
      <select aria-label="选择实勘点" value={chosen.id} onChange={e=>setSite(e.target.value)}>
        {points.map(p=><option key={p.id} value={p.id}>{p.id} · {p.name}</option>)}
      </select>
    </label>}
    <p>{route?'将本条路线的起点、门店和终点发送到高德，生成专属地图。':'向高德发送 '+points.length+' 个推荐点，生成专属地图。'}</p>
    <Handoff key={signature} points={points} walk={walk} blocked={busy||pending}/>
  </section>
}

function isPath(path:Pair[]){
  return path?.length>1&&path.every(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1]))
}

function LegDetails({leg,title,value,localPath,kind,highlight,onHighlight}:Selection&{
  leg?:Leg|null,title:string,value:number|null,localPath?:Pair[],kind:string
}){
  const path=leg?.path??localPath
  const selected=highlight?.id===kind
  const steps=leg?.segments??[]
  const risks=steps.filter(step=>step.label)
  const pick=(id:string,label:string,path:Pair[],alternative=false)=>
    onHighlight(highlight?.id===id?undefined:{id,label,path,alternative})
  return <div className={'review-leg '+kind}>
    <button type="button" className="review-focus" aria-pressed={selected} disabled={!path||!isPath(path)}
      onClick={()=>path&&pick(kind,title,path)}>
      <i/><span>{title}</span>{leg?.meters!=null&&<small>{leg.meters} 米</small>}
      <b>{value==null?'待核实':Math.round(value)+' 秒'}</b><ArrowUpRight size={14}/>
    </button>
    {!!risks.length?<div className="review-risks">{risks.map((step,i)=>{
      const id=kind+'-risk-'+i
      return <button type="button" className="review-check" key={id} aria-pressed={highlight?.id===id}
        disabled={!isPath(step.path)} onClick={()=>pick(id,title+' · '+step.label,step.path)}>
        <Milestone size={13}/>{step.label}{step.road?' · '+step.road:''}</button>
    })}</div>:!!leg?.checks?.length&&<p>实勘留意　{leg.checks.join('、')}</p>}
    {leg?.alternatives?.filter(alt=>isPath(alt.path)&&Number.isFinite(alt.seconds)).map((alt,i)=>{
      const id=kind+'-alt-'+i
      return <button type="button" key={id} className="review-alternative" aria-pressed={highlight?.id===id}
        onClick={()=>pick(id,title+' · 备选 '+(i+1),alt.path,true)}>
        <RouteIcon size={13}/>备选 {i+1} · {duration(alt.seconds)}{alt.checks?.length?' · '+alt.checks.join('、'):''}
      </button>
    })}
    {!!steps.length&&<details className="review-steps">
      <summary>{steps.length} 步导航</summary>
      {steps.map((step,i)=>{
        const id=kind+'-step-'+i
        const label=step.instruction||step.road||step.label||'第 '+(i+1)+' 步'
        return <button type="button" key={id} aria-pressed={highlight?.id===id} disabled={!isPath(step.path)}
          onClick={()=>pick(id,title+' · '+label,step.path)}>{i+1}. {label}
          {step.meters!=null&&<small>{step.meters} 米</small>}</button>
      })}
    </details>}
  </div>
}

type Times={first:number|null,second:number|null,direct:number|null}
function walkingDetour({first,second,direct}:Times){
  if(first==null||second==null||direct==null||direct>900||first+second<direct-1)return null
  return Math.max(0,first+second-direct)
}

function Calculation({times,walk,compact=false}:{times:Times,walk:number|null,compact?:boolean}){
  const {first,second,direct}=times
  if(walk==null||first==null||second==null||direct==null)return null
  const raw=first+second-direct
  return <p className="review-math">
    {!compact&&<>经店两段减去直达，用时多 <b>{yuan(walk)} 秒</b><br/></>}
    {yuan(first)} ＋ {yuan(second)} − {yuan(direct)} ＝ {yuan(raw)} 秒
    {raw<0&&<><br/>分段取整相差不超过 1 秒，按 0 秒计。</>}
  </p>
}

function ReferenceTimes({title,times,active}:{title:string,times:Times,active:boolean}){
  const walk=walkingDetour(times)
  const time=(x:number|null)=>x==null?'待核实':yuan(x)+' 秒'
  return <section role="group" aria-label={title} className={'review-reference'+(active?' current':'')}>
    <div><h3>{title}</h3><small>{active?'用于当前推荐':'保留作对照'}</small></div>
    {walk!=null?<Calculation times={times} walk={walk} compact/>:
      <p className="review-math">到店 {time(times.first)}，离店 {time(times.second)}，直达 {time(times.direct)}。绕行待核实。</p>}
  </section>
}

type ReviewProps=Selection&{
  anchor:RefObject<HTMLElement>,data:Data,route:Route,points:Trip,demoPaths?:TrackPaths
  beforeResize:()=>void|(()=>void)
  saved?:RouteReview,requested:boolean,onRefresh:()=>void
}
function closeReview(){
  const {show,tour}=useApp.getState()
  show()
  if(tour&&compactLayout.matches)ui({panel:'chat'})
}
export function RouteWorkbench({anchor,beforeResize,data,route,points,demoPaths,highlight,onHighlight,saved,requested,onRefresh}:ReviewProps){
  const {evidence,routeError,retryRoute,show,goto,openReview,applyReview,previewScenario,pending,busy,tour,panel}=useApp()
  const {network:n,settings:s}=data
  const [start,site,end]=points
  const demo=n.source==='demo'
  const [container,setContainer]=useState<Element|null>(null)
  const closeButton=useRef<HTMLButtonElement>(null)
  const body=useRef<HTMLDivElement>(null)
  const error=useRef<HTMLDivElement>(null)
  const [collapsed,setCollapsed]=useState(false)
  const mark=useRef<HTMLSpanElement>(null)
  const last=useRef<{mark?:DOMRect,key?:DOMRect}>()
  const align=useRef<void|(()=>void)>()
  function toggle(){
    last.current={mark:mark.current?.getBoundingClientRect(),key:anchor.current?.querySelector('.route-key')?.getBoundingClientRect()}
    align.current=beforeResize()
    setCollapsed(!collapsed)
  }
  useLayoutEffect(()=>{
    if(!container)return
    align.current?.()
    align.current=undefined
    const from=last.current?.mark,priorKey=last.current?.key
    last.current=undefined
    const icon=mark.current
    if(!icon)return
    // Keep the surface flush with the resizing map, especially above the
    // mobile navigation. Only the shared icon and panel contents travel.
    const to=icon.getBoundingClientRect()
    const dx=from?from.x-to.x:0
    const dy=from?Math.max(-22,Math.min(22,from.y-to.y)):6
    // The legend changes columns on desktop. Follow the shared map edge
    // without moving the geographic layer or slowing down the grid resize.
    const key=anchor.current?.querySelector('.route-key')
    const nextKey=key?.getBoundingClientRect()
    const slide=key&&priorKey&&nextKey&&Math.abs(priorKey.x-nextKey.x)>1?play(key,[
      {translate:(priorKey.x-nextKey.x)+'px '+(priorKey.y-nextKey.y)+'px'},
      {translate:'0px 0px'}
    ],ms.travel):undefined
    const move=play(icon,[
      {transform:'translate('+dx+'px,'+dy+'px) scale(.9)',opacity:.65},
      {transform:'none',opacity:1}
    ],ms.travel)
    return ()=>{move?.cancel();slide?.cancel()}
  },[collapsed,container])
  const [drawing,setDrawing]=useState(demo)
  const loading=demo?drawing:requested&&!routeError&&!evidence
  useActivity(loading)
  useLayoutEffect(()=>{
    align.current=beforeResize()
    setContainer(anchor.current?.closest('.workspace')??null)
  },[anchor])
  useLayoutEffect(()=>{
    if(!saved||collapsed||!requested)return
    if(routeError)error.current?.scrollIntoView({block:'nearest'})
    else if(evidence)body.current?.scrollTo({top:0})
  },[saved,collapsed,requested,routeError,evidence])
  useEffect(()=>{
    if(compactLayout.matches&&panel!=='map'&&useApp.getState().modal==='route')show()
  },[panel,show])
  useEffect(()=>{
    // Start the synthetic trace after the dock has actually been mounted.
    if(!container||!demo)return
    const controller=new AbortController()
    void presentation(200,controller.signal)().then(()=>{if(!controller.signal.aborted)setDrawing(false)})
    return ()=>controller.abort()
  },[container,demo])
  useLayoutEffect(()=>{
    if(!container)return
    const before=document.activeElement
    closeButton.current?.focus({preventScroll:true})
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&useApp.getState().modal==='route')closeReview()
    }
    const sdk=container.querySelector('iframe')?.contentDocument
    document.addEventListener('keydown',escape)
    sdk?.addEventListener('keydown',escape)
    return ()=>{
      document.removeEventListener('keydown',escape)
      sdk?.removeEventListener('keydown',escape)
      queueMicrotask(()=>{
        if(useApp.getState().modal)return
        const next=before instanceof HTMLElement&&before!==document.body&&before.isConnected&&before.getClientRects().length
          ?before:document.querySelector<HTMLElement>('#main-panel')
        next?.focus({preventScroll:true})
      })
    }
  },[container])
  if(!container)return null
  const wait=s.waitSeconds?.[site.id]??0
  const matrix:Times={first:n.times[start.id]?.[site.id]??null,second:n.times[site.id]?.[end.id]??null,
    direct:n.times[start.id]?.[end.id]??null}
  const legs=evidence?.legs
  const direct=evidence?.direct
  // Each group owns its entire triple. A missing direct path cannot borrow a
  // baseline from the matrix or the previously accepted planning result.
  const preview:Times={first:legs?.[0]?.seconds??null,second:legs?.[1]?.seconds??null,direct:direct?.seconds??null}
  const previewWalk=legs?.length===2&&direct&&[...legs,direct].every(l=>
    Number.isFinite(l.seconds)&&l.seconds>0&&l.seconds<=86400)?walkingDetour(preview):null
  const qualified=previewWalk!=null
  const walking=previewWalk??route.walkVia?.[site.id]??null
  const extra=walking==null?null:walking+wait
  const remaining=extra==null?null:s.limit-extra
  const current=route.via[site.id]
  const changed=qualified&&current!=null?Math.round(extra!-current):null
  const details=demo?matrix:preview
  const trial=demo&&!tour&&data.result.inspections?.find(item=>item.site===site.id&&item.routeId===route.id)
  const plan=currentPlan(data)
  const selected={highlight,onHighlight}
  const canEdit=!busy&&!pending&&!tour
  const refresh=saved&&<button type="button" className="review-reload" disabled={!canEdit||loading}
    aria-busy={loading} aria-label="刷新高德路线" onClick={onRefresh}>
    <BusyLabel busy={loading} label="刷新中…"><RefreshCw size={15}/>刷新高德路线</BusyLabel>
  </button>
  const label=remaining==null?'待核实':remaining<0?'超出 '+Math.round(-remaining)+' 秒':'还剩 '+Math.round(remaining)+' 秒'
  return createPortal(<dialog open data-surface="review" className={'route-workbench'+(collapsed?' collapsed':'')} aria-labelledby="route-title"
    aria-modal="false" aria-busy={loading}>
    <header>
      <span ref={mark}><Footprints size={18}/></span>
      <h2 id="route-title" key={String(collapsed)}>{collapsed?site.id+' 点 · '+label:'步行路线核对'}</h2>
      {!collapsed&&<small>{demo?'合成':'高德'}</small>}
      <button type="button" aria-label={collapsed?'展开路线复核':'收起路线复核'} aria-expanded={!collapsed}
        aria-controls="route-body" onClick={toggle}><ChevronDown size={18}/></button>
      <button type="button" ref={closeButton} onClick={closeReview} aria-label="关闭" title="关闭路线复核"><X size={18}/></button>
    </header>
    <div id="route-body" ref={body} className="review-scroll" hidden={collapsed}>
      <div className="review-journey"><span>{start.name}</span><ArrowRight size={13}/>
        <b>{site.id} {site.name}</b><ArrowRight size={13}/><span>{end.name}</span></div>
      {loading&&!saved?<>
        <div className="route-skeleton" aria-hidden="true">
          {['直接步行','起点至门店','门店至目的地'].map(title=><div className="d-row" key={title}><span>{title}</span><i/></div>)}
        </div>
        <div role="status" className="route-wait"><Spinner/>{demo?'正在核对合成路线的两段步行时间…':'正在复核高德直达与经店路线…'}</div>
      </>:<>
        <div className={'route-summary'+(remaining!=null&&remaining<0?' over':'')} role="status">
          <div><span>{demo?'额外用时':qualified?'本次预览 · 额外用时':saved?'已采用复核 · 额外用时':'原始矩阵 · 额外用时'}</span><small>上限 {s.limit} 秒</small></div>
          <div><strong><ChangeMark value={extra??'unknown'}>{extra==null?'待核实':Math.round(extra)+' 秒'}</ChangeMark></strong><b>{label}</b></div>
          <p>{walking!=null&&'绕行 '+Math.round(walking)+' 秒 + 等待 '+wait+' 秒。'}
            {demo?'蓝线为合成路径。':qualified?'应用后才会重新选址。':saved?'已计入推荐。':'详细规划待核实。'}</p>
        </div>
        {qualified&&<div className="review-diff">
          <span>{saved?'已采用复核':'当前测算'} {current==null?'待核实':Math.round(current)+' 秒'}</span>
          <b>{changed==null?'可补充证据':changed===0?'两者相同':(changed>0?'多 ':'少 ')+Math.abs(changed)+' 秒'}</b>
        </div>}
        {!demo&&<div className="review-baselines">
          <ReferenceTimes title="原始步行矩阵" times={matrix} active={!saved}/>
          {saved&&<ReferenceTimes title="已采用复核" times={saved} active/>}
        </div>}
        {routeError&&<div className="review-error" role="alert" ref={error}>{routeError}
          {saved?' 已保留原复核。':<button className="retry" onClick={retryRoute}><RefreshCw size={14}/>重新复核</button>}</div>}
        {saved&&<div className="review-refresh">
          {evidence&&refresh}
          <p>{!requested?'本次仅查看已采用的用时。':''}刷新将向高德查询三段路线和步行轨迹，消耗调用额度。</p>
        </div>}
        {(demo||evidence)&&<section role="group" aria-label={demo?'合成步行明细':'本次预览'}>
        <div className="review-subhead"><h3>{demo?'合成步行明细':'本次预览'}</h3>
          <small>点路段定位</small></div>
        <LegDetails {...selected} kind="direct" title="直达" leg={direct} localPath={demoPaths?.direct} value={details.direct}/>
        <LegDetails {...selected} kind="first" title="起点至门店" leg={legs?.[0]} localPath={demoPaths?.first} value={details.first}/>
        <LegDetails {...selected} kind="second" title="门店至终点" leg={legs?.[1]} localPath={demoPaths?.second} value={details.second}/>
        <Calculation times={details} walk={demo?walking:previewWalk}/>
        {trial&&trial.after&&trial.testWait!=null&&trial.testWait>wait&&<button type="button" className="review-trial"
          disabled={!canEdit} onClick={()=>{
            previewScenario(site.id,trial.testWait!)
            if(compactLayout.matches)ui({panel:'chat'})
          }}>
          <b>试算 {site.id} 店等待 {trial.testWait} 秒 <ArrowRight size={15}/></b>
          <span>{planName(plan)} → {planName(trial.after)}，{scenarioSummary(plan,trial.after).rent}</span>
        </button>}
        {evidence&&<>
          <p className="review-distance">经店共 {evidence.meters} 米 · {evidence.seconds} 秒{direct&&'，直达见灰色虚线。'}</p>
          {!qualified&&<p className="review-warning">{!direct?'缺少直达规划。':direct.seconds>900?'直达超过 15 分钟。':
            legs?.length===2&&legs[0].seconds+legs[1].seconds<direct.seconds-1?'经店比直达更快，需实走核对。':'复核数据不完整。'}本次结果未计入推荐。</p>}
          {highlight?.alternative&&<p className="review-warning">备选路线仅供查看。请切回整条路线后再采用首选规划。</p>}
          {evidence.warnings.map((text,i)=><p className="review-warning" key={i}>{text}</p>)}
          <details className="review-source"><summary>调用依据与导航说明</summary>
            {evidence.calls!=null&&<p>本次路线复核请求 {evidence.calls} 次，含重试和 MCP 握手。</p>}
            {evidence.mcpFirstLegSeconds!=null&&<p>MCP 首段用时 {evidence.mcpFirstLegSeconds} 秒</p>}
            {!legs?.some(l=>l.segments?.length)&&evidence.steps.map((text,i)=><p key={i}>{i+1}. {text}</p>)}
            <p>{evidence.tools.join(' · ')}</p>
          </details>
        </>}
        </section>}
        {!demo&&!tour&&<FieldLinks points={points} route={points}/>}
        {!tour&&<button className="review-lab" onClick={()=>goto('lab')}>返回验证实验室 <ArrowRight size={14}/></button>}
        <Notice inside/>
      </>}
    </div>
    {!collapsed&&(!loading||saved)&&<footer>
      {!evidence&&refresh}
      {!demo&&!tour&&evidence&&<button type="button" className="review-apply" disabled={!canEdit||!qualified||highlight?.alternative}
        onClick={applyReview}><CheckCircle2 size={16}/>应用这次复核</button>}
      {tour?<button type="button" className="review-apply" onClick={closeReview}>继续决策演示 <ArrowRight size={16}/></button>:
       <button type="button" className="review-edit" disabled={!canEdit||loading}
        onClick={()=>openReview(site.id)}><ClipboardEdit size={16}/>{n.stores.includes(site)?'记录等待与备注':'记录等待与报价'}</button>}
    </footer>}
  </dialog>,container)
}
