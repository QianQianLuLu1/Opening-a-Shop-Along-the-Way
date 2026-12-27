import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronDown, ChevronRight,
  Download, FlaskConical, Printer, Search, ShieldCheck } from 'lucide-react'
import type { Data, Point, Route } from './types'
import {ComparisonTable} from './Decision'
import { currentPlan, profiles, duration, existingSummary, label, gapSummary } from './types'
import { api, useApp } from './store'
import {ChecklistStorageSettings, useChecklistStorage} from './ChecklistStorageSettings'
import {OfferButton} from './OfferPanel'
import {FieldLinks} from './RouteWorkbench'
import {inspectionText} from './agent'
import {changeTrace} from './changeTrace'
import { ms, play, useReducedMotion } from './motion'
import { AnimatedNumber } from './MotionUI'
import { BusyLabel, Segments, Spinner, StateSwap, useActivity } from './Feedback'
import { presentation } from './timing'
import './insights.css'

type Props = {
  page: 'lab' | 'report', data: Data, onSite: (id: string) => void,
  onRoute: (routeId: string, siteId: string) => void, onBack: () => void
}
type Method = Data['result']['methods'][number]
const fmt = (x: number) => x.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
const signed = (x: number) => (x > 0 ? '+' : '') + fmt(x)
const signedInt = (x: number) => signed(Math.round(x) || 0)
const elapsed = (x: number) => duration(Math.round(x))
const names = (ids: string[]) => ids.join(' + ') || '暂缓开店'
const routeNames = (points: Point[]) => Object.fromEntries(points.map(p => [p.id, p.name]))

// Destructure each entry at the import site so Rollup only ships the bar chart.
async function chartCore() { const {use, init}=await import('echarts/core'); return {use, init} }
async function barSeries() { const {BarChart}=await import('echarts/charts'); return BarChart }
async function grid() { const {GridComponent}=await import('echarts/components'); return GridComponent }
async function svg() { const {SVGRenderer}=await import('echarts/renderers'); return SVGRenderer }

type Chart = ReturnType<typeof import('echarts/core').init>

function EvidenceChart({methods, active, choose}: {
  methods: Method[], active: number, choose: (n:number) => void
}) {
  const target = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const previousReduced = useRef(reduced)
  const [chart, setChart] = useState<Chart|'loading'|'failed'>('loading')
  const failed = chart==='failed'
  useActivity(chart==='loading')
  useEffect(() => {
    if (failed || !target.current) return
    const el = target.current
    let alive = true
    let observer: ResizeObserver | undefined
    let instance: Chart | undefined
    Promise.all([chartCore(), barSeries(), grid(), svg()]).then(([core, bar, axes, render]) => {
      if (!alive) return
      core.use([bar, axes, render])
      instance = core.init(el, undefined, { renderer: 'svg' })
      observer = new ResizeObserver(()=>{
        if (!alive || !instance || instance.isDisposed() || !el.clientWidth || !el.clientHeight) return
        if (instance.getWidth()===el.clientWidth && instance.getHeight()===el.clientHeight) return
        try { instance.resize() } catch { setChart('failed') }
      })
      observer.observe(el)
      setChart(instance)
    }).catch(()=>{if (alive) setChart('failed')})
    return () => {alive=false; observer?.disconnect(); instance?.dispose()}
  }, [failed])
  useLayoutEffect(()=>{
    if (typeof chart==='string' || chart.isDisposed()) return
    // ECharts leaves a running label tween alive when only the animation flag
    // changes. On a system preference change, render the final series at once.
    const stop = reduced && !previousReduced.current
    previousReduced.current = reduced
    try {
      if (stop) chart.getZr().animation.clear()
      chart.setOption({
        animation: !reduced,
        animationDuration:ms.data, animationDelay:(i:number)=>i*25, animationEasing:'cubicOut',
        animationDurationUpdate:ms.travel, animationEasingUpdate:'cubicOut',
        grid: {top: 0, left: 0, right: 32, bottom: 0},
        xAxis: {type:'value', show:false, max: Math.max(1, ...methods.map(m=>m.gain))},
        yAxis: {type:'category', show:false, inverse:true, data: methods.map(m=>m.label)},
        series:[{id:'coverage', type:'bar', silent:true, barWidth:13, showBackground:true, backgroundStyle:{color:'#f0f4f2', borderRadius:3},
          label:{show:true, valueAnimation:!reduced, position:'right', distance:8, fontSize:14, fontWeight:600, color:'#233b32'},
          data:methods.map((m,i)=>({value:m.gain, itemStyle:{
            color:i===methods.length-1?'#087f63':i===active?'#476f67':'#b7c9c3', borderRadius:3,
          }}))}]
      }, {notMerge:stop})
    } catch { setChart('failed') }
  },[chart, methods, active, reduced])
  const ready = typeof chart!=='string'
  function retry() {
    target.current?.parentElement?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({preventScroll:true})
    setChart('loading')
  }
  return <>
    <div className="in-title in-chart-title">
      <h2>各方案新增覆盖</h2>
      <small>
        <span role="status">
          <StateSwap stateKey={ready?'ready':chart}>
            {ready?'单位 · 条顺路样本':failed?'图表加载失败':<><Spinner size={14}/>加载图表…</>}
          </StateSwap>
        </span>
        {failed&&<button className="in-retry" onClick={retry} aria-label="重试加载图表">重试</button>}
      </small>
    </div>
    <div className="in-chart" aria-busy={chart==='loading'}>
      <div className="in-chart-cursor" aria-hidden="true" style={{transform:'translateY('+active*100+'%)'}}/>
      <div className="in-bars" ref={target} aria-hidden="true" style={{visibility:ready?'visible':'hidden'}}/>
      {methods.map((m,i) => {
        const cells = <><span>{m.label}</span><b>{names(m.ids)}</b><strong className={ready?'in-sr':''}>新增 {m.gain} 条</strong></>
        return i===methods.length-1 ? <div key={i} className="in-chart-row in-best">{cells}</div> :
          <button key={i} className="in-chart-row" onClick={()=>choose(i)} aria-pressed={i===active}
            aria-label={'对照'+m.label+'，新增'+m.gain+'条'}>{cells}</button>
      })}
    </div>
  </>
}

