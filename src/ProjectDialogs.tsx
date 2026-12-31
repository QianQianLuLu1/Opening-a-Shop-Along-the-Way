import {lazy,Suspense,useLayoutEffect,useState,useRef,type FormEvent,type ReactNode} from 'react'
import {BusyLabel,PanelMotion,Segments,Spinner,useActivity} from './Feedback'
import {SurfaceDialog} from './MotionUI'
import {ArrowLeft,ArrowRight,Check,ChevronRight,Copy,Download,FileUp,FolderOpen,History,PenLine,Plus,Save,Trash2,X,UploadCloud,MapPin,Store,MapPinned,Smartphone,UsersRound} from 'lucide-react'
import {ListingImport} from './MarketData'
const MarketIndicators=lazy(()=>import('./SourceManager').then(x=>({default:x.MarketIndicators})))
const LeadEditor=lazy(()=>import('./Listings').then(x=>({default:x.LeadEditor})))
const SourceManager=lazy(()=>import('./SourceManager'))
import {Steps} from './Guidance'
import {IndustryFields,ReuseTemplate,TemplateOption,formProfile,saveTemplateIfSelected} from './IndustryFields'
import {profiles,profileFor,samplingKey,type Data,type Industry} from './types'
import {useApp,standAlone} from './store'
const Team=lazy(()=>import('./Team'))
const TeamExpansion=lazy(()=>import('./TeamExpansion'))
import {cloneProject,go,loadProject,openDialog,removeProject,restoreVersion,saveProject,snapshot,useDemo,useProjects,selectSite,say,useBound,useProject,rebindProject} from './projectStore'
import {availabilityLabels,costFields,csvFile,csvColumns,decodeProject,encodeProject,flowKey,insertRow,newProject,nextCode,operatingFields,parseImport,sectionTitles,targets,today,uniqueId,validateOps,ages,groups,demographicLabels,type Section,type Project,type Shop} from './project'
import {ConditionPreview,ProjectAssistant} from './ProjectPreview'
import {download} from './projectReport'
import {Exchange,fieldUrl} from './Exchange'
import {SurveyDialog} from './Competition'
import {sharedProject} from './fieldPack'
import {cashFields,editSite,planKinds,planStages,type IndustryTemplate} from './project'

