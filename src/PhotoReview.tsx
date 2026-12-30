import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Camera,ClipboardCheck} from 'lucide-react'
import {assessmentText,inspectionFields,readAssessment,today,uniqueId,type Assessment,type Visit,type Project} from './project'
import {standAlone} from './store'
import {persistPack,readPhoto,useProjects} from './projectStore'
import {BusyLabel,ChangeMark,PanelMotion,Spinner} from './Feedback'
import {play} from './motion'

export async function compress(file:Blob){
 if(file.size>25*1024*1024||!/^image\/(jpeg|jpg|png|webp|heic|heif|avif)$/i.test(file.type))throw Error('请选择 25 MB 以内的手机照片')
 const img=new Image()
 const url=URL.createObjectURL(file)
 try{
    img.src=url
    await img.decode()
    const scale=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight))
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale))
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
    const ctx=canvas.getContext('2d')
    if(!ctx)throw Error('当前浏览器无法处理照片')
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(img,0,0,canvas.width,canvas.height)
    const blob=await new Promise<Blob|null>(ok=>canvas.toBlob(ok,'image/jpeg',.8))
    if(!blob||blob.size>2*1024*1024)throw Error('照片过大，请改用较小的图片')
    return blob
 }finally{URL.revokeObjectURL(url)}
}
export function Thumb({blob,preview=false}:{blob:Blob,preview?:boolean}){
 const [url,show]=useState('')
 useLayoutEffect(()=>{const u=URL.createObjectURL(blob);show(u);return ()=>URL.revokeObjectURL(u)},[blob])
 return url?<img src={url} alt="待保存照片" onLoad={preview?e=>{play(e.currentTarget,[{opacity:.45},{opacity:1}])}:undefined}/>:null
}

type Target={host:string,model:string,revision:string}
type Attachment={key:string,blob?:Blob}
const keys=Object.keys(inspectionFields) as (keyof typeof inspectionFields)[]
function ReviewEditor({image,index,saved,accept,close}:{
 image?:Attachment,index:number,saved?:Assessment,accept:(row:Assessment)=>Promise<void>,close:()=>void
}){
 const [photo,show]=useState<Blob>(),[target,confirm]=useState<Target>()
 const [fields,edit]=useState<Assessment>(saved??{photo:index,ai:false})
 const [busy,lock]=useState(''),[error,fail]=useState(''),[draft,suggest]=useState(false)
 const controller=useRef<AbortController>()
 const key=image?.key,blob=image?.blob
 useEffect(()=>{
   let active=true
   if(key)void (async()=>{
     try{
       const raw=blob??await readPhoto(key)
       if(!raw)throw Error()
       // Re-encode even imported attachments. The preview and sent bytes are identical.
       const jpg=await compress(raw)
       if(active)show(jpg)
     }catch{if(active)fail('没有可用的本机照片，仍可手工填写。')}
   })()
   return ()=>{active=false;controller.current?.abort()}
 },[key,blob])
 async function run(label:string,fn:()=>Promise<void>){
   if(busy||controller.current)return
   controller.current=new AbortController()
   try{lock(label);fail('');await fn()}catch(e){
     fail(e instanceof Error&&e.name==='Error'?e.message:'服务暂不可用，请手工填写。没有自动重试。')
   }finally{lock('');controller.current=undefined}
 }
 function request(path:string,init:RequestInit={}){
   if(standAlone||!navigator.onLine)throw Error('当前离线，可手工填写核查结果。')
   return fetch('/api/llm/'+path,{...init,cache:'no-store',redirect:'error',mode:'same-origin',
     signal:AbortSignal.any([controller.current!.signal,AbortSignal.timeout(25000)])})
 }
 async function prepare(){
   const r=await request('photo-target')
   const t=r.ok&&await r.json()
   if(!t?.enabled||!t.model||!t.host||!t.revision)throw Error('未配置图片模型。可在设置中配置支持图片的服务，或直接手工填写。')
   confirm(t)
 }
 async function send(){
   if(!photo||!target)return
   confirm(undefined)
   const r=await request('inspect-photo',{method:'POST',body:photo,headers:{
     'Content-Type':'image/jpeg','X-Photo-Consent':'once','X-LLM-Revision':target.revision}})
   if(r.status===409)throw Error('模型设置已更改。请重新核对服务后再发送。')
   if(!r.ok)throw Error('分析未完成，请检查模型是否支持图片或手工填写。没有自动重试。')
   const data=await r.json()
   if(!keys.every(k=>typeof data?.[k]==='string'&&data[k].trim()&&data[k].length<=120))throw Error('没有可用的核查结果，请手工填写。')
   const next=readAssessment({...data,photo:index,ai:true})
   // Manual edits have priority over suggestions.
   for(const k of keys)if(fields[k]?.trim())next[k]=fields[k]
   edit(next);suggest(true)
 }
 return <PanelMotion className="photo-review" scene={index} enter>
   <b>{index?'照片 '+index+' · 门店核查':'人工核查门店'}</b>
   {key&&!photo&&!error&&<div className="photo-reading" role="status"><Spinner/>正在读取照片…</div>}
   {photo&&<><Thumb blob={photo} preview/>
     {standAlone?<p>当前离线，请手工填写。</p>:!target?<button type="button" className="v5-btn" disabled={!!busy} onClick={()=>run('正在核对服务…',prepare)}>AI 辅助核查</button>:
     <PanelMotion className="photo-consent" scene={target.revision} enter>
       <b>{target.model} · {target.host}</b>
       <p>仅把上面这一张压缩照片发送至该服务，按服务商标准可能收费。请先遮挡人脸、车牌和联系方式。不会附带项目、定位或其他照片。</p>
       <div className="v5-actions"><button type="button" className="v5-btn main" disabled={!!busy} onClick={()=>run('正在分析这张照片…',send)}>确认发送这张照片</button>
       <button className="v5-text" type="button" onClick={()=>confirm(undefined)}>不发送</button></div>
     </PanelMotion>}
   </>}
   <p aria-live="polite"><ChangeMark value={Number(draft)}>{draft?'AI 仅补齐空白项，请逐项核实、修改或清空后再保存。':'可直接手工填写。核查结果仅作实勘记录，不影响排名。'}</ChangeMark></p>
   {busy&&<p role="status"><Spinner/> {busy}</p>}
   {error&&<p role="alert" className="v5-warn">{error}</p>}
   {keys.map(k=><label key={k}>{inspectionFields[k]}<input aria-label={inspectionFields[k]} maxLength={120} disabled={!!busy}
     value={fields[k]??''} onChange={e=>edit({...fields,[k]:e.target.value})}/></label>)}
   <div className="v5-actions"><button type="button" className="v5-btn main" disabled={!!busy||!keys.some(k=>fields[k]?.trim())} onClick={()=>run('正在保存…',async()=>{
       await accept(readAssessment(fields));close()
   })}>已核对，采用记录</button>
   <button type="button" className="v5-text" disabled={!!busy} onClick={close}>取消核查</button></div>
 </PanelMotion>
}
export function ReviewList({photos,rows=[],save,disabled=false}:{
 photos:Attachment[],rows?:Assessment[],save:(rows:Assessment[])=>Promise<void>,disabled?:boolean
}){
 const [active,choose]=useState<number>()
 const choices=Array.from(new Set([...(photos.length?photos.map((_,i)=>i+1):[0]),...rows.map(x=>x.photo)]))
 return <div className="photo-checks">
   {rows.map(row=><p className="photo-note" key={row.photo}>{assessmentText(row)}</p>)}
   {active===undefined?<div className="v5-actions">{choices.map(i=>
     <button type="button" key={i} disabled={disabled} className="v5-text" onClick={()=>choose(i)}><ClipboardCheck size={16}/>
     {i?(rows.some(x=>x.photo===i)?'修改核查 ':'核查照片 ')+i:'手工核查门店'}</button>)}</div>:
     <ReviewEditor key={photos[active-1]?.key??active} index={active} image={photos[active-1]} saved={rows.find(row=>row.photo===active)}
       close={()=>choose(undefined)} accept={row=>save([...rows.filter(x=>x.photo!==row.photo),row].sort((a,b)=>a.photo-b.photo))}/>}
 </div>
}

