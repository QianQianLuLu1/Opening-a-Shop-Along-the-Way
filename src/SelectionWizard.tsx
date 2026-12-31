import {lazy,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState,type ChangeEvent} from 'react'
import {ArrowLeft,ArrowRight,Check,Database,MapPinned,Settings2,Sparkles,X} from 'lucide-react'
import {availabilityLabels,newProject,readPreferences,required,targets,operatingFields,validateOps,yuan,type Project,type Listing,type Priority} from './project'
import {startStudy,useProjects} from './projectStore'
import {api,standAlone,useApp} from './store'
import {profiles,type Industry} from './types'
import {parseBrief,type Brief,type IntentResponse} from './selectionIntent'
import {createStudy,discoverAreas,localAreas,referenceNames,sameCity,type Criteria,type Option,type SearchAreas} from './selectionAreas'
import {demoStudy,exampleCriteria} from './selectionDemo'
import {AreaGrid} from './AreaGrid'
import {rentAdvice,shopFinance,type Operations} from './businessMath'
import {cityList,regionInfo} from './placeNames'
import {addCandidate,templates,kindNames} from './sourceData'
import {queryFeeds,type Feed} from './selectionFeeds'
import VisitPlan from './VisitPlan'
import {ChangeMark,PanelMotion,Reveal,Spinner,StateSwap,useActivity} from './Feedback'
import {SurfaceDialog} from './MotionUI'
import './advancedCriteria.css'

const LeadEditor=lazy(()=>import('./Listings').then(m=>({default:m.LeadEditor})))
const IndustryAdvisor=lazy(()=>import('./IndustryAdvisor'))

const SourceManager=lazy(()=>import('./SourceManager'))
type Target={host:string,model:string,revision:string,enabled:boolean}
type Result={criteria:Criteria,items:Project[],options?:Option[],warning?:string,receipts?:string[],evidence?:Project[]}
const initial=(v:Brief)=>({city:v.city??'',industry:v.industry??'',count:String(v.count??1),cash:String(v.cash??''),
  budget:String(v.budget??''),months:String(v.months??''),names:v.areas?.join('、')??'',district:v.district??'',
  minArea:String(v.minArea??''),maxArea:String(v.maxArea??''),investment:String(v.investment??'')})
const extraKeys=['district','names','minArea','maxArea','investment'] as const
type ExtraKey=typeof extraKeys[number]
function extraSummary({district,names,minArea,maxArea,investment}:ReturnType<typeof initial>){
 const size=minArea&&maxArea?(minArea===maxArea?minArea:minArea+'–'+maxArea):minArea?'至少 '+minArea:maxArea?'至多 '+maxArea:''
 return [district.trim(),names.trim(),size&&size+' ㎡',investment&&'单店投入 '+yuan(Number(investment))].filter(Boolean).join(' · ')
}

function Sources({p,notice,lead,accept,cancel}:{p?:Project,notice:boolean,lead?:Listing,accept:(p:Project)=>void,cancel:()=>void}){
 return <SurfaceDialog active={!!p} onDismiss={cancel} labelledBy="v8-import" scene="source" className="v5-dialog">
  {p&&<>
   <div className="v5-cap"><h2 id="v8-import">{lead?'核对暂存线索':notice?'添加公告线索':'导入商圈或招租资料'}</h2>
     <button type="button" aria-label="关闭窗口" onClick={cancel}><X size={19}/></button></div>
   <div className="v5-dialog-body"><Suspense fallback={<p className="v8-pending" role="status"><Spinner/>正在打开导入工具…</p>}>
     {notice?<LeadEditor p={p} lead={lead} paste stage={{accept,cancel}}/>:<SourceManager p={p} initial="listings" stage={{accept,cancel}}/>}
   </Suspense></div>
  </>}
 </SurfaceDialog>
}

