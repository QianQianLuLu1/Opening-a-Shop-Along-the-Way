import React,{useLayoutEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Map,FlaskConical,FileText,CircleHelp,ChevronRight,ArrowUp,ArrowUpRight,Sparkles,RotateCcw,FolderUp,MessageCircle,SlidersHorizontal,Coffee,ArrowRight,CheckCheck,ChartNoAxesCombined,ChevronDown,GitCompareArrows,Settings2,Plus,Minus,MapPinOff} from 'lucide-react'
import {IndustrySwitch,StrategySwitch,QuickEvidence,EarlyResult} from './Decision'
import {currentPlan,profileFor,duration,label,money,existingSummary} from './types'
import {useApp,ui,standAlone} from './store'
import MapView from './Map'
import Modals from './Modals'
import {segment,useReducedMotion,useIndicator,useSurfaceTransition} from './motion'
import {AnimatedNumber as NumberTween, Notice, PlanChange, ResultLayout, useExit, useNavigationMotion} from './MotionUI'
import {FeedbackProvider,Spinner,StateSwap,TaskProgress} from './Feedback'
import {WorkspaceFailure,AnalysisView,ResultsSkeleton} from './LoadingViews'
import {DecisionTour,HistorySummary,MobilePivot,PivotCard,SessionTools} from './Pivot'
import {yuan} from './scenarios'
import './style.css'
import './motion.css'
import './scene.css'
import './explorer.css'
import './pivot.css'
import './materials.css'
// The standalone build embeds the document icon as a data URL.
const brandMark=document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href
import {financialAnswer,mapCheckUpdate,profitOutdated,previousRankingNote} from './project'
const ProjectPages=React.lazy(()=>import('./ProjectPages').then(m=>({default:m.ProjectPages})))
const ProjectDialogs=React.lazy(()=>import('./ProjectDialogs').then(x=>({default:x.ProjectDialogs})))
import {useBound,useProject,useProjects,startLibrary,openDialog,useDemo,saveProject,activeProject} from './projectStore'
import {Columns3,Wallet} from 'lucide-react'
import './projects.css'
import './field.css'
import Welcome,{ProjectEntry,StartActions} from './Welcome'
import './v7.css'
import './selection.css'
import './selectionV9.css'
import {solve} from './browserEngine'

