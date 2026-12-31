import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react'
import {ArrowRight,Check,ChevronRight,CircleAlert,Cloud,ExternalLink,KeyRound,Map,MapPin,PanelsTopLeft,Search,SlidersHorizontal,Sparkles} from 'lucide-react'
import {BusyLabel,PanelMotion,Reveal,Segments,Spinner,useActivity} from './Feedback'
import {ModelSettings,SecretField} from './ModelSettings'
import {AppearanceSettings} from './AppearanceSettings'
import {KeyStorageSettings,sourceLabel,storageNote} from './KeyStorageSettings'
import {ms,play} from './motion'
import {InitialSites} from './InitialSites'
import {initialSites,siteErrors,siteKey,useSiteDraft} from './siteDraft'
import {onlineApi,standAlone,ui,useApp} from './store'
import {useProjects,openDialog} from './projectStore'
import {inspectIndoor} from './amapLayers'
import {defaultOnlineOptions,distance,profiles,profileFor,type Industry,type OnlineOptions,type PlaceItem,type PlaceDetail,type Point} from './types'
import {anchorLabels,placeInfo,walkAnchors,xy,type Item,type WalkAnchor} from './poi'
import {pointAt,type Pair} from './mapScene'
import './online.css'

type State=ReturnType<typeof useApp.getState>
type Props={state:State,closing:boolean}
const credentials=[
 ['webKey','Web 服务 Key'],['jsKey','JS API Key'],['securityCode','JS 安全密钥']
] as const
const emptyKeys={webKey:'',jsKey:'',securityCode:''}
const services=[['web','Web 服务'],['js','JS 地图'],['poi','地点检索'],['walking','步行测距'],['mcp','MCP']] as const
const options:readonly [keyof OnlineOptions,string,number,number][]=[
 ['radius','检索半径（米）',500,2500],['rent','月租假设（元／店）',0,1e9],
 ['exits','出发点上限',1,12],['offices','目的地上限',1,25],
 ['candidates','候选点上限',1,20],['competitors','每点竞品上限',1,25],
 ['qps','每秒请求上限',1,30],['maxRequests','每次分析请求上限',1,200]
]