const titles={sources:'数据来源管理',lead:'招租线索',market:'商圈数据',listing:'导入招租信息',team:'账号与同步',survey:'竞品调查',exchange:'实勘包与备份',create:'新建选址项目',library:'项目管理',shop:'铺位资料',flow:'记录分时客流',audience:'客群画像',rules:'经营参数与目标',preview:'预览推荐条件',history:'项目历史',versions:'项目历史',rename:'重命名项目',delete:'删除项目',import:'导入资料',guide:'从哪里开始',remove:'移除记录',assistant:'经营助手'}
const stamp=(v:number)=>new Date(v).toLocaleString('zh-CN',{hour12:false})
const close=()=>openDialog()
const formValues=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();return Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>}
function Form({submit,children,label='保存',secondary,disabled=false}:{submit:(values:Record<string,string>)=>void|Promise<void>,children:ReactNode,label?:string,secondary?:ReactNode,disabled?:boolean}){
 const [error,fail]=useState(''),[busy,working]=useState(false)
 const message=useRef<HTMLDivElement>(null)
 useLayoutEffect(()=>{if(error)message.current?.scrollIntoView({block:'nearest'})},[error])
 return <form autoComplete="off" aria-busy={busy} onChange={()=>fail('')} onSubmit={async e=>{
   const v=formValues(e)
   if(busy||disabled)return
   try{working(true);await submit(v)}
   catch(e){fail((e as Error).message||'请核对表单')}
   finally{working(false)}
 }}>
   {children}
   {error&&<div ref={message} role="alert" className="v5-warn">{error}</div>}
   <div className="v5-cta">{secondary??<button type="button" onClick={close}>取消</button>}
     <button type="submit" disabled={disabled||busy} aria-busy={busy} className="v5-btn main"><BusyLabel busy={busy} label="正在处理…">{label}<ArrowRight size={16}/></BusyLabel></button></div>
 </form>
}
type EntryProps={name:string,title:string,v?:number|string|null,hint?:string,kind?:'date'|'time'|'text'|'number',required?:boolean,max?:number,min?:number,step?:number|string}
function Entry({name,title,v,hint,kind='number',required,max,min=0,step=.01}:EntryProps){
 return <label>{title}<input type={kind} name={name} aria-label={title} required={required} defaultValue={v??''}
   maxLength={kind==='text'?max:undefined} placeholder={hint}
   {...(kind==='number'?{min,max:max??1e9,step,inputMode:step===1?'numeric':'decimal'}:{})}/></label>
}
function OpFields({shop,ops}:{shop?:Shop,ops:Project['ops']}){
 return <div className="v5-grid three">{(Object.keys(operatingFields) as (keyof typeof operatingFields)[]).map(k=>
   <Entry key={k} name={k} title={operatingFields[k]} required={!shop} v={shop?shop[k]:ops[k]} hint={'默认 '+ops[k]}
    step={k==='days'||k==='orders'?1:.01} min={k==='days'?1:0} max={k==='days'?31:k==='fixed'?1e9:1e6}/>)}</div>
}
function Targets({p,brief=false}:{p:Project,brief?:boolean}){
 return <>
   <div className={brief?'v5-grid':'v5-grid three'}>
     <Entry title="总月租预算" name="budget" v={p.budget} required/>
     <Entry title="最多开店数" name="count" v={p.count} required step={1} max={4}/>
     {brief&&<Entry title="总启动资金上限（含押金）" name="cash" v={p.goals.cash} max={2e10} hint="元，可选"/>}
     <Entry title="绕行上限（秒）" name="limit" v={p.limit} required step={1} max={3600}/>
   </div>
   <details className="v5-fold" open={!brief}><summary>更多经营目标</summary><p>用于风险提示。留空表示暂不设限，预览后可用于推荐筛选。</p>
   <div className="v5-grid">
     <Entry title="最长回本期（月）" name="months" min={1} max={1200} step={1} v={p.goals.months} hint="例如 18"/>
     {!brief&&<Entry title="总启动资金上限（含押金）" name="cash" v={p.goals.cash} max={2e10} hint="元"/>}
     <Entry title="最低客流（人次 / 15 分钟）" name="minFlow" max={999999} step={1} v={p.goals.minFlow}/>
     <Entry title="500 米内同业上限（家）" name="maxRivals" max={10000} step={1} v={p.goals.maxRivals}/>
   </div></details>
 </>
}
function Wizard({startCustom=false,find=false}:{startCustom?:boolean,find?:boolean}){
 const [p,change]=useState<Project>()
 const [prior,cache]=useState<Record<string,string>>({})
 const [industry,choose]=useState<Industry>('coffee')
 const [custom,toggle]=useState(startCustom),[template,reuse]=useState<IndustryTemplate>()
 const [back,remember]=useState<Project['customProfile']>()
 return <><Steps step={p?1:0}/><PanelMotion scene={p?1:0} order={p?1:0}>
 {p?<Form key="goals" label="创建项目" submit={async raw=>{
   const next={...p,...targets(raw),ops:validateOps(raw)}
   await saveTemplateIfSelected(next,raw)
   await loadProject(next)
   useProjects.setState({guiding:p.id,propertyTab:find?'listings':undefined})
   say(find?'项目已创建，可查看招租线索或导入资料':'项目已创建，可以添加铺位或导入表格')
 }} secondary={<button type="button" onClick={()=>{remember(p.customProfile);change(undefined)}}><ArrowLeft size={16}/>上一步</button>}>
    <h3>{p.city} · {p.area}　{profileFor(p).name}</h3>
    <Targets p={p} brief/>
    <details className="v5-fold" open={!!p.customProfile}><summary>默认经营参数 · 可随时修改</summary><p>以下为试算假设，请按实际经营情况调整。</p><OpFields ops={p.ops}/></details>
    {p.customProfile&&<TemplateOption name={p.customProfile.name} create/>}
 </Form>:<Form key="start" label="下一步" submit={v=>{
   if(!v.name.trim()||!v.city.trim()||!v.area.trim())throw Error('请填写项目名称、城市与商圈')
   const draft=newProject(v.name.trim(),v.city.trim(),v.area.trim(),industry,template)
   if(custom)draft.customProfile=formProfile(v)
   cache(v);change(draft)
 }}>
   <Entry title="项目名称" kind="text" name="name" max={100} required hint="例如  秋季新店考察" v={prior.name}/>
   <div className="v5-grid"><Entry title="城市" kind="text" name="city" required max={80} hint="例如  杭州" v={prior.city}/><Entry title="商圈" kind="text" name="area" required max={80} v={prior.area} hint="例如  钱江新城"/></div>
   <h3>准备开什么店</h3>
   <ReuseTemplate template={template} choose={t=>{reuse(t);remember(undefined);toggle(!!t);if(t)choose(t.industry)}}/>
   <div className="v5-kind">{(Object.keys(profiles) as Industry[]).map(k=>
     <button key={k} type="button" aria-pressed={!custom&&industry===k} onClick={()=>{choose(k);reuse(undefined);toggle(false);remember(undefined)}}>{profiles[k].name}</button>)}
     <button className="industry-add" type="button" aria-pressed={custom} onClick={()=>{toggle(true);if(template){reuse(undefined);remember(undefined)}}}><Plus size={15}/>自定义业态</button>
   </div>
   {custom?<IndustryFields key={template?.customProfile.name??''} industry={industry} initial={back??template?.customProfile}/>:
      <div className="v5-note"><MapPin size={17}/><span>{profiles[industry].scene}　{profiles[industry].from} → {profiles[industry].to}</span></div>}
   <p>先录入真实铺位，离线也能比租金、客流和回本期。连接高德后可核对步行路线。</p>
 </Form>}</PanelMotion></>
}
function RulesForm({p}:{p:Project}){
 const [custom,toggle]=useState(Boolean(p.customProfile))
 return <Form label="保存参数" submit={async v=>{
   const next={...p,...targets({...v,strictPayback:p.goals.strictPayback}),reviewDays:Number(v.reviewDays),ops:validateOps(v),applied:undefined,
     customProfile:custom?formProfile(v):undefined}
   const changed=samplingKey(p)!==samplingKey(next)
   if(changed){next.summary=undefined;next.routeBase=undefined}
   await saveTemplateIfSelected(next,v)
   saveProject(next);close()
   say(changed?'业态规则已更改，请带入高德重新核对路线':'参数已保存，地图推荐请先预览再应用')
 }}>
    <Targets p={p}/><Entry name="reviewDays" title="报价复核间隔（天）" min={1} max={365} step={1} required v={p.reviewDays??30}/>
    <h3>单店默认经营假设</h3><p>单店单独填写的值优先，未填写的部分采用以下参数。</p><OpFields ops={p.ops}/>
    {!p.demo&&<>
     <label className="v5-check"><input type="checkbox" checked={custom} onChange={e=>toggle(e.target.checked)}/>自定义业态</label>
     {custom?<><p>变更业态名称或检索条件后需重新核对路线，原有铺位与实勘资料保留。</p>
       <IndustryFields industry={p.industry} initial={p.customProfile} saveOption/></>:p.customProfile&&<p>保存后将恢复“{profiles[p.industry].name}”检索规则，请重新核对路线。</p>}
    </>}
 </Form>
}
function ShopForm({p,shop,back}:{p:Project,shop?:Shop,back?:()=>void}){
 return <Form label={back?'保存并返回预览':'保存铺位'} secondary={back&&<button type="button" onClick={back}>返回预览条件</button>} submit={v=>{
    if(!shop&&p.shops.some(s=>s.id===v.id.trim()))throw Error('铺位编号重复，请更改编号')
    const draft=editSite(p,{...shop,...v})
    const added=draft.shops.find(s=>s.id===v.id.trim())!
    rebindProject(p,draft.shops);saveProject(draft);selectSite(added.id)
    if(back){back();return}
    close()
    say('已保存 '+added.name+'，可预览推荐变化')
 }}>
   <div className="v5-grid">
     <label>铺位编号<input name="id" aria-label="铺位编号" required maxLength={24} readOnly={!!shop} defaultValue={shop?.id??nextCode(p)}/></label>
     <Entry title="铺位名称" kind="text" name="name" max={100} v={shop?.name} required hint="例如  西门沿街铺位"/>
   </div>
   <Entry title="地址" kind="text" name="address" max={160} v={shop?.address}/>
   <div className="v5-grid three">
     <Entry title="月租" name="rent" v={shop?.rent} hint="元 / 月"/>
     <Entry title="面积（㎡）" name="area" v={shop?.area} min={.01}/>
     <Entry title="租期（月）" name="lease" v={shop?.lease} step={1} min={1} max={1200}/>
     <label>出租状态<select aria-label="出租状态" name="availability" defaultValue={shop?.availability??'unknown'}>{Object.entries(availabilityLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
     <Entry title="报价来源" kind="text" name="source" max={100} v={shop?.source} hint="例如  房东面谈"/>
     <Entry title="核实日期" kind="date" name="date" v={shop?.date}/>
     <Entry title="报价有效期" kind="date" name="validUntil" v={shop?.validUntil}/>
     <Entry title="500 米同业数" name="rivals" step={1} max={10000} v={shop?.rivals}/>
     <Entry title="等待秒数" name="waiting" step={1} max={3600} v={shop?.waiting}/>
   </div>
   <Entry title="招租原始链接" name="sourceUrl" kind="text" max={600} v={shop?.sourceUrl} hint="https://…"/>
   <details className="v5-fold"><summary>实走路线 · 用于步行便利度评分</summary>
     <p>选择相同的起点和终点，记录经店比直达多走的秒数，不含排队。四项一起填，留空可使用已关联的高德路线。</p>
     <div className="v5-grid">
       <Entry title="步行起终点" kind="text" name="walkPath" max={120} v={shop?.walkPath} hint="如 地铁 C 口到写字楼北门"/>
       <Entry title="绕行秒数" name="walkSeconds" step={1} max={86400} v={shop?.walkSeconds}/>
       <Entry title="步行来源" kind="text" name="walkSource" max={100} v={shop?.walkSource} hint="如 现场计时"/>
       <Entry title="步行日期" kind="date" name="walkDate" v={shop?.walkDate}/>
     </div>
   </details>
   <details className="v5-fold"><summary>押付方式与联系人</summary>
     <p>联系人仅用于租赁跟进。默认导出和同步均不包含联系人与联系方式。</p>
     <div className="v5-grid three">
       <Entry title="押付方式" kind="text" name="payment" v={shop?.payment} hint="如 押一付三" max={64}/>
       <Entry title="联系人" kind="text" name="contact" v={shop?.contact} max={64}/>
       <Entry title="联系方式" kind="text" name="phone" v={shop?.phone} max={64}/>
     </div>
   </details>
   <h3>开店投入 <small>单位为元</small></h3><p>不收取的费用请填 0，留空表示待确认。可退押金只计入启动资金。</p>
   <div className="v5-grid three">{Object.entries(costFields).map(([k,title])=><Entry key={k} name={k} title={title} v={shop?.[k as keyof typeof costFields]}/>)}</div>
   <details className="v5-fold" open={!!back}><summary>完整开店资金 · 备货与周转</summary>
     <p>推广费计入一次性投入。完整资金还包括首批进货、预付租金与周转储备。不适用的项目请填 0。</p>
     <div className="v5-grid">{Object.entries(cashFields).map(([k,title])=><Entry key={k} name={k} title={title} v={shop?.[k as keyof typeof cashFields]}/>)}</div>
   </details>
   <details className="v5-fold" open={!!back}><summary>单店经营参数</summary><p>留空沿用项目默认值。预计订单需自行估算，客流与路线不会自动换算为订单。</p><OpFields shop={shop??{id:'',name:''}} ops={p.ops}/></details>
   {!p.demo&&<details className="v5-fold"><summary>高德坐标 · 联网核对路线时使用</summary>
     <p>使用 GCJ-02 坐标，选择顾客实际通行的门口。</p><div className="v5-grid">
       <Entry name="lng" title="高德经度" v={shop?.lng} step="any" min={-180} max={180}/>
       <Entry name="lat" title="高德纬度" v={shop?.lat} step="any" min={-90} max={90}/>
     </div></details>}
   <Entry name="note" kind="text" title="现场备注" v={shop?.note} max={160} hint="门头、台阶、停车等，请勿填写密钥和个人信息"/>
 </Form>
}
function VisitForm({p,subject,flow,d}:{p:Project,subject?:string,flow:boolean,d:Data}){
 const original=flow?p.flow.find(x=>flowKey(x)===subject):undefined
 const suggested=flow&&subject?.startsWith('sample/')?subject.split('/'):undefined
 const person=!flow?p.audience.find(x=>x.id===subject):undefined
 const selected=useProjects(x=>x.selected)
 const [kind,setKind]=useState(original?.kind??'shop')
 const [site,setSite]=useState(original?.id??person?.id??(p.shops.find(x=>x.id===selected)?.id??p.shops[0]?.id))
 const existing=!flow?p.audience.find(x=>x.id===site):undefined
 const links=useBound(p,d)
 return <Form label={flow?'保存客流':'保存画像'} submit={raw=>{
   if(raw.date>today())throw Error('采样日期晚于今天，请核对日期')
   if(existing&&existing.date<=today()&&raw.date<existing.date)throw Error('该店已有更新的画像，请核对采样日期')
   const next=insertRow({...p,flow:p.flow.filter(x=>x!==original),audience:p.audience.filter(x=>x!==existing)},flow?'flow':'audience',raw)
   saveProject(next)
   if(kind==='shop')selectSite(raw.id)
   close();say(flow?'采样已保存，可在经营分析查看趋势':'已更新该铺位的匿名客群画像')
 }}>
   <p>{flow?'每次记录连续 15 分钟。无人经过填 0，未采样无需填表。':'仅录入匿名汇总数据。每组占比请填全并合计 100%，没有资料的整组可留空。'}</p>
   {suggested&&<p className="v5-note">建议补采 {suggested[2]} {suggested[1]}。请填实际观察日期，并按记录调整开始时间。</p>}
   <div className="v5-grid">
    {flow&&<label>采样位置<select aria-label="采样位置" name="kind" value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="shop">铺位门前</option><option value="origin">路线起点</option></select></label>}
    {kind==='shop'?<label>选择铺位<select aria-label="选择铺位" name="id" required value={site??''} onChange={e=>setSite(e.target.value)}>{p.shops.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select></label>:
     Object.keys(links).length?<label>路线起点<select aria-label="路线起点" name="id" defaultValue={original?.id}>{d.network.exits.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select></label>:
       <Entry kind="text" title="起点编号" name="id" required hint="例如 M1" v={original?.id}/>}
   </div>
   <div key={existing?.id??'-'}>
     <div className="v5-grid">
       <Entry title="采样日期" name="date" kind="date" required v={original?.date??existing?.date??(suggested?'':today())}/>
       <Entry title="数据来源" name="source" kind="text" max={100} required v={original?.source??existing?.source??(p.demo?'合成演练':'现场实勘')}/>
       {flow?<><Entry title="开始时间" name="time" kind="time" required v={original?.time??suggested?.[1]??'08:00'}/>
       <Entry title="人次" name="people" max={999999} step={1} required v={original?.people}/></>:
       <><Entry title="均次消费（元）" name="spend" v={existing?.spend}/>
       <Entry title="样本量（份）" name="sampleSize" min={1} max={10000000} step={1} v={existing?.sampleSize}/>
       <Entry title="统计时段" name="period" kind="text" max={100} v={existing?.period} hint="例如 工作日 12:00–14:00"/></>}
     </div>
     {!flow&&[ages,groups].map((list,i)=><div key={i}><h3>{i?'主要身份':'年龄构成'}（%）</h3><div className="v5-grid four">{list.map(k=><Entry title={demographicLabels[k]} key={k} name={k} max={100} v={existing?.[k]}/>)}</div></div>)}
     {existing&&<p className="v5-note">保存会更新该店当前画像，可先在项目管理中保存版本。</p>}
   </div>
 </Form>
}
async function fileText(f:File,limit:number){
 if(f.size>limit*1024*1024)throw Error('文件请控制在 '+limit+' MB 以内')
 try{return new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())}
 catch{throw Error('请使用 UTF-8 编码的文件')}
}
function ImportData({p,initial}:{p:Project,initial:Section}){
 const [kind,choose]=useState(initial)
 const [preview,stage]=useState<Project>(),[error,fail]=useState('')
 const [file,fileName]=useState('')
 const [reading,setReading]=useState(false)
 useActivity(reading)
 const token=useRef(0)
 useLayoutEffect(()=>()=>{token.current++},[])
 function reset(){stage(undefined);fail('');fileName('');setReading(false);token.current++}
 async function read(f?:File){
   reset()
   if(!f)return
   const attempt=token.current
   setReading(true)
   try{
     const text=await fileText(f,2)
     if(attempt!==token.current)return
     stage(parseImport(p,kind,text));fileName(f.name)
   }catch(e){if(attempt===token.current)fail((e as Error).message)}
   finally{if(attempt===token.current)setReading(false)}
 }
 const count=preview?preview[kind].length-p[kind].length:0
 return <><Segments className="v5-switch" multiline selection={kind} aria-label="导入表格类型">{(Object.keys(sectionTitles) as Section[]).map(k=>
   <button key={k} aria-pressed={kind===k} onClick={()=>{if(k!==kind){reset();choose(k)}}}>{sectionTitles[k]}表</button>)}</Segments>
   <PanelMotion scene={kind} order={Object.keys(sectionTitles).indexOf(kind)}>
   <p>{kind==='markets'?'填写范围、日期和来源，至少提供一项指标或一条规划。客流需注明统计时段。规划请填名称、类型和进度，日期填公告日。':kind==='shops'?'铺位名称和唯一编号必填。出租状态可填确认在租、不可租、已出租、已失效或待核实。金额填元。':kind==='flow'?'类型填铺位或起点。编号对应铺位编号或路线起点编号。每行记录 15 分钟的人次，时段填写开始时间。':kind==='actuals'?'按铺位编号和月份填写月报。总成本包含月租，利润可留空自动计算。':kind==='surveys'?'按铺位编号填写竞品名称、日期和来源。同一门店沿用同一个分店标识，比较销量时注明商品和时段。调查编号可留空。':'按铺位编号关联，建议注明统计时段和样本量。年龄与身份两组百分比各合计 100%，可留空一整组。'}</p>
   <button className="v5-btn" onClick={()=>openDialog('sources',kind)}>Excel / CSV 自定义列名</button>
   <button className="v5-text" onClick={()=>download(sectionTitles[kind]+'导入模板.csv',csvFile(p,kind,true))}><Download size={16}/>下载{sectionTitles[kind]}模板</button>
   <label className="v5-upload" aria-busy={reading}><UploadCloud size={29}/><BusyLabel busy={reading} label="正在校验表格…">{file||'选择 CSV 文件'}</BusyLabel><small>UTF-8 · 最大 2 MB</small><input aria-label="上传 CSV" type="file" accept=".csv,text/csv" onChange={e=>{read(e.target.files?.[0]);e.target.value=''}}/></label>
   </PanelMotion>
   {error&&<div role="alert" className="v5-warn">{error}</div>}
   {preview&&<PanelMotion scene={file} enter><h3 aria-live="polite">新增 {count} 条{sectionTitles[kind]}记录</h3><p>下方预览前 5 条。确认后写入当前{p.demo?'合成演示':'实勘'}项目。</p>
     <div className="v5-scroll"><table><thead><tr>{Object.values(csvColumns[kind]).map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>
       {preview[kind].slice(p[kind].length,p[kind].length+5).map((row,i)=><tr key={i}>{Object.keys(csvColumns[kind]).map(k=>{
         const v=String((row as Record<string,unknown>)[k]??'—')
         return <td key={k}>{k==='availability'?availabilityLabels[v as keyof typeof availabilityLabels]:k==='kind'?v==='shop'?'铺位':'起点':v??'—'}</td>})}</tr>)}
     </tbody></table></div></PanelMotion>}
   <div className="v5-cta"><button onClick={close}>取消</button><button className="v5-btn main" disabled={!preview} onClick={()=>{
       if(!preview)return
       saveProject(preview);if(kind!=='markets')selectSite(kind==='shops'?preview.shops.at(-1)?.id??'':preview[kind].at(-1)?.id??'');close();say('已导入 '+count+' 条记录')
     }}><Check size={16}/>确认导入</button></div>
 </>
}
function Library({p}:{p:Project}){
 const {projects,active,issue,saving,subject}=useProjects()
 const [error,fail]=useState(''),[busy,lock]=useState(false)
 const [incoming,preview]=useState<Project>()
 async function safe(action:()=>Promise<void>){
    fail('');lock(true)
    try{await action()}catch(e){fail((e as Error).message)}finally{lock(false)}
 }
 const all=Object.values(projects).sort((a,b)=>b.value.updated-a.value.updated)
 if(subject==='expansion')return <TeamExpansion projects={all.map(x=>x.value)} active={active} busy={busy} error={error||issue}
   onOpen={(project,target)=>safe(async()=>{
     const current=useProjects.getState()
     if(current.projects[project.id]?.value!==project)throw Error('本机项目已变化，请重新选择')
     if(target==='trial'&&!project.selection)throw Error('请先选择带有商圈比较的项目')
     // Switching the active copy must not change the order of local revisions.
     if(target==='project'||target==='trial'||current.active!==project.id)await loadProject(project,false)
     if(target==='trial'){
       useProjects.setState({propertyTab:'trial'})
       go('properties')
     }else if(target!=='project')openDialog(target)
   })}/>
 return <>
  <div className="v5-actions">
    <button className="v5-btn main" disabled={busy} onClick={()=>openDialog('create')}><Plus size={16}/>新建项目</button>
    <button className="v5-btn" disabled={busy} onClick={()=>{snapshot(p);fail('')}}><Save size={16}/>{active?'保存版本':'保存当前方案'}</button>
    <label className="v5-btn v5-file"><FileUp size={16}/>导入项目<input type="file" aria-label="导入项目" disabled={busy} accept=".json,application/json" onChange={e=>{
       const f=e.target.files?.[0];e.target.value=''
       preview(undefined)
       if(f)void safe(async()=>preview(sharedProject(decodeProject(await fileText(f,8)),{contacts:true})))
    }}/></label>
    <button className="v5-text" disabled={busy} onClick={()=>download(p.name+'.json',encodeProject(sharedProject(p)))}><Download size={16}/>导出项目</button>
  </div>
  <div className="v5-actions v6-actions">
   <button className="v5-btn" disabled={busy} onClick={()=>openDialog('library','expansion')}><UsersRound size={16}/>团队拓店</button>
   {!standAlone&&<button className="v5-btn" disabled={busy||!!saving} onClick={()=>location.assign(fieldUrl())}><Smartphone size={16}/>手机实勘</button>}
   <button className="v5-btn" onClick={()=>openDialog('exchange')}><UploadCloud size={16}/>实勘包与备份</button>
   {!standAlone&&<button className="v5-btn" onClick={()=>openDialog('team')}><UploadCloud size={16}/>账号与同步</button>}</div>
  <p>普通 JSON 不含照片和联系人。需要携带这些资料或合并手机记录，请使用实勘包。</p>
  {incoming&&<div className="v5-note"><b>{incoming.name}</b> · {incoming.shops.length} 处铺位 · {incoming.demo?'合成演示':'实勘资料'}
    <button className="v5-btn main" disabled={busy} onClick={()=>safe(()=>loadProject({...incoming,id:uniqueId()}))}>作为新项目打开</button>
    <button onClick={()=>preview(undefined)}>取消</button></div>}
  <p>{saving?'正在保存…':'本机自动保存，手动版本最多保留 20 个。换浏览器或设备前请导出项目。'}</p>
  {(error||issue)&&<div className="v5-warn" role="alert">{error||issue}</div>}
  <div className="v5-files">
    {all.map(({value:x,versions})=><div key={x.id} className={x.id===active?'is-current':''}>
      <button className="v5-project-name" disabled={busy} onClick={()=>safe(()=>loadProject(x))}>
       <FolderOpen size={20}/><span><b>{x.name}</b>{x.id===active&&<em>当前</em>}
       <small>{x.demo?'合成演示':'实勘'} · {profileFor(x).name} · {x.shops.length} 处 · {stamp(x.updated)}</small></span><ChevronRight size={16}/></button>
      <div className="v5-actions">
        <button disabled={busy} onClick={()=>openDialog('rename',x.id)}><PenLine size={15}/>改名</button>
        <button disabled={busy} onClick={()=>safe(()=>loadProject(cloneProject(x)))}><Copy size={15}/>复制</button>
        <button disabled={!versions.length||busy} onClick={()=>openDialog('versions',x.id)}><History size={15}/>历史 ({versions.length})</button>
        <button disabled={busy} onClick={()=>download(x.name+'.json',encodeProject(sharedProject(x)))}><Download size={15}/>导出</button>
        <button disabled={busy} onClick={()=>openDialog('delete',x.id)}><Trash2 size={15}/>删除</button>
      </div></div>)}
    {!all.length&&<div className="v5-note">还没有保存的项目。可新建真实选址项目，或保存当前方案继续试算。</div>}
  </div>
  <div className="v5-cta">
    <button className="v5-text" disabled={busy} onClick={()=>openDialog('guide')}>新手引导</button>
    <button className="v5-text" onClick={()=>openDialog('sources','markets')}>数据来源管理</button>
    <button className="v5-btn" disabled={busy} onClick={()=>safe(()=>useDemo())}>返回合成演示</button>
  </div>
 </>
}
function DialogBody({p,d}:{p:Project,d:Data}){
 const {dialog,subject,section,projects}=useProjects()
 const entry=projects[subject??'']
 if(dialog==='team'&&!standAlone)return <Team p={p}/>
 if(dialog==='exchange')return <Exchange p={p}/>
 if(dialog==='survey')return <SurveyDialog p={p} id={subject}/>
 if(dialog==='listing')return <ListingImport p={p} read={fileText}/>
 if(dialog==='sources')return <SourceManager p={p} initial={subject}/>
 if(dialog==='lead')return <LeadEditor p={p} paste={subject===':notice'} lead={p.listings?.find(x=>x.id===subject)}/>
 if(dialog==='market'){
   const existing=p.markets.find(m=>m.id===subject)
   return <Form label="保存商圈数据" submit={raw=>{
     const next=insertRow({...p,markets:p.markets.filter(m=>m!==existing)},'markets',{...raw,id:existing?.id})
     saveProject(next);close()
   }}>
     <p>只填已核实的指标，未知留空。统计范围请写明街区边界或半径。</p>
     <Entry name="scope" title="统计范围" kind="text" max={100} v={existing?.scope} required hint="如地铁口周边 500 米"/>
     <div className="v5-grid">
       <Entry name="date" title="数据日期" kind="date" required v={existing?.date??today()}/>
       <Entry name="source" title="资料来源" kind="text" max={100} required v={existing?.source}/>
       <Entry name="residents" title="常住人口" step={1} v={existing?.residents}/>
       <Entry name="workers" title="办公人口" step={1} v={existing?.workers}/>
       <Entry name="spend" title="均次消费（元）" max={1e6} v={existing?.spend}/>
       <Entry name="people" title="客流人次" step={1} v={existing?.people}/>
     </div>
     <Entry name="period" title="统计时段" kind="text" max={80} v={existing?.period} hint="填写客流时必填，例如 08:00–09:00"/>
     <Entry name="amenities" title="商业配套" kind="text" max={300} v={existing?.amenities} hint="例如 500 米内的写字楼、商场"/>
     <Entry name="sourceUrl" title="原始链接" kind="text" max={600} v={existing?.sourceUrl}/>
     <label>核实状态<select name="verified" defaultValue={existing?.verified?'true':'false'}><option value="false">待核实</option><option value="true">已核实</option></select></label>
     <details className="v5-fold" open={!!existing?.planName}>
       <summary>新增或更新规划事项</summary>
       <p>上方数据日期填公告发布日期。预计落地日期单独记录，规划不计入实测客流或评分。</p>
       <Entry name="planName" title="规划事项" kind="text" max={120} v={existing?.planName} hint="如 地铁新线北站"/>
       <div className="v5-grid">
         <label>规划类型<select name="planKind" defaultValue={existing?.planKind??''}><option value="">请选择</option>{planKinds.map(k=><option key={k}>{k}</option>)}</select></label>
         <label>建设状态<select name="planStage" defaultValue={existing?.planStage??''}><option value="">请选择</option>{planStages.map(k=><option key={k}>{k}</option>)}</select></label>
         <Entry name="expectedOn" title="预计落地日期" kind="date" v={existing?.expectedOn}/>
       </div>
     </details>
     <MarketIndicators data={existing?.extra}/>
   </Form>
 }
 if(dialog==='library')return <Library p={p}/>
 if(dialog==='create')return <Wizard startCustom={subject==='custom'} find={subject==='find'}/>
 if(dialog==='versions'&&entry)return <>
   <p>恢复后，当前内容也会存为一个历史版本。仅保留最近 20 个手动版本。</p>
   {entry.versions.map((v,i)=><div key={i} className="v5-version"><div><b>{v.name}</b><p>{stamp(v.updated)} · {v.shops.length} 处铺位</p></div><button className="v5-btn" onClick={()=>restoreVersion(entry.value.id,i).catch(e=>say(e.message,'error'))}>恢复此版</button></div>)}
   <div className="v5-cta"><button onClick={()=>openDialog('library')}>返回项目</button></div>
 </>
 if(dialog==='delete'&&entry)return <Form label="确认删除" submit={()=>removeProject(entry.value)}>
   <div className="v5-warn">将删除本机的「{entry.value.name}」、所有历史版本、草稿和仅它使用的照片。云端项目不受影响。此操作不可撤销。</div></Form>
 if(dialog==='rename'&&entry)return <Form submit={raw=>{
   if(!raw.name.trim())throw Error('请填写项目名称')
   saveProject({...entry.value,name:raw.name.trim()},false,false,false);openDialog('library')
 }}><Entry kind="text" name="name" title="项目名称" v={entry.value.name} max={100} required/></Form>
 if(dialog==='rules')return <RulesForm p={p}/>
 if(dialog==='shop')return <ShopForm p={p} shop={p.shops.find(x=>x.id===subject)}/>
 if(dialog==='remove')return <Form label="确认移除" submit={()=>{
    const next={...p,applied:undefined}
    if(section==='shops'){
       next.shops=p.shops.filter(x=>x.id!==subject)
       next.actuals=p.actuals.filter(x=>x.id!==subject)
       next.launches=p.launches.filter(x=>x.id!==subject)
       next.visits=p.visits.filter(x=>x.id!==subject)
       next.surveys=p.surveys.filter(x=>x.id!==subject)
       next.quotes=p.quotes.filter(x=>x.id!==subject)
       next.audience=p.audience.filter(x=>x.id!==subject)
       next.flow=p.flow.filter(x=>x.kind!=='shop'||x.id!==subject)
       rebindProject(p,next.shops)
       selectSite(next.shops[0]?.id??'')
    }else if(section==='markets')next.markets=p.markets.filter(x=>x.id!==subject)
    else if(section==='flow')next.flow=p.flow.filter(x=>flowKey(x)!==subject)
    else if(section==='actuals')next.actuals=p.actuals.filter(x=>x.id+'/'+x.month!==subject)
    else if(section==='surveys')next.surveys=p.surveys.filter(x=>x.key!==subject)
    else next.audience=p.audience.filter(x=>x.id!==subject)
    saveProject(next);close()
 }}>
   <div className="v5-warn">将移除 {subject} 的{sectionTitles[section]}记录{section==='shops'?'及关联的客流、客群、实勘、报价、竞品与经营数据，地图点位需重新核对':''}。</div>
 </Form>
 if(dialog==='flow'||dialog==='audience')return <VisitForm p={p} d={d} subject={subject} flow={dialog==='flow'}/>
 if(dialog==='import')return <ImportData p={p} initial={section}/>
 if(dialog==='preview')return <ConditionPreview p={p} data={d} ShopEditor={ShopForm} profitFirst={subject==='profit'}/>
 if(dialog==='assistant')return <ProjectAssistant p={p}/>
 return <>
   <p>选择商圈、录入铺位、预览投资回报。项目保存在当前浏览器。</p>
   <div className="v5-files">{[
     {title:'开始选址',icon:Store,desc:'从真实铺位开始，先算开店资金，再核对路线。',action:()=>openDialog('create')},
     {title:'体验演示',icon:MapPinned,desc:'用合成案例，跟随三分钟导览查看推荐如何变化。',action:async()=>{await useDemo();await useApp.getState().startTour()}},
     {title:'打开项目',icon:FolderOpen,desc:'继续本机项目，或导入已备份的 JSON 文件。',action:()=>openDialog('library')}
   ].map(({title,icon:Icon,desc,action})=><button key={title} className="v5-project-name" onClick={action}><Icon size={21}/><span><b>{title}</b><small>{desc}</small></span><ChevronRight size={18}/></button>)}</div>
   <div className="v5-cta"><button onClick={close}>跳过引导</button></div>
 </>
}
export function ProjectDialogs({data}:{data:Data}){
 const p=useProject(data)
 const dialog=useProjects(s=>s.dialog)
 const subject=useProjects(s=>s.subject)
 const section=useProjects(s=>s.section)
 const scene=[dialog,subject,section].join('/')
 return <SurfaceDialog active={!!dialog} scene={scene} className="v5-dialog" labelledBy="v5-title" onDismiss={close}>
   {dialog&&<>
    <div className="v5-cap"><h2 id="v5-title">{dialog==='library'&&subject==='expansion'?'团队拓店':titles[dialog]}</h2><button type="button" aria-label="关闭窗口" onClick={close}><X size={20}/></button></div>
    <div className="v5-dialog-body" key={scene}>
      {p.demo&&['shop','flow','audience','import','rules','preview'].includes(dialog)&&<div className="v5-note">合成演练 · 真实资料请先<button type="button" onClick={()=>openDialog('create')}>新建项目</button></div>}
      <Suspense fallback={<p role="status"><Spinner/> 载入中…</p>}><DialogBody p={p} d={data}/></Suspense>
    </div>
   </>}
 </SurfaceDialog>
}