export function ReviewVisit({p,v}:{p:Project,v:Visit}){
 return <ReviewList photos={v.photos.map(key=>({key}))} rows={v.assessments} save={async assessments=>{
    await persistPack({...p,visits:p.visits.map(x=>x.key===v.key?{...v,assessments}:x)})
 }}/>
}
export function AddPhoto({p,id}:{p:Project,id:string}){
 const [photo,show]=useState<Attachment>(),[busy,lock]=useState(false),[error,fail]=useState('')
 async function pick(file:File){
   try{fail('');lock(true);show({key:uniqueId(),blob:await compress(file)})}
   catch{fail('无法读取照片，请使用 25 MB 以内的常见图片格式。')}finally{lock(false)}
 }
 if(photo)return <ReviewEditor image={photo} index={1} close={()=>show(undefined)} accept={async row=>{
    if(useProjects.getState().projects[p.id]?.value!==p)throw Error('项目已变化，请刷新后重试')
    const d=new Date()
    const v:Visit={id,key:uniqueId(),source:'电脑端照片核查',date:today(),time:d.toTimeString().slice(0,5),
       photos:[photo.key],assessments:[row]}
    await persistPack({...p,visits:[...p.visits,v]},new Map([[photo.key,photo.blob!]]))
 }}/>
 return <>
   <label className="v5-btn v5-file" aria-busy={busy}>
    <BusyLabel busy={busy} label="正在处理…"><Camera size={15}/>添加并核查照片</BusyLabel>
    <input type="file" aria-label="添加并核查照片" disabled={busy} accept="image/*" onChange={e=>{
       const f=e.target.files?.[0];e.target.value='';if(f)void pick(f)
    }}/></label>
   {error&&<p role="alert" className="v5-warn">{error}</p>}
 </>
}