type Selection=Pick<PlaceItem,'poiId'|'address'|'name'>
type AreaProps={
 city:string,area:string,selected?:Selection,enabled:boolean,onChange:(area:string,selected?:PlaceItem)=>void
}
function AreaSearch({city,area,selected,enabled,onChange}:AreaProps){
 const id=useId()
 const input=useRef<HTMLInputElement>(null)
 const [active,setActive]=useState(-1)
 const [open,setOpen]=useState(false)
 const [loading,setLoading]=useState(false)
 const [composing,setComposing]=useState(false)
 const [matches,setMatches]=useState<PlaceItem[]>([])
 const [message,setMessage]=useState('')
 const keywords=area.trim()
 const searching=enabled&&!!city&&!!keywords&&open&&!composing
 const expanded=searching&&!!matches.length
 useActivity(loading)
 // Keep a result message on blur so the centered dialog stays under the pointer during a click.
 useEffect(()=>{setMessage('')},[city,keywords,enabled])
 // Only user edits and explicit searches consume quota. Merely opening the dialog is free.
 useEffect(()=>{
   setMatches([]);setActive(-1);setLoading(false)
   if(!searching)return
   setMessage('')
   const request=new AbortController()
   const timer=window.setTimeout(async()=>{
     setLoading(true)
     try{
       const {items}=await onlineApi<{items:PlaceItem[]}>('amap/search',{city,keywords},request.signal)
       if(request.signal.aborted)return
       setMatches(items)
       if(!items.length)setMessage('未找到匹配地点，可继续使用输入的商圈名称。')
     }catch(error){
       if(!request.signal.aborted)setMessage(error instanceof Error?error.message:'地点联想暂不可用，可直接输入商圈。')
     }finally{if(!request.signal.aborted)setLoading(false)}
   },350)
   return ()=>{window.clearTimeout(timer);request.abort()}
 },[city,keywords,searching])
 useLayoutEffect(()=>{
   if(expanded&&active>=0)document.getElementById(id+'-'+active)?.scrollIntoView({block:'nearest'})
 },[expanded,active,id])
 function choose(item:PlaceItem){
   setOpen(false)
   onChange(item.name.slice(0,80),item)
   input.current?.focus()
 }
 return <div className="online-area">
  <label htmlFor={id}>商圈或地标</label>
  <div className="online-search">
   <input id={id} ref={input} required pattern=".*\S.*" maxLength={80} value={area} autoComplete="off"
    role="combobox" aria-autocomplete="list" aria-controls={expanded?id+'-list':undefined}
    aria-expanded={expanded} aria-activedescendant={expanded&&active>=0?id+'-'+active:undefined}
    onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
    onChange={e=>{onChange(e.target.value);setOpen(enabled);setActive(-1)}} onBlur={()=>setOpen(false)}
    onKeyDown={e=>{
     if(e.nativeEvent.isComposing||composing||!enabled)return
     if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();setOpen(false)}
     if(e.key==='Enter'&&expanded&&active>=0){e.preventDefault();choose(matches[active])}
     if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return
     e.preventDefault()
     setOpen(true)
     if(expanded)setActive(i=>e.key==='ArrowDown'?(i+1)%matches.length:(i<=0?matches.length:i)-1)
    }}/>
   {enabled&&<button type="button" aria-label="搜索高德地点" title="搜索高德地点" disabled={!keywords||!city}
     onClick={()=>{input.current?.focus();setOpen(true)}}>{loading?<Spinner/>:<Search size={16}/>}</button>}
  </div>
  <Reveal floating className="online-popover">{expanded&&<div id={id+'-list'} className="online-matches" role="listbox" aria-label="高德地点联想">
    {matches.map((item,i)=><div id={id+'-'+i} key={item.poiId} role="option" aria-selected={active===i}
     onMouseDown={e=>e.preventDefault()} onClick={()=>choose(item)}>
      <MapPin size={15}/><div><b>{item.name}</b><small>{item.address||item.city}</small></div>
    </div>)}
  </div>}</Reveal>
  {message&&<small role="status">{message}</small>}
  {selected&&<small role="status" className="online-chosen"><Check size={14}/>{selected.address||selected.name}</small>}
 </div>
}

const sections=[['高德地图',MapPin],['选址助手',Sparkles],['外观',PanelsTopLeft]] as const
export function Online(props:Props){
 const {state,closing}=props
 const id=useId()
 const [tab,setTab]=useState(state.settingsTab==='assistant'?1:0)
 const [modelBusy,setModelBusy]=useState(false)
 const tabs=useRef<HTMLDivElement>(null)
 const fromHeight=useRef<number>()
 function switchTab(next:number){
   if(next===tab)return
   fromHeight.current=tabs.current?.closest('dialog')?.offsetHeight
   setTab(next)
 }
 useLayoutEffect(()=>{
   const dialog=tabs.current?.closest('dialog')
   const from=fromHeight.current
   fromHeight.current=undefined
   if(!dialog||!from||closing)return
   dialog.scrollTop=0
   const to=dialog.offsetHeight
   if(Math.abs(from-to)<2)return
   const resize=play(dialog,[{height:from+'px'},{height:to+'px'}],ms.travel)
   return ()=>resize?.cancel()
 },[tab,closing])
 // The live forms are discarded by SurfaceDialog as soon as it closes.
 useLayoutEffect(()=>{
  if(!closing){setTab(state.settingsTab==='assistant'?1:0);setModelBusy(false)}
 },[closing,state.settingsTab])
 const sources=<button className="v7-source-link" onClick={()=>{state.show();openDialog('sources','markets')}}><Cloud size={16}/>数据来源管理<ChevronRight size={16}/></button>
 if(standAlone)return <>
  {sources}
  <AppearanceSettings/>
  <section className="demo-settings" aria-label="演示模式">
    <button className="case-button" disabled={state.task==='restore'} onClick={()=>state.init()}>
      <MapPin size={19}/>杭州 · 钱江新城 <small>恢复合成案例</small><ChevronRight size={16}/>
    </button>
    <div>
      <p>录入真实铺位后，可在本机比铺和测算。当前地图采用合成案例，核对真实路线需要连接网站并授权高德。</p>
      <button className="primary" disabled>联网分析</button>
    </div>
  </section>
 </>
 const locked=closing||state.busy||state.pending||state.checking||modelBusy
 return <>
  <div ref={tabs} role="tablist" aria-label="设置分类" className="settings-tabs" data-tab={tab}>
   {sections.map(([name,Icon],i)=><button key={name} type="button" role="tab" id={id+'-tab-'+i}
     aria-selected={i===tab} aria-controls={id+'-panel-'+i} tabIndex={i===tab?0:-1}
     disabled={locked&&i!==tab} onClick={()=>switchTab(i)} onKeyDown={e=>{
      if(locked||!['Home','End','ArrowLeft','ArrowRight'].includes(e.key))return
      e.preventDefault()
      const size=sections.length
      const next=e.key==='Home'?0:e.key==='End'?size-1:(i+size+(e.key==='ArrowRight'?1:-1))%size
      switchTab(next)
      document.getElementById(id+'-tab-'+next)?.focus()
     }}><Icon size={16} aria-hidden="true"/>{name}</button>)}
  </div>
  {/* Leave each draft mounted, but remove inactive inputs and their visibility toggles. */}
  <PanelMotion scene={tab} order={tab}>
  <div role="tabpanel" hidden={tab!==0} id={id+'-panel-0'} aria-labelledby={id+'-tab-0'}>
   <MapSettings {...props} active={tab===0}/>
  </div>
  <div role="tabpanel" hidden={tab!==1} id={id+'-panel-1'} aria-labelledby={id+'-tab-1'}>
   <ModelSettings {...props} active={tab===1} onBusy={setModelBusy}/>
  </div>
  <div role="tabpanel" hidden={tab!==2} id={id+'-panel-2'} aria-labelledby={id+'-tab-2'}>
   {tab===2&&<AppearanceSettings/>}
  </div>
  </PanelMotion>
  {sources}
 </>
}

