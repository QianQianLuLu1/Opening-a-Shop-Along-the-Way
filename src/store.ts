import {create} from 'zustand'
import {beforeLocalWork,presentation} from './timing'
import type {Data,Settings,Network,View,Module,Point,Message,Config,TipKind,OnlineInput,Industry,Footfall,RouteReview,Inspection,ModelConfig,ModelInput} from './types'
import {profiles,samplingKey,currentPlan,label} from './types'
import {pointSignature,scenarioSettings,pruneEvidence,scenarioSummary} from './scenarios'
import {changeTrace} from './changeTrace'
import {OnlineError,testMap} from './amap'
import type {HeatScope} from './mapScene'
import type {AnalysisTarget,InitialSites} from './types'
import {discardSiteDraft} from './siteDraft'
import {localKeys,publicKeys,storageAvailable,type StorageMode,type StoredAmap,type StoredLlm} from './keyStorage'

async function responseError(res:Response){
  const failure=await res.json().catch(()=>null)
  const detail=failure?.detail
  if(typeof detail==='string'&&detail)return new OnlineError(detail,failure.code,failure.field)
  return new Error(res.status===422?'输入数据有误，请检查后重试':'分析服务暂时不可用，请稍后重试')
}

// The self-contained judging edition never sends user input to a remote service.
export const standAlone=Boolean((window as any).__SHUNLU_CASE__)
const offlineConfig:Config={live:false,web:false,jsKey:'',llm:false,model:'本地规则'}
const localModel:ModelConfig={source:'none',model:'本地规则'}
function modelStatus(config?:Config):ModelConfig{
  return config?.llmConfig??(config?.llm?{source:'env',model:config.model}:localModel)
}
function modelHeaders(){
  const h=headers()
  const revision=useApp.getState().llmConfig.revision
  if(revision)h.set('X-LLM-Revision',revision)
  return h
}
async function refreshModel(signal?:AbortSignal){
  const previous=useApp.getState().llmConfig
  let status=await api<Config>('status',undefined,signal).catch(()=>undefined)
  if(status?.publicMode&&useApp.getState().llmConfig===previous)status=await syncCredentials(status,signal,true)
  if(!signal?.aborted&&useApp.getState().llmConfig===previous&&status)ui({llmConfig:modelStatus(status)})
}
function headers(config?:Config){
  const h=new Headers({'content-type':'application/json'})
  if(config?.amap?.revision)h.set('X-AMap-Revision',config.amap.revision)
  return h
}
function llmHeaders(config?:Config){
  const h=headers(config)
  if(config?.llmConfig?.revision)h.set('X-LLM-Revision',config.llmConfig.revision)
  return h
}
async function readJSON<T>(path:string,init:RequestInit):Promise<T>{
  const res=await fetch('/api/'+path,init)
  if(!res.ok)throw await responseError(res)
  return res.json()
}
export async function api<T>(path:string,body?:unknown,signal?:AbortSignal):Promise<T>{
  signal?.throwIfAborted()
  if(standAlone){
    const paintPending=path!=='status'&&useApp.getState().task!=='init'
    const [{offline}]=await Promise.all([import('./browserApi'),paintPending?beforeLocalWork(signal):undefined])
    signal?.throwIfAborted()
    return offline(path,body) as T
  }
  return readJSON<T>(path,body===undefined?{signal}:{
    method:'POST',headers:path==='chat'?modelHeaders():headers(path==='amap/search'?useApp.getState().config:undefined),body:JSON.stringify(body),signal
  })
}

// Keep short-lived requests (route, POI, trip) bound to their original session.
export async function onlineApi<T>(path:string,body:unknown,signal?:AbortSignal):Promise<T>{
  const {config,mapEpoch}=useApp.getState()
  if(standAlone)throw new Error('离线时地图仅支持合成演示。')
  try{
    const data=await readJSON<T>(path,{method:'POST',headers:headers(config),body:JSON.stringify(body),signal})
    signal?.throwIfAborted()
    const state=useApp.getState()
    if(state.config!==config||state.mapEpoch!==mapEpoch)throw new DOMException('请求已取消','AbortError')
    if(path==='amap/search'||path==='trip'||path==='route'){
      const tools=(data as {tools?:string[]}).tools
      const stamp=checkedAt()
      ui({checks:{...state.checks,...(path==='amap/search'?{web:stamp,poi:stamp}:{}),
        ...(path==='route'?{walking:stamp}:{}),...(path==='trip'||tools?.some(t=>t.startsWith('MCP · maps_'))?{mcp:stamp}:{})}})
    }
    return data
  }catch(e){
    const state=useApp.getState()
    if(!signal?.aborted&&state.config===config&&state.mapEpoch===mapEpoch&&e instanceof OnlineError&&e.needsConfig)fallback(e)
    if(e instanceof TypeError||e instanceof SyntaxError)throw new OnlineError(err(e))
    throw e
  }
}

function mapIntent(q:string,data:Data):Partial<State>{
  const topic:Topic|undefined=/双方案|两套方案|两种策略|方案差异/.test(q)?'delta':
   /竞品|竞争|同行|对手/.test(q)?'rivals':/配套|周边/.test(q)?'amenities':
   /未覆盖|缺口|盲区|补点|热力|人流|客流/.test(q)?'heat':/需求流|流向/.test(q)?'flow':/区位|点位价值/.test(q)?'value':undefined
  if(!topic)return {}
  const m=q.toUpperCase().match(/(?<![A-Z0-9])[A-T](?![A-Z0-9]|口)/)
  const point=data.network.candidates.find(p=>p.id===m?.[0]||q.includes(p.name))
  const site=point&&['rivals','amenities','value','heat'].includes(topic)?{id:point.id,site:point.id}:undefined
  const heatScope:HeatScope=/未覆盖|缺口|盲区|补点/.test(q)?'gap':/已覆盖/.test(q)?'covered':'all'
  return {topic,focus:site,heatScope,deltaAgainst:'other',mode:'pan'}
}