const tabs=[['desk','选址工作台',Map],['properties','铺位对比',Columns3],['analysis','经营分析',Wallet],['lab','验证实验室',FlaskConical],['report','决策报告',FileText]] as const
function Top(){
 const {data,view,goto,show,opening,onlineError,taskSource,tour}=useApp()
 const active=useProjects(s=>s.projects[s.active??""]?.value)
 const real=!!active&&(!active.demo||!!active.selection)&&!tour
 const nav=useIndicator<HTMLElement>(view)
 return <header className="top" data-surface="bar">
  <a className="skip" href="#main-panel">跳至内容</a>
  <h1><button className="brand" title="返回选址首页" onClick={()=>tour?goto('desk'):useProjects.setState({home:true})}><img src={brandMark} alt=""/>顺路开店</button></h1>
  <nav ref={nav} aria-label="主导航">{tabs.map(([id,name,Icon])=><button key={id} data-view={id} disabled={!!opening||taskSource==='city'||!!tour&&['properties','analysis'].includes(id)} aria-current={view===id?'page':undefined} className={view===id?'current':''} onClick={()=>goto(id)}><Icon size={17}/><span>{name}</span></button>)}</nav>
  <div className="right"><ProjectEntry/>{(!real||data!.network.source==='live')&&<SessionTools/>}{!tour&&!real&&<IndustrySwitch/>}<button title={real&&data!.network.source==='demo'?'管理本机项目':standAlone?'演示模式与外观':'切换演示模式与配置高德地图'} disabled={!!tour} aria-haspopup="dialog" className={'sample '+(data!.network.source==='live'?'connected':'')+(onlineError?' has-warning':'')} onClick={()=>real&&data!.network.source==='demo'?openDialog('library'):show('city')}><i/>{real&&!active?.demo&&data!.network.source==='demo'?'实勘项目':data!.network.source==='demo'?'合成演示':'在线演示'}<ChevronDown size={13}/></button>
  <button className="help" aria-label="使用帮助" onClick={()=>real?openDialog('guide'):show('help')}><CircleHelp size={20}/></button>
  <button className="head-user" aria-label="经营参数" disabled={!!tour} onClick={()=>real?openDialog('rules'):show('cost')}><Coffee size={18}/></button></div>
 </header>
}
function Badge(){return <div className="agentbadge"><Sparkles size={17} fill="currentColor"/></div>}
const Reply=React.memo(function Reply({text}:{text:string}){
 // Keep the whole sentence accessible immediately, without streaming it a character at a time.
 const sentences=text.match(/[^。！？；\n]+[。！？；\n]*|[。！？；\n]+/g)??[text]
 const parts=sentences.length>5?[...sentences.slice(0,4),sentences.slice(4).join('')]:sentences
 return <div className="reply-text">{parts.map((part,i)=>
   <span key={i} style={{animationDelay:Math.min(i,4)*46+'ms'}}>{part}</span>
 )}</div>
})
function Chat(){
 const {data,ask,show,busy,pending,llmConfig,messages,goto,init,task,panel,view}=useApp()
 const project=useProject(data!)
 const links=useBound(project,data!)
 const outdated=profitOutdated(project,data!)
 const modelLabel=llmConfig.source==='none'?'本地分析':llmConfig.model
 const {network:n,result:r,settings:s}=data!,b=currentPlan(data!),diff=b.gain-r.baseline.gain
 const [q,setQ]=useState('')
 const composer=useRef<HTMLTextAreaElement>(null)
 const [empty,setEmpty]=useState(false)
 const thread=useRef<HTMLDivElement>(null)
 const reply=useRef<HTMLDivElement>(null)
 const followEnd=useRef(true)
 const [unread,setUnread]=useState(false)
 const badge=useExit(unread?true:undefined,130)
 const lastMessages=useRef(messages)
 const scrolling=useRef(false)
 const reduced=useReducedMotion()
 const jump=(focus=false)=>{
   const box=thread.current,answer=reply.current
   if(!box||!answer||!box.clientHeight)return
   setUnread(false)
   followEnd.current=true
   // Keep the first line of a long answer in view. A short reply can still
   // show the follow-up actions without scrolling its question off screen.
   const top=answer.getBoundingClientRect().top-box.getBoundingClientRect().top+box.scrollTop
   const target=Math.max(0,Math.min(top-56,box.scrollHeight-box.clientHeight))
   if(focus)answer.focus({preventScroll:true})
   scrolling.current=!reduced&&Math.abs(target-box.scrollTop)>1
   box.scrollTo({top:target,behavior:scrolling.current?'smooth':'instant'})
 }
 const interrupt=()=>{
   const box=thread.current
   if(!box||!scrolling.current)return
   scrolling.current=false
   box.scrollTo({top:box.scrollTop,behavior:'instant'})
   followEnd.current=box.scrollHeight-box.scrollTop-box.clientHeight<48
 }
 const blocked=busy||pending
 useLayoutEffect(()=>{
   const box=thread.current!
   const stop=()=>{scrolling.current=false}
   box.addEventListener('scrollend',stop)
   return ()=>box.removeEventListener('scrollend',stop)
 },[])
 useLayoutEffect(()=>{
   const box=thread.current!
   const changed=messages!==lastMessages.current
   if(!changed&&!(reduced&&scrolling.current))return
   if(!messages.length){
     box.scrollTop=0
     setUnread(false)
     followEnd.current=true
   }else if(!followEnd.current)setUnread(true)
   else if(!box.clientHeight)return // Deliver when this pane becomes visible again.
   else jump()
   lastMessages.current=messages
 },[messages,panel,view,reduced])
 const send=(question:string,clear=false)=>{
   const state=useApp.getState()
   if(state.busy||state.pending)return
   if(!question.trim()){setEmpty(true);composer.current?.focus();return}
   setEmpty(false)
   followEnd.current=true
   if(/盈利优先|最赚钱|盈利推荐/.test(question)&&(outdated||!r.profit.earnings||s.strategy!=='profit')){
     openDialog('preview','profit')
   }else if(/回本|投资回报|回报率|启动资金|经营风险|比较铺位|对比铺位|门前客流|人口|消费水平|商圈数据|ROI|分流|订单减少|现金流|开店成本|完整开店资金|完整资金|备款|资金缺口|开业资金|准备多少|复盘|实际经营|预测差|月报/i.test(question)&&!/改为|改成|设为|调整|降到|上调|下调|再多|切换|撤销|排除/.test(question)){
     const a=(project.demo?'合成演示':'本机项目')+' · '+financialAnswer(project,question,links)
     ui({messages:[...state.messages,{q:question.trim(),a}]})
   }else void ask(question)
   if(clear)setQ('')
 }
 const follow=s.count===0?['哪里有覆盖缺口？','把绕行上限改为 2 分钟','最多开 1 家']:
   ['先复核哪一条？','两套方案怎么选？',b.ids.length>1?'比较 '+b.ids.slice(0,2).join(' 和 ')+' 的竞品':'周边有什么配套？','哪里有覆盖缺口？','把绕行上限改为 2 分钟']
 return <aside className="chat side" data-surface="conversation">
  <div className="side-title"><Badge/><h2><label htmlFor="site-question">选址助手</label></h2><button title="恢复杭州示例" aria-label="恢复杭州示例" disabled={task==='restore'} aria-busy={task==='restore'} onClick={project.demo?init:()=>void useDemo()}>
    {task==='restore'?<Spinner/>:<RotateCcw size={16}/>}
  </button></div>
  <StartActions/>
  <div className="messages" ref={thread} onWheel={interrupt} onPointerDown={interrupt} onKeyDown={interrupt} onScroll={e=>{
    const box=e.currentTarget
    if(scrolling.current||!box.clientHeight)return
    followEnd.current=box.scrollHeight-box.scrollTop-box.clientHeight<48
    if(followEnd.current)setUnread(false)
  }}>
    <div className="answer opening-answer">
      <div className="brief-line">{n.area} · {profileFor(n).name} · 最多 {s.count} 家</div>
      {s.count===0?<p><strong>暂不新增门店。</strong>{existingSummary(r)}</p>:
        outdated?<p>{previousRankingNote} <button className="v5-text" onClick={()=>openDialog('preview','profit')}>重新核对</button></p>:
        s.strategy==='profit'?<p>{b.earnings?<><strong>盈利优先 · {label(b)}</strong>，分流后预计每月结余 <strong>¥{yuan(b.earnings.monthly)}</strong>，新增覆盖 {b.gain} 条路线。</>:r.profitReason}</p>:
        b.ids.length>0?<p>建议先看 <strong className="combo-change" key={label(b)}>{label(b)}</strong>。扣除旧店覆盖后，能新增 <strong><NumberTween value={b.gain}/> 条</strong>路线{diff>0?'，比按单店排名多 '+diff+' 条':''}。</p>:
        <p>{r.uncertain?'证据还不足以确认新增覆盖，优先核查缺失路段。':'预算和当前条件下建议暂缓开店。可核查租金和可用点位。'}</p>}
      <button className="done" onClick={()=>show('trace')}><CheckCheck size={16}/> {s.count===0?'查看覆盖依据':<>已比较 <NumberTween value={r.checked}/> 组方案</>} <ChevronRight size={14}/></button>
    </div>
    <PivotCard/>
    {s.count>0&&<details className="quick-compare"><summary>比较单店排名与组合选址<ChevronDown size={14}/></summary>
      <QuickEvidence data={data!}/><button className="link" onClick={()=>goto('lab')}>查看计算依据 <ArrowRight size={14}/></button>
    </details>}
    <div aria-live="polite" aria-relevant="additions text">
    {messages.map(({q,a,error},i)=><React.Fragment key={i}>
      <div className="user-bubble chat-in">{q}</div>
      <div tabIndex={-1} ref={i===messages.length-1?reply:null} className={'answer chat-in'+(error?' reply-error':'')}><div className="assistant-name"><Sparkles size={16}/>顺路助手</div>
       {error?<div className="reply-text">{a}<button className="retry" disabled={blocked} onClick={()=>send(q)}>重新发送</button></div>:
         a?<Reply text={a}/>:<div className="thinking" role="status">
           <div><i/><i/><i/>正在分析选址条件…</div>
           <div aria-hidden="true" className="skeleton-lines"><i/><i/></div>
         </div>}
      </div></React.Fragment>)}
    </div>
    <div className="prompts"><span>继续追问</span>{follow.map(x=><button key={x} disabled={blocked} onClick={()=>send(x)}>{x}<ArrowUpRight size={14}/></button>)}</div>
  </div>
  <div className="composer">
   {badge.item&&<button className={'unread-note'+(badge.closing?' leaving':'')} data-surface="notice"
    disabled={badge.closing} aria-hidden={badge.closing} onClick={event=>jump(event.detail===0)}>查看新消息<ChevronDown size={14}/></button>}
   <div className="input-wrap" data-surface="input">
   <textarea id="site-question" rows={2} ref={composer} aria-label="询问选址助手" aria-invalid={empty} aria-describedby={empty?'question-error':undefined} placeholder="输入问题或调整选址条件…" maxLength={600} value={q} onChange={e=>{setQ(e.target.value);setEmpty(false)}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send(q,true)}}}/>
   <div><button title="导入门店 CSV" onClick={()=>show('import')}><FolderUp size={16}/> 导入门店</button><button aria-label="发送" className="send" disabled={blocked} aria-busy={task==='chat'} onClick={()=>send(q,true)}>
     <StateSwap stateKey={task==='chat'?'sending':'ready'}>{task==='chat'?<Spinner size={17}/>:<ArrowUp size={19}/>}</StateSwap>
   </button></div>
   </div>{empty?<small id="question-error" role="alert">请输入选址问题或选择一条追问</small>:<small className="model-caption">
    {standAlone?modelLabel:<button className="model-shortcut" title={'设置选址助手 · '+modelLabel} aria-haspopup="dialog"
       disabled={blocked} onClick={()=>show('city','assistant')}><span>{modelLabel}</span><ChevronDown size={12}/></button>}
    <span>· 路线样本不代表真实客流</span>
  </small>}</div>
 </aside>
}
function Results(){
 const {data,show,goto,pending,busy,taskSource,preview}=useApp()
 const [list,choose]=useState(false)
 const city=taskSource==='city'
 const stage=city?(preview?'preview':'loading'):'ready'
 const scroll=useRef<HTMLDivElement>(null)
 const previous=useRef(stage)
 const arrive=useSurfaceTransition()
 useLayoutEffect(()=>{
   if(previous.current===stage)return
   previous.current=stage
   const content=scroll.current?.querySelector('.early-result,.result-body,.results-skeleton')
   if(content)return arrive(content,0)
 },[stage,arrive])
 return <aside className="side results" aria-busy={pending||busy}>
  <div className="side-title"><h2>决策方案</h2>
   {(pending||busy)&&<span className="result-working" aria-hidden="true"><Spinner size={13}/>更新中</span>}
   <button title="对比开店组合" onClick={()=>{ui({visible:undefined});show('comparison')}}><GitCompareArrows size={16}/>方案对比</button></div>
  <div className="right-scroll" ref={scroll} aria-busy={city}>
   <div data-surface="segment" className={'choice-tabs'+(list?' choose-all':'')}><button aria-pressed={!list} className={!list?'chosen':''} onClick={()=>choose(false)}>{data!.settings.count===0?'已有覆盖':'推荐组合'}</button><button aria-pressed={list} className={list?'chosen':''} onClick={()=>choose(true)}>候选点位 <span>{data!.network.candidates.length}</span></button></div>
   {city&&preview?<EarlyResult data={preview}/>:city?<ResultsSkeleton list={list}/>:<ResultBody list={list}/>}
  </div>
  <div className="right-actions" data-surface="bar"><button className="primary" onClick={()=>goto('report')}><FileText size={17}/> 查看决策报告 <ArrowRight size={16}/></button></div>
 </aside>
}
function ResultBody({list}:{list:boolean}){
 const {data,show,hovered,pending,busy,tour}=useApp()
 const {network:n,settings:s,result:r}=data!,b=currentPlan(data!)
 const existingOnly=!list&&s.count===0
 const ids=list?n.candidates.map(p=>p.id):existingOnly?n.stores.map(p=>p.id):b.ids
 const share=(num:number)=>num/Math.max(1,r.total)
 return <ResultLayout data={data!} list={list}>
   {!list&&<>
     <HistorySummary/>
     <div className="result-overview" data-block="summary">
     {existingOnly?<div className="section-head"><b>仅评估已有覆盖</b><button disabled={pending||busy} onClick={()=>show('options')}>调整条件 <ArrowRight size={14}/></button></div>:<StrategySwitch/>}
    <div className="stats"><div><span>新增覆盖</span><b>+<NumberTween value={b.gain}/></b>条</div>
      <div className={b.rent%1000===0?'':'exact-rent'}><span>{existingOnly?'新增月租':'月租合计'}</span>
        {b.rent>0&&b.rent%1000===0?<><b><NumberTween value={b.rent} format={v=>String(+(v/10000).toFixed(1))}/></b>万元</>:
          <><b><NumberTween value={b.rent} format={yuan}/></b>元</>}
      </div>
    </div>
    <div className="coverage"><div>顺路样本覆盖率<b><NumberTween value={Math.round((r.existing+b.gain)/Math.max(r.total,1)*100)}/>%</b></div>
    <div className="bar" aria-hidden="true" data-split={!!(r.existing&&b.gain)}>
      <i style={segment(share(r.existing))}/><i style={segment(share(b.gain),share(r.existing))}/>
    </div>
    <div className="bar-labels"><span>已有 <NumberTween value={r.existing}/></span><span>新增 <NumberTween value={b.gain}/></span><span>{r.uncertain?'未确认':'未覆盖'} <NumberTween value={r.total-r.existing-b.gain}/></span></div></div>
    {existingOnly?r.gap.unknown>0&&<p className="warn">{r.gap.unknown} 条路线的已有店覆盖待核实。</p>:
      !!r.uncertain&&<p className="warn">有 {r.uncertain} 条路线信息不全，新增覆盖上界为 {b.upper} 条。</p>}
    <div className="section-head"><b>{existingOnly?'已有门店':'推荐点位'}</b><small>共 {ids.length} 家</small></div>
    {existingOnly&&ids.length>1&&<small>多家门店覆盖同一路线时，合计只计一次。</small>}</div></>}
    <div className="site-list" data-surface="list">{!ids.length&&<div className="warn empty-sites" role="status"><MapPinOff size={20} aria-hidden="true"/>{existingOnly?
      <div>尚未录入门店。<button className="link" disabled={pending||busy} onClick={()=>show('import')}>导入门店 <ArrowRight size={14}/></button></div>:
      <div>当前条件下，暂无适合的点位。可调整预算或绕行上限。<button className="link" disabled={pending||busy} onClick={()=>show('options')}>调整条件 <ArrowRight size={14}/></button></div>}</div>}
    {ids.map(id=>{
     if(existingOnly){
       const store=n.stores.find(p=>p.id===id)!
       const served=r.routes.filter(row=>row.via[id]!=null&&row.via[id]!<=s.limit).length
       return <button key={id} data-site-id={id} className="site-card existing-site" onClick={()=>show('point',id)}>
         <div><i>{id}</i><b>{store.name}</b><ChevronRight size={16}/></div>
         <div className="site-data"><span>等待 <b>{s.waitSeconds?.[id]??0} 秒</b></span><span>单店覆盖 <b>{served} 条</b></span></div>
       </button>
     }
     const point=n.candidates.find(p=>p.id===id)!,f=r.finance.find(f=>f.id===id),single=r.singles.find(x=>x.ids[0]===id)
     const ctx=r.context.sites[id]
     const count=r.routes.filter(x=>!x.old&&!x.unknown&&x.via[id]!=null&&x.via[id]!<=s.limit).length
     const unfocus=()=>{if(useApp.getState().hovered===id)ui({hovered:undefined})}
     return <button key={id} data-site-id={id} className={'site-card '+(b.ids.includes(id)?'selected':'')+(hovered===id?' linked-site':'')}
       onPointerEnter={e=>{if(e.pointerType==='mouse')ui({hovered:id})}} onPointerLeave={unfocus}
       onFocus={()=>ui({hovered:id})} onBlur={unfocus} onClick={()=>{unfocus();show('site',id)}}>
      <div><i>{id}</i><b>{point.name}</b><ChevronRight size={16}/></div>
      <div className="site-data"><span>月租 <b><NumberTween value={f?.rent??s.rents[id]??point.rent} format={v=>yuan(v)+' 元'}/></b></span><span>{s.exclude.includes(id)?'已排除':<>单店新增 <b><NumberTween value={single?.gain??count}/> 条</b></>}</span></div>
      {(s.waitSeconds?.[id]!=null||s.observedSites?.includes(id))&&<div className="site-observation"><span>{s.observedSites?.includes(id)?n.source==='demo'?'实勘演练':'现场录入':'试算条件'}</span><b>等待 {s.waitSeconds?.[id]??0} 秒</b></div>}
      <div className="site-eval"><span>500 米同业 {ctx.rivals??"待核"}{ctx.rivals!=null?" 家":""}</span><span>配套 {ctx.amenities==null?"待核":Math.round(ctx.amenities*100)+"%"}</span></div>
      {!list&&<div className="little-rule"><span>每日保本</span><b>{f?.breakEven!=null?<><NumberTween value={f.breakEven}/> 单</>:'无法保本'}</b></div>}
     </button>
    })}</div>
    <div className="result-tail" data-block="tail">
    {!list&&!existingOnly&&<><div className="section-head"><b>经营测算</b><button disabled={!!tour} onClick={()=>show('cost')}><SlidersHorizontal size={14}/>调整</button></div>
     <div className="finance-mini"><div>月租预算余额 <b>¥ <NumberTween value={s.budget-b.rent} format={yuan}/></b></div><div>单均贡献 <b>¥ <NumberTween value={s.price-s.variable} format={v=>String(+v.toFixed(2))}/></b></div><div>新店重复覆盖 <b><NumberTween value={b.duplicate}/> 条</b></div></div></>}
    <button onClick={()=>show('trace')} className="footnote">{n.source==='demo'?'合成样本与假设租金，点击查看口径':'样本覆盖不代表真实客流，查看口径'}<ChevronRight size={12}/></button>
    </div>
 </ResultLayout>
}
function Controls(){
 const {data,draft,change,defaults,show,busy:working,pending,taskSource,tour}=useApp()
 const busy=working||!!tour
 const s=draft??data!.settings
 return <div className="controls" data-surface="bar" data-pending={pending||undefined} aria-busy={pending}>
  <div className="ctrl-title"><Settings2 size={17}/><b>条件模拟</b><button disabled={busy||pending} onClick={()=>show('options')}>更多条件 <ChevronRight size={13}/></button><PlanChange data={data!}/><button className="reset" aria-busy={taskSource==='reset'} disabled={busy||taskSource==='reset'} onClick={()=>change(defaults!,'已恢复默认条件')}><RotateCcw className={taskSource==='reset'?'turn':''} size={13}/>重置</button></div>
  <div className="sliders">
   <div className="count"><div>开店数量</div><div className="stepper"><button aria-label="减少门店" disabled={busy||s.count<=0} onClick={()=>change({count:s.count-1})}><Minus size={14}/></button><b key={s.count}>{s.count} 家</b><button aria-label="增加门店" disabled={busy||s.count>=4} onClick={()=>change({count:s.count+1})}><Plus size={14}/></button></div></div>
   {([['budget','月租预算',0,Math.max(120000,s.budget),1000,money(s.budget)],['limit','绕行上限',0,Math.max(600,s.limit),30,duration(s.limit)]] as const).map(([key,title,min,max,step,txt])=>
    <label key={key}><div>{title}<b>{txt}</b></div><input type="range" aria-label={title} aria-valuetext={txt} min={min} max={max} step={step} value={s[key]} disabled={busy} style={{'--filled':(s[key]-min)/(max-min)*100+'%'} as React.CSSProperties} onChange={e=>change({[key]:+e.target.value})}/></label>)}
  </div>
 </div>
}
function WorkspacePanels(){
 const mapEpoch=useApp(state=>state.mapEpoch)
 const tour=useApp(state=>state.tour)
 return <>{tour?<DecisionTour/>:<Chat/>}<div className="middle"><MapView key={mapEpoch}/><MobilePivot/><Controls/></div><Results/></>
}
function LoadedApp({entry}:{entry:NonNullable<ReturnType<typeof useApp.getState>['data']>}){
 const p=useProject(entry)
 const links=useBound(p,entry)
 const opening=useApp(s=>s.opening)
 const projectDialog=useProjects(s=>s.dialog)
 const projectId=useProjects(s=>s.active)
 const home=useProjects(s=>s.home)
 const ready=useProjects(s=>s.ready)
 useLayoutEffect(()=>{if(home&&opening)useProjects.setState({home:false})},[home,opening])
 const locked=useApp(s=>s.busy||s.pending||s.checking||!!s.tour)
 // A map change, restore or manual toggle cannot bring a rejected location back.
 useLayoutEffect(()=>{
   if(locked||activeProject()!==p||useApp.getState().data!==entry)return
   const update=mapCheckUpdate(p,entry.settings,links)
   if(!update)return
   const {exclude,routeBase}=update
   if(JSON.stringify(exclude)!==JSON.stringify(entry.settings.exclude)){
     const settings={...entry.settings,exclude}
     ui({data:{...entry,settings,result:solve(entry.network,settings)},draft:undefined,probe:undefined,history:[],focus:undefined,topic:'overview'})
   }
   const updated=activeProject()
   if(updated?.id===p.id)saveProject({...updated,routeBase})
 },[entry,locked,p,links])
 const detached=(!p.demo||!!p.selection)&&!Object.keys(links).length&&!opening

 const {view,panel,data,init,failure,traceRoute,goto,show,tipKind,tour}=useApp()
 function selectPanel(next:typeof panel){
   if(next!==panel)ui({panel:next,...(tipKind==='success'?{tip:''}:{})})
 }
 const welcome=home&&!tour
 const visited=useRef(false)
 const openedDialog=useRef(false)
 useLayoutEffect(()=>{if(projectDialog)openedDialog.current=true},[projectDialog])
 useLayoutEffect(()=>{if(ready&&!welcome)visited.current=true},[ready,welcome])
 useNavigationMotion(!ready?'':welcome?'home':view,panel,welcome?undefined:projectId)
 if(!data)return failure?<WorkspaceFailure message={failure} retry={init}/>:null
 if(!ready)return <div className="v5-wait" role="status">正在打开本机项目…</div>
 const desk=!welcome&&view==='desk'&&!detached
 return <>
 {welcome?<Welcome brand={brandMark}/>:<Top/>}
 {/* Retain the map projection, scroll positions and unfinished question across
     visits. The live SDK also needs the same iframe to preserve authorization. */}
 {(!welcome||visited.current)&&<main hidden={!desk} id={desk?'main-panel':undefined} tabIndex={-1} className={'workspace tab-'+panel+(tour?' in-tour':'')}>
  <WorkspacePanels/>
  <div className="mobile-nav" data-surface="bar" role="group" aria-label="工作台面板">{([['chat',MessageCircle,'助手'],['map',Map,'地图'],['result',ChartNoAxesCombined,'方案']] as const).map(([p,I,l])=><button key={p} aria-pressed={p===panel} data-nav={p} className={p===panel?'selected':''} onClick={()=>selectPanel(p)}><I size={18}/>{l}</button>)}</div>
 </main>}
 {!welcome&&(view==='properties'||view==='analysis'||detached?<React.Suspense fallback={<div className="v5-wait" role="status">载入项目…</div>}><ProjectPages data={entry} p={p} key={p.id+'-'+view}/></React.Suspense>:view!=='desk'&&<main id="main-panel"  tabIndex={-1} className="insight-body"><AnalysisView key={view} page={view} data={data} onBack={()=>goto('desk')} onSite={id=>{goto('desk');show('site',id)}} onRoute={traceRoute}/></main>)}
 <Modals welcome={welcome}/>
 {(projectDialog||openedDialog.current)&&<React.Suspense fallback={<div className="v5-wait" role="status">载入项目…</div>}><ProjectDialogs data={entry}/></React.Suspense>}
 <Notice/>
 <TaskProgress/>
 </>
}
function App(){
  const {data,init,failure}=useApp()
  useLayoutEffect(()=>{if(data)void startLibrary()},[!!data])
  if(!data)return failure?<WorkspaceFailure message={failure} retry={init}/>:null
  return <LoadedApp entry={data}/>
}
if(!standAlone)void import('./sync').then(m=>m.startSync()).catch(()=>{})
const root=createRoot(document.getElementById('root')!)
if(!standAlone&&'serviceWorker' in navigator&&location.protocol!=='file:'&&document.querySelector('script[src^="/assets/"]')){
  void navigator.serviceWorker.register('/field-sw.js',{updateViaCache:'none'}).catch(()=>{})
}
if(!standAlone&&!navigator.onLine&&!location.search&&location.protocol!=='file:'){
  history.replaceState(null,'',location.pathname+'?field=1')
}
if(!standAlone&&new URLSearchParams(location.search).get('field')==='1'){
  void import('./FieldApp').then(({FieldApp})=>root.render(<FeedbackProvider><FieldApp/></FeedbackProvider>)).catch(()=>{
    root.render(<div className="v5-warn">采集资源尚未下载完毕。请联网刷新后再试。</div>)
  })
}else{
  void useApp.getState().init()
  root.render(<FeedbackProvider><App/></FeedbackProvider>)
}

