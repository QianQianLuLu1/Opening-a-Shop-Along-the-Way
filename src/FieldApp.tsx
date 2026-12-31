import {compress,Thumb,ReviewList} from './PhotoReview'
import {flowCoverageLine} from './flowReview'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {ArrowLeft,Plus,Minus,Clock,MapPin,Camera,Check,Store,ClipboardList,PackageOpen,Users,Timer,RotateCcw,X,ChevronDown} from 'lucide-react'
import {profiles,type Industry} from './types'
import {compareFlow,availabilityLabels,editSite,insertRow,newProject,nextCode,today,uniqueId,yuan,type Project,type Pin,type Shop,type Assessment} from './project'
import {useProjects,startLibrary,persistPack,localWrite,localRead,selectFieldProject} from './projectStore'
import {SurveyFields} from './Competition'
import {OpeningChecks} from './OpeningTools'
import {ListChecks} from 'lucide-react'
import {Exchange} from './Exchange'
import SyncStatus from './SyncStatus'
import {BusyLabel,ChangeMark,PanelMotion,ReorderGroup,Reveal,Segments,StateSwap} from './Feedback'

const tabs=[['count','客流计数',Users],['visit','现场记录',ClipboardList],['rival','竞品调查',Store],['checks','开店核查',ListChecks],['pack','实勘包',PackageOpen]] as const
type Tab=(typeof tabs)[number][0]
type Draft={
 checks?:Shop['checks'],people:number,start?:number,manual?:boolean,date?:string,time?:string,waiting?:string,queued?:number,
 assessments?:Assessment[],photos:{key:string,blob:Blob}[],position?:Pin,visit:Record<string,string>,rival:Record<string,string>
}
const empty=():Draft=>({people:0,photos:[],visit:{},rival:{}})
const hhmm=(d=new Date())=>[d.getHours(),d.getMinutes()].map(x=>String(x).padStart(2,'0')).join(':')
const clock=(n:number)=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
const values=(el:HTMLFormElement)=>Object.fromEntries([...new FormData(el)].filter(([,v])=>typeof v==='string')) as Record<string,string>
function useOffline(){
 const [state,change]=useState('等待离线资源')
 useEffect(()=>{
   if(!('serviceWorker' in navigator)||!window.isSecureContext){
      change('仅在线 · 需 HTTPS');return
   }
   const timeout=window.setTimeout(()=>change('离线未就绪，请联网刷新'),30000)
   navigator.serviceWorker.ready.then(()=>{clearTimeout(timeout);change('可离线使用')}).catch(()=>change('离线资源不可用'))
   return ()=>clearTimeout(timeout)
 },[])
 return state
}
export function FieldApp(){
 const {ready,active,projects,issue,templates}=useProjects()
 const p=projects[active??'']?.value
 const current=p&&!p.demo?p:undefined
 const [site,pick]=useState(''),[open,display]=useState<'create'|'import'|'add'|'library'>()
 const [error,fail]=useState(''),[busy,lock]=useState(false)
 const offline=useOffline()
 const list=Object.values(projects).map(x=>x.value).filter(p=>!p.demo)
 useEffect(()=>{document.title='手机实勘 · 顺路开店';void startLibrary(true)},[])
 const s=current?.shops.find(x=>x.id===site)??current?.shops[0]
 function activate(next:Project){
    selectFieldProject(next.id)
    pick(next.shops[0]?.id??'');display(undefined);fail('')
    document.querySelector('.field-page')?.scrollTo(0,0)
 }
 async function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(busy)return
    const v=values(e.currentTarget)
    try{
       lock(true);fail('')
       const template=templates.find(t=>'template/'+t.customProfile.name===v.industry)
       const first=open==='add'&&current?current:newProject(v.project,v.city,v.area,template?.industry??v.industry as Industry,template)
       const id=nextCode(first)
       const next=editSite(first,{id,name:v.shop,address:v.address})
       activate(await persistPack(next));pick(id)
    }catch(e){fail((e as Error).message)}finally{lock(false)}
 }
 return <main className="field-page v5-page" data-surface="field" id="main-panel">
  <div className="field-wrap">
    <header className="field-head"><button aria-label="返回电脑工作台" onClick={()=>{if(navigator.onLine)location.assign(location.pathname);else fail('工作台需要联网，实勘记录可在本页继续保存')}}><ArrowLeft size={21}/></button>
      <h1>手机实勘</h1><ChangeMark value={offline} className={offline==='可离线使用'?'ready':''}>{offline}</ChangeMark></header>
    {issue&&<p role="alert" className="v5-warn">{issue}</p>}
    {error&&open!=='create'&&open!=='add'&&<p className="v5-warn" role="alert">{error}</p>}
    <PanelMotion className="field-scene" scene={!ready?'loading':open??current?.id??'library'}>
    {!ready?<p>正在打开本机项目…</p>:open==='create'||open==='add'?<form className="field-sheet" onSubmit={create}>
      <h2>{open==='create'?'新建实勘项目':'添加铺位'}</h2>
      {open==='create'&&<>
       <label>项目名称<input name="project" maxLength={100} required placeholder="如 城西咖啡选址"/></label>
       <div className="v5-grid"><label>城市<input name="city" required maxLength={80}/></label><label>商圈<input name="area" required maxLength={80}/></label></div>
       <label>经营业态<select name="industry" defaultValue="coffee">{templates.map(t=><option key={t.customProfile.name} value={'template/'+t.customProfile.name}>{t.customProfile.name} · 本机模板</option>)}{Object.entries(profiles).map(([k,a])=><option value={k} key={k}>{a.name}</option>)}</select></label>
      </>}
      <label>铺位名称<input name="shop" maxLength={100} required placeholder="写下可辨认的门店名"/></label>
      <label>铺位地址<input name="address" maxLength={160}/></label>
      {error&&<p className="v5-warn" role="alert">{error}</p>}
      <button className="v5-btn main field-save" disabled={busy} aria-busy={busy}><BusyLabel busy={busy} label="正在创建…">创建并采集</BusyLabel></button>
      <button className="v5-text" type="button" onClick={()=>display(undefined)}>取消</button>
    </form>:open==='import'?<section className="field-sheet">
      <Exchange phone onOpen={activate}/><button className="v5-text" onClick={()=>display(undefined)}>返回</button>
    </section>:!current||open==='library'?<div className="field-sheet field-welcome">
      <div className="field-brand"><MapPin size={28}/></div><h2>先选一处要考察的铺位</h2>
      <p>用手机记录门前人次、租金和竞品，带回电脑比较。资料默认只存在这台设备。</p>
      {list.map(x=><button className="v5-btn" key={x.id} onClick={()=>activate(x)}>{x.name} · {x.shops.length} 处</button>)}
      <button className="v5-btn main" onClick={()=>display('create')}><Plus size={18}/>新建实勘项目</button>
      <button className="v5-btn" onClick={()=>display('import')}><PackageOpen size={18}/>导入项目或实勘包</button>
    </div>:<>
      <div className="field-choice"><div><button onClick={()=>display('library')}>{current.name}<ChevronDown size={16}/></button>
       <select aria-label="切换实勘铺位" value={s?.id??''} onChange={e=>pick(e.target.value)}>{current.shops.map(x=><option value={x.id} key={x.id}>{x.id} · {x.name}</option>)}</select>
      </div><button className="v5-btn" disabled={current.shops.length>=20} onClick={()=>display('add')}><Plus size={17}/>添加铺位</button></div>
      <SyncStatus key={current.id} id={current.id} field/>
      <PanelMotion scene={s?.id??''}>
       {s?<Recorder key={current.id+s.id} p={current} site={s} onOpen={activate}/>:<p>请添加第一处铺位。</p>}
      </PanelMotion>
    </>}
    </PanelMotion>
  </div>
 </main>
}
function Recorder({p,site,onOpen}:{p:Project,site:Shop,onOpen:(p:Project)=>void}){
 const missing=compareFlow(p.flow,p.shops.map(x=>x.id)).rows.find(r=>r.id===site.id)?.missing??[]
 const key=p.id+'/'+site.id
 const [d,show]=useState<Draft>(empty)
 const ref=useRef(d)
 const [now,tick]=useState(Date.now)
 const [note,tell]=useState(''),[error,fail]=useState(''),[ready,enable]=useState(false)
 const [task,lock]=useState<'save'|'photos'>()
 const busy=!!task,saving=task==='save'
 const [tab,setTab]=useState<Tab>('count'),[epoch,reset]=useState(0),[locating,locate]=useState(false)
 const alive=useRef(true)
 useEffect(()=>{
   alive.current=true
   localRead<Draft>('drafts',key).then(data=>{if(data&&alive.current){show(data);ref.current=data;tell('已恢复本机草稿')}})
   .catch(e=>fail(e.message)).finally(()=>enable(true))
   return ()=>{alive.current=false}
 },[key])
 useEffect(()=>{
   if(!d.start&&!d.queued)return
   const t=window.setInterval(()=>tick(Date.now()),500)
   return ()=>clearInterval(t)
 },[d.start,d.queued])
 function update(patch:Partial<Draft>){
   if(!alive.current)return
   const next={...ref.current,...patch}
   ref.current=next;show(next);tell('')
   void localWrite('drafts',key,next).catch(()=>fail('未能保存草稿，请检查设备存储空间'))
 }
 function notify(msg:string){tell(msg);fail('')}
 async function run(fn:()=>Promise<void>,operation:'save'|'photos'='save'){
   if(busy)return
   try{lock(operation);fail('');tell('');await fn()}catch(e){fail((e as Error).message||'无法保存，请重试')}finally{lock(undefined)}
 }
 async function commit(next:Project,patch:Partial<Draft>,msg:string,photos?:Map<string,Blob>){
   const remaining={...ref.current,...patch}
   await persistPack(next,photos,false,key,remaining)
   ref.current=remaining;show(remaining);reset(x=>x+1);notify(msg)
 }
 const elapsed=d.start?Math.max(0,Math.floor((now-d.start)/1000)):0
 const left=Math.max(0,900-elapsed)
 const wait=d.queued?Math.max(0,Math.floor((now-d.queued)/1000)):Number(d.waiting||0)
 function position(){
   const denied=()=>{locate(false);fail('定位不可用。可以继续保存记录，稍后在电脑上核对入口。')}
   if(!navigator.geolocation||!window.isSecureContext){denied();return}
   locate(true)
   navigator.geolocation.getCurrentPosition(({coords:c})=>{
      locate(false);fail('')
      update({position:{lng:+c.longitude.toFixed(7),lat:+c.latitude.toFixed(7),accuracy:+c.accuracy.toFixed(1)}})
   },denied,{timeout:10000,maximumAge:0,enableHighAccuracy:true})
 }
 function saveVisit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const v=values(e.currentTarget)
    void run(async()=>{
      const stamp=today()
      const quote=v.rent!==String(site.rent??'')||site.availability!==v.availability||v.payment!==(site.payment??'')||v.validUntil!==(site.validUntil??'')||v.sourceUrl!==(site.sourceUrl??'')||v.confirm==='on'
      const draft=editSite(p,{...site,...v,waiting:d.waiting??site.waiting,note:v.note||site.note,
        ...(quote?{source:v.source,date:stamp}:{source:site.source,date:site.date})})
      const visit={key:uniqueId(),id:site.id,date:stamp,time:hhmm(),note:v.note,source:v.source,
          assessments:d.assessments,position:d.position,waiting:d.waiting?Number(d.waiting):undefined,photos:d.photos.map(x=>x.key)}
      await commit({...draft,visits:[...draft.visits,visit]},{visit:{},photos:[],assessments:undefined,position:undefined,waiting:undefined,queued:undefined},
        '实勘已保存 · '+site.name,new Map(d.photos.map(x=>[x.key,x.blob])))
    })
 }
 function saveCount(){
    void run(async()=>{
      if(d.date&&d.date>today())throw Error('采样日期晚于今天，请核对日期')
      if(d.manual&&!Number.isFinite(d.people))throw Error('请填写实测人次，无人经过请填 0')
      if(!d.manual&&(!d.start||left))throw Error('请完成 15 分钟计数，或改用已完成的时段')
      const next=insertRow(p,'flow',{kind:'shop',id:site.id,date:d.date,time:d.time,people:d.people,source:d.manual?'人工录入 · 门前实测':'手机实测'})
      await commit(next,{start:undefined,people:0,manual:false,date:undefined,time:undefined},'已保存 '+d.people+' 人次 · '+d.time)
    })
 }
 function saveRival(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const v=values(e.currentTarget)
    void run(()=>commit(insertRow(p,'surveys',v),{rival:{}},'已保存竞品 · '+v.name))
 }
 const visit=(k:string,prev?:string|number|null)=>d.visit[k]??prev??''
 const currentDay=today()
 const measurements=p.flow.filter(f=>f.kind==='shop'&&f.id===site.id&&f.date<=currentDay)
 if(!ready)return <p>正在恢复采集草稿…</p>
 return <>
   <nav aria-label="现场采集"><Segments className="field-tabs" selection={tab} multiline>
    {tabs.map(([k,t,Icon])=><button key={k} disabled={busy} aria-pressed={tab===k} onClick={()=>{setTab(k);tell('');fail('')}}><Icon size={18}/>{t}</button>)}
   </Segments></nav>
   <PanelMotion scene={tab} order={tabs.findIndex(([id])=>id===tab)}>
   <section className="field-sheet" key={tab+epoch}>
   {tab==='count'&&<>
    <div className="v5-line"><h2>门前客流</h2><small>每次 15 分钟</small></div>
    {!!missing.length&&<details className="v5-fold"><summary>待补采 · {missing.length} 个时段</summary><p>{missing.join('、')}</p><p>请在相同类型的日期实测满 15 分钟。只有实际观察无人经过时才记为 0。</p></details>}
    {d.manual?<><div className="v5-grid">
      <label>采样日期<input type="date" max={today()} value={d.date??''} onChange={e=>update({date:e.target.value})}/></label>
      <label>开始时间<input type="time" max="23:45" value={d.time??''} onChange={e=>update({time:e.target.value})}/></label>
      </div><label>实测人次<input type="number" min={0} step={1} value={Number.isNaN(d.people)?'':d.people} onChange={e=>update({people:e.target.valueAsNumber})}/></label>
      <p>只录入已经观察满 15 分钟的时段。无人经过填 0。</p>
    </>:<>
    <div className="field-meter">
     <div className="field-clock"><Clock size={17}/>{clock(left)}<small><StateSwap stateKey={!d.start?0:left?1:2}>{!d.start?'准备计数':left?'剩余时间':'计数结束'}</StateSwap></small></div>
     <div className="field-progress" aria-hidden="true"><i style={{transform:'scaleX('+(1-left/900)+')'}}/></div>
     <div className="field-count"><strong><ChangeMark value={d.people}>{d.people}</ChangeMark></strong><span>人次</span></div>
     <div className="field-step">
      <button aria-label="减少 1 人" disabled={!d.start||!d.people||!left||busy} onClick={()=>update({people:d.people-1})}><Minus size={23}/></button>
      <button aria-label="增加 1 人" disabled={!d.start||!left||busy} onClick={()=>update({people:d.people+1})}><Plus size={26}/> 1 人</button>
     </div>
    </div>
    <p>看到行人经过就点一次。切换页面后计时继续，离开现场请重新采样。</p>
    </>}
    {!d.start&&!d.manual?<button className="v5-btn main field-save" onClick={()=>{
      if(hhmm()>'23:45'){fail('请在明天开始完整的 15 分钟采样');return}
      const start=Date.now();tick(start);update({start,date:today(),time:hhmm(),people:0})
    }}><Timer size={18}/>开始计数</button>:
    <button className="v5-btn main field-save" disabled={busy||(!d.manual&&!!left)} aria-busy={saving} onClick={saveCount}><BusyLabel busy={saving} label="正在保存…"><Check size={18}/>保存客流</BusyLabel></button>}
    <div className="v5-line"><button className="v5-text" disabled={busy} onClick={()=>{
      if(d.manual){
        if(Number.isFinite(d.people)&&!confirm('放弃尚未保存的补录人次？'))return
        update({manual:false,people:0,start:undefined,date:undefined,time:undefined})
      }else{
        if(d.start&&!confirm('放弃本次计数并改为补录？只能补录已完成的 15 分钟时段。'))return
        update({manual:true,start:undefined,people:NaN,time:'08:00',date:today()})
      }
    }}>{d.manual?'返回计数器':'录入完整时段'}</button>
    {d.start&&<button className="v5-text" onClick={()=>{if(confirm('放弃本次计数？'))update({start:undefined,people:0})}}><RotateCcw size={16}/>重置计数</button>}</div>
   </>}
   {tab==='visit'&&<form onSubmit={saveVisit} onChange={e=>update({visit:values(e.currentTarget)})}>
    <h2>现场记录</h2>
    <ReorderGroup className="field-photos" order={d.photos.map(x=>x.key)}>{d.photos.map(({key,blob},i)=><div key={key} data-order-id={key}><Thumb blob={blob}/><button type="button" disabled={busy} aria-label="移除照片" onClick={()=>update({photos:d.photos.filter(x=>x.key!==key),assessments:d.assessments?.filter(a=>a.photo!==i+1).map(a=>a.photo>i+1?{...a,photo:a.photo-1}:a)})}><X size={17}/></button></div>)}</ReorderGroup>
    <div className="v5-actions"><label className="v5-btn v5-file" aria-busy={task==='photos'}><BusyLabel busy={task==='photos'} label="压缩中…"><Camera size={18}/>添加照片</BusyLabel><input type="file" multiple accept="image/*" aria-label="拍照或添加照片" disabled={busy} onChange={e=>{
       const files=Array.from(e.target.files??[]);e.target.value=''
       void run(async()=>{
         if(d.photos.length+files.length>8)throw Error('一次最多 8 张照片')
         const photos=[...d.photos]
         for(const file of files)photos.push({key:uniqueId(),blob:await compress(file)})
         update({photos})
       },'photos')
    }}/></label>
    <button type="button" className="v5-btn" disabled={busy||locating} aria-busy={locating} onClick={position}><BusyLabel busy={locating} label="正在定位…"><MapPin size={16}/>获取位置</BusyLabel></button></div>
    <ReviewList key={d.photos.map(x=>x.key).join(',')} photos={d.photos} rows={d.assessments} disabled={busy} save={async assessments=>update({assessments})}/>
    {d.assessments?.length?<p>核查已加入草稿，请点击下方“保存实勘”一并保存。</p>:null}
    <Reveal>{d.position&&<p>设备原始定位 {d.position.lng}，{d.position.lat} · 精度约 {d.position.accuracy} 米。核实后另填高德坐标。<button type="button" className="v5-text" onClick={()=>update({position:undefined})}>清除</button></p>}</Reveal>
    <label>实勘备注<input name="note" maxLength={160} defaultValue={visit('note')} placeholder="能否直接进店、门头可见度等"/></label>
    <div className="v5-grid">
      <label>排队秒数<input aria-label="排队秒数" type="number" min={0} max={3600} step={1} disabled={!!d.queued} value={d.queued?wait:d.waiting??''} onChange={e=>update({waiting:e.target.value})}/></label>
      <button type="button" className="v5-btn field-end" onClick={()=>{tick(Date.now());update(d.queued?{queued:undefined,waiting:String(wait)}:{queued:Date.now()})}}><Clock size={16}/><StateSwap stateKey={Number(!!d.queued)}>{d.queued?'结束计时':'排队计时'}</StateSwap></button>
    </div>
    <h3>租赁核实</h3>
    <div className="v5-grid">
      <label>现场月租<input name="rent" type="number" min={0} step={.01} defaultValue={visit('rent',site.rent)}/></label>
      <label>出租状态<select name="availability" defaultValue={visit('availability',site.availability)}>{Object.entries(availabilityLabels).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select></label>
      <label>押付方式<input name="payment" maxLength={64} defaultValue={visit('payment',site.payment)}/></label>
      <label>转让费<input name="transfer" type="number" min={0} step={.01} defaultValue={visit('transfer',site.transfer)}/></label>
      <label>报价有效期<input type="date" name="validUntil" defaultValue={visit('validUntil',site.validUntil)}/></label>
      <label>招租原始链接<input name="sourceUrl" maxLength={600} defaultValue={visit('sourceUrl',site.sourceUrl)}/></label>
      <label>现场联系人<input name="contact" maxLength={64} defaultValue={visit('contact',site.contact)}/></label>
      <label>现场联系方式<input name="phone" maxLength={64} defaultValue={visit('phone',site.phone)}/></label>
    </div>
    <label>实勘来源<input name="source" maxLength={100} required defaultValue={visit('source','现场实勘')}/></label>
    <label className="v5-check"><input type="checkbox" name="confirm" defaultChecked={d.visit.confirm==='on'}/>今天已复核原报价，更新来源与核实日期</label>
    <button className="v5-btn main field-save" disabled={busy||!!d.queued||locating} aria-busy={saving}><BusyLabel busy={saving} label="正在保存…"><Check size={18}/>保存实勘</BusyLabel></button>
   </form>}
   {tab==='rival'&&<form onSubmit={saveRival} onChange={e=>update({rival:values(e.currentTarget)})}>
     <h2>附近同业</h2><SurveyFields site={site.id} row={d.rival}/>
     <button className="v5-btn main field-save" disabled={busy} aria-busy={saving}><BusyLabel busy={saving} label="正在保存…">保存竞品</BusyLabel></button>
   </form>}
   {tab==='checks'&&<OpeningChecks p={p} site={site} busy={busy} draft={d.checks} onDraft={checks=>update({checks})}
     onSave={next=>void run(()=>commit(next,{checks:undefined},'已保存开店核查'))}/>}
   {tab==='pack'&&<Exchange p={p} phone onOpen={onOpen}/>}
   {error&&<p role="alert" className="v5-warn">{error}</p>}
   {note&&<p role="status" className="field-saved"><Check size={16}/>{note}</p>}
   </section>
   <div className="field-log">
    <h2>本店记录</h2>
    <p>客流 {measurements.length} 次　实勘 {p.visits.filter(x=>x.id===site.id).length} 次　竞品 {p.surveys.filter(x=>x.id===site.id).length} 条</p>
    {tab==='count'&&<p>{flowCoverageLine(p,site.id)}</p>}
    {tab==='count'&&measurements.slice(-4).reverse().map(f=><div key={f.date+f.time} className="v5-kv"><span>{f.date}　{f.time}</span><b>{f.people} 人次</b></div>)}
    {tab==='visit'&&<p>最近月租 {yuan(site.rent)}　{site.note}</p>}
    {tab==='rival'&&p.surveys.filter(x=>x.id===site.id).slice(-4).reverse().map(x=><div key={x.key} className="v5-kv"><span>{x.name} · {x.date}</span><b>{yuan(x.price)}</b></div>)}
   </div>
   </PanelMotion>
 </>
}