const checkedAt=()=> '已验证 · '+new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
type Mode='add'|'box'|'pan'
type Task='init'|'restore'|'analyze'|'chat'|'simulate'
type TaskSource='city'|'import'|'add'|'move'|'reset'|'edit'|'slider'|'scenario'
// Only a new online analysis can carry a point draft. Refreshes use the
// existing network, with a distinct action for a confirmed anchor change.
type AnalysisJob=
  | {source:'city',target:AnalysisTarget,sites?:InitialSites,projectDefaults?:OnlineInput['projectDefaults'],network?:never}
  | {source:'import'|'add'|'move'|'anchor',network:Network}
// One active writer. Keep the locks used by the controls derived from its identity.
function activity(task?:Task,taskSource?:TaskSource){
  return {task,taskSource,busy:!!task&&task!=='simulate',pending:task==='simulate'}
}
export type Topic='overview'|'heat'|'value'|'rivals'|'flow'|'delta'|'amenities'
export type Leg={path:[number,number][],seconds:number,meters:number|null,checks:string[],
  segments?:{path:[number,number][],instruction:string,walkType?:string,label?:string,seconds?:number,meters?:number,road?:string}[],alternatives?:Leg[]}
export type Tour={step:number,initial:Data,check:Inspection,
  saved:Pick<State,'data'|'history'|'messages'|'defaults'|'probe'|'focusSite'|'tally'|'topic'|'panel'|'heatScope'|'deltaAgainst'|'focus'|'view'>}
type ScenarioFocus={focusSite?:string,probe?:Inspection}
type HistoryEntry=ScenarioFocus & {data:Data}
type State={
  history:HistoryEntry[],reviewSite?:string,focusSite?:string,probe?:Inspection,tour?:Tour,
  applyReview:()=>void,previewScenario:(site:string,wait:number,rent?:number)=>void,openReview:(site:string)=>void,
  reviewError?:string,cancelReview:()=>void,
  saveField:(site:string,wait:number,note:string,offer?:{rent:number,closed:boolean})=>void,
  undo:()=>void,startTour:()=>Promise<void>,endTour:()=>void,nextTour:()=>void,
  topic:Topic,heatScope?:HeatScope,tally?:Footfall,deltaAgainst?:'baseline'|'other',focus?:{id:string,site?:string,group?:string},preview?:Data,industryChoice?:Industry,
  switchIndustry:(id:Industry)=>Promise<boolean>,
  // data is a complete, committed calculation. Only controls read the draft.
  data?:Data, draft?:Settings, pending:boolean, defaults?:Settings, config?:Config,
  settingsTab?:'assistant',llmConfig:ModelConfig,
  storageMode:StorageMode,storageBusy:boolean,storageError:string,
  migrateStorage:(mode:StorageMode)=>Promise<boolean>,
  manageModel:(action:'test'|'save'|'clear',input?:ModelInput,signal?:AbortSignal)=>Promise<void>,
  opening?:Data,mapEpoch:number,checking:boolean,onlineError:string,onlineField?:string,
  onlineTarget?:AnalysisTarget,
  checks:Partial<Record<'web'|'js'|'poi'|'walking'|'mcp',string>>,
  connect:(input:OnlineInput,start:boolean)=>Promise<boolean>,clearOnline:()=>Promise<void>,returnDemo:()=>void,
  mapReady:(epoch:number,error?:OnlineError)=>void,
  view:View,panel:'chat'|'map'|'result',modal?:Module, mode:Mode,
  place?:{city:string,area:string},evidence?:{direct?:Leg|null,legs?:Leg[],seconds:number,meters:number,mcpFirstLegSeconds?:number,steps:string[],warnings:string[],tools:string[],calls?:number,stopReason?:Network['stopReason']},routeError?:string,
  active?:string,hovered?:string,routeId?:string,temp?:Point,visible?:string[], messages:Message[],
  task?:Task,taskSource?:TaskSource,tip:string,tipKind:TipKind,tipId:number,progress:string,busy:boolean,failure:string,
  routeAttempt:number,retryRoute:()=>void,
  init:()=>Promise<void>,run:(job:AnalysisJob)=>Promise<boolean>,
  change:(patch:Partial<Settings>,successMessage?:string,scenario?:boolean,commit?:ScenarioFocus & {tour?:Tour})=>void,ask:(q:string)=>Promise<boolean>,
  goto:(view:View)=>void,show:(modal?:Module,active?:string)=>void,traceRoute:(routeId:string,siteId:string)=>void,
  toast:(s:string,kind?:TipKind)=>void
}
let request:AbortController|undefined,timer=0,hide=0,simulationStart=0
let lastDemo:(HistoryEntry & {messages:Message[],history:HistoryEntry[]})|undefined
export const compactLayout=window.matchMedia('(max-width:1000px)')
export function chatVisible({modal,view,panel}:Pick<State,'modal'|'view'|'panel'>,mobile=compactLayout.matches){
  return !modal&&view==='desk'&&(!mobile||panel==='chat')
}

// One writer for the current calculation. Abort also invalidates delayed
// callbacks and offline imports which can't be cancelled at the transport.
function begin(){
  clearTimeout(timer)
  request?.abort()
  request=new AbortController()
  return request.signal
}
const err=(e:unknown)=>e instanceof DOMException&&e.name==='TimeoutError'?'连接服务超时，请检查网络后重试':
  e instanceof TypeError?'连接分析服务失败，请检查网络后重试':
  e instanceof SyntaxError?'分析响应不完整，请重试':e instanceof Error&&e.message?e.message:'请求失败，请重试'
const clearSelection={
  modal:undefined,settingsTab:undefined,active:undefined,hovered:undefined,routeId:undefined,evidence:undefined,
  routeError:undefined,place:undefined,mode:'pan',temp:undefined,visible:undefined,reviewSite:undefined,reviewError:undefined
} as const
const clearScenario={history:[] as HistoryEntry[],probe:undefined,focusSite:undefined,tour:undefined}
function remember({history,focusSite,probe}:State,previous:Data,next:Settings){
  if(JSON.stringify(previous.settings)===JSON.stringify(next))return history
  // A relative follow-up ("one more second") must refer to the shop at
  // this point in the conversation, even after a later edit is undone.
  return [...history.slice(-19),{data:previous,focusSite,probe}]
}
function saveDemo(data:Data,{messages,history,probe,focusSite}:State){
  return {data,messages:messages.filter(m=>m.a),history,probe,focusSite}
}