function MapSettings({state,closing,active}:Props&{active:boolean}){
 const {network:n}=state.data!
 const {config,place,checking,busy,pending,checks,onlineError}=state
 const live=n.source==='live'
 const [reading,setReading]=useState(false)
 const locked=busy||pending||checking||closing||reading
 const [online,setOnline]=useState(true)
 const target=state.onlineTarget
 const sourceProject=useProjects(s=>s.readyForMap&&s.readyForMap===s.active?s.projects[s.readyForMap]?.value:undefined)
 const templates=useProjects(s=>s.templates)
 const current=sourceProject??(!place&&target?target:n)
 const [choice,choose]=useState<string>(current.customProfile&&(sourceProject||!state.industryChoice)?'current':state.industryChoice??current.industry)
 const template=templates.find(t=>'template/'+t.customProfile.name===choice)
 const industry=template?.industry??(choice==='current'?current.industry:choice as Industry)
 const customProfile=template?.customProfile??(choice==='current'?current.customProfile:undefined)
 const profile=profileFor({industry,customProfile})
 const [city,setCity]=useState((place?.city||target?.city||n.city).slice(0,80))
 const [area,setArea]=useState((place?.area||target?.area||n.area).slice(0,80))
 const [selected,setSelected]=useState<Selection|undefined>(()=>!place&&target?.centerPoiId?
   {poiId:target.centerPoiId,name:target.area,address:''}:undefined)
 const [keys,setKeys]=useState(emptyKeys)
 const [edit,setEdit]=useState(false)
 const [params,setParams]=useState(config?.amap?.options??defaultOnlineOptions)
 const scope=siteKey({city,area,centerPoiId:selected?.poiId,industry,customProfile})
 const draft=useSiteDraft(scope)
 const project=sourceProject&&siteKey(sourceProject)===scope&&draft.candidates.length?sourceProject:undefined
 const assumptions=project??template
 const errors=siteErrors(draft)
 const invalidRows=errors.stores.some(Boolean)||errors.candidates.some(Boolean)
 const own=draft.candidates.length
 const candidateCount=own&&!draft.supplementCandidates?own:Math.max(own,params.candidates||0)
 const [action,setAction]=useState<'test'|'save'|'clear'>()
 const [attempted,setAttempted]=useState(false)
 const [advanced,setAdvanced]=useState(false)
 const form=useRef<HTMLFormElement>(null)
 const alert=useRef<HTMLDivElement>(null)
 useEffect(()=>{if(active&&onlineError&&online&&!closing)alert.current?.scrollIntoView({block:'nearest'})},[onlineError,online,closing,active])
 if(!active)return null
 const invalid=options.filter(([key,,min,max])=>{
   const value=params[key]
   const accurate=key==='rent'?Number(value.toFixed(2))===value:Number.isInteger(value)
   return !accurate||value<min||value>max
 })
 const saved=config?.live
 const clearable=config?.amap?.source==='session'||config?.amap?.source==='local'||!!config?.amap?.persisted
 const dirty=credentials.some(([key])=>keys[key].trim())
 const missing=saved&&!dirty?[]:credentials.filter(([key])=>!keys[key].trim())
 const serverMissing=credentials.filter(([key])=>config?.amap?.missing?.includes(key))
 const canSearch=!!saved&&!dirty&&!locked
 const checksDone=services.filter(([key])=>checks[key])
 function setLocation(value:string,choice?:PlaceItem){setArea(value);setSelected(choice)}
 function resetKeys(){setEdit(false);setKeys(emptyKeys);setAttempted(false)}
 async function apply(start:boolean){
   if(locked||start&&invalidRows)return
   if(invalid.length||missing.length){
     setAttempted(true)
     if(invalid.length)setAdvanced(true)
     requestAnimationFrame(()=>form.current?.querySelector<HTMLInputElement>('input[aria-invalid=true]')?.focus())
     return
   }
   if(!city.trim()||!area.trim())return
   if(dirty)setEdit(true)
   setAction(start?'save':'test')
   const ok=await state.connect({
     industry,customProfile,city:city.trim(),area:area.trim(),centerPoiId:selected?.poiId,options:params,
     sites:start?initialSites(draft,params.rent):undefined,
     projectDefaults:assumptions?{...assumptions.ops,count:assumptions.count,budget:assumptions.budget,limit:assumptions.limit}:undefined,
     ...(dirty?{webKey:keys.webKey.trim(),jsKey:keys.jsKey.trim(),securityCode:keys.securityCode.trim()}:{}),
   },start)
   if(ok)resetKeys()
   setAction(undefined)
 }
 async function clear(){
   setAction('clear')
   await state.clearOnline()
   resetKeys()
   setSelected(undefined)
   setParams(useApp.getState().config?.amap?.options??defaultOnlineOptions)
   setAction(undefined)
 }
 return <>
  <div role="group" aria-label="演示模式" className={'choice-tabs online-modes'+(online?' choose-all':'')}>
   <button type="button" className={!online?'chosen':''} aria-pressed={!online} onClick={()=>setOnline(false)}>
    <Map size={16}/>合成演示{!live&&<span>当前</span>}</button>
   <button type="button" className={online?'chosen':''} aria-pressed={online} onClick={()=>setOnline(true)}>
    <Cloud size={16}/>在线演示{live&&<span>当前</span>}</button>
  </div>
  {!live&&busy&&state.taskSource==='city'&&<button className="secondary online-cancel" type="button" onClick={state.returnDemo}>取消分析，返回合成演示</button>}
  <PanelMotion scene={Number(online)} order={Number(online)}>
  {!online?<section className="online-demo">
   <h3>杭州 · 钱江新城</h3>
   <p>使用合成出行样本、示意街区和假设租金。调整条件和拖动点位均不消耗高德配额。</p>
   {live&&<button type="button" className="primary" onClick={state.returnDemo}>返回合成演示，保留上次方案</button>}
   <button type="button" className="secondary" disabled={state.task==='restore'} onClick={()=>state.init()}>恢复合成案例</button>
  </section>:<form ref={form} className="online-form" autoComplete="off" onSubmit={e=>{e.preventDefault();void apply(true)}}>
   <fieldset disabled={locked}>
    <div className="online-heading">
     <h3>高德开放平台</h3>
     <a href="https://console.amap.com/" target="_blank" rel="noopener noreferrer">申请密钥 <ExternalLink size={13}/></a>
    </div>
    {saved&&<div className="online-current">
     <KeyRound size={16}/><span>{sourceLabel(state,'amap')}</span>
     <button type="button" aria-expanded={edit} onClick={()=>edit?resetKeys():setEdit(true)}>{edit?'取消更换':'更换密钥'}</button>
     {clearable&&<button type="button" onClick={clear}><BusyLabel busy={action==='clear'} label="正在清除">清除配置</BusyLabel></button>}
    </div>}
    {(!saved||edit)&&<>
     {credentials.map(([key,title])=><SecretField key={key} title={title} value={keys[key]}
      error={attempted&&missing.some(([k])=>k===key)?'online-missing':onlineError&&state.onlineField===key?'online-failure':undefined}
      onChange={v=>{
        if(state.onlineField===key)ui({onlineField:undefined})
        setKeys({...keys,[key]:v})
      }}/>)}
     {missing.length>0?<div className="online-missing" id="online-missing" role={attempted?'alert':'status'}>
      <CircleAlert size={15}/><span>{config?.amap?.source==='env'&&serverMissing.length>0&&!dirty?
       '服务端缺少'+serverMissing.map(([,title])=>title).join('、')+'，在此配置时请完整填写三项。':
       '请填写'+missing.map(([,title])=>title).join('、')+'。'}{!live&&'当前使用合成演示。'}</span></div>:
      saved&&!dirty&&<small>全部留空沿用原配置，更换时请完整填写三项。</small>}
    </>}
    <div className="online-heading"><h3>分析商圈</h3>
     <small>{canSearch?'输入地标可选择高德地点':'测试连接后可使用地点联想'}</small></div>
    <div className="fields">
     <label>城市<input maxLength={80} value={city} required pattern=".*\S.*"
      onChange={e=>{setCity(e.target.value);setSelected(undefined)}}/></label>
     <AreaSearch city={city.trim()} area={area} enabled={canSearch} selected={selected} onChange={setLocation}/>
    </div>
    <div className="quick">{[['上海','陆家嘴'],['深圳','科技园'],['北京','国贸']].map(([c,a])=><button key={c} type="button"
     aria-pressed={city.trim()===c&&area.trim()===a} onClick={()=>{setCity(c);setLocation(a)}}>{c} · {a}</button>)}</div>
    <label>分析业态<select value={choice} aria-label="分析业态" onChange={e=>choose(e.target.value)}>
      {current.customProfile&&<option value="current">{current.customProfile.name} · 当前业态</option>}
      {templates.map(t=><option key={t.customProfile.name} value={'template/'+t.customProfile.name}>{t.customProfile.name} · 本机模板</option>)}
      {Object.entries(profiles).map(([k,p])=><option key={k} value={k}>{p.name}</option>)}
    </select></label>
    {customProfile&&<p>出发点为{profile.from}，目标为{profile.to}。查找“{profile.rival}”同业与{customProfile.amenities.join('、')}配套，默认权重为覆盖 {customProfile.priorities.coverage}、配套 {customProfile.priorities.amenities}、竞争 {customProfile.priorities.competition}。</p>}
    {project&&<p>已带入「{project.name}」的 {own} 处铺位，最多 {project.count} 家，月租合计不超过 {project.budget.toLocaleString('zh-CN')} 元，绕行上限 {project.limit} 秒。客流和回本限制需另行预览。</p>}
    <InitialSites key={scope} scope={scope} draft={draft} errors={errors} target={candidateCount}
      rent={params.rent} invalid={invalidRows} reading={reading} onReading={setReading}/>
    <div className="online-settings">
     <button type="button" className="online-toggle" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}>
      <SlidersHorizontal size={16}/>高级设置
      {!advanced&&<small>{invalid.length?'请检查参数':params.radius+' 米 · 最多 '+candidateCount+' 个候选点'}</small>}
      <ChevronRight size={16}/>
     </button>
     <fieldset disabled={!advanced}><Reveal>{advanced&&<>
      <div className="online-options">{options.map(([key,title,min,max])=>{
       const err=invalid.some(([k])=>k===key)
       return <label key={key}>{key==='candidates'&&own>0?'自动补充目标总数':title}
        <input type="number" min={min} max={max} step={key==='rent' ? 0.01 : 1} inputMode={key==='rent'?'decimal':'numeric'} value={Number.isFinite(params[key])?params[key]:''}
         aria-invalid={err} aria-describedby={err?'error-'+key:undefined} onChange={e=>setParams({...params,[key]:e.target.valueAsNumber})}/>
        {err&&<span className="field-error" id={'error-'+key}>请输入 {min} 至 {max}{key==='rent'?'，最多两位小数':' 的整数'}</span>}
       </label>
      })}</div>
      {!invalid.length&&<p className="quota-hint">按 {draft.stores.length} 家已有店、最多 {candidateCount} 个候选点和 {params.offices} 个目的地估算，步行矩阵最多需要 {draft.stores.length+candidateCount+params.offices} 次请求，三项周边检索最多再用 {candidateCount*3} 次。定位、初始搜索和重试另占额度。若额度不足，将优先计算步行覆盖。</p>}
      <button type="button" className="online-reset" onClick={()=>setParams(defaultOnlineOptions)}>恢复默认设置</button>
     </>}</Reveal></fieldset>
    </div>
    {saved&&<details className="online-checks">
     <summary>连接状态 <small>{dirty?'更换后需重新测试':checksDone.length?'已核验 '+checksDone.length+' / '+services.length+' 项':'待验证'}</small></summary>
     {services.map(([key,title])=><div className="d-row" key={key}><span>{title}</span><b>{dirty?'待验证':checks[key]||'待验证'}</b></div>)}
    </details>}
    <p>在线检索{profile.from}、{profile.to}和竞品。使用 {draft.stores.length} 家已有店和 {own} 个自有候选点{candidateCount>own?'，高德最多补充 '+(candidateCount-own)+' 个候选点':''}。未报价时默认月租 {Number.isFinite(params.rent)?params.rent.toLocaleString('zh-CN'):'—'} 元。新分析会替换原点位。</p>
    <KeyStorageSettings state={state} locked={locked}/>
    <small className="online-private">测试和分析会消耗高德配额。JS Key 用于浏览器加载地图，Web 服务 Key 和安全密钥不会回显。{storageNote(state,'amap',edit)}</small>
    {onlineError&&<div className="notice" id="online-failure" role="alert" ref={alert}>{onlineError}</div>}
    <div className="online-actions">
     <button type="button" className="secondary" aria-busy={action==='test'} disabled={!city.trim()||!area.trim()} onClick={()=>void apply(false)}>
      <BusyLabel busy={action==='test'} label="测试中">测试连接</BusyLabel></button>
     <button type="submit" className="primary" aria-busy={action==='save'} disabled={!!missing.length||invalidRows||!city.trim()||!area.trim()}>
      <BusyLabel busy={action==='save'} label="正在连接">保存并开始分析 <ArrowRight size={16}/></BusyLabel></button>
    </div>
   </fieldset>
  </form>}
  </PanelMotion>
 </>
}