// Preserve the visible height when a search, filter or toggle interrupts a
// transition. Only an explicit close keeps the outgoing rows until the end.
function useExpansion() {
  const reduced = useReducedMotion()
  const box = useRef<HTMLDivElement>(null)
  type Phase = 'closed'|'opening'|'open'|'closing'
  const [motion,set] = useState<{phase:Phase,from?:number}>({phase:'closed'})
  const expanded = motion.phase==='opening'||motion.phase==='open'
  const anchor=useRef<{scroll:HTMLElement,top:number,height:number}>()
  function transition(phase:Phase) {
    const el=box.current,from=el?.getBoundingClientRect().height
    const scroll=el?.closest<HTMLElement>('.sl-insights')
    // A collapse button may be dozens of rows below the first sample.
    // Keep that control in place, including an immediate reduced-motion fold.
    anchor.current=phase==='closing'&&scroll&&from?{scroll,top:scroll.scrollTop,height:from}:undefined
    set({phase,from})
  }
  useLayoutEffect(()=>{
    const {from,phase} = motion
    const el = box.current
    const pin=(height:number)=>{
      const saved=anchor.current
      if(saved)saved.scroll.scrollTop=saved.top+height-saved.height
    }
    if(from===undefined){
      if(el&&anchor.current)pin(el.getBoundingClientRect().height)
      anchor.current=undefined
      return
    }
    const end = () => set({phase:expanded?'open':'closed'})
    if(!el || reduced || !el.animate) return end()
    const bounds = el.getBoundingClientRect()
    const sixth = phase==='closing' && el.querySelectorAll('tbody tr, :scope > .in-event')[5]
    const to = sixth ? sixth.getBoundingClientRect().bottom-bounds.top+el.offsetHeight-el.clientHeight : bounds.height
    if(Math.abs(to-from)<1) return end()
    // Skip hundreds of offscreen pixels. Only the nearby rows should move.
    const start=anchor.current?Math.min(from,to+Math.min(180,anchor.current.top)):from
    const move=play(el,[{height:start+'px'},{height:to+'px'}],
      phase==='closed'?ms.fast:expanded?ms.travel:ms.normal)
    if(!move)return end()
    move.effect?.updateTiming({fill:'both'})
    move.onfinish=end
    const scroll=anchor.current?.scroll
    const stop=()=>{anchor.current=undefined}
    const observer=scroll?new ResizeObserver(()=>{if(anchor.current)pin(el.getBoundingClientRect().height)}):null
    if(scroll){
      observer?.observe(el)
      pin(start)
      scroll.addEventListener('wheel',stop,{passive:true})
      scroll.addEventListener('pointerdown',stop)
    }
    return ()=>{
      observer?.disconnect()
      scroll?.removeEventListener('wheel',stop)
      scroll?.removeEventListener('pointerdown',stop)
      move.onfinish=null
      move.cancel()
    }
  },[motion, expanded, reduced])
  return {box,expanded,limit:motion.phase==='closed'?6:undefined,closing:motion.phase==='closing',
    toggle:()=>transition(expanded?'closing':'opening'),collapse:()=>transition('closed')}
}

function bestVia(route:Route, ids:string[]) {
  const found = ids.filter(id=>route.via[id]!=null).sort((a,b)=>Number(route.via[a])-Number(route.via[b]))
  return {id:found[0] || ids[0], seconds:found.length ? route.via[found[0]] : null}
}

