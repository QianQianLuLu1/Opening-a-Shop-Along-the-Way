import {useRef,useState} from 'react'
import {Segments,Spinner} from './Feedback'
import {Check,Database,Download,FileUp,Plus,Trash2} from 'lucide-react'
import {api,standAlone} from './store'
import {type Project,type Indicator,csvFile,leadTemplate} from './project'
import {go,openDialog,rebindProject,saveProject,say,selectSite,useProjects} from './projectStore'
import {templates,templateKey as key,autoMap,columnsFor,importRows,kindNames,profileCopy,type Definition,type ImportKind,type RawRow,type SourceProfile} from './sourceData'
import {readTable} from './tables'
import {download} from './projectReport'
import {sameCity} from './selectionAreas'

function start(kind:ImportKind):SourceProfile{
 return {title:'',kind,mapping:{},extras:[],url:'',path:'',format:'json',areaParams:false}
}
export function IndicatorFields({extras,set,values=false}:{extras:(Definition&{value?:number|string})[],set:(d:(Definition&{value?:number|string})[])=>void,values?:boolean}){
 return <>
   {extras.map((x,i)=><div className="v7-extra" key={i}>
     {(values?['name','unit','value'] as const:['name','unit'] as const).map(field=>{
       const label=field==='name'?'指标名称':field==='unit'?'指标单位':'指标值'
       return <label key={field}>{label}<input aria-label={label+' '+(i+1)} required type={field==='value'?'number':'text'}
         step={field==='value'?.0001:undefined} maxLength={field==='unit'?16:32} value={x[field]??''}
         onChange={e=>set(extras.map((item,j)=>j===i?{...item,[field]:e.target.value}:item))}/></label>
     })}
     <button type="button" aria-label={'删除指标 '+(i+1)} className="v5-icon" onClick={()=>set(extras.filter((_,j)=>j!==i))}><Trash2 size={15}/></button>
   </div>)}
   <button type="button" className="v5-text" disabled={extras.length>=20} onClick={()=>set([...extras,{name:'',unit:''}])}><Plus size={15}/>添加自定义指标</button>
 </>
}
export function MarketIndicators({data}:{data?:Indicator[]}){
 const [extras,set]=useState<(Definition&{value?:number|string})[]>(data??[])
 return <div className="v7-shell">
   <IndicatorFields extras={extras} set={set} values/>
   <input type="hidden" name="extra" value={JSON.stringify(extras)}/>
 </div>
}
type Stage={accept:(next:Project)=>void,cancel:()=>void}
export default function SourceManager({p,initial,stage}:{p:Project,initial?:string,stage?:Stage}){
 const [allProfiles,remember]=useState(templates)
 const allowed=(kind:string)=>!stage||kind==='listings'||kind==='markets'
 const profiles=allProfiles.filter(x=>allowed(x.kind))
 const [cfg,settings]=useState(()=>start(initial&&Object.hasOwn(kindNames,initial)?initial as ImportKind:'markets'))
 const [rows,fill]=useState<RawRow[]>([]),[cols,fields]=useState<string[]>([])
 const [token,secret]=useState(''),[web,online]=useState(false),[busy,loading]=useState(false)
 const [error,fail]=useState(''),[note,feedback]=useState('')
 const [draft,preview]=useState<{before:Project,next:Project}>()
 const upload=useRef<HTMLInputElement>(null)
 const {kind,mapping,extras}=cfg
 const labels:Record<string,string>=columnsFor(kind)
 const change=(patch:Partial<SourceProfile>,reset=false)=>{
   settings({...cfg,...patch});preview(undefined);fail('');feedback('')
   if(reset){fill([]);fields([]);if(upload.current)upload.current.value=''}
 }
 function keep(list:SourceProfile[]){
   try{localStorage.setItem(key,JSON.stringify(list));remember(list)}
   catch{throw Error('浏览器无法保存模板，请检查本机存储设置')}
 }
 function save(){
  try{
    const copy=profileCopy(cfg)
    if(allProfiles.some(x=>x.title===copy.title&&!allowed(x.kind)))throw Error('其他类型的模板已使用此名称，请换一个名称')
    const list=[copy,...allProfiles.filter(x=>x.title!==copy.title)]
    if(list.length>40)throw Error('本机最多保存 40 份模板')
    keep(list);fail('');feedback('模板已保存到本机，未保存令牌与数据内容。')
  }catch(e){fail((e as Error).message)}
 }
 function receive(names:string[],data:RawRow[]){
   if(stage&&kind==='markets'){
     const city=names.find(s=>['城市','city','城市名称'].includes(s.trim().toLowerCase()))
     if(city&&data.some(x=>x[city]!=null&&String(x[city]).trim()&&!sameCity(String(x[city]),p.city)))
       throw Error('请仅导入'+p.city+'的商圈资料，其他城市请分开比较')
   }
   const next=autoMap(names,kind,extras)
   for(const col of names)if(Object.hasOwn(mapping,col))next[col]=mapping[col]
   fields(names);fill(data);settings({...cfg,mapping:next})
 }
 async function read(file?:File,probe=false){
   if(busy||!web&&!file)return
   loading(true);preview(undefined);fill([]);fields([]);fail('');feedback('')
   try{
     if(file){
       const data=await readTable(file)
       receive(Object.keys(data[0]),data)
       feedback('已读取 '+data.length+' 条，核对每一列的用途后预览。')
     }else{
       const {url,path,format,areaParams}=profileCopy({...cfg,title:'本次连接'})
       if(!url)throw Error('请填写 HTTPS 接口地址')
       const result=await api<{count:number,columns:string[],rows?:RawRow[]}>('data/'+(probe?'test':'query'),{
         url,token,path:format==='json'?path:'',format,...(areaParams?{city:p.city,district:p.area||undefined}:{})
       })
       receive(result.columns,result.rows??[])
       feedback(probe?'连接成功，共 '+result.count+' 条。点击查询数据后可预览。':'已查询 '+result.count+' 条，未写入项目。')
     }
   }catch(e){fail((e as Error).message+'。项目资料未改变，可切换到表格导入。')}
   finally{loading(false)}
 }
 function apply(){
   if(!draft)return
   if(draft.before!==p){fail('项目内容已变化，请重新预览');preview(undefined);return}
   const next=draft.next
   if(stage){
     try{stage.accept(next)}catch(e){fail((e as Error).message)}
     return
   }
   rebindProject(p,next.shops)
   saveProject(next)
   if(kind==='shops')selectSite(next.shops.at(-1)!.id)
   openDialog()
   useProjects.setState({home:false,section:kind==='listings'||kind==='actuals'?'shops':kind,propertyTab:kind==='listings'?'listings':undefined})
   go(kind==='actuals'?'analysis':'properties')
   say('已导入 '+rows.length+' 条'+kindNames[kind])
 }
 const selected=profiles.find(x=>x.title===cfg.title)
 return <div className="v7-shell v7-sources">
   <p>{stage?'仅导入'+p.city+'的资料。招租线索需填区域，商圈数据需填统计范围。选定商圈后才保存对应资料。':'数据先在这里预览，确认后写入「'+p.name+'」。'}只使用可合法处理的资料，跳过联系人和内部凭据。</p>
   {p.demo&&<div className="v5-warn">当前为合成演示，真实资料请先<button className="v5-text" onClick={()=>openDialog('create')}>新建实勘项目</button>。</div>}
   <fieldset disabled={busy}>
   <div className="v5-grid">
    <label>目标资料<select aria-label="目标资料" value={kind} onChange={e=>{change(start(e.target.value as ImportKind),true);secret('')}}>
      {Object.entries(kindNames).filter(([k])=>allowed(k)).map(([k,t])=><option key={k} value={k}>{t}</option>)}</select></label>
    <label>使用本机模板<select aria-label="使用本机模板" value={selected?.title??''} onChange={e=>{
      const x=profiles.find(t=>t.title===e.target.value)
      change(x??start(kind),true);online(!!x?.url&&!standAlone);secret('')
    }}><option value="">新建模板</option>{profiles.map(x=><option key={x.title} value={x.title}>{x.title}</option>)}</select></label>
   </div>
   <Segments className="v5-switch" selection={Number(web)} multiline aria-label="数据接入方式">
    <button aria-pressed={!web} onClick={()=>{online(false);secret('');change({},true)}}>本机表格</button>
    <button aria-pressed={web} disabled={standAlone} onClick={()=>{online(true);change({},true)}}>HTTPS 接口</button>
   </Segments>
   {standAlone&&<p>离线版支持表格和模板，联网查询请使用网站版。</p>}
   {!web?<><label className="v5-upload"><FileUp size={22}/>选择 Excel 或 CSV <small>首行列名，.xlsx 第一张工作表或 UTF-8 CSV，最大 2 MB</small>
     <input type="file" ref={upload} aria-label="选择数据文件" accept=".xlsx,.csv" onChange={e=>{void read(e.target.files?.[0]);e.target.value=''}}/></label>
    <button className="v5-text" onClick={()=>download(kindNames[kind]+'模板.csv',kind==='listings'?leadTemplate():csvFile(p,kind,true))}><Download size={16}/>下载标准表头</button></>:
    <>
     <label>公网 HTTPS 接口地址<input value={cfg.url} autoComplete="off" placeholder="https://data.example.org/sites" onChange={e=>{change({url:e.target.value},true);secret('')}}/></label>
     <p>接口使用 GET 请求，地址请勿包含令牌、查询串和账号。令牌只随本次请求发送。</p>
     <label>访问令牌（Bearer，可选）<input type="password" value={token} autoComplete="new-password" onChange={e=>{secret(e.target.value);change({},true)}}/></label>
     <div className="v5-grid">
      <label>响应格式<select aria-label="响应格式" value={cfg.format} onChange={e=>change({format:e.target.value as SourceProfile['format']},true)}><option value="json">JSON 数组</option><option value="csv">UTF-8 CSV</option></select></label>
      {cfg.format==='json'&&<label>数组路径<input value={cfg.path} placeholder="如 data.items，顶层数组留空" onChange={e=>change({path:e.target.value},true)}/></label>}
     </div>
     <label className="v5-check"><input type="checkbox" checked={cfg.areaParams} onChange={e=>change({areaParams:e.target.checked},true)}/>附带城市 city={p.city}{p.area&&' 和区域 district='+p.area}</label>
     <div className="v5-actions"><button className="v5-btn" onClick={()=>void read(undefined,true)}>测试连接</button><button className="v5-btn" onClick={()=>void read()}><Database size={15}/>查询数据</button></div>
    </>}
   {kind==='markets'&&<div className="v7-ext"><IndicatorFields extras={extras} set={next=>change({extras:next})}/></div>}
   {cols.length>0&&<><h3>核对列名 · {cols.length} 列</h3>
     <div className="v7-mapping">{cols.map(col=><div key={col} className="v7-mapping-row">
       <div><b>{col}</b><small>{String(rows[0]?.[col]??'').slice(0,50)}</small></div>
       <select aria-label={col+' 对应字段'} value={mapping[col]??''} onChange={e=>change({mapping:{...mapping,[col]:e.target.value}})}>
        <option value="">跳过本列</option>
        {Object.entries(columnsFor(kind)).map(([k,t])=><option value={k} key={k}>{t}</option>)}
        {extras.map(({name,unit},i)=>name&&<option key={i} value={'@'+name}>{name}（{unit}）</option>)}
       </select>
     </div>)}</div>
   </>}
   <div className="v7-template">
    <label>模板名称<input aria-label="模板名称" value={cfg.title} maxLength={60} onChange={e=>change({title:e.target.value})} placeholder="可选，保存后复用"/></label>
    <button className="v5-btn" onClick={save}>{selected?'更新模板':'保存模板'}</button>
    {selected&&<button className="v5-icon" title="删除本机模板" onClick={()=>{
      if(window.confirm('删除本机模板「'+selected.title+'」？'))try{keep(allProfiles.filter(t=>t!==selected));change({title:''})}catch(e){fail((e as Error).message)}
    }}><Trash2 size={16}/></button>}
   </div>
   </fieldset>
   {busy&&<p className="section-loading" role="status"><Spinner/>正在读取…</p>}
   {note&&<p role="status" className="v5-note">{note}</p>}
   {error&&<p className="v5-warn" role="alert">{error}</p>}
   {draft&&<>
    <h3>将新增 {rows.length} 条{kindNames[kind]}</h3>
    <div className="v5-scroll"><table><thead><tr>{cols.filter(k=>mapping[k]).map(k=><th key={k}>{labels[mapping[k]]??mapping[k].replace(/^@/,'')} · {k}</th>)}</tr></thead>
    <tbody>{rows.slice(0,5).map((r,i)=><tr key={i}>{cols.filter(k=>mapping[k]).map(k=><td key={k}>{String(r[k]??'—').slice(0,80)}</td>)}</tr>)}</tbody></table></div>
    {kind==='listings'&&<p>{stage?'未填城市时使用'+p.city+'。':'未指定城市和区域时沿用当前项目。'}写入招租线索后可逐条加入候选。</p>}
   </>}
   <div className="v5-cta"><button onClick={()=>stage?stage.cancel():openDialog()}>取消</button>
    {draft?<button className="v5-btn main" onClick={apply}><Check size={15}/>{stage?'用于本次比较':'确认写入'}</button>:
     <button disabled={!rows.length||busy} className="v5-btn main" onClick={()=>{
       try{fail('');preview({before:p,next:importRows(p,rows,cfg)})}catch(e){fail((e as Error).message)}
     }}>预览导入</button>}
   </div>
 </div>
}
