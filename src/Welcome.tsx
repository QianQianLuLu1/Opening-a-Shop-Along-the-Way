import {useState} from 'react'
import {ArrowRight,ArrowUpRight,TrainFront,Building2,ChevronRight,Coffee,FolderOpen,MapPin,Columns3,Play,Route} from 'lucide-react'
import {loadProject,openDialog,say,useDemo,useProjects} from './projectStore'
import {amount,yuan} from './project'
import {shopFinance} from './businessMath'
import {profiles} from './types'
import {useApp} from './store'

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
    <circle cx="293" cy="178" r="106" fill="url(#shunlu-radius)" stroke="#3b9e7c" strokeWidth="1.5" strokeDasharray="5 5"/>
    <path d="M92 264L146 240L293 178L341 157L319 104L438 51" fill="none" stroke="white" strokeWidth="12" strokeLinejoin="round"/>
    <path d="M92 264L146 240L293 178L341 157L319 104L438 51" fill="none" stroke="#087859" strokeLinecap="round" strokeWidth="6" strokeDasharray="1 11"/>
    <g fill="#fff" stroke="#085744" strokeWidth="4"><circle cx="92" cy="264" r="6"/><circle cx="438" cy="51" r="6"/></g>
    <ellipse cx="293" cy="178" rx="23" ry="7" fill="#055337" opacity=".21"/>
  </svg>
  <span className="v7-stop"><TrainFront size={15}/>地铁站</span>
  <span className="v7-destination"><Building2 size={15}/>写字楼</span>
  <span className="v7-pin"><Coffee size={30} strokeWidth={2.2}/></span>
 </div>
}
function TryRent(){
 const [rent,change]=useState(29000)
 const f=shopFinance('C',rent,{...profiles.coffee.finance,days:30})
 return <section className="v7-try" aria-label="咖啡店保本试算">
   <BlockMap/>
   <div className="v7-try-head"><Route size={16}/> 杭州 · 咖啡店示例</div>
   <div className="v7-try-math">
    <div><label htmlFor="trialRent">每月租金</label><strong>{yuan(rent)}</strong></div>
    <ArrowRight size={22}/>
    <div>每日保本<strong>{amount(f.breakEven)} <em>单</em></strong></div>
    <input id="trialRent" type="range" step={500} min={5000} max={45000} value={rent} onChange={e=>change(e.target.valueAsNumber)} aria-valuetext={rent+' 元'}/>
    <p>按每单贡献 14 元、每月营业 30 天、其他固定支出 2.4 万元试算。</p>
   </div>
 </section>
}
export default function Welcome({brand}:{brand?:string}){
 const {projects,active,issue}=useProjects()
 const {busy,pending,checking}=useApp()
 const locked=busy||pending||checking
 const recent=Object.values(projects).map(x=>x.value).sort((a,b)=>b.updated-a.updated)[0]
 const exit=()=>useProjects.setState({home:false})
 const options=[
  {title:'寻找商铺',note:'选定城市和商圈，筛选招租线索',Icon:MapPin,action:()=>openDialog('create','find')},
  {title:'对比已有铺位',note:'输入租金、客流和成本，估算多久能回本',Icon:Columns3,action:()=>openDialog('create')},
  {title:'体验示例',note:'用杭州的 8 处模拟铺位试选咖啡店',Icon:Play,action:async()=>{await useDemo();await useApp.getState().startTour()}}
 ]
 return <div className="v7-home">
  <header><div className="brand"><img src={brand} alt=""/>顺路开店</div>
    <nav><button onClick={()=>openDialog('library')} disabled={locked} aria-label="项目管理"><FolderOpen size={17}/>我的项目</button>
      <button className="v7-enter" disabled={locked} onClick={exit}>{active?'继续项目':'进入工作台'}<ArrowUpRight size={16}/></button></nav>
  </header>
  <main id="main-panel" tabIndex={-1}>
   <section className="v7-start">
    <h1>从哪里开始选址？</h1>
    <p>看看顾客是否顺路，算清每天卖多少单能保本。</p>
    <div className="v7-tasks">
     {options.map(({title,note,Icon,action})=><button key={title} aria-label={title} disabled={locked}
       onClick={()=>void Promise.resolve(action()).catch(e=>say(e.message,'error'))}>
        <span><Icon size={23}/></span><div><b>{title}</b><small>{note}</small></div><ChevronRight size={20}/></button>)}
    </div>
    {recent&&<button className="v7-recent" disabled={locked} onClick={()=>active===recent.id?exit():loadProject(recent,false).catch(e=>say(e.message,'error'))}>最近打开 · {recent.name} <ArrowRight size={16}/></button>}
    {issue&&<p className="v5-warn">{issue}</p>}
   </section>
   <TryRent/>
  </main>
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