const views = ['全部样本','仅推荐覆盖','仅对照覆盖','共同新增','已有覆盖','其他样本']
function Lab({data,onRoute}:Props) {
  const {network:n,settings:s,result:r}=data
  const pickPlan=currentPlan(data)
  const balanced=s.strategy==='balanced'
  const waiting = useApp(state=>state.busy||state.pending)
  const [selection, setSelection] = useState({active:2,filter:0,search:''})
  const {active,filter,search} = selection
  const searchInput = useRef<HTMLInputElement>(null)
  const samples = useExpansion(), scenarios = useExpansion()
  const evidence = useRef<HTMLElement>(null)
  const reduced = useReducedMotion()
  const highlight = useRef<Animation>()
  const lastFilter=useRef({active,filter})
  useLayoutEffect(()=>{
    const prior=lastFilter.current
    lastFilter.current={active,filter}
    if(prior.active===active&&prior.filter===filter)return
    const list=samples.box.current?.querySelector('tbody')
    if(!list)return
    const dir=filter===prior.filter?active-prior.active:filter-prior.filter
    const reveal=play(list,[
      {opacity:.6,transform:'translateY('+Math.sign(dir)*4+'px)'},
      {opacity:1,transform:'none'}
    ],ms.normal)
    return ()=>reveal?.cancel()
  },[active,filter])
  function select(next:typeof selection) {
    // Counts, chart cursor and matching routes switch in the same commit.
    samples.collapse()
    setSelection(next)
  }
  function selectFilter(index:number, active=selection.active, search=selection.search) {
    select({active,filter:index,search})
    const bar = evidence.current?.querySelector('.in-filters')
    const chip = bar?.querySelector('[data-filter="'+index+'"]')
    if (chip && bar) {
      const item = chip.getBoundingClientRect(), parent = bar.getBoundingClientRect()
      if(item.right>parent.right || item.left<parent.left) {
        bar.scrollBy({left:item.left-parent.left+(item.width-parent.width)/2,behavior:reduced?'instant':'smooth'})
      }
    }
  }
  function inspect(index:number) {
    selectFilter(index,selection.active,'')
    const panel = evidence.current
    if(!panel) return
    panel.querySelectorAll<HTMLButtonElement>('.in-filters button')[index]?.focus({preventScroll:true})
    panel.scrollIntoView({block:'start',behavior:reduced?'instant':'smooth'})
    highlight.current?.cancel()
    if(!reduced) highlight.current = play(panel,[
      {boxShadow:'0 0 0 3px #0b9c7140',borderColor:'#35a989',offset:.35},
      {boxShadow:'0 0 0 7px #0b9c7100',borderColor:'#e2eae6'}
    ],ms.data*2)
  }
  useEffect(()=>()=>highlight.current?.cancel(),[reduced])
  const points = routeNames([...n.exits, ...n.offices])
  const methods = useMemo(()=>[...r.methods.slice(0,2), {...r.baseline, label:'单店排名'}, {...(balanced?r.best:r.balanced),label:balanced?'覆盖优先':'综合权衡'},
    {...pickPlan,label:balanced?'综合权衡':'覆盖优先'}],[r,balanced,pickPlan])
  const cmp = methods[active]
  const existingOnly=s.count===0
  const viaIds=existingOnly?n.stores.map(p=>p.id):pickPlan.ids
  const rows = r.routes.map(route=>{
    const base = bestVia(route, cmp.ids), pick = bestVia(route, viaIds)
    const plus = pickPlan.covered.includes(route.id)
    const prior = !route.old && !route.unknown && base.seconds!=null && base.seconds<=s.limit
    const category = route.old ? 4 : plus ? prior ? 3 : 1 : prior ? 2 : 5
    const incomplete = route.unknown || [...cmp.ids, ...pickPlan.ids].some(id=>route.via[id]==null)
    return {route, base, pick, category, incomplete}
  }).sort((a,b)=>a.category-b.category)
  const counts = views.map((_,i)=>rows.filter(row=>!i || row.category===i).length)
  const visible = rows.filter(({route, category})=>(!filter || category===filter)
    && [route.id, points[route.exit], points[route.office]].some(str=>str.toLowerCase().includes(search.trim().toLowerCase())))
  const delta = pickPlan.gain - cmp.gain
  const duplicate = r.routes.filter(route=>cmp.ids.filter(id=>route.via[id]!=null && route.via[id]!<=s.limit).length>1).length
  const switches = r.stability.filter(p => names(p.ids)!==names(r.best.ids))
  const stable = r.stability.filter(p => names(p.ids)===names(r.best.ids))
  const weighted = r.routes.some(rt=>rt.weight!==1)
  const detour = (route:Route, d:ReturnType<typeof bestVia>, index:number) => !d.id ? <span>—</span> :
    <button className="in-route" disabled={waiting || (samples.closing && index>=6)} onClick={()=>onRoute(route.id,d.id)}
      aria-label={route.id+' 经 '+d.id+' 的绕行证据'}>
      {d.id} · {d.seconds==null?'待核':duration(d.seconds)}<ArrowUpRight size={13}/>
    </button>
  return <>
    {existingOnly?<section className="in-card">
      <h2>已有门店覆盖</h2><p>{existingSummary(r)}</p>
      <p className="in-note">每条路线取经已有门店的最短已知绕行时间，含等待。额外用时不超过 {s.limit} 秒计为覆盖。</p>
    </section>:<section className="in-split">
      <article className="in-card">
        <EvidenceChart methods={methods} active={selection.active} choose={i=>selectFilter(0,i,'')}/>
        <p className="in-note">点选前四行切换对照组，绿色行是当前推荐。直线法取出口周围 300 米，步行法取出口步行 4 分钟。各方法选点后，统一按步行绕行与店内等待之和 ≤ {s.limit} 秒复核。</p>
      </article>
      <article className="in-card in-contrast" data-surface="dark" aria-busy={false}>
        <div className="in-title"><h2 key={cmp.label}>比{cmp.label}多覆盖多少？</h2><FlaskConical size={19}/></div>
        <div className="in-delta"><b><AnimatedNumber value={delta} format={signedInt}/></b> 条净变化</div>
        <div className="in-sr" role="status">相对{cmp.label}净变化 {signed(delta)} 条</div>
        <div className="in-rating">
          {['新获得','未保留','共同新增'].map((name,i)=>
            <button key={i} onClick={()=>inspect(i+1)} aria-controls="in-evidence" aria-label={name+' '+counts[i+1]+' 条'}>
              <span>{name} <ChevronRight size={13}/></span><b><AnimatedNumber value={counts[i+1]}/></b></button>)}
        </div>
        <p key={cmp.label}>从 {names(cmp.ids)} 换到 {label(pickPlan)}，新店间重复覆盖由 {duplicate} 条变为 {pickPlan.duplicate} 条，每月租金变化 {signed(pickPlan.rent-cmp.rent)} 元。{weighted?'按出口权重优化，条数单独统计。':'每条顺路样本等权。'}</p>
      </article>
    </section>}
    <section className="in-card" id="in-evidence" ref={evidence}>
      <div className="in-title"><h2>逐条核对顺路样本</h2>
        <label className="in-search"><Search size={16}/><input ref={searchInput} type="search" value={selection.search} aria-label="搜索站口或楼宇"
          placeholder="搜索起点或目的地" onChange={e=>select({...selection,search:e.target.value})}/>
          {selection.search && <small aria-hidden="true">{visible.length} 条</small>}</label>
      </div>
      <div role="status" className="in-sr">{views[filter]+'，共 '+visible.length+' 条匹配路线'}</div>
      <Segments className="in-filters" selection={selection.filter} aria-label="筛选路线">{views.map((name,i)=>existingOnly&&i>0&&i<4?null:<button key={i} onClick={()=>selectFilter(i)}
        data-filter={i} aria-pressed={selection.filter===i}>{name}<b><AnimatedNumber value={counts[i]}/></b></button>)}</Segments>
      <div className="in-sample-frame" id="in-samples" aria-busy={false}>
        <div className="in-overflow in-expand" ref={samples.box}>
          <table className="in-traces"><thead><tr><th>{profiles[n.industry].from}与{profiles[n.industry].to}</th><th>直达</th>{!existingOnly&&<th>对照绕行 · {names(cmp.ids)}</th>}
            <th>{existingOnly?'已有店绕行':'推荐绕行 · '+label(pickPlan)}</th><th>{existingOnly?'覆盖情况':'覆盖变化'}</th></tr></thead>
            <tbody>{visible.slice(0,samples.limit).map(({route,base,pick,category,incomplete},i)=><tr key={route.id}>
              <td>{points[route.exit]} <ArrowRight size={13}/> {points[route.office]}</td>
              <td>{duration(route.direct)}</td>{!existingOnly&&<td>{detour(route,base,i)}</td>}<td>{detour(route,pick,i)}</td>
              <td><span className={'in-flag in-type-'+category}>
                {category===5?(incomplete?'待核实':'未覆盖'):views[category]}
              </span></td></tr>)}
            </tbody>
          </table>
          {!visible.length && <div className="in-empty">
            {rows.length?'没有符合条件的样本':'当前条件下没有顺路样本'}
            {!!rows.length&&<button className="in-retry" onClick={()=>{
              selectFilter(0,selection.active,'')
              searchInput.current?.focus({preventScroll:true})
            }}>清除筛选</button>}
          </div>}
        </div>
      </div>
      {visible.length>6&&<button className="in-more" aria-controls="in-samples" aria-expanded={samples.expanded} onClick={samples.toggle}>
        <StateSwap stateKey={String(samples.expanded)}>{samples.expanded?'收起样本':'查看全部 '+visible.length+' 条'}</StateSwap><ChevronDown size={15}/></button>}
      <p className="in-note">只纳入直达不超过 15 分钟的起点与目的地组合。时间含排队，点击查看对应路线。{!existingOnly&&'两种方案均取各自最省时的已知门店，已有店覆盖的路线不再计入新增。'}</p>
    </section>
    {!existingOnly&&<section className="in-card">
      <div className="in-title"><h2>覆盖优先方案的敏感性</h2><span className="in-muted">{switches.length} / {r.stability.length} 种情景发生变化</span></div>
      <p className="in-note">以覆盖优先的 {label(r.best)} 为基准，每次改变一个条件重新计算。入口关闭时移除其样本，变化次数不代表开店成功概率。</p>
      <OfferButton/>
      <div className="in-events in-expand" id="in-scenarios" ref={scenarios.box}>{[...switches,...stable].slice(0,scenarios.limit).map(p=>
        <div className="in-event" key={p.label}><span>{p.label}</span><b className={names(p.ids)===label(r.best)?'in-muted':''}>{names(p.ids)}</b>
          <small>{p.gain} 条</small></div>)}</div>
      {r.stability.length>6 && <button className="in-more" aria-controls="in-scenarios" aria-expanded={scenarios.expanded} onClick={scenarios.toggle}>
        <StateSwap stateKey={String(scenarios.expanded)}>{scenarios.expanded?'收起情景':'展开全部情景'}</StateSwap><ChevronDown size={15}/></button>}
    </section>}
    <section className="in-proof"><ShieldCheck size={21}/><div><b>独立枚举复核 · 128 / 128 组一致</b>
      <p>用整数位掩码遍历合成算例的全部子集，对照最优集合、逐条新增样本及可行组合数。17 组严格优于单店顺选，105 组同分，6 组均无正新增。验证范围限于算法正确性。</p>
      <code>python -m scripts.verify_engine</code>
    </div></section>
  </>
}