export default function SelectionWizard({text,demo,back}:{text:string,demo:boolean,back:()=>void}){
 const projects=useProjects(s=>s.projects)
 const config=useApp(s=>s.config)
 const [brief,read]=useState(()=>parseBrief(text))
 const [form,set]=useState(()=>initial(brief))
 const [expanded,expand]=useState(()=>extraKeys.some(k=>form[k]!==''))
 const [issue,flag]=useState<{field:ExtraKey,message:string}>()
 const extras=useRef<HTMLDetailsElement>(null)
 const [online,connect]=useState(false),[strict,filter]=useState(false)
 const [priority,prefer]=useState<Priority>('profit')
 const [notice,paste]=useState(false)
 const [editing,edit]=useState<Listing>()
 const [limit,more]=useState(10)
 const [overrides,setOverrides]=useState<Partial<Record<keyof Operations,string>>>({})
 const [feeds,selectFeeds]=useState<Feed[]>([])
 const sources=standAlone?[]:templates().filter(t=>t.url&&(t.kind==='listings'||t.kind==='markets'))
 const [target,verify]=useState<Target>()
 const [busy,wait]=useState(''),[saving,save]=useState<{area:string,lead?:Listing}>(),[error,fail]=useState('')
 useActivity(!!busy||!!saving)
 const [note,info]=useState(''),[draft,stage]=useState<Project>(),[source,show]=useState<Project>()
 const [result,display]=useState<Result|undefined>(()=>demo?{criteria:exampleCriteria,items:demoStudy()}:undefined)
 const ctrl=useRef<AbortController>()
 const edited=useRef(new Set<string>())
 const heading=useRef<HTMLHeadingElement>(null)
 const ready=Boolean(config?.live)&&!standAlone
 const available=useMemo(()=>Object.values(projects).map(x=>x.value).filter(x=>!x.demo&&sameCity(x.city,form.city)),[projects,form.city])
 const localEvidence=useMemo(()=>draft&&sameCity(draft.city,form.city)?[draft,...available]:available,[draft,form.city,available])
 const local=referenceNames(form.city)
 const {districts}=regionInfo(form.city)
 const defaults=Object.hasOwn(profiles,form.industry)?profiles[form.industry as Industry]:undefined
 const parameters={...defaults?.finance,days:30,...overrides}
 let ops:Operations|undefined
 if(defaults)try{ops=validateOps(parameters)}catch{/* Show the exact validation message on submit. */}
 const count=Number(form.count),months=Number(form.months),investment=Number(form.investment)
 const advice=ops&&Number.isInteger(count)&&count>0&&count<=4&&
   (!form.months||Number.isInteger(months)&&months>=1&&months<=1200)&&investment>=0&&investment<=2e10?
   rentAdvice(ops,count,months||undefined,form.investment===''?undefined:investment):undefined
 const automatic=brief.budget==null&&!edited.current.has('budget')
 const budgetLabel=automatic?String(advice?.budget??''):form.budget
 const estimate=ops&&advice&&budgetLabel!==''&&Number(budgetLabel)>=0&&Number(budgetLabel)<=1e9?
   shopFinance('preview',Math.ceil(Number(budgetLabel)*100/count)/100,ops):undefined
 function useAdvice(){
   read({...brief,budget:undefined})
   edited.current.delete('budget')
   set(prev=>({...prev,budget:''}))
 }
 function change(k:keyof typeof form,value:string){
   if(k==='industry'&&value!==form.industry)setOverrides({})
   if(k==='city'&&!sameCity(value,form.city)){
     edited.current.add('district');edited.current.add('names')
     set(prev=>({...prev,district:'',names:''}))
   }
   edited.current.add(k);set(prev=>({...prev,[k]:value}));fail('');flag(undefined)
 }
 function extraInput(name:ExtraKey){
   const invalid=issue?.field===name
   return {name,value:form[name],onChange:(e:ChangeEvent<HTMLInputElement>)=>change(name,e.target.value),
     'aria-invalid':invalid||undefined,'aria-describedby':invalid?'extra-issue':undefined}
 }
 function showIssue(field:ExtraKey,message:string){
   expand(true)
   flag({field,message})
 }
 useLayoutEffect(()=>{
   if(!issue||busy)return
   const input=extras.current?.querySelector<HTMLInputElement>('input[name="'+issue.field+'"]')
   input?.focus({preventScroll:true})
   input?.scrollIntoView({block:'center'})
 },[issue,busy])
 function update(next:IntentResponse){
   read(next.intent)
   const fields=initial(next.intent)
   // Only newly recognized details should reopen a section the user closed.
   if(extraKeys.some(k=>fields[k]!==''&&fields[k]!==form[k]&&!edited.current.has(k)))expand(true)
   set(prev=>({...fields,...Object.fromEntries(Object.entries(prev).filter(([k])=>edited.current.has(k)))}))
   info(next.warning||(next.source==='model'?'已用模型补充识别，手动修改的条件已保留。':''))
 }
 useEffect(()=>{
   if(standAlone||demo)return
   // Render local extraction immediately. A slow server must never undo an edit.
   const request=new AbortController()
   ctrl.current=request
   void api<IntentResponse>('selection/intent',{text},AbortSignal.any([request.signal,AbortSignal.timeout(5000)]))
     .then(r=>{if(!request.signal.aborted)update(r)})
     .catch(()=>{if(!request.signal.aborted)info('服务暂不可用，已使用本机规则。')})
   return ()=>ctrl.current?.abort()
 },[text,demo])
 useLayoutEffect(()=>{
   heading.current?.closest('.v7-home')?.scrollTo(0,0)
   heading.current?.focus({preventScroll:true})
 },[result])
 function begin(message:string,ms=25000){
   ctrl.current?.abort();ctrl.current=new AbortController()
   wait(message);fail('');flag(undefined);verify(undefined)
   return {request:ctrl.current,signal:AbortSignal.any([ctrl.current.signal,AbortSignal.timeout(ms)])}
 }
 function cancel(){
   ctrl.current?.abort()
   wait('')
 }
 async function model(send?:Target){
   const {request,signal}=begin(send?'正在补充识别…':'正在核对模型配置…')
   try{
     if(!send){
       const dst=await api<Target>('llm/plan-target',undefined,signal)
       if(!dst.enabled||!dst.revision||!dst.host)throw Error('尚未配置模型。可在设置中配置选址助手，或继续使用本机规则。')
       verify(dst)
     }else{
       const r=await fetch('/api/selection/intent',{method:'POST',signal,body:JSON.stringify({text,useModel:true}),headers:{
         'Content-Type':'application/json','X-Selection-Consent':'once','X-LLM-Revision':send.revision}})
       if(r.status===409)throw Error('模型配置已变化，请重新核对。')
       if(!r.ok)throw Error('模型未返回有效结果，已保留原有条件。')
       const next:IntentResponse=await r.json()
       if(!signal.aborted)update(next)
     }
   }catch(e){if(!request.signal.aborted)fail(signal.aborted?'识别超时，已保留原有条件。':(e as Error).message)}
   finally{if(!request.signal.aborted)wait('')}
 }
 function cityName(){
   const city=required(form.city,'城市',80)
   if(/[,，、;；/]/.test(city))throw Error('每次请填写一个城市')
   if(draft&&!sameCity(draft.city,city))throw Error('已导入'+draft.city+'的资料。请先移除临时资料再切换城市。')
   return city
 }
 function importData(isNotice=false,lead?:Listing){
   try{
     const city=cityName()
     paste(isNotice);edit(lead)
     if(!isNotice)selectFeeds([])
     const draftArea=isNotice?(form.names.split(/[,，、;；]/)[0]?.trim()||form.district):''
     fail('');show({...draft??newProject('本次比较',city,'',form.industry as Industry||'coffee'),area:draftArea})
   }catch(e){fail((e as Error).message)}
 }
 async function compare(){
   if(busy||saving)return
   const {request,signal}=begin('正在整理本机资料…',60000)
   try{
     const city=cityName()
     if(!Object.hasOwn(profiles,form.industry))throw Error('请选择经营业态')
     const {budget,count,goals}=targets({...form,budget:budgetLabel,limit:180,strictPayback:strict})
     if(count<1)throw Error('开店数量应在 1 到 4 家之间')
     let preferences
     try{preferences=readPreferences(form)}catch(e){
       // A reversed range is the only validation error spanning two fields.
       const field=extraKeys.find(k=>{
         try{readPreferences({[k]:form[k]});return false}catch{return true}
       })
       return showIssue(field??'maxArea',(e as Error).message)
     }
     const criteria:Criteria={city,industry:form.industry as Industry,budget,count,...goals,...preferences,priority,
       budgetOrigin:automatic?'guidance':'entered',ops:validateOps(parameters)}
     const requested=form.names.split(/[,，、;；\n]/).map(x=>x.trim()).filter(Boolean)
     // Validate hand-entered names before spending any external query quota.
     if(requested.length)try{localAreas(criteria,[],requested)}catch(e){
       return showIssue('names',(e as Error).message)
     }
     const search:SearchAreas|undefined=online&&ready?query=>api('amap/search',query,signal):undefined
     const selected=feeds.filter(f=>sources.some(s=>JSON.stringify(s)===JSON.stringify(f.profile)))
     selectFeeds([])
     const data=await queryFeeds(criteria,selected,body=>api('data/query',body,signal),signal,wait)
     const all=[...(draft?[{...draft,area:''}]:[]),...data.projects,...available]
     const {options,warning}=await discoverAreas(criteria,all,requested,search,wait)
     signal.throwIfAborted()
     if(!options.length)throw Error((warning?warning+' ':'')+'没有找到可比较的商圈。请填写 1 至 3 个商圈或地标名称，或导入本市资料。')
     wait('正在核对租金、资金和回本目标…')
     const items=createStudy(criteria,options)
     display({criteria,items,options,warning:[...data.warnings,warning].filter(Boolean).join(' '),receipts:data.receipts,evidence:available})
   }catch(e){if(!request.signal.aborted)fail(signal.aborted?'查询超时，可关闭高德采样后重试。':(e as Error).message)}
   finally{if(!request.signal.aborted)wait('')}
 }
 async function choose(area:string,lead?:Listing){
   if(!result||saving)return
   save({area,lead});fail('')
   try{
     const items=result.items.map(p=>{
       const item=p.area===area&&lead&&!p.shops.some(s=>s.id===lead.id)?addCandidate(p,lead):p
       return {...item,selection:{...item.selection!,priority}}
     })
     await startStudy(items,area,lead?.id)
   }
   catch(e){fail((e as Error).message);save(undefined)}
 }
 const c=result&&{...result.criteria,priority}
 const step=result?1:0
 return <div className="v8-step">
   <div className="v8-progress">
     <button className="v8-back" disabled={!!saving} onClick={()=>{cancel();fail('');if(result&&!demo)display(undefined);else back()}}>
       <ArrowLeft size={16}/>{result&&!demo?'修改条件':'返回首页'}</button>
     <ol aria-label="选址进度">{['确认条件','比较商圈','挑选铺位'].map((t,i)=>
       <li key={t} aria-current={i===step?'step':undefined}><span>{step>i?<Check size={13}/>:i+1}</span>{t}</li>)}</ol>
   </div>
   <PanelMotion className="v8-content" scene={step} order={step} enter>
   <h1 ref={heading} tabIndex={-1}>{result?demo?'杭州三商圈 · 模拟体验':c!.city+'商圈对比':'确认开店条件'}</h1>
   {result&&c?<>
     <p className="v8-sub">{profiles[c.industry].store} · 最多 {c.count} 家 · 月租预算 {yuan(c.budget)}
       {c.cash!=null&&' · 可用资金 '+yuan(c.cash)}{c.months!=null&&' · 目标 '+c.months+' 个月回本'}</p>
     <p className="v8-explain">{demo?'以下为模拟报价和客流，供练习比铺。':'选择一个商圈查看招租线索。'}
       本次将新建 {result.items.length} 个独立{demo?'模拟':''}项目，之后可在「商圈对比」中切换。</p>
     {result.warning&&<p className="v5-warn" role="status">{result.warning}</p>}
     {error&&<p role="alert" className="v5-warn">{error}</p>}
     {saving&&<p className="v8-saving" role="status">正在保存商圈项目…</p>}
     <VisitPlan criteria={c} onPriority={prefer} items={result.items} options={result.options} originals={result.evidence??[]}
       saving={saving} choose={choose} receipts={result.receipts} revise={()=>{display(undefined);importData(true)}}/>
     <h2 className="v9-compare-title">商圈资料对比</h2>
     <AreaGrid areas={result.items[0].selection!.areas} industry={c.industry} budget={c.budget} demo={demo}
       choose={name=>void choose(name)} disabled={!!saving} pending={saving?.lead?undefined:saving?.area}/>
   </>:<>
    <div className="v8-brief">
     <p>{text}</p>
     {!standAlone&&<button className="v5-text" disabled={!!busy||!!target} onClick={()=>void model()}><Sparkles size={15}/>模型辅助识别</button>}
    </div>
    <Reveal>{target&&<div className="v7-consent"><b>核对本次发送内容</b>
     <p>仅将上方原文发往 {target.host} 的 {target.model} 识别，可能计费。请确保原文不含联系方式等隐私信息。不会发送项目、文件和后续手填项。</p>
     <div className="v5-actions"><button onClick={()=>verify(undefined)}>取消</button>
       <button className="v5-btn main" onClick={()=>void model(target)}>确认发送本次需求</button></div>
    </div>}</Reveal>
    {note&&<p className="v8-note" role="status">{note}</p>}
    <form className="v8-criteria v7-shell" onSubmit={e=>{e.preventDefault();void compare()}}
     onInvalid={e=>{
       const input=e.target
       if(!(input instanceof HTMLInputElement))return
       // A bad input can also blank the automatic rent. Focus the cause first.
       if(input.name==='budget'&&automatic&&e.currentTarget.querySelector('details input:invalid'))e.preventDefault()
       const section=input.closest('details')
       if(section)section.open=true
     }}>
     <fieldset disabled={!!busy}>
      <div className="v8-fields">
       <label>城市<input list="v9-cities" aria-label="城市" required maxLength={80} value={form.city} onChange={e=>change('city',e.target.value)} placeholder="如 杭州"/></label>
       <label>业态<select aria-label="业态" required value={form.industry} onChange={e=>change('industry',e.target.value)}>
        <option value="">请选择业态</option>
        {Object.entries(profiles).map(([id,profile])=><option key={id} value={id}>{profile.store}</option>)}</select></label>
       <label>开店数量<input type="number" aria-label="开店数量" required min={1} max={4} step={1} value={form.count} onChange={e=>change('count',e.target.value)}/></label>
       <label>可用资金（元）<input type="number" aria-label="可用资金（元）" min={0} step=".01" placeholder="可暂时留空" value={form.cash} onChange={e=>change('cash',e.target.value)}/></label>
       <label>月租预算（元）<input type="number" name="budget" aria-label="月租预算（元）" aria-describedby="v8-budget-note" required min={0} step=".01" value={budgetLabel} placeholder="填写预算" onChange={e=>change('budget',e.target.value)}/></label>
       <label>目标回本期（月）<input type="number" aria-label="目标回本期（月）" min={1} max={1200} step={1} placeholder="可暂时留空" value={form.months} onChange={e=>change('months',e.target.value)}/></label>
      </div>
      <datalist id="v9-cities">{cityList.map(x=><option value={x} key={x}/>)}</datalist>
      <datalist id="v9-districts">{districts.map(x=><option value={x} key={x}/>)}</datalist>
      <Suspense fallback={<p className="v8-pending" role="status"><Spinner/>正在加载业态比较…</p>}>
        <IndustryAdvisor city={form.city} industry={form.industry as Industry|''} count={count}
          budget={automatic||form.budget===''?undefined:Number(form.budget)}
          cash={form.cash===''?undefined:Number(form.cash)} investment={form.investment===''?undefined:investment}
          months={form.months===''?undefined:months} projects={localEvidence} onChoose={kind=>change('industry',kind)}/>
      </Suspense>
      <div className="v9-rent" id="v8-budget-note">
       <div className="v9-heading">
        <strong>{automatic?'建议总月租上限':'已指定总月租上限'}　<ChangeMark value={budgetLabel}>{automatic?advice?.budget!=null?yuan(advice.budget):'请手动填写':budgetLabel?yuan(Number(budgetLabel)):'待填写'}</ChangeMark></strong>
        {!automatic&&advice?.budget!=null&&<button type="button" className="v5-text" onClick={useAdvice}>采用建议 {yuan(advice.budget)}</button>}
       </div>
       <p>{!advice?'请核对业态、店数、经营参数和回本条件。':advice.each==null?'当前假设下没有可行的租金建议，请调整经营参数或目标。':
        '按预计订单的 80% 保本，单店可承担月租 '+yuan(advice.stress)+'。'+(advice.payback!=null?'满足回本目标的上限为 '+yuan(advice.payback)+'，取较低值。':form.months?'在「更多选址条件」中补充单店投入后可计入回本目标。':'')}
        {count>1&&'多店共用总预算。'}</p>
       {months>0&&<label className="v9-check"><input type="checkbox" checked={strict} onChange={e=>filter(e.target.checked)}/>仅推荐能按期回本的铺位，资料不全时待核实</label>}
       <details className="v9-assumptions">
        <summary>查看并调整经营假设{ops?'　日均 '+ops.orders+' 单 · 客单价 '+yuan(ops.price):''}</summary>
        {defaults&&<div className="v9-ops">{(Object.keys(operatingFields) as (keyof Operations)[]).map(k=>
          <label key={k}>{operatingFields[k]}<input aria-label={operatingFields[k]} type="number" required min={k==='days'?1:0} max={k==='days'?31:k==='fixed'?1e9:1e6} step={k==='orders'||k==='days'?1:'.01'}
            value={overrides[k]??(k==='days'?30:defaults.finance[k])} onChange={e=>setOverrides({...overrides,[k]:e.target.value})}/></label>
        )}</div>}
        {estimate&&<p>总预算均分后，日单量按 80%、100%、120% 计算，单店每月预计分别结余 {yuan(estimate.conservative)}、{yuan(estimate.base)}、{yuan(estimate.optimistic)}。</p>}
        <p>业态预设仅供试算。请按实际定价、原料、人工和营业天数调整。切换业态时恢复对应预设。</p>
       </details>
      </div>
      <details ref={extras} className="advanced-criteria" open={expanded} onToggle={e=>expand(e.currentTarget.open)}>
       <summary aria-label="更多选址条件" aria-describedby="extra-summary">更多选址条件
        <small id="extra-summary">{expanded?'均可留空':issue?.message||extraSummary(form)||'可选填区县、商圈、面积和单店投入'}</small>
       </summary>
       <div className="extra-fields">
        <label>区县<input aria-label="区县" list="v9-districts" maxLength={40} placeholder="全市" {...extraInput('district')}/></label>
        <label>备选商圈<input aria-label="备选商圈" maxLength={246} placeholder={local.length?'如 '+local.join('、'):'最多 3 个，用逗号分隔'} {...extraInput('names')}/></label>
        <p>可填 1 至 3 个商圈或地标，用逗号分隔。留空时优先用本机同城资料。{available.length?'已有 '+available.length+' 个同城实勘项目。':''}区划参考截至 2023 年，请核对现名。</p>
        <label>最小面积（㎡）<input aria-label="最小面积（㎡）" type="number" min=".01" max="1000000" step=".01" placeholder="不限" {...extraInput('minArea')}/></label>
        <label>最大面积（㎡）<input aria-label="最大面积（㎡）" type="number" min=".01" max="1000000" step=".01" placeholder="不限" {...extraInput('maxArea')}/></label>
        <label>单店一次性投入（元）<input aria-label="单店一次性投入（元）" type="number" min={0} max={2e10} step=".01" placeholder="可暂留空" {...extraInput('investment')}/></label>
        <p>一次性投入不含可退押金和周转金，可用资金需覆盖这些支出。</p>
       </div>
       {issue&&<p className="v5-warn" role="alert" id="extra-issue">{issue.message}</p>}
      </details>
      {sources.length>0&&<div className="v9-feeds">
       <strong>比较时查询授权接口</strong>
       <p>本次最多选 4 个。仅向勾选的接口发送对应参数和令牌。令牌随本次请求清除，可能消耗接口额度。</p>
       {sources.map((s,i)=>{
         const feed=feeds.find(f=>JSON.stringify(f.profile)===JSON.stringify(s))
         return <div key={i}>
          <label className="v9-check"><input type="checkbox" checked={!!feed} disabled={!feed&&feeds.length>=4}
            onChange={()=>selectFeeds(feed?feeds.filter(f=>f!==feed):[...feeds,{profile:s,token:''}])}/>
            {s.title} · {kindNames[s.kind]} · {new URL(s.url).host} · {s.areaParams?'发送城市及已填区县':'不发送区域参数'}</label>
          {feed&&<label>{s.title} 访问令牌（可选）<input type="password" autoComplete="off" value={feed.token} maxLength={2048}
            onChange={e=>selectFeeds(feeds.map(f=>f===feed?{...feed,token:e.target.value}:f))}/></label>}
         </div>
       })}
      </div>}
      <div className="v8-options">
       <div><button className="v5-btn" type="button" onClick={()=>importData(true)}>粘贴招租公告</button>
        <button className="v5-btn" type="button" onClick={()=>importData()}><Database size={16}/>导入商圈或招租资料</button>
        {!standAlone&&<button className="v5-text" type="button" onClick={()=>useApp.getState().show('city')}><Settings2 size={15}/>地图与模型设置</button>}</div>
       {draft&&<div className="v8-temp"><span>{draft.city} · 已暂存 {draft.listings?.length??0} 条招租线索、{draft.markets.length} 条商圈数据</span>
        <button type="button" className="v5-text" onClick={()=>{stage(undefined);fail('')}}>移除临时资料</button></div>}
       {!!draft?.listings?.length&&<details className="v9-staged">
        <summary>核对暂存的招租线索（{draft.listings.length}）</summary>
        {draft.listings.slice(0,limit).map(l=><div key={l.id}>
         <span>{l.district} · {l.name}<small>{availabilityLabels[l.availability??'unknown']} · {yuan(l.rent)} · {l.date}</small></span>
         <button className="v5-text" type="button" aria-label={'核对 '+l.name} onClick={()=>importData(true,l)}>核对</button>
        </div>)}
        {draft.listings.length>limit&&<button type="button" className="v5-text" onClick={()=>more(limit+20)}>查看更多线索</button>}
       </details>}
       {!standAlone&&<label className="v8-online"><input type="checkbox" disabled={!ready} checked={online&&ready} onChange={e=>connect(e.target.checked)}/>
        <MapPinned size={16}/>用高德补充周边地点{!ready&&'（需先配置）'}</label>}
       <p>{standAlone?'离线版仅使用本机资料和地名参考。':'开启后会向高德查询城市、商圈地标与业态相关地点，最多 13 次请求，可能消耗额度。'}</p>
      </div>
     </fieldset>
     {error&&<p className="v5-warn" role="alert">{error}</p>}
     <div className="v8-submit">
       {busy?<><span className="v8-pending" role="status"><Spinner/><StateSwap stateKey={busy}>{busy}</StateSwap></span><button key="cancel" type="button" className="v5-btn" onClick={e=>{e.preventDefault();cancel()}}>取消查询</button></>:
       <><span>确认后自动比较和推荐，选定铺位或商圈后保存</span><button key="compare" className="v8-main" type="submit">比较商圈 <ArrowRight size={17}/></button></>}
     </div>
    </form>
   </>}
   </PanelMotion>
   <Sources p={source} lead={editing} notice={notice} cancel={()=>show(undefined)} accept={next=>{
       if(next.listings?.some(x=>!sameCity(next.city,x.city)))throw Error('请仅导入'+next.city+'的招租线索，其他城市请分开比较。')
       stage({...next,area:''});show(undefined)
   }}/>
 </div>
}
