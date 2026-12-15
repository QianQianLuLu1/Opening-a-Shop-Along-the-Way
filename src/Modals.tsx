import {useId,useRef,useLayoutEffect,useState,ReactNode,type InputHTMLAttributes} from 'react'
import {AnimatedNumber,Notice,useExit} from './MotionUI'
import {BusyLabel,Spinner,useActivity} from './Feedback'
import {play} from './motion'
import {presentation} from './timing'
import {Check, X,ArrowRight,RefreshCw,CircleAlert} from 'lucide-react'
import Papa from 'papaparse'
import {useApp,standAlone} from './store'
import {ComparisonTable,SiteEvidence} from './Decision'
import {allPoints,profiles,label,money,duration,Point,Settings} from './types'
import './dialogs.css'
import {Online,PlaceDetails} from './Online'
import {FootfallEditor} from './Footfall'
const titles={city:'演示模式与商圈',cost:'经营测算参数',help:'使用顺路开店',trace:'分析依据',import:'导入已有门店',site:'候选点详情',options:'模拟条件',comparison:'方案对比',point:'地图点位',route:'步行路线核对',add:'新增候选点',footfall:'分时人流记录'}
function ValidatedInput({title,...props}:InputHTMLAttributes<HTMLInputElement>&{title:string}){
 const id=useId()
 const ref=useRef<HTMLInputElement>(null)
 const [error,setError]=useState('')
 function validate(input:HTMLInputElement){
   const validity=input.validity
   setError(validity.valid?'':validity.badInput?'请输入有效数字':
     validity.valueMissing||validity.patternMismatch?'请填写'+title:
     validity.rangeUnderflow?'不能低于 '+input.min:validity.rangeOverflow?'不能超过 '+input.max:
     validity.stepMismatch?'请按 '+input.step+' 的间隔输入':input.validationMessage)
 }
 useLayoutEffect(()=>{
   if(error&&ref.current)validate(ref.current)
 },[props.value,error])
 return <label className="validated-field">
   {title}<input {...props} ref={ref} required aria-invalid={!!error} aria-describedby={error?id:undefined}
    pattern={props.type==='number'?undefined:'.*\\S.*'}
    onInvalid={e=>{
      e.preventDefault()
      const field=e.currentTarget
      validate(field)
      if(field===field.form?.querySelector('input:invalid')){
        field.focus()
        play(field,[{translate:'0px'},{translate:'-3px'},{translate:'2px'},{translate:'0px'}],205)
      }
    }}
    onBlur={e=>validate(e.currentTarget)}
    onChange={e=>{if(error)validate(e.currentTarget);props.onChange?.(e)}}/>
   {error&&<span role="alert" className="field-error" id={id}>{error}</span>}
 </label>
}
function Field({title,v,update,min=0,max=1000000,step=1}:{title:string,v:number,update:(n:number)=>void,min?:number,max?:number,step?:number}){
 return <ValidatedInput title={title} type="number" min={min} max={max} step={step} defaultValue={v} onChange={e=>update(+e.target.value)}/>
}
export default function Modals(){
 const state=useApp()
 const {item,closing}=useExit(state.modal?state:undefined)
 if(!item)return null
 return <ModalBody key={[item.modal,item.active,item.routeId].join('/')} state={item} closing={closing}/>
}
function ModalBody({state,closing}:{state:ReturnType<typeof useApp.getState>,closing:boolean}){
 const {modal,data,active,config,show,change,run,goto,routeId,routeAttempt,temp,visible,evidence,routeError,busy,pending}=state
 const locked=busy||pending||closing
 const {network:n,result:r,settings:s}=data!
 const [form,set]=useState(s)
 const [error,fail]=useState(''),[stores,load]=useState<Point[]>([])
 const dia=useRef<HTMLDialogElement>(null)
 const csvRequest=useRef<AbortController>()
 const [reading,setReading]=useState(false)
 const [drawnAttempt,setDrawnAttempt]=useState<number>()
 const demoRoute=modal==='route'&&n.source==='demo'
 const checkingRoute=modal==='route'&&(demoRoute?drawnAttempt!==routeAttempt:!routeError&&!evidence)
 useActivity(!closing&&(reading||checkingRoute))
 // The sample has its own local geometry. Let the two route legs draw while
 // the dialog holds their place, without making a provider request.
 useLayoutEffect(()=>{
   if(!demoRoute||closing)return
   const controller=new AbortController()
   const reveal=presentation(700,controller.signal)
   void reveal().then(()=>{
     const current=useApp.getState()
     if(!controller.signal.aborted&&current.modal==='route'&&current.routeAttempt===routeAttempt)setDrawnAttempt(routeAttempt)
   })
   return ()=>controller.abort()
 },[demoRoute,closing,routeAttempt])
 const edited=useRef<Partial<Settings>>({})
 const patch=(values:Partial<Settings>)=>{edited.current={...edited.current,...values};set({...form,...values})}
 const points=allPoints(n),point=points.find(p=>p.id===active)
 const [newPoint,edit]=useState(temp)
 const calc=r.finance.find(f=>f.id===active),single=r.singles.find(p=>p.ids[0]===active)
 const route=r.routes.find(t=>t.id===routeId)
 useLayoutEffect(()=>{
   const dialog=dia.current!
   if(closing){
     dialog.inert=true
     setReading(false)
     return
   }
   dialog.inert=false
   const opener=document.activeElement as HTMLElement|null
   dialog.showModal()
   const resize=()=>{
    const v=window.visualViewport
    dialog.style.setProperty('--available-h',(v?.height??window.innerHeight)+'px')
    dialog.style.setProperty('--keyboard',Math.max(0,window.innerHeight-(v?.height??window.innerHeight)-(v?.offsetTop??0))+'px')
   }
   resize()
   window.visualViewport?.addEventListener('resize',resize)
   return ()=>{
     csvRequest.current?.abort()
     csvRequest.current=undefined
     window.visualViewport?.removeEventListener('resize',resize)
     dialog.close()
     queueMicrotask(()=>{
       if(useApp.getState().modal)return
       const target=opener?.isConnected&&opener!==document.body&&!opener.matches(':disabled')&&opener.getClientRects().length?opener:document.querySelector<HTMLElement>('#main-panel')
       target?.focus({preventScroll:true})
     })
   }
 },[closing])
 function readCSV(input:HTMLInputElement){
   csvRequest.current?.abort()
   csvRequest.current=undefined
   load([]);fail('');setReading(false)
   const file=input.files?.[0]
   if(!file)return
   if(file.size>100000){input.value='';fail('文件超过 100 KB');return}
   const controller=new AbortController()
   csvRequest.current=controller
   const current=()=>!controller.signal.aborted&&csvRequest.current===controller&&useApp.getState().modal==='import'
   const reveal=presentation(500,controller.signal)
   setReading(true)
   const reject=(message:string)=>{
     if(!current())return
     csvRequest.current=undefined
     input.value=''
     setReading(false);fail(message)
   }
   // Keep the native read cancellable when a different file is selected.
   const reader=new FileReader()
   controller.signal.addEventListener('abort',()=>reader.abort(),{once:true})
   reader.onerror=()=>reject('文件读取失败，请重新选择')
   reader.onload=async()=>{
     if(!current())return
     const invalid='请核对表头、门店名称、经纬度及行数'
     let rows:Point[]
     try{
       const result=Papa.parse<Record<string,string>>(String(reader.result),{header:true,skipEmptyLines:'greedy'})
       if(result.errors.length||!result.data.length||result.data.length>40)return reject(invalid)
       rows=result.data.map((a,i)=>({id:'S'+(i+1),name:a.name?.trim(),lng:+a.lng,lat:+a.lat,rent:0}))
       if(rows.some(a=>!a.name||a.name.length>100||!(a.lng>=73&&a.lng<=136&&a.lat>=3&&a.lat<=54)))return reject(invalid)
     }catch{return reject(invalid)}
     await reveal()
     if(!current())return
     csvRequest.current=undefined
     setReading(false);load(rows)
   }
   reader.readAsText(file,'UTF-8')
 }
 function apply(){if(!locked&&Object.values(form.priorities).some(Boolean)){change(edited.current,'已按新条件重新测算');show()}}
 function submit(text:string){return <button className="primary" type="submit" disabled={locked}>{text}<ArrowRight size={15}/></button>}
 const line=(x:string,y:ReactNode)=><div className="d-row" key={x}><span>{x}</span><b>{y}</b></div>
 const field=(key:'budget'|'count'|'limit'|'price'|'variable'|'fixed'|'days'|'orders',title:string,min=0,max=1000000,step=1)=>
  <Field key={key} title={title} v={s[key]} min={min} max={max} step={step} update={v=>patch({[key]:v})}/>
 let content:ReactNode
 if(modal==='city')content=<Online state={state} closing={closing}/>
 else if(modal==='footfall')content=<FootfallEditor network={n} disabled={locked}/>
 else if(modal==='trace')content=<>
  <p>{n.city} · {n.area}　{n.source==='demo'?'合成街区':'高德开放平台在线检索'}</p>
  {line(profiles[n.industry].from+'与'+profiles[n.industry].to,n.exits.length+' × '+n.offices.length)}
  {line('直达不超过 15 分钟的样本',r.total+' 条')}
  {line('已有门店与候选位置',n.stores.length+' 家 · '+n.candidates.length+' 处')}
  {line('可行开店组合',r.checked+' 组')}
  {line('周边 POI 样本',n.amenities.length+' 处配套 · '+n.competitors.filter(p=>!p.observed).length+' 家同业')}
  {n.source==='live'&&line('本轮 Web 与 MCP 请求',n.calls+' 次（含重试）')}
  <ComparisonTable data={data!}/>
  <h3>计算过程</h3>
  {n.tools.map((t,i)=><div key={i} className="tool-line"><Check size={15}/>{t}</div>)}
  <p>先从绕经门店的两段步行时间中减去直达时间，再按 {s.limit} 秒阈值筛选。扣除旧店覆盖、合并重复路线后，覆盖优先按加权新增覆盖、低租金、少绕行排序。综合权衡再引入配套和竞争。热力只表示起终点的加权需求，连线表示潜在联系。真实道路以步行复核为准。</p>
  {r.warnings.map((v,i)=><div key={i} className="notice">{v}</div>)}
  <button className="primary" onClick={()=>goto('lab')}>逐条核对 <ArrowRight size={15}/></button></>
 else if(modal==='help')content=<><h3>从地图选店</h3><p>绿色字母代表推荐位置，橙色图标是已有门店。拖动字母可重算位置，点击可修改报价。用地图右上角的框选工具比较多个点。</p>
 <h3>查看地图证据</h3><p>选择「热力」查看加权出行样本，切换「配套」或「竞品」后点选候选点，核对 500 米内的样本。「差异」展示两种方案独有与共有的路线，点开条数即可复核经过门店的步行路径。</p>
 <h3>继续找位置</h3><p>用放大镜搜索地点，可按城市、参考点周边、地图视野或自绘选区检索。观察名单仅供对照。在线地图可切换近景、二维和卫星影像，合成示意中的建筑高度仅用于展示。</p>
 <h3>调整决策条件</h3><p>尝试输入「只开一家」「月租预算改为 4 万」「C 点租金涨到 4 万」「关闭 M2 出口」。更多条件里可调整各出口权重。</p>
 <h3>核对结果</h3><p>{n.source==='live'?'覆盖按当次业态的路线样本计算。点击点位查看高德地点信息，前往验证实验室复核步行路线。':'地图上的 4 分钟步行圈为示意路网的可达范围。顺路选址另算绕经门店的额外时间。'}决策报告可下载或打印。</p>
 {line('演示模式',n.source==='live'?'在线演示':'合成演示')}{line('对话引擎',config?.model)}
 <button className="primary" onClick={()=>show('city')}>{standAlone?'查看合成案例':'切换演示模式与配置高德'}</button></>
 else if(modal==='options'||modal==='cost')content=<form onSubmit={e=>{e.preventDefault();apply()}}>
 {modal==='options'?<>
 <div className="fields">{field('count','最多开店数',1,4)}{field('budget','总月租上限（元）',0,1e9)}{field('limit','绕行上限（秒）',0,3600)}</div>
 <h3>综合权重</h3><p>修改相对权重后自动归一化。配套取 500 米内已检出类别占比。每家同业按距离线性衰减，竞争得分为 1 ÷（1 + 各家影响之和）。</p>
 <div className="fields priority-fields">{([['coverage','新增覆盖'],['amenities','周边配套'],['competition','竞争环境']] as const).map(([k,t])=>
  <Field key={k} title={t} v={form.priorities[k]} max={100} update={v=>patch({priorities:{...form.priorities,[k]:v}})}/>)}</div>
 {!Object.values(form.priorities).some(Boolean)&&<p className="notice" role="alert">请至少保留一项大于零的权重。</p>}
 <h3>出发点与客群偏好</h3><p>取消勾选可以模拟关闭出口。权重越大，覆盖该出口相关路线的优先级越高。</p>
 {n.exits.map(p=><div className="d-row exit" key={p.id}><label><input type="checkbox" checked={!form.closed.includes(p.id)} onChange={e=>patch({closed:e.target.checked?form.closed.filter(x=>x!==p.id):[...form.closed,p.id]})}/>{p.name}</label><Field title="权重" v={s.weights[p.id]??1} step={.1} max={1000} update={v=>patch({weights:{...form.weights,[p.id]:v}})}/></div>)}
 </>:<>
 <div className="fields">{field('price','客单价（元）',0,1e6,.01)}{field('variable','单均变动成本（元）',0,1e6,.01)}{field('fixed','单店其他月固定成本（元）',0,1e9)}{field('days','月营业天数',1,31)}{field('orders','单店日订单假设')}</div>
 <h3>保本测算</h3><p>保本日单量按月租与其他固定成本之和，除以营业天数和单均贡献后向上取整。日订单假设用于估算可承受月租。</p>
 {line('每店月租承受上限',<>¥ <AnimatedNumber value={Math.round(form.days*form.orders*(form.price-form.variable)-form.fixed)}/></>)}
 {form.price<=form.variable&&<div className="notice">单均贡献不足，无法通过增加订单保本。</div>}</>}
 {submit('应用并重算')}</form>
 else if(modal==='add'&&newPoint)content=<form onSubmit={e=>{e.preventDefault();if(!locked)run({...n,candidates:[...n.candidates,newPoint]})}}>
  {n.source==='live'&&line('步行测算坐标',newPoint.lng.toFixed(6)+', '+newPoint.lat.toFixed(6))}
 <ValidatedInput title={'候选点 '+newPoint.id+' 的名称'} maxLength={180} value={newPoint.name} onChange={e=>edit({...newPoint,name:e.target.value})}/>
 <Field title="月租假设（元）" v={newPoint.rent} max={1e9} step={.01} update={v=>edit({...newPoint,rent:v})}/>
 {submit('添加并计算')}</form>
 else if(modal==='import')content=<>
 <p>导入 UTF-8 CSV，按行提供门店名和高德坐标（GCJ-02），最多 40 家。导入后将替换当前已有门店。</p><code>name,lng,lat<br/>示例店,120.207555,30.249500</code>
 <input type="file" aria-label="选择已有门店 CSV" aria-invalid={!!error} aria-describedby={error?'file-error':undefined}
   accept=".csv" onChange={e=>readCSV(e.currentTarget)}/>
 {reading&&<div role="status" className="notice csv-reading"><Spinner/>正在校验门店名称、坐标和行数…</div>}
 {!!stores.length&&<div role="status" className="notice csv-ready"><Check size={15}/>已校验 {stores.length} 家门店，确认后替换</div>}
 {error&&<div role="alert" id="file-error" className="notice csv-error"><CircleAlert size={16}/>{error}</div>}
 {n.source==='demo'&&<p>示意图仅适合与合成点位对照。实际门店请在对应联网商圈分析。</p>}
 <button className="primary" aria-busy={reading} disabled={locked||reading||!stores.length} onClick={()=>run({...n,stores})}>
  <BusyLabel busy={reading} label="正在读取文件…">{stores.length?'导入 '+stores.length+' 家并重算':'导入并重算'}</BusyLabel>
 </button></>
 else if(modal==='comparison')content=<>
 {visible?<><p>框选了 {visible.length} 个候选点。下方逐项对比各自单独开店时的结果。</p>
 {r.singles.filter(m=>visible.includes(m.ids[0])).map(m=><button className="d-row" key={label(m)} onClick={()=>show('site',m.ids[0])}>{label(m)} · {money(m.rent)}元<b>新增 {m.gain} 条</b></button>)}
 <button className="primary" disabled={locked} onClick={()=>{change({exclude:n.candidates.filter(p=>!visible.includes(p.id)).map(p=>p.id)},'已按选区重新选址');show()}}>仅在选区内重新选址</button></>:<>
 <ComparisonTable data={data!}/><p>以下按覆盖优先展示预算内排名靠前的组合。重叠表示新店之间重复覆盖的样本。</p>
 {line('单店顺选 '+label(r.baseline),'新增 '+r.baseline.gain+' 条')}
 {r.plans.map((p,i)=><div className="d-row" key={label(p)}><b>{i+1}　{label(p)}</b><span>{money(p.rent)}元 · 重叠 {p.duplicate}</span><b>新增 {p.gain} 条</b></div>)}
 <button className="primary" onClick={()=>goto('lab')}>查看差异路线</button></>}</>
 else if(modal==='route'&&point&&route){
  const a=points.find(p=>p.id===route.exit)!,b=points.find(p=>p.id===route.office)!,extra=route.via[point.id]
  content=<><p>{a.name} → {point.id} {point.name} → {b.name}</p>
   {checkingRoute?<div key={routeAttempt}>
     <div className="route-skeleton" aria-hidden="true">
       {['直接步行','出口至门店','门店至目的地'].map(title=><div className="d-row" key={title}><span>{title}</span><i/></div>)}
     </div>
     <div role="status" className="notice route-wait"><Spinner/>{demoRoute?'正在核对合成路线的两段步行时间…':'正在调用高德规划和复核两段步行路线…'}</div>
   </div>:<>
   {line('直接步行',route.direct+' 秒')}{line('出口至门店', (n.times[a.id]?.[point.id]??'未知')+' 秒')}{line('门店至目的地',(n.times[point.id]?.[b.id]??'未知')+' 秒')}
   <div className="notice route-summary" role={demoRoute?'status':undefined}>{extra!=null?'额外绕行 '+extra+' 秒，'+(extra<=s.limit?'符合':'超过')+s.limit+' 秒上限。':'路径信息不足，暂不判断。'}{demoRoute?'蓝线为合成路径。':'按步行矩阵计算，蓝线为详细规划复核。'}</div>
   {n.source==='live'&&(routeError?<div className="notice" role="alert">{routeError}
     <button className="retry" onClick={state.retryRoute}><RefreshCw size={14}/>重新复核</button>
   </div>:evidence?<><h3>高德步行复核</h3>
    {line('详细规划总计',evidence.meters+' 米 · '+evidence.seconds+' 秒')}
    {evidence.direct&&line('直达复核 · 灰色虚线',evidence.direct.seconds+' 秒')}
    {evidence.direct&&line('实线经店与直达之差',Math.round(evidence.seconds-evidence.direct.seconds)+' 秒')}
    {evidence.legs?.map((leg,i)=><div key={i}>{line('经店第 '+(i+1)+' 段',leg.meters+' 米 · '+leg.seconds+' 秒')}{leg.checks?.length>0&&<p>实勘留意　{leg.checks.join('、')}</p>}</div>)}
    {evidence.mcpFirstLegSeconds!=null&&line('MCP 首段用时',evidence.mcpFirstLegSeconds+' 秒')}
    {evidence.warnings.map((v,i)=><p key={i}>{v}</p>)}
    <details><summary>展开导航步骤与调用依据</summary>{evidence.steps.map((a,i)=><p key={i}>{i+1}. {a}</p>)}<small>{evidence.tools.join(' · ')}</small></details>
   </>:null)}
   </>}
   <button className="primary" onClick={()=>goto('lab')}>返回验证实验室</button></>
 }
 else if(point){
   const id=point.id,excluded=s.exclude.includes(id)
   content=<><h3>{id}　{point.name}</h3>
    {n.source==='live'&&<PlaceDetails point={point} closing={closing}/>}
    {modal==='site'?<>
    <form onSubmit={e=>{e.preventDefault();apply()}}>
    <Field title="月租（元）" v={s.rents[id]??point.rent} max={1e9} step={.01} update={v=>patch({rents:{...form.rents,[id]:v}})}/>
    {single&&line('单独开店新增覆盖',single.gain+' 条')}
    <SiteEvidence point={point} data={data!}/>
    {calc&&<>{line('保本日单量',calc.breakEven??'无法保本')}{line('覆盖优先最高月租',calc.threshold==null?'仅降租无法入选':money(calc.threshold)+'元')}{line('保守 / 基准 / 乐观月结余',[calc.conservative,calc.base,calc.optimistic].map(v=>'¥'+v.toLocaleString()).join(' / '))}</>}
    <p>以上为本轮测算。更改租金后点击应用查看新结果。</p>{submit('应用报价并重算')}</form>
    <button className="secondary" disabled={locked} onClick={()=>{change({exclude:excluded?s.exclude.filter(v=>v!==id):[...s.exclude,id]},excluded?'已恢复此点并复算':'已排除此点并复算');show()}}>{excluded?'重新纳入选址':'排除此点并重算'}</button>
    </>:<>{line('点位类型',n.exits.includes(point)?profiles[n.industry].from:n.stores.includes(point)?'已有门店':n.offices.includes(point)?profiles[n.industry].to:n.amenities.includes(point)?point.group:point.observed?'观察名单':'竞品门店')}
    {point.hours&&line('营业时间',point.hours)}{point.rating!=null&&line('评分',point.rating)}
    {point.observed&&<button className="secondary" disabled={locked} onClick={()=>{useApp.setState({data:{...data!,network:{...n,competitors:n.competitors.filter(x=>x!==point)}}});show()}}>移出观察名单</button>}
    {n.exits.includes(point)&&<button className="primary" onClick={()=>show('options')}>调整出口状态</button>}</>}
   </>
 }
 return <>{closing&&modal!=='route'&&<div aria-hidden="true" className="dismissed-backdrop"/>}
 <dialog ref={dia} aria-labelledby="modal-title" aria-busy={busy||pending||reading||checkingRoute||state.checking}
   onCancel={e=>{e.preventDefault();if(!closing)show()}}
   onClick={e=>{if(!closing&&e.target===e.currentTarget)show()}}
   onSubmitCapture={e=>{if(locked){e.preventDefault();e.stopPropagation()}}}
   className={'modal '+(modal==='route'?'route-dialog ':modal==='city'&&!standAlone?'online-dialog ':'')+(closing?'leaving':'')}>
   <div className="dialog-body">
    <div className="modal-head"><h2 id="modal-title">{titles[modal!]}</h2><button title="关闭" aria-label="关闭" onClick={()=>show()}><X size={19}/></button></div>
    {content}
    {!closing&&<Notice inside/>}
   </div>
 </dialog></>
}