// Printing the server's export text, not the viewport, keeps live geodata out of the PDF.
function printText(text:string) {
  const frame = document.createElement('iframe')
  frame.title='打印选址决策书'
  frame.style.cssText='position:fixed;width:1px;height:1px;bottom:0;right:0;border:0;'
  document.body.appendChild(frame)
  const doc = frame.contentDocument!
  doc.title='顺路开店 · 扩店决策书'
  const style = doc.createElement('style')
  style.textContent='@page{size:A4;margin:15mm}body{font:11pt/1.65 "Microsoft YaHei",sans-serif;color:#20342d}h1,h2{color:#087f63;break-after:avoid}h1{font-size:22pt;border-bottom:2px solid;padding-bottom:6mm}h2{font-size:15pt;margin:6mm 0 2mm}p{margin:2mm 0;break-inside:avoid}ul{columns:2;padding-left:16pt;font-size:10pt;column-gap:10mm}li,tr{break-inside:avoid}table{border-collapse:collapse;font-size:10pt;text-align:right;width:100%;margin:3mm 0}th,td{padding:4pt;border-bottom:1px solid #c9d9d1}th:first-child,td:first-child{text-align:left}th{color:#087f63}thead{display:table-header-group}'
  doc.head.appendChild(style)
  let table: HTMLTableElement|null=null, list: HTMLUListElement|null=null
  for (const line of text.split('\n')) {
    if (line.startsWith('|')) {
      const cells = line.slice(1,-1).split('|').map(c=>c.trim())
      if (cells.every(c=>/^:?-+:?$/.test(c))) continue
      const heading = !table
      if (!table) table=doc.body.appendChild(doc.createElement('table'))
      const row = heading ? table.createTHead().insertRow() : (table.tBodies[0] || table.createTBody()).insertRow()
      for (const cell of cells) row.appendChild(doc.createElement(heading?'th':'td')).textContent=cell
      continue
    }
    table=null
    if (line.startsWith('- ')) {
      if (!list) list=doc.body.appendChild(doc.createElement('ul'))
      list.appendChild(doc.createElement('li')).textContent=line.slice(2)
      continue
    }
    list=null
    if (!line) continue
    const el=doc.createElement(line.startsWith('## ')?'h2':line.startsWith('# ')?'h1':'p')
    el.textContent=line.replace(/^#+ /,'')
    if (el.textContent==='单店经营门槛' && text.includes('## 情境变化')) el.style.breakBefore='page'
    doc.body.appendChild(el)
  }
  const view=frame.contentWindow!
  view.onafterprint=()=>setTimeout(()=>frame.remove(),100)
  setTimeout(()=>frame.remove(),180000)
  view.focus()
  view.print()
}

const checks = [
  '目标营业时段各走一次直达和绕店路线，核实过街等待与门禁。',
  '按 15 分钟分段记录经过人数、进店人数和排队长度。',
  '核对铺位可租状态、门头可见性、物业费与转让费。',
  '用真实报价和订单区间复算，记录改变首选的条件。'
]

// Export actions must always refer to the committed report on screen.
// The offline edition can settle after cancellation, so guard the side effects too.
function useReportAction(data:Data) {
  const blocked = useApp(state=>state.pending || state.busy || state.view!=='report')
  const [status, setStatus] = useState<'idle'|'print'|'download'|'error'>('idle')
  const busy = status!=='idle' && status!=='error'
  useActivity(busy)
  const request = useRef<AbortController>()
  useLayoutEffect(()=>{
    setStatus('idle')
    return ()=>{request.current?.abort();request.current=undefined}
  },[data,blocked])
  async function start<T>(mode:'print'|'download', fetchData:(signal:AbortSignal)=>Promise<T>, apply:(response:T)=>void) {
    const current = ()=>{
      const state = useApp.getState()
      return state.data===data && !state.pending && !state.busy && state.view==='report'
    }
    if(request.current || !current()) return
    const controller = new AbortController()
    request.current=controller
    const reveal = presentation(260,controller.signal)
    setStatus(mode)
    try {
      const result = await fetchData(controller.signal)
      if(controller.signal.aborted || !current()) return
      await reveal()
      if(controller.signal.aborted || !current()) return
      apply(result)
      setStatus('idle')
    } catch (error) {
      if(!controller.signal.aborted && current()) {
        setStatus('error')
        useApp.getState().toast('未能生成报告，请稍后重试。','error')
      }
    } finally {
      if(request.current===controller) request.current=undefined
    }
  }
  return {start, status, blocked, disabled:blocked || busy}
}

function Report({data,onSite}: Props) {
  const {network:n,settings:s,result:r}=data
  const {done,mode,availability,error,toggle,switchMode}=useChecklistStorage(checks.length)
  const blocked=useApp(s=>s.pending||s.busy)
  const openReview=useApp(s=>s.openReview)
  const tour=useApp(s=>s.tour)
  const previous=useApp(s=>s.history.at(-1)?.data)
  const delta=previous&&changeTrace(previous,data)
  const best=currentPlan(data)
  const chosen = n.candidates.filter(p=>best.ids.includes(p.id))
  const compare = r.alternatives ? r.alternatives.runnerUp : best===r.best||label(best)===label(r.best)?r.second:r.best
  const premium = compare ? best.rent-compare.rent : 0
  const margin = s.price-s.variable
  return <div className="in-doc">
    <article className="in-card in-paper">
      <h2>01　{s.count===0?'已有门店覆盖':'优先考察位置'} · {s.strategy==='balanced'?'综合权衡':'覆盖优先'}</h2>
      <p className="in-lead">{best.ids.length ? chosen.map(p=>p.id+' '+p.name).join('　+　') : '暂缓开店'}</p>
      {s.count===0?<p>开店上限为 0 家。{existingSummary(r)}</p>:
        best.ids.length?<p>选中位置合计月租 {fmt(best.rent)} 元，预算剩余 {fmt(s.budget-best.rent)} 元。已有门店覆盖 {r.existing} 条，扣除重叠后新增 {best.gain} 条，合计覆盖 {r.existing+best.gain} / {r.total} 条顺路样本。</p>:
        <p>在当前预算、位置与绕行条件下，没有能够确认新增覆盖的开店组合。请优先检查路线完整性，再调整预算和候选位置。</p>}
      {delta&&<p className="in-note"><b>上一步　{delta.title}　</b>{delta.reason}{delta.text}。</p>}
      {best.ids.length>0&&<div className="in-facts">
        <div>新增样本平均额外耗时<b><AnimatedNumber value={best.detour} format={elapsed}/></b></div>
        <div>与已有店重叠<b><AnimatedNumber value={best.overlap}/> 条</b></div>
        <div>新店彼此重叠<b><AnimatedNumber value={best.duplicate}/> 条</b></div>
      </div>}
      {compare && <p>备选组合 {label(compare)} 可新增 {compare.gain} 条，月租 {fmt(compare.rent)} 元。
        {premium>0 && margin>0 && compare.ids.length===best.ids.length &&
        '首选组合平均每天合计至少要多卖 '+fmt(Math.ceil(premium/(s.days*margin)))+' 单，才能补齐每月 '+fmt(premium)+' 元的租金差额。'}</p>}
      {s.count>0 && r.uncertain>0 && <p className="in-alert">{r.uncertain} 条样本存在未核实路段。当前组合的确定新增与可能新增范围为 {best.gain} 至 {best.upper} 条。</p>}
      {s.count>0&&<><h2>选址策略对照 · {profiles[n.industry].name}</h2>
      <ComparisonTable data={data}/></>}
      <p className="in-note"><b>未覆盖路线与扩店假设　</b>{gapSummary(data)}</p>
      {chosen.map(p=>{const c=r.context.sites[p.id];return <p key={p.id}><b>{p.id} 点</b>　500 米内{Object.entries(c.counts).map(([k,v])=>k+' '+(v??'未知')).join('、')}，同业 {c.rivals??'待核'}{c.nearest!=null?'，最近约 '+c.nearest+' 米':''}。综合系数 {c.factor.toFixed(3)}。</p>})}
      <h2>02　租金与保本门槛</h2>
      <p>单店日订单假设 {s.orders} 单，客单价 {s.price} 元，变动成本 {s.variable} 元 / 单，每月营业 {s.days} 天。租金以外的固定支出每店每月 {fmt(s.fixed)} 元。</p>
      <div className="in-overflow"><table className="in-money"><thead><tr><th>点位</th><th>月租</th><th>保本单 / 日</th><th>保守结余</th><th>基准结余</th><th>乐观结余</th></tr></thead>
        <tbody>{[...r.finance].sort((a,b)=>Number(best.ids.includes(b.id))-Number(best.ids.includes(a.id))).map(f=>
          <tr key={f.id} className={best.ids.includes(f.id)?'in-winner':''}><td>
            <button disabled={blocked} onClick={()=>onSite(f.id)} aria-label={'查看候选点 '+f.id}>{f.id}<ArrowUpRight size={13}/></button>
          </td><td>{fmt(f.rent)}</td><td>{f.breakEven??'无法保本'}</td>
          {[f.conservative,f.base,f.optimistic].map((value,i)=><td key={i} className={value<0?'in-loss':''}>{fmt(value)}</td>)}</tr>)}
        </tbody></table></div>
      {!r.finance.length&&<p className="in-empty">当前没有参与比较的位置</p>}
      <p className="in-note">金额单位为元 / 月。三档结余分别按假设订单的 80%、100%、120% 计算，未计入一次性投入。保本日单量按月固定支出含租金除以营业天数和单均贡献后向上取整。</p>
      <h2>03　{s.count===0?'门店实勘':'谈租与替换条件'}</h2>
      {r.finance.filter(f=>best.ids.includes(f.id)).map(f=><p key={f.id}>
        <b>{f.id} 点</b>　{f.maxRent<0?'按当前订单假设，免租仍有亏损。':'按当前订单假设，保本月租上限 '+fmt(f.maxRent)+' 元。'}
        {f.threshold!==null?'其他条件不变时，进入覆盖优先组合的整元月租上限为 '+fmt(f.threshold)+' 元。':''}</p>)}
      <section className="audit-notes">
        <h3>关键路线与实勘记录</h3>
        {r.inspections[0]&&<p>{inspectionText(data,r.inspections[0])}</p>}
        {!!s.reviews?.length&&<p>本轮已采用 {r.routes.reduce((sum,row)=>sum+row.reviewed.length,0)} 条详细路线复核。原始测距未改动。</p>}
        {[...n.candidates,...n.stores].filter(p=>s.waitSeconds?.[p.id]!=null||s.rents[p.id]!=null||s.fieldNotes?.[p.id]||s.observedSites?.includes(p.id)).map(p=>{
          const offer=r.finance.find(f=>f.id===p.id)
          return <p key={p.id}><b>{p.id} 店 · {s.observedSites?.includes(p.id)?n.source==='demo'?'实勘演练':'现场录入':'试算'}</b>
            {'　等待 '+(s.waitSeconds?.[p.id]??0)+' 秒'}
            {n.candidates.includes(p)&&'，月租 '+fmt(s.rents[p.id]??p.rent)+' 元'}
            {n.candidates.includes(p)&&s.exclude.includes(p.id)&&'，已排除'}
            {offer?.threshold!=null&&'，覆盖优先整元月租上限 '+fmt(offer.threshold)+' 元'}
            {s.fieldNotes?.[p.id]&&<small>备注　{s.fieldNotes[p.id]}</small>}
            {!tour&&n.stores.includes(p)&&<button disabled={blocked} onClick={()=>openReview(p.id)}>编辑 {p.id} 店实勘<ArrowUpRight size={14}/></button>}</p>
        })}
        <small>等待时间计入经店额外耗时。报价、租赁状态、时段与入口条件请以现场核验为准。</small>
      </section>
      {s.count>0&&<><p><b>覆盖优先方案压力测试</b></p>
      {r.stability.filter(x=>names(x.ids)!==label(r.best)).slice(0,3).map(x=><p key={x.label}>{x.label}后，调整为 <b>{names(x.ids)}</b>，新增 {x.gain} 条。</p>)}
      {!r.stability.some(x=>names(x.ids)!==label(r.best)) && <p>已测试的单项条件变化均未改变覆盖优先组合。</p>}</>}
    </article>
    <aside>
      <section className="in-card">
        <div className="in-title"><h2>现场核验清单</h2>
          <small className={done.length===checks.length?'in-complete':''} role="status" aria-atomic="true">
            <span className="in-sr">已核验 </span>
            <StateSwap stateKey={done.length}>
              {done.length===checks.length&&<Check size={15}/>} {done.length} / {checks.length}
            </StateSwap>
          </small>
        </div>
        <div className="in-progress" aria-hidden="true" data-complete={done.length===checks.length}>
          <i style={{transform:'scaleX('+done.length/checks.length+')'}}/>
        </div>
        {checks.map((text,i)=><button key={i} className="in-todo" role="checkbox" aria-checked={done.includes(i)}
          onClick={()=>toggle(i)}>
          <span aria-hidden="true"><Check size={13} strokeWidth={3}/></span>{text}</button>)}
        <ChecklistStorageSettings mode={mode} availability={availability} error={error} onSwitch={switchMode}/>
        {!tour&&<div className="field-entries" data-surface="actions">
          {n.candidates.length>0&&<button className="in-btn in-solid" disabled={blocked} onClick={()=>openReview(chosen[0]?.id??n.candidates[0].id)}>填写实勘记录<ArrowUpRight size={15}/></button>}
          {n.stores.length>0&&<button className="in-btn" disabled={blocked} onClick={()=>openReview(n.stores[0].id)}>已有门店实勘<ArrowUpRight size={15}/></button>}
        </div>}
        <FieldLinks points={chosen}/>
      </section>
      <section className="in-card"><h2>解读边界</h2>
        {s.count===0?<p>多家已有店能覆盖同一路线时只计一次。候选点经营测算供单店比较，未计入本轮覆盖。</p>:
          <p>{r.checked} 个预算内非空组合在覆盖优先模式按加权新增样本排序，同分优先租金低、平均绕行短的方案。</p>}
        <p>起点与目的地的配对不代表真实客流。样本重叠仅提示潜在分流风险，不能直接推断顾客消费或营业收入。</p>
        {r.warnings.map((w,i)=><p className="in-alert" key={i}>{w}</p>)}
        {n.source==='live'&&<p>导出和打印包含策略选择、经营测算与核验清单，地图证据保留在当前应用中。</p>}
      </section>
    </aside>
  </div>
}

export default function Insights(props: Props) {
  const {page,data:{network,settings},onBack} = props
  const {start,status,disabled}=useReportAction(props.data)
  const waiting = useApp(state=>state.busy||state.pending)
  const lab = page==='lab'
  const save = (mode:'print'|'download')=>{
    start(mode,async signal=>{
      const {markdown}=await api<{markdown:string}>('report',{network,settings},signal)
      if(typeof markdown!=='string' || !markdown.trim()) throw Error('报告内容为空')
      const previous=useApp.getState().history.at(-1)?.data
      if(!previous)return markdown
      const delta=changeTrace(previous,props.data)
      return markdown+'\n\n## 上一步如何影响了推荐\n\n'+delta.title+'。'+delta.reason+delta.text+'，'+delta.rent+'。\n'
    },markdown=>{
      if(mode==='print') {
        printText(markdown)
        useApp.getState().toast('已生成打印版决策书','success')
      } else {
        const url=URL.createObjectURL(new Blob([markdown],{type:'text/markdown;charset=utf-8'}))
        const a=document.createElement('a')
        a.download='顺路开店-扩店决策书.md'
        a.href=url
        a.click()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
        useApp.getState().toast('已发起报告下载','success')
      }
    })
  }
  return <div className="sl-insights" key={page}>
    <div className="in-wrap">
      <header>
        <button className="in-back" onClick={onBack}><ArrowLeft size={16}/>返回工作台</button>
        <div className="in-title">
          <div className="in-tags"><h1>{lab?'验证实验室':'扩店决策书'}</h1>
            <span className="in-flag">{network.source==='demo'?'合成演示':'在线演示'}</span>
            {waiting&&<small className="in-previous">上次结果</small>}</div>
          {!lab&&<div className="in-buttons" data-surface="actions">
            <button className="in-btn" disabled={disabled} aria-busy={status==='print'} onClick={()=>save('print')}>
              <BusyLabel busy={status==='print'} label="准备打印…"><Printer size={16}/>打印 / PDF</BusyLabel>
            </button>
            <button className="in-btn in-solid" disabled={disabled} aria-busy={status==='download'} onClick={()=>save('download')}>
              <BusyLabel busy={status==='download'} label="生成报告…"><Download size={16}/>下载报告</BusyLabel>
            </button>
            <span className="in-sr" role="status">{status==='print'?'正在生成打印版':status==='download'?'正在生成下载报告':''}</span>
          </div>}
        </div>
        <p>{network.city} · {network.area}　/　最多 {settings.count} 家　/　总月租 ≤ {fmt(settings.budget)} 元　/　额外绕行 ≤ {settings.limit} 秒</p>
        {status==='error'&&!lab&&<p className="in-alert" role="alert">未能生成报告，请检查连接后重试。</p>}
      </header>
      {lab ? <Lab {...props}/> : <Report key={JSON.stringify([network.city,network.area,network.source,network.candidates,props.data.settings.strategy,currentPlan(props.data).ids])} {...props}/>}
    </div>
  </div>
}
