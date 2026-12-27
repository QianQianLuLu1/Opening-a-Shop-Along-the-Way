import {useLayoutEffect,useState,useRef,type FormEvent,type ReactNode} from 'react'
import {ArrowLeft,ArrowRight,Check,ChevronRight,Copy,Download,FileUp,FolderOpen,History,PenLine,Plus,Save,Trash2,X,UploadCloud,MapPin,Store,MapPinned} from 'lucide-react'
import {profiles,type Data,type Industry} from './types'
import {useApp} from './store'
import {cloneProject,loadProject,openDialog,removeProject,restoreVersion,saveProject,snapshot,useDemo,useProjects,selectSite,say,useBound,useProject,rebindProject} from './projectStore'
import {availabilityLabels,costFields,csvFile,csvColumns,decodeProject,encodeProject,flowKey,insertRow,newProject,nextCode,operatingFields,parseImport,sectionTitles,targets,today,uniqueId,validateOps,ages,groups,demographicLabels,type Section,type Project,type Shop} from './project'
import {ConditionPreview,ProjectAssistant} from './ProjectPreview'
import {download} from './projectReport'

const titles={create:'新建选址项目',library:'项目管理',shop:'铺位资料',flow:'记录分时客流',audience:'客群画像',rules:'经营参数与目标',preview:'预览推荐条件',history:'项目历史',versions:'项目历史',rename:'重命名项目',delete:'删除项目',import:'导入资料',guide:'从哪里开始',remove:'移除记录',assistant:'经营助手'}
const stamp=(v:number)=>new Date(v).toLocaleString('zh-CN',{hour12:false})
const close=()=>openDialog()
const formValues=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();return Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>}
function Form({submit,children,label='保存',secondary,disabled=false}:{submit:(values:Record<string,string>)=>void|Promise<void>,children:ReactNode,label?:string,secondary?:ReactNode,disabled?:boolean}){
 const [error,fail]=useState(''),[busy,working]=useState(false)
 return <form autoComplete="off" onChange={()=>fail('')} onSubmit={async e=>{
   const v=formValues(e)
   if(busy)return
   try{working(true);await submit(v)}
   catch(e){fail((e as Error).message||'请核对表单')}
   finally{working(false)}
 }}>
   {children}
   {error&&<div role="alert" className="v5-warn">{error}</div>}
   <div className="v5-cta">{secondary??<button type="button" onClick={close}>取消</button>}
     <button type="submit" disabled={disabled||busy} className="v5-btn main">{busy?'正在处理…':label}{!busy&&<ArrowRight size={16}/>}</button></div>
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
function Targets({p}:{p:Project}){
 return <>
   <div className="v5-grid three">
     <Entry title="总月租预算" name="budget" v={p.budget} required/>
     <Entry title="最多开店数" name="count" v={p.count} required step={1} max={4}/>
     <Entry title="绕行上限（秒）" name="limit" v={p.limit} required step={1} max={3600}/>
   </div>
   <h3>经营目标</h3><p>用于风险提示。留空表示暂不设限，预览后可用于推荐筛选。</p>
   <div className="v5-grid">
     <Entry title="最长回本期（月）" name="months" min={1} max={1200} step={1} v={p.goals.months} hint="例如 18"/>
     <Entry title="总启动资金上限（含押金）" name="cash" v={p.goals.cash} max={2e10} hint="元"/>
     <Entry title="最低客流（人次 / 15 分钟）" name="minFlow" max={999999} step={1} v={p.goals.minFlow}/>
     <Entry title="500 米内同业上限（家）" name="maxRivals" max={10000} step={1} v={p.goals.maxRivals}/>
   </div>
 </>
}
function Wizard(){
 const [p,change]=useState<Project>()
 const [prior,cache]=useState<Record<string,string>>({})
 const [industry,choose]=useState<Industry>('coffee')
 return <><div className="v5-progress"><b>01　选商圈与业态</b><i/><b className={!p?'muted':''}>02　定预算与目标</b></div>
 {p?<Form key="goals" label="创建项目" submit={async raw=>{
   await loadProject({...p,...targets(raw),ops:validateOps(raw)})
   say('项目已创建，可以添加铺位或导入表格')
 }} secondary={<button type="button" onClick={()=>change(undefined)}><ArrowLeft size={16}/>上一步</button>}>
    <h3>{p.city} · {p.area}　{profiles[p.industry].name}</h3>
    <Targets p={p}/>
    <details className="v5-fold"><summary>默认经营参数 · 可随时修改</summary><p>以下为试算假设，请按实际经营情况调整。</p><OpFields ops={p.ops}/></details>
 </Form>:<Form key="start" label="下一步" submit={v=>{
   if(!v.name.trim()||!v.city.trim()||!v.area.trim())throw Error('请填写项目名称、城市与商圈')
   cache(v);change(newProject(v.name.trim(),v.city.trim(),v.area.trim(),industry))
 }}>
   <Entry title="项目名称" kind="text" name="name" max={100} required hint="例如  秋季新店考察" v={prior.name}/>
   <div className="v5-grid"><Entry title="城市" kind="text" name="city" required max={80} hint="例如  杭州" v={prior.city}/><Entry title="商圈" kind="text" name="area" required max={80} v={prior.area} hint="例如  钱江新城"/></div>
   <h3>准备开什么店</h3>
   <div className="v5-kind">{(Object.keys(profiles) as Industry[]).map(k=>
     <button key={k} type="button" aria-pressed={industry===k} onClick={()=>choose(k)}>{profiles[k].name}</button>)}</div>
   <div className="v5-note"><MapPin size={17}/><span>{profiles[industry].scene}　{profiles[industry].from} → {profiles[industry].to}</span></div>
   <p>先录入真实铺位，离线也能比租金、客流和回本期。步行路线需在完整版连接高德后核对。</p>
 </Form>}</>
}
function ShopForm({p,shop}:{p:Project,shop?:Shop}){
 return <Form label="保存铺位" submit={v=>{
    const draft=insertRow({...p,shops:p.shops.filter(x=>x!==shop)},'shops',v)
    const added=draft.shops.at(-1)!
    if(shop)draft.shops=p.shops.map(x=>x===shop?added:x)
    rebindProject(p,draft.shops);saveProject(draft);selectSite(added.id);close()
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
     <Entry title="500 米同业数" name="rivals" step={1} max={10000} v={shop?.rivals}/>
     <Entry title="等待秒数" name="waiting" step={1} max={3600} v={shop?.waiting}/>
   </div>
   <h3>开店投入 <small>单位为元</small></h3><p>不收取的费用请填 0，留空表示待确认。可退押金只计入启动资金。</p>
   <div className="v5-grid three">{Object.entries(costFields).map(([k,title])=><Entry key={k} name={k} title={title} v={shop?.[k as keyof typeof costFields]}/>)}</div>
   <details className="v5-fold"><summary>单店经营参数</summary><p>留空沿用项目默认值。预计订单需自行估算，客流与路线不会自动换算为订单。</p><OpFields shop={shop??{id:'',name:''}} ops={p.ops}/></details>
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
 const person=!flow?p.audience.find(x=>x.id===subject):undefined
 const selected=useProjects(x=>x.selected)
 const [kind,setKind]=useState(original?.kind??'shop')
 const [site,setSite]=useState(original?.id??person?.id??(p.shops.find(x=>x.id===selected)?.id??p.shops[0]?.id))
 const existing=!flow?p.audience.find(x=>x.id===site):undefined
 const links=useBound(p,d)
 return <Form label={flow?'保存客流':'保存画像'} submit={raw=>{
   const next=insertRow({...p,flow:p.flow.filter(x=>x!==original),audience:p.audience.filter(x=>x!==existing)},flow?'flow':'audience',raw)
   saveProject(next)
   if(kind==='shop')selectSite(raw.id)
   close();say(flow?'采样已保存，可在经营分析查看趋势':'已更新该铺位的匿名客群画像')
 }}>
   <p>{flow?'每次记录连续 15 分钟。无人经过填 0，未采样无需填表。':'仅录入匿名汇总数据。每组占比请填全并合计 100%，没有资料的整组可留空。'}</p>
   <div className="v5-grid">
    {flow&&<label>采样位置<select aria-label="采样位置" name="kind" value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="shop">铺位门前</option><option value="origin">路线起点</option></select></label>}
    {kind==='shop'?<label>选择铺位<select aria-label="选择铺位" name="id" required value={site??''} onChange={e=>setSite(e.target.value)}>{p.shops.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select></label>:
     Object.keys(links).length?<label>路线起点<select aria-label="路线起点" name="id" defaultValue={original?.id}>{d.network.exits.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select></label>:
       <Entry kind="text" title="起点编号" name="id" required hint="例如 M1" v={original?.id}/>}
   </div>
   <div key={existing?.id??'-'}>
     <div className="v5-grid">
       <Entry title="采样日期" name="date" kind="date" required v={original?.date??existing?.date??today()}/>
       <Entry title="数据来源" name="source" kind="text" max={100} required v={original?.source??existing?.source??(p.demo?'合成演练':'现场实勘')}/>
       {flow?<><Entry title="开始时间" name="time" kind="time" required v={original?.time??'08:00'}/>
       <Entry title="人次" name="people" max={999999} step={1} required v={original?.people}/></>:
       <Entry title="均次消费（元）" name="spend" v={existing?.spend}/>}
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
 const token=useRef(0)
 function reset(){stage(undefined);fail('');fileName('');token.current++}
 async function read(f?:File){
   reset()
   if(!f)return
   const attempt=token.current
   try{
     const text=await fileText(f,2)
     if(attempt!==token.current)return
     stage(parseImport(p,kind,text));fileName(f.name)
   }catch(e){if(attempt===token.current)fail((e as Error).message)}
 }
 const count=preview?preview[kind].length-p[kind].length:0
 return <><div className="v5-switch">{(Object.keys(sectionTitles) as Section[]).map(k=>
   <button key={k} aria-pressed={kind===k} onClick={()=>{reset();choose(k)}}>{sectionTitles[k]}表</button>)}</div>
   <p>{kind==='shops'?'铺位名称和唯一编号必填。出租状态可填确认在租、不可租或待核实。金额填元。':kind==='flow'?'类型填铺位或起点。编号对应铺位编号或路线起点编号。每行记录 15 分钟的人次，时段填写开始时间。':'按铺位编号关联。年龄与身份两组百分比各合计 100%，可留空一整组。'}</p>
   <button className="v5-text" onClick={()=>download(sectionTitles[kind]+'导入模板.csv',csvFile(p,kind,true))}><Download size={16}/>下载{sectionTitles[kind]}模板</button>
   <label className="v5-upload"><UploadCloud size={29}/>{file||'选择 CSV 文件'}<small>UTF-8 · 最大 2 MB</small><input aria-label="上传 CSV" type="file" accept=".csv,text/csv" onChange={e=>{read(e.target.files?.[0]);e.target.value=''}}/></label>
   {error&&<div role="alert" className="v5-warn">{error}</div>}
   {preview&&<><h3>新增 {count} 条{sectionTitles[kind]}记录</h3><p>下方预览前 5 条。确认后写入当前{p.demo?'合成演示':'实勘'}项目。</p>
     <div className="v5-scroll"><table><thead><tr>{Object.values(csvColumns[kind]).map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>
       {preview[kind].slice(p[kind].length,p[kind].length+5).map((row,i)=><tr key={i}>{Object.keys(csvColumns[kind]).map(k=>{
         const v=String((row as Record<string,unknown>)[k]??'—')
         return <td key={k}>{k==='availability'?availabilityLabels[v as keyof typeof availabilityLabels]:k==='kind'?v==='shop'?'铺位':'起点':v??'—'}</td>})}</tr>)}
     </tbody></table></div></>}
   <div className="v5-cta"><button onClick={close}>取消</button><button className="v5-btn main" disabled={!preview} onClick={()=>{
       if(!preview)return
       saveProject(preview);selectSite(preview.shops.at(-1)?.id??'');close();say('已导入 '+count+' 条记录')
     }}><Check size={16}/>确认导入</button></div>
 </>
}
function Library({p}:{p:Project}){
 const {projects,active,issue,saving}=useProjects()
 const [error,fail]=useState(''),[busy,lock]=useState(false)
 const [incoming,preview]=useState<Project>()
 async function safe(action:()=>Promise<void>){
    fail('');lock(true)
    try{await action()}catch(e){fail((e as Error).message)}finally{lock(false)}
 }
 const all=Object.values(projects).sort((a,b)=>b.value.updated-a.value.updated)
 return <>
  <div className="v5-actions">
    <button className="v5-btn main" disabled={busy} onClick={()=>openDialog('create')}><Plus size={16}/>新建项目</button>
    <button className="v5-btn" disabled={busy} onClick={()=>{snapshot(p);fail('')}}><Save size={16}/>{active?'保存版本':'保存当前方案'}</button>
    <label className="v5-btn v5-file"><FileUp size={16}/>导入项目<input type="file" aria-label="导入项目" disabled={busy} accept=".json,application/json" onChange={e=>{
       const f=e.target.files?.[0];e.target.value=''
       preview(undefined)
       if(f)void safe(async()=>preview(decodeProject(await fileText(f,8))))
    }}/></label>
    <button className="v5-text" disabled={busy} onClick={()=>download(p.name+'.json',encodeProject(p))}><Download size={16}/>导出项目</button>
  </div>
  {incoming&&<div className="v5-note"><b>{incoming.name}</b> · {incoming.shops.length} 处铺位 · {incoming.demo?'合成演示':'实勘资料'}
    <button className="v5-btn main" disabled={busy} onClick={()=>safe(()=>loadProject({...incoming,id:uniqueId()}))}>作为新项目打开</button>
    <button onClick={()=>preview(undefined)}>取消</button></div>}
  <p>{saving?'正在保存…':'本机自动保存，手动版本最多保留 20 个。换浏览器或设备前请导出项目。'}</p>
  {(error||issue)&&<div className="v5-warn" role="alert">{error||issue}</div>}
  <div className="v5-files">
    {all.map(({value:x,versions})=><div key={x.id} className={x.id===active?'is-current':''}>
      <button className="v5-project-name" disabled={busy} onClick={()=>safe(()=>loadProject(x))}>
       <FolderOpen size={20}/><span><b>{x.name}</b>{x.id===active&&<em>当前</em>}
       <small>{x.demo?'合成演示':'实勘'} · {profiles[x.industry].name} · {x.shops.length} 处 · {stamp(x.updated)}</small></span><ChevronRight size={16}/></button>
      <div className="v5-actions">
        <button disabled={busy} onClick={()=>openDialog('rename',x.id)}><PenLine size={15}/>改名</button>
        <button disabled={busy} onClick={()=>safe(()=>loadProject(cloneProject(x)))}><Copy size={15}/>复制</button>
        <button disabled={!versions.length||busy} onClick={()=>openDialog('versions',x.id)}><History size={15}/>历史 ({versions.length})</button>
        <button disabled={busy} onClick={()=>download(x.name+'.json',encodeProject(x))}><Download size={15}/>导出</button>
        <button disabled={busy} onClick={()=>openDialog('delete',x.id)}><Trash2 size={15}/>删除</button>
      </div></div>)}
    {!all.length&&<div className="v5-note">还没有保存的项目。可新建真实选址项目，或保存当前方案继续试算。</div>}
  </div>
  <div className="v5-cta">
    <button className="v5-text" disabled={busy} onClick={()=>openDialog('guide')}>新手引导</button>
    <button className="v5-btn" disabled={busy} onClick={()=>safe(()=>useDemo())}>返回合成演示</button>
  </div>
 </>
}
function DialogBody({p,d}:{p:Project,d:Data}){
 const {dialog,subject,section,projects}=useProjects()
 const entry=projects[subject??'']
 if(dialog==='library')return <Library p={p}/>
 if(dialog==='create')return <Wizard/>
 if(dialog==='versions'&&entry)return <>
   <p>恢复后，当前内容也会存为一个历史版本。仅保留最近 20 个手动版本。</p>
   {entry.versions.map((v,i)=><div key={i} className="v5-version"><div><b>{v.name}</b><p>{stamp(v.updated)} · {v.shops.length} 处铺位</p></div><button className="v5-btn" onClick={()=>restoreVersion(entry.value.id,i).catch(e=>say(e.message,'error'))}>恢复此版</button></div>)}
   <div className="v5-cta"><button onClick={()=>openDialog('library')}>返回项目</button></div>
 </>
 if(dialog==='delete'&&entry)return <Form label="确认删除" submit={()=>removeProject(entry.value)}>
   <div className="v5-warn">将删除「{entry.value.name}」与该项目的所有历史版本。此操作不可撤销。</div></Form>
 if(dialog==='rename'&&entry)return <Form submit={raw=>{
   if(!raw.name.trim())throw Error('请填写项目名称')
   saveProject({...entry.value,name:raw.name.trim()},false,false,false);openDialog('library')
 }}><Entry kind="text" name="name" title="项目名称" v={entry.value.name} max={100} required/></Form>
 if(dialog==='rules')return <Form label="保存参数" submit={v=>{saveProject({...p,...targets(v),ops:validateOps(v),applied:undefined});close();say('参数已保存，地图推荐请先预览再应用')}}>
    <Targets p={p}/><h3>单店默认经营假设</h3><p>单店单独填写的值优先，未填写的部分采用以下参数。</p><OpFields ops={p.ops}/>
 </Form>
 if(dialog==='shop')return <ShopForm p={p} shop={p.shops.find(x=>x.id===subject)}/>
 if(dialog==='remove')return <Form label="确认移除" submit={()=>{
    const next={...p,applied:undefined}
    if(section==='shops'){
       next.shops=p.shops.filter(x=>x.id!==subject)
       next.audience=p.audience.filter(x=>x.id!==subject)
       next.flow=p.flow.filter(x=>x.kind!=='shop'||x.id!==subject)
       rebindProject(p,next.shops)
       selectSite(next.shops[0]?.id??'')
    }else if(section==='flow')next.flow=p.flow.filter(x=>flowKey(x)!==subject)
    else next.audience=p.audience.filter(x=>x.id!==subject)
    saveProject(next);close()
 }}>
   <div className="v5-warn">将移除 {subject} 的{sectionTitles[section]}记录{section==='shops'?'及关联的门前客流和客群数据，地图点位需重新核对':''}。</div>
 </Form>
 if(dialog==='flow'||dialog==='audience')return <VisitForm p={p} d={d} subject={subject} flow={dialog==='flow'}/>
 if(dialog==='import')return <ImportData p={p} initial={section}/>
 if(dialog==='preview')return <ConditionPreview p={p} data={d}/>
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
 const {dialog,subject}=useProjects()
 const ref=useRef<HTMLDialogElement>(null)
 useLayoutEffect(()=>{
   const el=ref.current
   if(!dialog||!el)return
   el.showModal()
   return ()=>el.close()
 },[dialog,subject])
 if(!dialog)return null
 return <dialog ref={ref} className="v5-dialog" aria-labelledby="v5-title" onCancel={close}>
    <div className="v5-cap"><h2 id="v5-title">{titles[dialog]}</h2><button type="button" aria-label="关闭窗口" onClick={close}><X size={20}/></button></div>
    <div className="v5-dialog-body" key={dialog+(subject??'')}>
      {p.demo&&['shop','flow','audience','import','rules','preview'].includes(dialog)&&<div className="v5-note">合成演练 · 真实资料请先<button type="button" onClick={()=>openDialog('create')}>新建项目</button></div>}
      <DialogBody p={p} d={data}/>
    </div>
 </dialog>
}