async function analyze(job:AnalysisJob,settings:Settings,signal:AbortSignal,progress:(stage:string)=>void):Promise<Data>{
  const {network}=job
  if(standAlone)return api<Data>('analyze',{network,settings},signal)
  const source=network?.source??'live'
  const input=job.source==='city'?{...job.target,...job.sites}:{network,industry:job.network.industry}
  const res=await fetch('/api/analyze',{
    method:'POST',headers:headers(source==='live'?useApp.getState().config:undefined),signal,
    body:JSON.stringify({settings,source,...input})
  })
  if(!res.ok)throw await responseError(res)
  const interrupted='分析中断，保留上一次结果'
  if(!res.body)throw new Error(interrupted)
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer='',result:Data|undefined
  try{
    while(true){
      const {done,value}=await reader.read()
      signal.throwIfAborted()
      buffer+=value??''
      const lines=buffer.split('\n')
      buffer=done?'':lines.pop()!
      for(const line of lines){
        if(!line.trim())continue
        const event=JSON.parse(line)
        if(event.error)throw new OnlineError(event.error,event.code,event.field)
        if(event.stage)progress(event.stage)
        if(event.preview?.network?.source==='live'&&event.preview?.result?.best&&!signal.aborted)ui({preview:event.preview})
        if(event.data)result=event.data
      }
      if(done)break
    }
  }finally{
    void reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
  if(result?.network?.source!==source||!result.settings||!result.result)throw new Error(interrupted)
  return result
}

function freshMap(epoch:number){
  return {mapEpoch:epoch+1,heatScope:undefined,tally:undefined}
}
function backToDemo(message='',keepDialog=false){
  const state=useApp.getState()
  const snapshot=state.data?.network.source==='demo'?saveDemo(state.data,state):lastDemo
  begin()
  clearTimeout(hide)
  ui({...clearSelection,...clearScenario,...snapshot,...activity(),panel:'map',view:'desk',tip:'',progress:'',draft:undefined,
    checking:false,opening:undefined,topic:"overview",focus:undefined,preview:undefined,industryChoice:undefined,defaults:snapshot?defaultsFor(snapshot.data.network.industry,state.defaults):state.defaults,...freshMap(state.mapEpoch),onlineError:message,onlineField:undefined,
    ...(keepDialog&&state.modal==='city'?{modal:'city' as const,place:state.place}:{})})
  if(!snapshot)void state.init()
}

// If the first status lookup failed, retry on explicit submission. Never guess
// a deployment's storage policy or restore old credentials on a failed lookup.
async function credentialsForSubmit(signal?:AbortSignal){
  let {config,storageMode}=useApp.getState()
  if(typeof config?.publicMode!=='boolean'){
    config=await api<Config>('status',undefined,signal)
    signal?.throwIfAborted()
    if(typeof config?.publicMode!=='boolean')throw new Error('未能确认密钥保存方式，请刷新页面后重试。')
    storageMode=(config.publicMode?publicKeys:localKeys).getMode()
    ui({config,storageMode,llmConfig:modelStatus(config)})
  }
  const keys=config.publicMode?publicKeys:localKeys
  const storage=config.publicMode?'session':storageMode
  return {keys,storage,cache:storageMode==='browser'&&keys.getMode()==='browser'}
}

function refreshConfig(signal:AbortSignal){
  void api<Config>('status',undefined,signal).catch(()=>offlineConfig).then(async config=>{
    const next=await syncCredentials(config,signal).catch(()=>config)
    if(!signal.aborted)ui({config:next,llmConfig:modelStatus(next)})
  })
}
async function syncCredentials(status:Config,signal?:AbortSignal,modelOnly=false):Promise<Config>{
  if(standAlone||signal?.aborted||typeof status.publicMode!=='boolean')return status
  const keys=status.publicMode?publicKeys:localKeys
  if(!status.publicMode&&(status.amap?.persisted||status.llmConfig?.persisted)){
    keys.clearAmap();keys.clearLlm();keys.setMode('local')
    ui({storageMode:'local',storageError:''})
    return status
  }
  const storageMode=keys.getMode()
  ui({storageMode,storageError:''})
  if(storageMode!=='browser')return status
  const storage=status.publicMode?'session':'browser'
  let next=status
  let error=''
  const cachedAmap=modelOnly?undefined:keys.readAmap()
  if(next.amap?.source!=='session'&&cachedAmap){
    try{
      next=await readJSON<Config>('amap/config',{method:'POST',headers:headers(),body:JSON.stringify({...cachedAmap,storage}),signal})
    }catch(e){
      if(signal?.aborted)return next
      if(!status.publicMode)keys.clearAmap()
      error=status.publicMode?'未能恢复高德密钥，请刷新页面重试。':'浏览器缓存的密钥已失效，请重新配置。'
    }
  }
  if(signal?.aborted||next.publicMode!==status.publicMode||keys.getMode()!=='browser')return next
  const cachedLlm=keys.readLlm()
  if(next.llmConfig?.source!=='session'&&cachedLlm){
    try{
      const result=await readJSON<{llm:boolean,model:string,llmConfig:ModelConfig}>('llm/config',{
        method:'POST',headers:llmHeaders(next),body:JSON.stringify({...cachedLlm,storage}),signal})
      next={...next,llm:result.llm,model:result.model,llmConfig:result.llmConfig}
    }catch(e){
      if(signal?.aborted)return next
      if(!status.publicMode)keys.clearLlm()
      error=status.publicMode?error+'未能恢复模型密钥，请刷新页面重试。':'浏览器缓存的密钥已失效，请重新配置。'
    }
  }
  if(error){
    ui({storageError:error})
    useApp.getState().toast(error,'error')
  }
  return next
}
function fallback(e:OnlineError){
  const state=useApp.getState()
  const message=e.message+(state.data?.network.source==='demo'?' 当前仍为合成演示。':' 已返回合成演示。')
  backToDemo(message,true)
  ui({checks:{},onlineField:e.field})
  // An expired or replaced session must be re-read before the next explicit attempt.
  if(e.code==='config')refreshConfig(request!.signal)
}

function verified(current:State['checks'],network:Network){
  const stamp=checkedAt()
  const ran=(part:string)=>network.tools.some(name=>name.includes(part))
  return {...current,
    ...(ran('Web · ')?{web:stamp}:{}),...(ran('place/around')?{poi:stamp}:{}),
    ...(ran('v3/distance')?{walking:stamp}:{}),...(ran('MCP · maps_')?{mcp:stamp}:{})}
}

function defaultsFor(kind:Industry,base?:Settings){
  return base?{...base,...profiles[kind].finance,days:30,closed:[],exclude:[],rents:{},weights:{},business:undefined,limits:undefined,waitSeconds:{},reviews:[],fieldNotes:{},observedSites:[],strategy:'coverage' as const,priorities:{coverage:60,amenities:20,competition:20}}:base
}
export const useApp=create<State>((set,get)=>({
  ...clearScenario,
  topic:'overview',view:'desk',panel:'map',mode:'pan',messages:[],tip:'',tipId:0,tipKind:'info',
  checking:false,onlineError:'',checks:{},mapEpoch:0,llmConfig:localModel,
  storageMode:standAlone?'local':'session',storageBusy:false,storageError:'',
  progress:'',...activity(),failure:'',routeAttempt:0,
  async init(){
    const {data:previous,messages}=get()
    if(get().task==='init'||get().task==='restore')return
    const signal=begin()
    const restore=previous?presentation(190,signal):undefined
    clearTimeout(hide)
    set({...clearSelection,...activity(previous?'restore':'init'),draft:undefined,tip:'',failure:'',checking:false,opening:undefined,
      progress:previous?'正在恢复杭州示例':'',messages:messages.filter(m=>m.a)})
    try{
      const [data,config]=await Promise.all([api<Data>('demo',undefined,signal),
        api<Config>('status',undefined,standAlone?signal:AbortSignal.any([signal,AbortSignal.timeout(4000)])).catch(()=>undefined)])
      if(restore)await restore()
      let status=config
      if(status&&!standAlone)status=await syncCredentials(status,signal).catch(()=>status)
      if(signal.aborted)return
      lastDemo={data,messages:[],history:[]}
      set({...clearSelection,...clearScenario,data,config:status??offlineConfig,defaults:data.settings,preview:undefined,topic:'overview',focus:undefined,industryChoice:undefined,progress:'',...activity(),
        llmConfig:modelStatus(status),
        onlineError:config?'':'未能读取在线配置。已加载合成演示，可在设置中重新配置。',
        checks:status?.amap?.revision===get().config?.amap?.revision?get().checks:{},
        ...freshMap(get().mapEpoch),onlineTarget:undefined,
        messages:[],panel:'map',view:'desk'})
      if(previous)get().toast('已恢复杭州通勤示例','success')
    }catch(e){
      if(signal.aborted)return
      const message=err(e)
      set({progress:'',...activity(),failure:previous?'':message})
      if(previous)get().toast('未能恢复示例，已保留原方案。'+message,'error')
    }
  },
  async switchIndustry(industry){
    const {data,busy,pending,checking,tour}=get()
    if(!data||busy||pending||checking||tour||(!data.network.customProfile&&data.network.industry===industry))return false
    const {network,settings}=data
    if(network.source==='live'){
      set({industryChoice:industry})
      get().show('city')
      return true
    }
    const signal=begin()
    set({...clearSelection,...activity('restore'),progress:'正在切换'+profiles[industry].name+'场景'})
    try{
      const next=await api<Data>('demo?industry='+industry,undefined,signal)
      const defaults=next.settings
      next.settings={...defaults,budget:settings.budget,count:settings.count,strategy:settings.strategy}
      next.result=await api<Data['result']>('simulate',{network:next.network,settings:next.settings},signal)
      signal.throwIfAborted()
      lastDemo={data:next,messages:[],history:[]}
      set({...clearSelection,...clearScenario,...activity(),data:next,defaults,messages:[],progress:'',focus:undefined,topic:'overview',view:'desk',panel:'map',...freshMap(get().mapEpoch)})
      return true
    }catch(e){
      if(!signal.aborted){set({...activity(),progress:''});get().toast(err(e),'error')}
      return false
    }
  },
  returnDemo(){backToDemo()},
  async manageModel(action,input,signal){
    if(standAlone)throw new Error('离线时仅支持本地分析。')
    // Do not replace the map config or interrupt a pending POI / walking request.
    const isTest=action==='test'
    try{
      const {keys,storage,cache}=await credentialsForSubmit(signal)
      const result=await readJSON<{llm?:boolean,model?:string,llmConfig?:ModelConfig}>('llm/'+(isTest?'test':'config'),{
        method:action==='clear'?'DELETE':'POST',headers:modelHeaders(),signal,
        body:action==='clear'?undefined:JSON.stringify(action==='save'?{...(input??{}),storage}:(input??{}))
      })
      signal?.throwIfAborted()
      if(!isTest){
        if(!result.llmConfig)throw new Error('未能读取模型配置，请刷新页面。')
        let storageError=''
        if(cache&&keys.getMode()==='browser'){
          if(action==='clear'){
            if(!keys.clearLlm())storageError='模型会话已清除，浏览器缓存清除失败。请手动清除本站数据。'
          }
          else if(input){
            const stored={apiKey:input.apiKey.trim(),baseUrl:(result.llmConfig.baseUrl??input.baseUrl).trim(),
              model:(result.model??input.model).trim()}
            if(!keys.writeLlm(stored)){
              if(keys===publicKeys)keys.clearLlm()
              storageError='浏览器无法保存密钥，请检查本地存储权限后重试。'
            }
          }
        }
        set({llmConfig:result.llmConfig,storageError})
      }
    }catch(e){
      if(e instanceof OnlineError&&e.code==='model_changed')await refreshModel(signal)
      throw new Error(err(e))
    }
  },
  async migrateStorage(mode){
    const state=get()
    if(standAlone||typeof state.config?.publicMode!=='boolean'||state.storageBusy||state.busy||state.pending||state.checking)return false
    if(mode===state.storageMode){set({storageError:''});return true}
    if(state.config.publicMode){
      if(mode==='local')return false
      // Never export existing session credentials. Only newly entered keys can
      // be cached after consent. Leaving browser mode keeps both sessions.
      const amapCleared=publicKeys.clearAmap()
      const llmCleared=publicKeys.clearLlm()
      if(!amapCleared||!llmCleared||!publicKeys.setMode(mode)){
        set({storageError:'无法更新浏览器缓存，请检查本地存储权限或手动清除本站数据。'})
        return false
      }
      set({storageMode:mode,storageError:''})
      get().toast(mode==='browser'?'已启用浏览器缓存，已有密钥需重新填写后才能缓存。':'已清除浏览器缓存，保留本次会话。','success')
      return true
    }
    if(mode==='session')return false
    if(mode==='browser'&&!storageAvailable()){
      set({storageError:'当前浏览器禁用了本地存储，仅可使用本机保存。'})
      return false
    }
    const signal=begin()
    const {clearAmap,clearLlm,readAmap,readLlm,setMode,writeAmap,writeLlm}=localKeys
    set({storageBusy:true,storageError:''})
    let wroteAmap=false,wroteLlm=false
    try{
      if(mode==='browser'){
        const exported=await readJSON<{amap:StoredAmap|null,llm:StoredLlm|null}>('storage/export',{
          method:'POST',headers:headers(state.config),body:'{}',signal})
        signal.throwIfAborted()
        const {amap,llm}=exported
        if(!amap&&!llm)throw new Error('当前没有可迁移的密钥，请先保存密钥配置。')
        if(amap){
          if(!writeAmap(amap))throw new Error('浏览器无法保存密钥，请检查本地存储权限后重试。')
          wroteAmap=true
        }
        if(llm){
          if(!writeLlm(llm))throw new Error('浏览器无法保存密钥，请检查本地存储权限后重试。')
          wroteLlm=true
        }
        let next:Config
        try{
          next=await readJSON<Config>('storage/mode',{
            method:'POST',headers:headers(state.config),body:JSON.stringify({mode:'browser'}),signal})
          signal.throwIfAborted()
        }catch(e){
          if(wroteAmap)clearAmap()
          if(wroteLlm)clearLlm()
          throw e
        }
        setMode('browser')
        set({storageMode:'browser',config:next,llmConfig:modelStatus(next)})
        get().toast('已切换为浏览器缓存保存','success')
        return true
      }
      const amap=readAmap()
      const llm=readLlm()
      if(!amap&&!llm)throw new Error('浏览器缓存中没有可迁移的密钥。')
      const next=await readJSON<Config>('storage/mode',{
        method:'POST',headers:headers(state.config),signal,
        body:JSON.stringify({mode:'local',...(amap?{amap}:{}),...(llm?{llm}:{})})})
      signal.throwIfAborted()
      clearAmap();clearLlm();setMode('local')
      set({storageMode:'local',config:next,llmConfig:modelStatus(next)})
      get().toast('已迁移到本机保存，浏览器缓存已清除','success')
      return true
    }catch(e){
      if(!signal.aborted)set({storageError:err(e)})
      return false
    }finally{
      set({storageBusy:false})
    }
  },
  async clearOnline(){
    if(standAlone||get().checking||get().busy||get().pending)return
    const signal=begin()
    set({checking:true,onlineError:'',storageError:''})
    try{
      const {keys,cache}=await credentialsForSubmit(signal)
      const config=await readJSON<Config>('amap/config',{method:'DELETE',headers:headers(get().config),signal})
      if(signal.aborted)return
      const storageError=cache&&!keys.clearAmap()?'高德会话已清除，浏览器缓存清除失败。请手动清除本站数据。':''
      set({config,checks:{},onlineTarget:undefined,storageError})
      backToDemo('',true)
      get().toast(config.live?'配置已清除，可使用服务端默认配置':'配置已清除','success')
    }catch(e){
      if(!signal.aborted){
        if(e instanceof OnlineError&&e.needsConfig)fallback(e)
        else set({checking:false,onlineError:err(e)})
      }
    }
  },
  async connect(input,start){
    if(standAlone||get().checking||get().busy||get().pending)return false
    const {city,area,centerPoiId,options,webKey,jsKey,securityCode}=input
    const oldKey=get().config?.jsKey
    const signal=begin()
    set({checking:true,onlineError:'',onlineField:undefined,storageError:'',tip:''})
    try{
      const {keys,storage,cache}=await credentialsForSubmit(signal)
      let config=get().config
      if(webKey||jsKey||securityCode||!config?.live||!config.amap||
          Object.entries(options).some(([k,v])=>config?.amap?.options[k as keyof typeof options]!==v)){
        config=await readJSON<Config>('amap/config',{method:'POST',headers:headers(config),
          body:JSON.stringify({webKey,jsKey,securityCode,options,storage}),signal})
        signal.throwIfAborted()
        let storageError=''
        if(cache&&keys.getMode()==='browser'){
          const submitted=Boolean(webKey||jsKey||securityCode)
          const cached=submitted
            ? {webKey:(webKey??'').trim(),jsKey:(jsKey??'').trim(),securityCode:(securityCode??'').trim(),options}
            : keys.readAmap()
          if(cached&&!keys.writeAmap({...cached,options})){
            if(keys===publicKeys)keys.clearAmap()
            storageError='浏览器无法保存密钥，请检查本地存储权限后重试。'
          }
        }
        set({config,checks:{},storageError})
      }
      if(!config.live||!config.jsKey)throw new OnlineError('请补全高德 Web 服务 Key、JS API Key 和安全密钥。','config')
      if(start){
        set({checking:false})
        return get().run({source:'city',target:{city,area,centerPoiId,industry:input.industry,customProfile:input.customProfile},sites:input.sites,projectDefaults:input.projectDefaults})
      }
      await onlineApi('amap/test',{city,area},signal)
      signal.throwIfAborted()
      set({checks:{...get().checks,web:checkedAt(),poi:checkedAt()}})
      await testMap(config.jsKey,signal)
      signal.throwIfAborted()
      set({checking:false,checks:{...get().checks,js:checkedAt()},
        ...(get().data?.network.source==='live'&&oldKey!==config.jsKey?freshMap(get().mapEpoch):{})})
      get().toast('Web 服务、地点搜索和 JS 地图已通过核验','success')
      return true
    }catch(e){
      if(!signal.aborted){
        if(e instanceof OnlineError&&(e.needsConfig||e.code==='map'))fallback(e)
        else set({checking:false,onlineError:err(e)})
      }
      return false
    }
  },
  mapReady(epoch,error){
    const state=get()
    if(state.mapEpoch!==epoch||state.task==='restore')return
    if(error){fallback(error);return}
    const opened=state.opening
    const checks={...state.checks,js:checkedAt()}
    if(!opened){set({checks});return}
    if(state.onlineTarget)discardSiteDraft(state.onlineTarget)
    set({...clearSelection,...clearScenario,data:opened,opening:undefined,topic:"overview",preview:undefined,focus:undefined,industryChoice:undefined,defaults:opened.network.customProfile?opened.settings:defaultsFor(opened.network.industry,state.defaults),messages:[],progress:'',...activity(),
      onlineError:'',checks:verified(checks,opened.network)})
    const mcpWarning=opened.network.warnings.find(item=>item.includes('MCP')&&item.includes('改用'))
    if(mcpWarning)get().toast('已进入在线演示。'+mcpWarning,'warning')
    else get().toast('已切换到在线演示，地图与步行数据已更新','success')
  },
  toast(tip,tipKind='info'){
    clearTimeout(hide)
    const tipId=get().tipId+1
    set({tip,tipKind,tipId})
    hide=window.setTimeout(()=>{if(get().tipId===tipId)set({tip:''})},4200)
  },
  goto(view){
    if(get().opening)return
    set({...clearSelection,view,panel:'map',tip:''})
  },
  show(modal,active){
    const {temp,visible}=get()
    if(get().tour&&modal&&['city','cost','import','options','add','footfall','offers'].includes(modal)){
      get().toast('演示使用固定条件。退出演示后可编辑自己的方案。','info')
      return
    }
    if(get().checking){
      begin()
      set({checking:false})
    }
    set({...clearSelection,modal,active:modal==='city'?undefined:active,tip:'',
      settingsTab:modal==='city'&&active==='assistant'?'assistant':undefined,
      industryChoice:modal==='city'?get().industryChoice:undefined,temp:modal==='add'?temp:undefined,
      visible:modal==='comparison'||modal==='site'?visible:undefined})
  },
  traceRoute(routeId,active){set({...clearSelection,view:'desk',panel:'map',routeId,active,modal:'route',tip:'',routeAttempt:get().routeAttempt+1})},
  retryRoute(){
    const {modal,routeError,routeAttempt}=get()
    if(modal==='route'&&routeError)set({routeError:undefined,evidence:undefined,routeAttempt:routeAttempt+1,tip:''})
  },
  async run(job){
    const {network}=job
    const {data,busy,pending}=get()
    if(!data||busy||pending||get().tour)return false
    const live=!network||network.source==='live'
    if(live&&(!get().config?.live||standAlone)){
      if(job.source==='anchor')set({onlineError:'请先完成高德在线配置。原落点和方案已保留。',modal:undefined})
      else fallback(new OnlineError('请先完成高德在线配置。','config'))
      return false
    }
    if(live&&data.network.source==='demo')lastDemo=saveDemo(data,get())
    const signal=begin()
    const kind=job.source==='city'?job.target.industry:job.network.industry
    const newTarget=job.source==='city'?job.target:undefined
    const switched=newTarget&&samplingKey(newTarget)!==samplingKey(data.network)
    const settings=network?pruneEvidence(data,network):{...data.settings,
      ...(switched?{...profiles[kind].finance,days:30,priorities:{coverage:60,amenities:20,competition:20}}:{}),
      ...(job.source==='city'?job.projectDefaults:{}),
      ...(newTarget?.customProfile?{priorities:newTarget.customProfile.priorities}:{}),
      strategy:data.settings.strategy==='profit'?'coverage' as const:data.settings.strategy,
      closed:[],exclude:[],rents:{},weights:{},business:undefined,limits:undefined,waitSeconds:{},reviews:[],fieldNotes:{},observedSites:[]}
    const source=job.source==='anchor'?'move':job.source
    const reveal=presentation(source==='city'?320:220,signal)
    const progress={city:'正在准备商圈分析',import:'正在导入门店并重算',add:'正在计算新候选点的覆盖范围',move:'正在更新点位和步行路径'}[source]
    set({...clearSelection,...activity('analyze',source),preview:undefined,progress,panel:'map',tip:'',
      ...(live?{view:'desk',onlineError:''}:{}),
      ...(job.source==='city'?{onlineTarget:job.target}:{})})
    try{
      const next=await analyze(job,settings,signal,progress=>{
        if(!signal.aborted)set({progress})
      })
      await reveal()
      if(signal.aborted)return false
      if(live&&!network){
        // Stage the network for the map only. Results, report and mode stay on the
        // previous committed calculation until the SDK and proxy both respond.
        set({...clearSelection,opening:next,...freshMap(get().mapEpoch),view:'desk',panel:'map',progress:'正在核验高德地图与 JS 授权'})
        return true
      }
      set({...clearSelection,...clearScenario,data:next,messages:[],focus:undefined,progress:'',...activity(),
        ...(live?{checks:verified(get().checks,next.network)}:{})})
      get().toast('已重新计算步行路径和开店组合','success')
      return true
    }catch(e){
      if(!signal.aborted){
        if(live&&e instanceof OnlineError&&e.needsConfig){
          if(job.source!=='anchor')fallback(e)
          else{
            set({...activity(),preview:undefined,progress:'',checks:{},onlineField:e.field,
              onlineError:e.message+' 原落点和方案已保留，请在设置中重新核验高德配置。'})
            if(e.code==='config')refreshConfig(signal)
          }
        }
        else if(live)set({preview:undefined,progress:'',...activity(),onlineError:err(e)+(data.network.source==='live'?' 在线结果未刷新，已保留上次方案。':' 当前仍为合成演示。')})
        else{
          set({progress:'',...activity()})
          get().toast(err(e),'error')
        }
      }
      return false
    }
  },
  async startTour(){
    const {data,busy,pending,checking,tour,history,messages,defaults,probe,focusSite,tally,topic,panel,heatScope,deltaAgainst,focus,view}=get()
    if(!data||data.network.source!=='demo'||busy||pending||checking||tour)return
    const signal=begin()
    set({...activity('restore'),tip:'',progress:'载入演示案例'})
    try{
      const initial=await api<Data>('demo',undefined,signal)
      if(signal.aborted)return
      const check=initial.result.inspections[0]
      if(!check?.after||check.testWait==null)throw new Error('当前样板缺少可演练的临界路线。')
      set({...clearSelection,...clearScenario,...activity(),...freshMap(get().mapEpoch),
        data:initial,defaults:initial.settings,probe:check,messages:[],progress:'',topic:'delta',deltaAgainst:'baseline',focus:undefined,
        view:'desk',panel:compactLayout.matches?'chat':'map',tour:{step:0,initial,check,saved:{data,history,messages,defaults,probe,focusSite,tally,topic,panel,heatScope,deltaAgainst,focus,view}}})
    }catch(e){
      if(!signal.aborted){set({...activity(),progress:''});get().toast(err(e),'error')}
    }
  },
  endTour(){
    const {tour,mapEpoch}=get()
    if(!tour)return
    begin()
    set({...clearSelection,...activity(),...freshMap(mapEpoch),...tour.saved,tip:'',draft:undefined,
      opening:undefined,tour:undefined,progress:''})
  },
  nextTour(){
    const {data,tour,busy,pending}=get()
    if(!tour||!data||busy||pending)return
    const {step,check}=tour
    const next={...tour,step:step+1}
    if(step===5){get().goto('report');return}
    if(step===0){set({tour:next,topic:'overview'});return}
    const site=check.site, trigger=check.testWait
    const cap=data.result.finance.find(f=>f.id===site)?.threshold
    const quote=step===3&&cap!=null?cap+1:step===4?cap:undefined
    if(trigger==null||trigger<=0||(step>=3&&quote==null)){
      get().toast('当前样板无法复算这个临界值，请退出演示并核对条件。','warning')
      return
    }
    // Do not advance the narrative until this precise scenario has committed.
    const settings=scenarioSettings(data.settings,site,step===1?trigger-1:trigger,quote??undefined)
    get().change(settings,undefined,true,{tour:next})
  },
  openReview(site){
    const {data,busy,pending}=get()
    if(!data||busy||pending||get().tour||![...data.network.candidates,...data.network.stores].some(p=>p.id===site))return
    set({...clearSelection,reviewSite:site,tip:''})
  },
  cancelReview(){
    const {reviewSite,pending}=get()
    if(!reviewSite)return
    if(pending)begin()
    set({reviewSite:undefined,reviewError:undefined,draft:undefined,...activity()})
  },
  saveField(site,wait,note,offer){
    const {data,reviewSite,busy,pending}=get()
    if(!data||!reviewSite||busy||pending||get().tour)return
    const candidate=data.network.candidates.some(p=>p.id===site)
    if(candidate ? !offer : !data.network.stores.some(p=>p.id===site))return
    if(!Number.isInteger(wait)||wait<0||wait>3600||note.length>160){
      set({reviewError:'等待时间需为 0 至 3600 整秒，备注最多 160 字。'})
      return
    }
    const terms=candidate?offer:undefined
    const settings=scenarioSettings(data.settings,site,wait,terms?.rent,{note,closed:terms?.closed})
    get().change(settings,'已应用 '+site+' 店记录并重新选址',true,{focusSite:site})
  },
  previewScenario(site,wait,rent){
    const {data,draft,busy,probe}=get()
    if(!data||busy||get().tour||![...data.network.candidates,...data.network.stores].some(p=>p.id===site))return
    if(rent!==undefined&&!data.network.candidates.some(p=>p.id===site))return
    const check=probe?.site===site?probe:data.result.inspections.find(item=>item.site===site)
    set({...clearSelection,view:'desk',topic:'overview',focus:undefined})
    get().change(scenarioSettings(draft??data.settings,site,wait,rent),undefined,true,{probe:check,focusSite:site})
  },
  applyReview(){
    const {data,modal,active,routeId,evidence,pending,busy}=get()
    if(!data||data.network.source!=='live'||modal!=='route'||busy||pending||!active)return
    const row=data.result.routes.find(x=>x.id===routeId)
    const {exits,offices,stores,candidates}=data.network
    const start=exits.find(p=>p.id===row?.exit),end=offices.find(p=>p.id===row?.office)
    const point=[...candidates,...stores].find(p=>p.id===active)
    const direct=evidence?.direct?.seconds,legs=evidence?.legs
    if(!row||!start||!point||!end||!direct||direct>900||legs?.length!==2||
        ![direct,...legs.map(x=>x.seconds)].every(t=>Number.isFinite(t)&&t>0&&t<=86400)||
        legs[0].seconds+legs[1].seconds<direct-1){
      get().toast('复核数据不完整、用时矛盾或直达已超过 15 分钟。请核查入口并重新取样。','warning')
      return
    }
    const review:RouteReview={exit:start.id,site:point.id,office:end.id,first:legs[0].seconds,
      second:legs[1].seconds,direct,coords:pointSignature([start,point,end])}
    const reviews=(data.settings.reviews??[]).filter(r=>r.exit!==start.id||r.site!==active||r.office!==end.id)
    set({...clearSelection,topic:'overview',focus:undefined,panel:compactLayout.matches?'result':'map'})
    get().change({reviews:[...reviews,review]},'已采用高德详细规划，原测距基线保留',true,
      {focusSite:active,probe:data.result.inspections.find(x=>x.routeId===routeId&&x.site===active)})
  },
  undo(){
    const {history,busy,pending}=get()
    const prior=history.at(-1)
    if(!prior||busy||pending||get().tour)return
    begin()
    set({...clearSelection,...prior,history:history.slice(0,-1),draft:undefined,topic:'overview',focus:undefined,tip:''})
    get().toast('已撤销上一步，恢复 '+label(currentPlan(prior.data)),'success')
  },
  change(patch,successMessage,scenario=false,commit){
    const {data,draft,busy,defaults,taskSource,tour,reviewSite}=get()
    if(!data||busy||tour&&!commit?.tour)return
    const settings=defaults&&patch===defaults?{...defaults}:{...(draft??data.settings),...patch}
    if(patch.rents&&!scenario&&patch!==defaults){
      settings.observedSites=(settings.observedSites??[]).filter(id=>settings.rents[id]===data.settings.rents[id])
    }
    const signal=begin()
    const source=patch===defaults?'reset':scenario?'scenario':successMessage?'edit':'slider'
    // Rapid slider events share a single visible loading interval. The 62 ms
    // input debounce is already part of that interval.
    if(!draft||source!=='slider'||taskSource!=='slider')simulationStart=performance.now()
    const reveal=presentation(scenario?0:source==='reset'?200:170,signal,simulationStart)
    set({draft:settings,...activity('simulate',source),tip:'',reviewError:undefined})
    timer=window.setTimeout(async()=>{
      try{
        const result=await api<Data['result']>('simulate',{network:data.network,settings},signal)
        await reveal()
        if(signal.aborted)return
        const next={...data,settings,result}
        // Keep the editable record and the previous focus until its calculation succeeds.
        set({data:next,history:remember(get(),data,settings),draft:undefined,...activity(),...commit,
          ...(reviewSite?{...clearSelection,view:'desk' as const,topic:'overview' as const,focus:undefined,
            panel:compactLayout.matches?'result' as const:'map' as const,
            probe:result.inspections.find(item=>item.site===commit?.focusSite)}:{}),
          ...(commit?.tour?{topic:'overview' as const,focus:undefined}:{}),
          ...(source==='reset'?{probe:undefined,focusSite:undefined}:{})})
        if(successMessage){
          const delta=scenarioSummary(currentPlan(data),currentPlan(next))
          get().toast(successMessage+(scenario?'。'+label(currentPlan(next))+'，'+delta.rent:''),'success')
        }
      }catch(e){
        if(signal.aborted)return
        const message='复算失败，已恢复上次参数。'+err(e)
        set({draft:undefined,...activity(),reviewError:reviewSite?message:undefined})
        if(!reviewSite)get().toast(message,'error')
      }
    },scenario?24:62)
  },
  async ask(q){
    const {data,busy,pending,messages}=get()
    q=q.trim()
    if(!q||!data||busy||pending||get().tour)return false
    const last=get().history.at(-1)?.data
    if(last&&/^(?:(?:刚刚|刚才|这次|推荐|方案|结果|推荐方案|请解释|为什么|为何|怎么|又|会|还是|没有|没|不|变|更换|换店|改选|了|的|变化|原因|是|什么|改|成|[A-Ta-t]|[+＋？?。！!\s]))+$/.test(q)&&
        /为什么|怎么|原因|为何/.test(q)&&/变|更换|换店|改选/.test(q)){
      const change=changeTrace(last,data)
      set({messages:[...messages,{q,a:change.title+'。'+change.reason+change.text+'，'+change.rent+'。'}]})
      return true
    }
    if(/^(?:请)?(?:撤销|回到上一步|退回上一步|撤回)(?:上一步|上次修改|刚才的修改)?[。！!？?]?$/.test(q)){
      const prior=get().history.at(-1)?.data
      if(prior)get().undo()
      set({messages:[...messages,{q,a:prior?'已恢复到 '+label(currentPlan(prior))+'，新增覆盖 '+currentPlan(prior).gain+' 条。':'当前已经是最初的方案。'}]})
      return true
    }
    const profile=q.match(/(?:切换|改成|换成|改为|换到|想开|切到)(?:到|为)?\s*(咖啡|茶饮|奶茶|便利店|正餐|快餐|烘焙|药店|水果店)/)
    if(profile){
      const id=(Object.keys(profiles) as Industry[]).find(k=>profiles[k].name===profile[1])??'tea'
      if(data.network.customProfile||id!==data.network.industry)return get().switchIndustry(id)
    }
    const signal=begin()
    const reveal=presentation(200,signal)
    set({...activity('chat'),tip:'',messages:[...messages,{q,a:''}]})
    try{
      const resp=await api<{text:string,result:Data['result'],settings:Settings,search?:State['place'],focusSite?:string|null,modelChanged?:boolean}>(
        'chat',{network:data.network,settings:data.settings,text:q,focusSite:get().focusSite},signal)
      if(resp.modelChanged)void refreshModel(signal)
      await reveal()
      if(signal.aborted)return false
      const key=resp.focusSite??undefined
      set({data:{...data,settings:resp.settings,result:resp.result},...activity(),focusSite:key,
        history:remember(get(),data,resp.settings),
        probe:key?(get().probe?.site===key?get().probe:data.result.inspections.find(x=>x.site===key)):undefined,
        messages:[...messages,{q,a:resp.text}],
        ...mapIntent(q,data),...(resp.search?{...clearSelection,place:resp.search,modal:'city' as const}:{})})
      if(!resp.search&&!chatVisible(get()))get().toast('助手已回复，可在选址助手中查看','success')
      return true
    }catch(e){
      if(!signal.aborted){
        set({...activity(),messages:[...messages,{q,a:err(e),error:true}]})
        if(!chatVisible(get()))get().toast('助手未能完成请求，可在对话中重新发送','error')
      }
      return false
    }
  }
}))
export const ui=useApp.setState

/** A preview is already a complete calculation. Only commit against the original data revision. */
export function adoptCalculation(before:Data,next:Data) {
  const state=useApp.getState()
  if(state.data!==before||state.busy||state.pending||state.tour||state.checking)throw Error('方案已变化，请重新预览')
  const history=remember(state,before,next.settings)
  ui({...clearSelection,data:next,history,draft:undefined,probe:undefined,focus:undefined,topic:'overview'})
}
export async function restoreDemo(industry:Industry,patch?:Partial<Settings>){
  const state=useApp.getState()
  if(state.busy||state.pending||state.checking||state.tour)throw Error('请先结束演示或等待当前计算完成')
  const signal=begin()
  ui({...activity('restore'),progress:'正在载入项目'})
  try{
    const seed=await api<Data>('demo?industry='+industry,undefined,signal)
    const settings={...seed.settings,...patch}
    const data={...seed,settings,result:await api<Data['result']>('simulate',{network:seed.network,settings},signal)}
    signal.throwIfAborted()
    lastDemo={data,messages:[],history:[]}
    ui({...clearSelection,...clearScenario,...activity(),...freshMap(state.mapEpoch),defaults:seed.settings,
      data,draft:undefined,topic:'overview',panel:'map',focus:undefined,progress:'',onlineTarget:undefined,messages:[],view:'desk'})
  }finally{
    if(!signal.aborted)ui({...activity(),progress:''})
  }
}

