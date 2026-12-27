import {create} from 'zustand'
import {checkedProject,uniqueId,type Project} from './project'
import {sharedProject,photoKeys,checkJPEG,packProject,maxPackBytes,type Pack,type Share} from './fieldPack'
import {activeProject,readPhoto,persistPack,localRead,localWrite,loadProject,useProjects} from './projectStore'
import {standAlone,useApp} from './store'

export type Account={username:string}
export type Role='owner'|'editor'|'viewer'
export type Member=Account&{role:Role}
export type Remote={id:string,name:string,version:number,role:Role,owner:string,updated:number,photos:boolean,contacts:boolean}
export type Binding=Share&{username:string,remote:string,version:number,digest:string,auto:boolean}
export type Drive={revision:string,files:string[],host:string,folder:string}
type Task=Share&{revision:string,username:string,project:string,digest:string,at:number}
type SyncState={busy:boolean,notice:string,problem:boolean,conflict?:string,drive?:Drive,task?:Task,change:number,subject?:string}
export const useSync=create<SyncState>(()=>({busy:false,notice:'',problem:false,change:0}))
const state=useSync.getState,set=useSync.setState
export class RequestError extends Error{
 constructor(msg:string,readonly code:number){super(msg)}
}
export async function request<T>(path:string,body?:unknown,opts:{method?:string,blob?:boolean,username?:string,revision?:string}={}):Promise<T>{
 if(standAlone)throw Error('独立 HTML 仅支持本地实勘包')
 const headers=new Headers()
 if(opts.username)headers.set('X-Team-Account',encodeURIComponent(opts.username))
 if(opts.revision)headers.set('X-DAV-Revision',opts.revision)
 const method=opts.method??(body===undefined?'GET':'POST')
 if(body!==undefined)headers.set('Content-Type',body instanceof Blob?body.type:'application/json')
 let response:Response
 try{
   response=await fetch('/api/team/'+path,{method,headers,credentials:'same-origin',cache:'no-store',
     body:body===undefined?undefined:body instanceof Blob?body:JSON.stringify(body),
     signal:AbortSignal.timeout(path.startsWith('dav/')?120000:45000)})
 }catch{throw new RequestError('网络不可用或请求超时。本机记录已保留，联网后可重试。',0)}
 if(!response.ok){
   const err=await response.json().catch(()=>({}))
   throw new RequestError(typeof err.detail==='string'?err.detail:'服务暂不可用，请稍后重试',response.status)
 }
 return opts.blob?await response.blob() as T:await response.json()
}
export const readBinding=(id:string)=>localRead<Binding>('outbox','team/'+id)
export async function bind(id:string,b?:Binding){
 await localWrite('outbox','team/'+id,b)
 set({change:state().change+1,...(state().conflict===id?{conflict:undefined}:{})})
}
async function signature(p:Project,share:Share){
 if(!crypto.subtle)throw Error('同步需要 HTTPS 或本机安全环境')
 const content={...sharedProject(p,share),updated:0,id:''}
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(content)))
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
}
export async function operation(id:string,action:()=>Promise<string>){
 if(state().busy)throw Error('请等待当前同步完成')
 set({busy:true,subject:id,notice:'',problem:false})
 try{
   const msg=await action()
   set({notice:msg,problem:false})
 }catch(e){
   const conflict=e instanceof RequestError&&e.code===409&&/修改|冲突|新版本/.test(e.message)
   set({notice:(e as Error).message,problem:true,...(conflict?{conflict:id}:{})})
   throw e
 }finally{set({busy:false})}
}
export async function push(p:Project,account:string,options:Share,auto:boolean,b?:Binding){
 if(p.demo)throw Error('请先建立实勘项目。合成资料不上传。')
 const project=sharedProject(p,options)
 const digest=await signature(project,options)
 const username=account
 for(const id of photoKeys(project)){
    const blob=await readPhoto(id)
    if(!blob)throw Error('此设备缺少照片，请先补齐附件或关闭照片上传')
    await request('uploads/'+id,blob,{username,method:'PUT'})
 }
 // A new device defaults to private uploads. Preserve already authorized
 // cloud fields unless the owner explicitly toggles their disclosure here.
 const samePhotos=!!b&&!!options.photos===!!b.photos
 const sameContacts=!!b&&!!options.contacts===!!b.contacts
 const keepScope=samePhotos&&sameContacts?true:samePhotos?'photos':sameContacts?'contacts':false
 const next=await request<Remote>('projects'+(b?'/'+b.remote:''),{
   project,version:b?.version,contacts:!!options.contacts,photos:!!options.photos,keepScope
 },{username})
 await bind(p.id,{username,remote:next.id,version:next.version,auto,photos:!!options.photos,contacts:!!options.contacts,digest})
 return next
}
export async function remotePack(id:string,username:string){
 const remote=await request<Remote&{project:Project}>('projects/'+id,undefined,{username})
 const project=checkedProject(remote.project)
 const photos=new Map<string,Blob>()
 let bytes=0
 for(const key of photoKeys(project)){
    const file=await request<Blob>('projects/'+id+'/photos/'+key,undefined,{username,blob:true})
    await checkJPEG(file)
    bytes+=file.size
    if(bytes>maxPackBytes)throw Error('照片总容量超限')
    photos.set(key,file)
 }
 return {remote,project,photos}
}
export async function localCopy(pack:Pack){
 const value=await persistPack({...pack.project,id:uniqueId()},pack.photos)
 await loadProject(value,false)
 return value
}
async function replace(pack:Pack,p:Project,auto:boolean){
 const incoming=pack.project
 if(activeProject()!==p||!auto&&useProjects.getState().dialog!=='team')throw Error('本机项目已变更，请重新核对')
 // Restore omitted device-only fields when downloading a redacted project.
 const local=new Map(p.shops.map(s=>[s.id,s])),visits=new Map(p.visits.map(v=>[v.key,v]))
 for(const s of incoming.shops){
    const prev=local.get(s.id)
    if(prev?.name===s.name){s.contact??=prev.contact;s.phone??=prev.phone}
 }
 for(const v of incoming.visits){
   const orig=visits.get(v.key)
   if(!v.photos.length&&orig?.id===v.id)v.photos=orig.photos
 }
 const saved=await persistPack({...incoming,id:p.id},pack.photos,true)
 if(!auto)await loadProject(saved,false)
 else useProjects.setState({links:undefined,linkedNetwork:undefined,readyForMap:undefined})
 return saved
}
export async function pull(remote:string,username:string,existing?:{p:Project,b:Binding},automatic=false){
 const bundle=await remotePack(remote,username)
 const options:Share=existing?.b??{}
 const meta=bundle.remote
 if(automatic&&!canRefresh())throw Error('云端记录有更新，请关闭编辑窗口后同步')
 const p=existing?await replace(bundle,existing.p,automatic):await localCopy(bundle)
 const sharing={photos:!!options.photos&&meta.photos,contacts:!!options.contacts&&meta.contacts}
 await bind(p.id,{username,remote,version:meta.version,digest:await signature(p,sharing),auto:!!existing?.b.auto,...sharing})
 return p
}
export async function synchronize(p:Project,b:Binding,automatic=false){
 const remote=(await request<Remote[]>('projects',undefined,{username:b.username})).find(x=>x.id===b.remote)
 if(!remote)throw Error('项目已取消共享或已删除，已保留本机副本')
 const dirty=(await signature(p,b))!==b.digest
 if(remote.version!==b.version){
   if(dirty)throw new RequestError('本机和云端都有修改，请选择保留方式。',409)
   if(automatic&&!canRefresh())return '有新版本，结束当前编辑后可同步'
   await pull(b.remote,b.username,{p,b},automatic)
   return '已下载版本 '+remote.version+'，原资料已留在项目历史'
 }
 if(!dirty)return '已是最新版本 '+remote.version
 if(remote.role==='viewer')throw Error('查看者的改动仅在本机保留，无法上传至共享项目。')
 const next=await push(p,b.username,b,b.auto,b)
 return '同步完成 · 版本 '+next.version
}
export async function backup(p:Project,username:string,revision:string,options:Share){
 if(p.demo)throw Error('请先建立实勘项目')
 const blob=await packProject(p,options,readPhoto)
 const result=await request<{name:string}>('dav/backup',blob,{method:'PUT',username,revision})
 const drive=state().drive
 if(drive?.revision===revision)set({drive:{...drive,files:[result.name,...drive.files]}})
 return result.name
}
export async function scheduleBackup(p:Project,username:string,revision:string,options:Share){
 set({task:{project:p.id,username,revision,...options,digest:await signature(p,options),at:Date.now()}})
}
function canRefresh(){
 const ui=useApp.getState()
 return !useProjects.getState().dialog&&!ui.modal&&!ui.busy&&!ui.pending&&!ui.checking&&!ui.opening&&
    ui.data?.network.source!=='live'&&ui.view==='properties'&&!document.querySelector('form:focus-within')&&
    !new URLSearchParams(location.search).has('field')
}
let timer=0
async function autoSync(){
 const p=activeProject()
 const files=useProjects.getState()
 if(!p||p.demo||state().busy||files.saving||files.issue||!navigator.onLine||document.hidden)return
 const b=await readBinding(p.id).catch(()=>undefined)
 const t=state().task
 if(activeProject()!==p||state().busy||useProjects.getState().dialog==='team')return
 if(b?.auto&&state().conflict!==p.id){
   try{await operation(p.id,()=>synchronize(p,b,true))}catch{/* status shown in the library */}
 }
 if(t&&t.project===p.id&&Date.now()-t.at>=300000&&activeProject()===p&&!state().busy){
    const digest=await signature(p,t)
    if(t.digest===digest)return
    try{
      await operation(p.id,async()=>{
         await backup(p,t.username,t.revision,t)
         if(state().task===t)set({task:{...t,digest,at:Date.now()}})
         return '云盘自动备份已完成'
      })
    }catch{set({task:undefined})}
 }
}
export function startSync(){
 if(standAlone)return
 const queue=()=>{window.clearTimeout(timer);timer=window.setTimeout(()=>void autoSync().catch(()=>{}),1900)}
 useProjects.subscribe((n,prev)=>{if(n.active!==prev.active||n.projects!==prev.projects||prev.saving&&!n.saving||prev.dialog==='team'&&!n.dialog)queue()})
 window.addEventListener('online',queue)
 document.addEventListener('visibilitychange',queue)
 window.setInterval(queue,60000)
 queue()
}
