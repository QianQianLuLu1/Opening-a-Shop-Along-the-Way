import {lazy,Suspense,useLayoutEffect,useRef,useState} from 'react'
import {ArrowRight,ArrowUpRight,TrainFront,Building2,Coffee,FolderOpen,MapPin,Columns3,Play,Calculator,Sparkles,PenLine,UsersRound} from 'lucide-react'
const SelectionWizard=lazy(()=>import('./SelectionWizard'))
import {loadProject,openDialog,say,useDemo,useProjects} from './projectStore'
import {amount,yuan} from './project'
import {shopFinance} from './businessMath'
import {profiles} from './types'
import {useApp} from './store'
import {isReduced,ms,play,useSurfaceTransition} from './motion'
import {ChangeMark,Spinner} from './Feedback'

// An illustrative streetscape. No provider tiles or third-party location data.
function BlockMap(){
 return <div className="v7-map" aria-hidden="true">
  <svg viewBox="0 0 560 348" preserveAspectRatio="xMidYMid slice">
    <defs>
      <pattern id="shunlu-block" width="192" height="136" patternUnits="userSpaceOnUse">
       <rect width="180" height="124" x="6" y="6" fill="#e0ebe5" rx="6"/>
       <g fill="#ccdcd4" stroke="#f0f6f2" strokeWidth="1">
        <path d="M13 14h65v15H51v20H13zM13 63h20v47H13zM39 63h38v22H39zM40 91h37v18H40zM100 14h44v16h-17v23h-27zM150 14h25v38h-25zM98 67h18v43H98zM124 69h51v20h-51zM124 94h51v15h-51z"/>
       </g>
       <path stroke="#f5f8f5" fill="none" strokeWidth="5" d="M88 4v127M5 57h85M86 60h102"/>
      </pattern>
      <pattern id="shunlu-blocks" width="390" height="278" patternUnits="userSpaceOnUse">
       <rect width="390" height="278" fill="url(#shunlu-block)"/>
       <rect width="76" height="111" x="104" y="145" fill="#b4d6b5" rx="6"/>
       <path d="M104 171l76 63M114 255l66-72" stroke="#e0eee1" strokeWidth="5"/>
      </pattern>
      <pattern id="shunlu-river" width="30" height="25" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">
       <path d="M2 12h18" stroke="#e6f6f8" strokeWidth="1.5"/>
      </pattern>
      <radialGradient id="shunlu-radius"><stop stopColor="#0c9c76" stopOpacity=".23"/><stop offset="1" stopColor="#12a376" stopOpacity=".08"/></radialGradient>
      <mask id="shunlu-route"><path className="v8-walk" d="M92 264L146 240L293 178L341 157L319 104L438 51" pathLength="1" stroke="white" strokeWidth="14" strokeLinecap="round" fill="none"/></mask>
    </defs>
    <rect width="560" height="348" fill="#fafbf6"/>
    <g transform="translate(280 152) rotate(-24)"><rect x="-620" y="-465" width="1250" height="935" fill="url(#shunlu-blocks)"/></g>
    <path d="M-10 317Q86 257 230 282T572 159" stroke="#96c495" strokeWidth="26" fill="none"/>
    <path d="M-10 317Q86 257 230 282T572 159" stroke="white" strokeWidth="6" fill="none"/>
    <path d="M-10 332Q86 272 230 297T572 174V355H-10Z" fill="#a4d8df"/>
    <path d="M-10 332Q86 272 230 297T572 174V355H-10Z" fill="url(#shunlu-river)"/>
    <path d="M-40 360L151 240L298 174L490 88L600 44" fill="none" stroke="white" strokeWidth="20"/>
    <path d="M208 -35L379 355" fill="none" stroke="#c5d3c6" strokeWidth="19"/>
    <path d="M208 -35L379 355" fill="none" stroke="#fafbf3" strokeWidth="15"/>
    <circle className="v8-reach" cx="293" cy="178" r="106" fill="url(#shunlu-radius)" stroke="#3b9e7c" strokeWidth="1.5" strokeDasharray="5 5"/>
    <path d="M92 264L146 240L293 178L341 157L319 104L438 51" fill="none" stroke="white" strokeWidth="12" strokeLinejoin="round"/>
    <path d="M92 264L146 240L293 178L341 157L319 104L438 51" fill="none" stroke="#087859" strokeLinecap="round" strokeWidth="6" strokeDasharray="1 11" mask="url(#shunlu-route)"/>
    <g fill="#fff" stroke="#085744" strokeWidth="4"><circle cx="92" cy="264" r="6"/><circle cx="438" cy="51" r="6"/></g>
    <ellipse cx="293" cy="178" rx="23" ry="7" fill="#055337" opacity=".21"/>
  </svg>
  <span className="v7-stop"><TrainFront size={15}/>地铁站</span>
  <span className="v7-destination"><Building2 size={15}/>写字楼</span>
  <span className="v7-pin"><svg className="v8-drop" viewBox="0 0 54 62" aria-hidden="true">
    <path fill="#067c5b" stroke="white" strokeWidth="3.5" d="M27 59C20 53 3 40 3 26a24 24 0 1 1 48 0C51 40 34 53 27 59Z"/>
  </svg><Coffee size={23} strokeWidth={2.2}/></span>
 </div>
}
function TryRent(){
 const [rent,change]=useState(29000)
 const f=shopFinance('C',rent,{...profiles.coffee.finance,days:30})
 const orders=amount(f.breakEven)
 return <aside className="v7-try" aria-label="咖啡店保本试算">
   <h2 className="v7-try-head"><Calculator size={17}/> 咖啡店保本试算</h2>
   <div className="v7-try-math">
    <div><label htmlFor="trialRent">每月租金</label><strong>{yuan(rent)}</strong></div>
    <ArrowRight size={22}/>
    <div>每日保本<strong><ChangeMark value={orders}>{orders}</ChangeMark> <em>单</em></strong></div>
    <input id="trialRent" type="range" step={500} min={5000} max={45000} value={rent} onChange={e=>change(e.target.valueAsNumber)}
      aria-valuetext={rent+' 元，每日保本 '+orders+' 单'} aria-describedby="trial-assumptions"/>
    <p id="trial-assumptions">每单贡献 14 元，每月营业 30 天，另有 2.4 万元固定支出。</p>
   </div>
 </aside>
}
export default function Welcome({brand}:{brand?:string}){
 const [text,write]=useState('')
 const [error,setError]=useState('')
 function updateBrief(value:string){
   write(value)
   setError('')
   field.current?.setCustomValidity('')
 }
 const [screen,set]=useState<'home'|'compare'|'demo'>('home')
 const field=useRef<HTMLTextAreaElement>(null)
 const container=useRef<HTMLDivElement>(null)
 const returning=useRef(false)
 const enter=useSurfaceTransition()
 const hint='我有30万元，想在杭州开一家咖啡店，希望一年半回本。'
 // Start the one-off introduction only once the local project library is ready.
 useLayoutEffect(()=>{
   const root=document.documentElement
   if(root.classList.contains('m-enter-done'))return
   const finish=()=>root.classList.add('m-enter-done')
   if(isReduced()||typeof CSSAnimation==='undefined'){finish();return}
   const frame=requestAnimationFrame(()=>{
     const animations=container.current?.querySelector('.v8-intro')?.getAnimations?.({subtree:true})??[]
     const entrances=animations.filter(a=>a instanceof CSSAnimation&&a.animationName.startsWith('v8-'))
     void Promise.allSettled(entrances.map(a=>a.finished)).then(finish)
   })
   return ()=>{cancelAnimationFrame(frame);finish()}
 },[])
 useLayoutEffect(()=>{
   if(screen!=='home'){returning.current=true;return}
   if(!returning.current)return
   returning.current=false
   const panel=container.current?.querySelector<HTMLElement>('.v8-landing')
   panel?.focus({preventScroll:true})
   if(panel)return enter(panel,-1,ms.travel)
 },[screen,enter])
 function next(v:typeof screen){
   set(v)
   container.current?.scrollTo(0,0)
   if(screen===v)container.current?.querySelector<HTMLElement>('#main-panel')?.focus({preventScroll:true})
 }
 const {projects,active,issue}=useProjects()
 const {busy,pending,checking}=useApp()
 const locked=busy||pending||checking
 const recent=Object.values(projects).map(x=>x.value).sort((a,b)=>b.updated-a.updated)[0]
 const exit=()=>useProjects.setState({home:false})
 const options=[
  {title:'寻找商铺',note:'查公告或导入招租线索',Icon:MapPin,action:()=>openDialog('create','find')},
  {title:'对比已有铺位',note:'算保本单量和回本期',Icon:Columns3,action:()=>openDialog('create')},
  {title:'团队拓店',note:'规划多店选址和预算',Icon:UsersRound,action:()=>openDialog('library','expansion')}
 ]
 return <div className="v7-home v8-home" ref={container} data-surface="selection">
  <header className="nav"><a className="skip skip-link" href="#main-panel">跳至选址</a>
    <button className="brand" onClick={()=>next('home')} aria-label="返回选址首页"><img src={brand} width="34" height="34" alt=""/>顺路开店</button>
    <nav><button onClick={()=>openDialog('library')} disabled={locked} aria-label="项目管理"><FolderOpen size={17}/>我的项目</button>
      <button className="v7-enter" disabled={locked} onClick={exit}>{active?'继续项目':'进入工作台'}<ArrowUpRight size={16}/></button></nav>
  </header>
  {screen==='home'?<main id="main-panel" className="v8-landing" tabIndex={-1}>
   <section className="hero v8-intro" data-enter="">
   <div className="wrap v8-hero-content">
   <div className="hero-text v7-start">
    <h1>开店选址助手</h1>
    <p id="brief-help">说说城市和预算，先算月租，再挑铺位。还没想好开什么店，也可以先咨询。</p>
    <form className="v8-prompt" onSubmit={e=>{e.preventDefault();if(text.trim())next('compare');else{field.current?.setCustomValidity('请写下开店需求');field.current?.reportValidity()}}}>
     <label htmlFor="selectionBrief"><Sparkles size={17}/> 开店需求</label>
     <textarea id="selectionBrief" placeholder={'例如，'+hint} rows={2} maxLength={500} required value={text} ref={field}
       aria-invalid={!!error} aria-describedby="brief-help brief-status" onChange={e=>updateBrief(e.target.value)}
       onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit()}}}
       onInvalid={e=>{const hint='写下城市、店型或预算，也可以先填入示例。';setError(hint);e.currentTarget.setCustomValidity(hint)}}/>
     <p role="status" className="v8-brief-status" id="brief-status">{error}</p>
     <div><button type="button" className="v8-fill" onClick={()=>{
       if(text!==hint)play(field.current,[{color:'#08906e',opacity:.64},{color:'#0f342a',opacity:1}],ms.travel)
       updateBrief(hint);field.current?.focus()
     }}><PenLine size={15}/>填入示例</button>
       <button className="v8-main" disabled={locked}>开始智能选址 <ArrowRight size={17}/></button>
     </div>
    </form>
    <div className="v7-tasks" role="group" aria-label="其他选址方式">
     {options.map(({title,note,Icon,action},i)=><button key={title} aria-label={title} aria-describedby={'task-note-'+i}
       aria-haspopup="dialog" disabled={locked} onClick={action}>
        <span><Icon size={20}/></span><b>{title}<small id={'task-note-'+i}>{note}</small></b></button>)}
    </div>
    {recent&&<button className="v7-recent" disabled={locked} onClick={()=>active===recent.id?exit():loadProject(recent,false).catch(e=>say(e.message,'error'))}>最近打开 · {recent.name} <ArrowRight size={16}/></button>}
    {issue&&<p className="v5-warn">{issue}</p>}
   </div>
   <section className="v8-launch" data-visual="" aria-label="模拟选址和保本试算">
    <div className="v8-illustration"><BlockMap/></div>
    <div className="v8-demos">
     <h2 className="v7-try-head"><Play size={16}/> 杭州选址演示 · 模拟数据</h2>
     <button className="v8-trial" aria-label="体验杭州三商圈" aria-describedby="demo-areas" disabled={locked} onClick={()=>next('demo')}>
      <b id="demo-areas">对比 3 个商圈的租金和回本期</b>
      <span>体验杭州三商圈 <ArrowRight size={15}/></span>
     </button>
     <button className="v8-trial" aria-label="体验示例" aria-describedby="demo-walk" disabled={locked}
       onClick={()=>void useDemo().then(()=>useApp.getState().startTour()).catch(e=>say(e.message,'error'))}>
      <b id="demo-walk">沿步行路线看 8 处铺位</b>
      <span>体验示例 <ArrowRight size={15}/></span>
     </button>
    </div>
    <TryRent/>
   </section>
   </div>
   </section>
  </main>:<main id="main-panel" tabIndex={-1} className="v8-flow">
   <Suspense fallback={<p className="v8-pending" role="status"><Spinner/>正在整理选址条件…</p>}>
    <SelectionWizard key={screen} text={text.trim()} demo={screen==='demo'} back={()=>next('home')}/>
   </Suspense>
  </main>}
 </div>
}

export function ProjectEntry(){
 const {ready,active,projects}=useProjects()
 const p=projects[active??'']?.value
 const {busy,checking,pending,tour}=useApp()
 if(tour)return null
 return <button disabled={!ready||busy||checking||pending} aria-label="项目管理" title={p?.name??'项目管理'} className="v5-library" onClick={()=>openDialog('library')}>
   <FolderOpen size={17}/><span>{p?'我的项目':'项目'}</span>
 </button>
}
export function StartActions(){
 const {busy,pending,checking,tour,data,startTour}=useApp()
 const {ready,active}=useProjects()
 if(!ready||active||tour||data?.network.source!=='demo')return null
 return <div className="v5-start">
  <button disabled={busy||pending||checking} onClick={()=>openDialog('create')}>开始选址</button>
  <button disabled={busy||pending||checking} onClick={startTour}>体验演示</button>
  <button disabled={busy||pending||checking} onClick={()=>openDialog('library')}>打开项目</button>
 </div>
}