const coordinates=([lng,lat]:Pair)=>lng.toFixed(6)+', '+lat.toFixed(6)
const anchorKeys:WalkAnchor[]=['poi','entrance','exit']
type PlaceProps={point:Item,closing:boolean,locked?:boolean,
 onPreview?:(item:Item,move:boolean)=>void,onApply?:(next:Point)=>void}

export function PlaceDetails({point,closing,locked,onPreview,onApply}:PlaceProps){
 const [data,setData]=useState(point.detail)
 const [error,setError]=useState('')
 const [loading,setLoading]=useState(false)
 const [choice,setChoice]=useState<WalkAnchor>()
 const [confirm,setConfirm]=useState(false)
 const request=useRef<AbortController>()
 useActivity(loading&&!closing)
 useLayoutEffect(()=>()=>request.current?.abort(),[closing,point])
 const info=data?placeInfo(point,data):point
 const locations=walkAnchors(point,data)
 const selected=choice??point.anchor??'poi'
 const target=selected==='stop'?undefined:locations[selected]
 // Prefer the selected label if multiple provider anchors share one coordinate.
 const seen=new Set(target?[coordinates(target)]:[])
 const options=anchorKeys.filter(key=>{
   const location=locations[key]
   if(!location)return false
   const coordinate=coordinates(location)
   if(seen.has(coordinate))return key===selected
   seen.add(coordinate)
   return true
 })
 const shifted=target&&coordinates(target)!==coordinates([point.lng,point.lat])
 function select(key:WalkAnchor){
   const position=locations[key]
   if(!position)return
   setChoice(key);setConfirm(false)
   onPreview?.({...info,...pointAt(position),anchor:key},true)
 }
 async function load(){
  if(closing||loading)return
  const controller=new AbortController()
  request.current=controller
  const {poiId,lng,lat}=point
  setLoading(true);setError('')
  try{
   const detail=await onlineApi<PlaceDetail>('amap/detail',{poiId,lng,lat},controller.signal)
   if(!controller.signal.aborted){
     setData(detail)
     if(onPreview){
       const next={...placeInfo(point,detail),detail}
       const location=choice&&walkAnchors(point,detail)[choice]
       onPreview(choice&&location?{...next,...pointAt(location),anchor:choice}:next,false)
     }
   }
  }catch(error){
   if(!controller.signal.aborted)setError(error instanceof Error?error.message:'地点详情暂不可用，请重试。')
  }finally{if(!controller.signal.aborted)setLoading(false)}
 }
 const {indoor}=info
 const entrance=xy(data?.entrance)??point.entrance
 const exit=xy(data?.exit)??point.exit
 const entries:[string,string|null|undefined][]=[
  ['地点',data?.name!==point.name?data?.name:undefined],['类别',info.category],
  ['所在区域',data&&[data.city,data.district].filter(Boolean).join(' · ')],['地址',info.address],
  ['品牌',info.brand],['评分',info.rating!=null?info.rating+' 分':undefined],['营业时间',info.hours],
  ['导航入口',entrance&&coordinates(entrance)],['导航出口',exit&&coordinates(exit)],
  ['当前落点',!onPreview&&point.anchor?anchorLabels[point.anchor]:undefined],
  ['楼层',indoor?.truefloor??(indoor?.floor!=null?'索引 '+indoor.floor:undefined)]
 ]
 return <section className="online-detail" aria-label="高德地点信息" aria-busy={loading}>
  {entries.map(([label,value])=>value&&<div className="d-row" key={label}><span>{label}</span><b>{value}</b></div>)}
  {error&&<div role="alert" className="notice">{error}</div>}
  {!data?<button type="button" className="link" disabled={loading||closing} onClick={load}>
    <BusyLabel busy={loading} label="正在查询高德地点"><MapPin size={15}/>{error?'重试地点详情':'查看地点详情'}</BusyLabel>
   </button>:<small role="status">已查询高德{point.poiId?'地点详情':'坐标对应的地址'}</small>}
  {indoor?.cpid&&<button type="button" className="indoor-launch link" disabled={loading||closing}
    onClick={()=>inspectIndoor({point,indoor})}><Map size={15}/>查看室内地图</button>}
  {data&&point.poiId&&!indoor?.cpid&&<small className="indoor-unavailable">未取得室内图信息，楼层与门禁需实勘。</small>}
  {(onPreview||onApply)&&target&&options.length>1&&<div className="poi-coordinate">
    <div role="group" aria-label="步行测算落点">
      {options.map(key=><button key={key} type="button" aria-pressed={selected===key}
        disabled={closing||loading||locked} onClick={()=>select(key)}>{anchorLabels[key]}</button>)}
    </div>
    <small role="status">{anchorLabels[selected]} · {coordinates(target)}<br/>
      {shifted?'距'+(onPreview?'原点位':'当前落点')+' '+distance(point,pointAt(target))+' 米':onPreview?'将按此处测算步行':'当前测算落点'}
    </small>
    {onApply&&shifted&&selected!=='stop'&&(confirm?<section className="anchor-confirm" aria-label="确认重新测距">
      <p>重新测距会消耗高德额度。原落点的路线复核将失效，保留门店报价和实勘记录。</p>
      <div><button type="button" onClick={()=>setConfirm(false)}>取消</button>
        <button type="button" disabled={closing||locked} onClick={()=>onApply({...info,...pointAt(target),anchor:selected})}>确认并重算</button></div>
    </section>:<button type="button" className="anchor-apply" disabled={closing||locked}
      onClick={()=>setConfirm(true)}>应用落点并重算</button>)}
  </div>}
 </section>
}
