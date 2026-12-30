import {useEffect,useState} from 'react'
import {Spinner} from './Feedback'
import {AddPhoto,ReviewVisit} from './PhotoReview'
import {Download,Smartphone,ArrowRight,FileUp,Check,Share2,MapPin,Clock,FileArchive} from 'lucide-react'
import {availabilityLabels,quoteWarning,amount,uniqueId,yuan,type Project} from './project'
import {mergeField,packProject,photoKeys,saveFile,unpackProject,type Pack} from './fieldPack'
import {readPhoto,useProjects,openDialog,persistPack,loadProject,say,rebindProject} from './projectStore'
import {standAlone} from './store'

export const fieldUrl=()=>{const u=new URL(location.href);u.search='?field=1';u.hash='';return u.href}
export function PhoneLink(){
 const [qr,setQR]=useState('')
 useEffect(()=>{
    if(!standAlone&&location.protocol==='https:')void import('qrcode').then(q=>q.toDataURL(fieldUrl(),{width:144,margin:1})).then(setQR).catch(()=>{})
 },[])
 if(standAlone)return <p>离线时可导入、合并与备份实勘包。手机断网采集请先在 HTTPS 网站打开手机实勘。</p>
 return <div className="v6-phone-link">
   {qr&&<img width="104" height="104" src={qr} alt="用手机扫码访问采集页"/>}
   <div><button className="v5-text" onClick={()=>location.assign(fieldUrl())}><Smartphone size={17}/>打开手机实勘 <ArrowRight size={15}/></button>
   <p>{qr?'手机扫码打开采集页，项目资料请另行传输。':'当前地址适用于本机。跨设备扫码与定位请使用 HTTPS 网站。'}</p></div>
 </div>
}
export function Exchange({p,phone=false,onOpen}:{p?:Project,phone?:boolean,onOpen?:(p:Project)=>void}){
 const [photos,includePhotos]=useState(false),[contacts,includeContacts]=useState(false)
 const [incoming,preview]=useState<Pack>(),[merge,compare]=useState(false),[take,choose]=useState<Set<string>>(new Set())
 const [busy,lock]=useState(false),[error,fail]=useState(''),[msg,setMsg]=useState('')
 const existing=useProjects(s=>p?s.projects[p.id]:undefined)
 const count=p?photoKeys(p).length:0
 async function run(action:()=>Promise<void>){
    if(busy)return
    try{lock(true);fail('');setMsg('');await action()}catch(e){if((e as Error).name!=='AbortError')fail((e as Error).message||'资料操作失败')}
    finally{lock(false)}
 }
 async function send(share=false){
    if(!p)return
    const file=await packProject(p,{photos,contacts},readPhoto)
    const name=p.name+'-实勘包.shunlu'
    if(share){
      const files=[new File([file],name,{type:file.type})]
      if(navigator.canShare?.({files})){await navigator.share({files});return}
    }
    saveFile(file,name);setMsg('已生成实勘包，请妥善保管商业资料')
 }
 const canMerge=!!(incoming&&p&&existing)&&p!.demo===incoming!.project.demo
 let result:ReturnType<typeof mergeField>|undefined,problem=''
 if(merge&&canMerge)try{result=mergeField(p!,incoming!.project,take)}catch(e){problem=(e as Error).message}
 async function apply(useMerge:boolean){
   if(!incoming)return
   if(useMerge&&!result)return
   const next=useMerge?result!.project:{...incoming.project,id:uniqueId()}
   if(phone&&next.demo)throw Error('手机采集仅用于实勘项目，请在工作台打开合成演示。')
   if(useMerge&&useProjects.getState().projects[next.id]?.value!==p)throw Error('原项目已变化，请重新预览')
   const keys=new Set(photoKeys(next))
   const saved=await persistPack(next,new Map([...incoming.photos].filter(([key])=>keys.has(key))),useMerge)
   if(p&&useMerge)rebindProject(p,saved.shops)
   if(onOpen)onOpen(saved)
   else{await loadProject(saved,false);say(useMerge?'实勘包已合并，原资料已保存为历史版本':'已导入独立副本')}
   preview(undefined)
 }
 return <div className="v6-exchange">
    {!phone&&<PhoneLink/>}
    {p&&<><h3>导出「{p.name}」</h3><p>包含当前铺位、实勘和经营记录，不含服务密钥、历史版本和高德原始数据。请检查备注中的个人信息。</p>
      <div className="v5-actions"><label className="v5-check"><input type="checkbox" aria-label="包含照片" disabled={!count} checked={photos} onChange={e=>includePhotos(e.target.checked)}/>包含照片（{count}）</label>
      <label className="v5-check"><input type="checkbox" checked={contacts} onChange={e=>includeContacts(e.target.checked)}/>包含联系人与联系方式</label></div>
      <div className="v5-actions">
        <button disabled={busy} className="v5-btn main" onClick={()=>run(()=>send())}><Download size={16}/>导出实勘包</button>
        {typeof navigator.share==='function'&&<button className="v5-btn" disabled={busy} onClick={()=>run(()=>send(true))}><Share2 size={16}/>分享至其他应用</button>}
      </div></>}
    <h3>导入与合并</h3>
    <p>选择手机或电脑保存的 .shunlu 资料包，也可打开之前导出的项目 JSON。</p>
    <label className="v5-btn v5-file"><FileUp size={16}/>选择资料包<input type="file" aria-label="选择资料包" disabled={busy} accept=".shunlu,.json,application/octet-stream,application/json" onChange={e=>{
      const f=e.target.files?.[0];e.target.value='';preview(undefined);compare(false);choose(new Set())
      if(f)void run(async()=>preview(await unpackProject(f)))
    }}/></label>
    {incoming&&<div className="v6-incoming">
      <b><FileArchive size={17}/> {incoming.project.name}</b>
      <p>{incoming.project.demo?'合成演示':'实勘'} · {incoming.project.city} · {incoming.project.area} · {incoming.project.shops.length} 处铺位 · {incoming.photos.size} 张照片</p>
      <div className="v5-actions">
       {!merge&&canMerge&&<button className="v5-btn main" disabled={busy} onClick={()=>compare(true)}>预览合并</button>}
       <button className="v5-btn" disabled={busy} onClick={()=>run(()=>apply(false))}>导入为新项目</button>
      </div>
      {result&&p&&<><p><b>合并到 {p.name}</b></p><p>新增 {result.added} 条 · 重复 {result.duplicates} 条 · 冲突 {result.conflicts.length} 条</p>
       <p>勾选要采用的外来记录。其他冲突保留本机内容。原有经营预测及月报保留，合并前自动保存版本。</p>
       {result.conflicts.map(x=><label className="v5-check" key={x.key}><input type="checkbox" checked={take.has(x.key)} onChange={e=>{
         const next=new Set(take);if(e.target.checked)next.add(x.key);else next.delete(x.key);choose(next)
       }}/>{x.text}</label>)}
       <button className="v5-btn main" disabled={busy||(!result.added&&!take.size)} onClick={()=>run(()=>apply(true))}><Check size={16}/>确认合并</button></>}
    </div>}
    {(error||problem)&&<p role="alert" className="v5-warn">{error||problem}</p>}
    {(msg||busy)&&<p role="status" className="section-loading">{busy?<><Spinner/>正在处理资料…</>:msg}</p>}
    {!phone&&<div className="v5-cta"><button disabled={busy} onClick={()=>openDialog('library')}>返回项目管理</button></div>}
 </div>
}
export function Photo({photo}:{photo:string}){
 const [url,setUrl]=useState('')
 useEffect(()=>{
    let active=true,link=''
    readPhoto(photo).then(b=>{if(active&&b){link=URL.createObjectURL(b);setUrl(link)}}).catch(()=>{})
    return ()=>{active=false;if(link)URL.revokeObjectURL(link)}
 },[photo])
 if(!url)return <small>暂无本机附件</small>
 return <a href={url} target="_blank" rel="noopener noreferrer" aria-label="查看实勘照片"><img src={url} loading="lazy" alt="实勘现场"/></a>
}
export function Evidence({p}:{p:Project}){
 const [id,select]=useState(p.shops[0]?.id)
 const s=p.shops.find(x=>x.id===id)??p.shops[0]
 if(!s)return null
 const visits=p.visits.filter(x=>x.id===s.id).reverse()
 const quotes=p.quotes.filter(x=>x.id===s.id).reverse()
 return <section className="v5-panel">
   <div className="v5-line"><h2>实勘与报价</h2><div className="v5-actions">
     <select aria-label="实勘铺位" value={s.id} onChange={e=>select(e.target.value)}>{p.shops.map(shop=><option value={shop.id} key={shop.id}>{shop.id} · {shop.name}</option>)}</select>
     <button className="v5-btn" onClick={()=>openDialog('shop',s.id)}>编辑租赁资料</button>
     <button className="v5-btn main" onClick={()=>openDialog('exchange')}>实勘包与备份</button>
   </div></div>
   <div className="v6-data-pair"><div><h3>租赁跟进</h3>
    <p>联系人　{s.contact??'未填写'}　{s.phone??''}</p><p>押付方式　{s.payment??'待确认'}　转让费　{yuan(s.transfer)}</p>
    <p>当前月租　{yuan(s.rent)}　{s.date??'核实日期待补'} · {s.source??'来源待补'}</p>
    <p>有效期　{s.validUntil??'未注明'}　{s.sourceUrl&&<a href={s.sourceUrl} target="_blank" rel="noopener noreferrer">查看招租原始链接</a>}</p>
    {!p.demo&&quoteWarning(s,p.reviewDays)&&<p className="v5-warn">{quoteWarning(s,p.reviewDays)}</p>}
    <h3>报价历史</h3>{quotes.map((q,i)=><div className="v5-kv" key={i}><span>{q.date??'日期待核'} · {q.source??'来源待核'} {q.availability&&availabilityLabels[q.availability]} {q.payment} {q.validUntil&&'有效至 '+q.validUntil} {q.sourceUrl&&<a href={q.sourceUrl} target="_blank" rel="noopener noreferrer">来源</a>}</span><b>{yuan(q.rent)}{quotes[i+1]&&q.rent!==quotes[i+1].rent?'（'+(q.rent>quotes[i+1].rent?'涨':'降')+yuan(Math.abs(q.rent-quotes[i+1].rent))+'）':''}</b></div>)}
    {!quotes.length&&<p>修改铺位月租或报价来源后会保留历史。</p>}</div>
    <div><h3>到店记录 · {visits.length} 次</h3>
    {!p.demo&&<AddPhoto key={p.id+s.id} p={p} id={s.id}/>}
    {!visits.length&&<p>使用手机实勘记录排队、定位和照片，或导入现场资料包。</p>}
    {visits.map(v=><article key={v.key} className="v6-visit"><b><Clock size={14}/> {v.date} {v.time} · {v.source}</b>
      <p>{v.note} {v.waiting==null?'':'排队 '+v.waiting+' 秒'}</p>
      {v.position&&<p><MapPin size={14}/> 设备定位 {v.position.lng}，{v.position.lat} · 精度约 {amount(v.position.accuracy)} 米。核对后另填高德坐标。</p>}
      <div className="field-photos">{v.photos.map(key=><Photo key={key} photo={key}/>)}</div>
      {!p.demo&&<ReviewVisit p={p} v={v}/>}
    </article>)}</div>
   </div>
 </section>
}
