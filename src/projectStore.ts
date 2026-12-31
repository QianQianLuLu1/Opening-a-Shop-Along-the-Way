import {useMemo} from 'react'
import {create} from 'zustand'
import {samplingKey,type Data,type Industry,type View} from './types'
import {adoptCalculation,restoreDemo,standAlone,useApp,ui} from './store'
import {industryTemplate,type IndustryTemplate,recordQuote,linkShops,projectFor,routeOnly,planSummary,uniqueId,type Project,type Section,type Shop,checkedProject} from './project'
import {replaceSiteDraft,siteKey} from './siteDraft'
import {scoreSites} from './scoreSites'

type RecordSet={value:Project,versions:Project[]}
export type Dialog='sources'|'lead'|'market'|'listing'|'library'|'create'|'rules'|'shop'|'flow'|'audience'|'import'|'preview'|'assistant'|'history'|'versions'|'delete'|'rename'|'remove'|'guide'|'exchange'|'survey'|'team'
type Change={before:Project,after:Project,route?:Data,next?:Data}
type Catalog={
 templates:IndustryTemplate[],guiding?:string,ready:boolean,projects:Record<string,RecordSet>,active?:string,selected?:string,dialog?:Dialog,subject?:string,
 home?:boolean,propertyTab?:'checks'|'listings'|'visits'|'areas'|'scores'|'trial',section:Section,issue:string,saving:number,undo?:Change,links?:Record<string,string>,readyForMap?:string,linkedNetwork?:Data['network']
}
export const useProjects=create<Catalog>(()=>({templates:[],ready:false,projects:{},section:'shops',issue:'',saving:0}))
const set=useProjects.setState
const get=useProjects.getState
export function openDialog(dialog?:Dialog,subject?:string,section?:Section){
 set({dialog,subject,...(section?{section}:{})})
}
export const activeProject=()=>get().projects[get().active??'']?.value
const defaults=new WeakMap<Data,Project>()
export function fallbackProject(data:Data){
 let p=defaults.get(data)
 if(!p){p=projectFor(data);defaults.set(data,p)}
 return p
}
export function useProject(data:Data){
 const stored=useProjects(s=>s.projects[s.active??'']?.value)
 const touring=useApp(s=>Boolean(s.tour))
 return useMemo(()=>!touring&&stored?stored:fallbackProject(data),[stored,data,touring])
}
function candidateLinks(p:Project,d:Data){
 return Object.fromEntries(p.shops.filter(s=>d.network.candidates.some(c=>c.id===s.id)).map(s=>[s.id,s.id]))
}
export function useBound(p:Project,d:Data){
 const savedLinks=useProjects(s=>s.links),linked=useProjects(s=>s.linkedNetwork)
 return useMemo(()=>{
  if(samplingKey(p)!==samplingKey(d.network))return {}
  if(!p.demo&&linked===d.network&&savedLinks)return savedLinks
  if(!p.demo&&d.network.source==='live'&&!activeProject())return candidateLinks(p,d)
  return linkShops(p,d)
 },[p,d,savedLinks,linked])
}
export function selectSite(id:string){set({selected:id})}
export function go(view:View){useApp.getState().goto(view)}
export function say(s:string,kind:'success'|'error'|'warning'|'info'='success'){useApp.getState().toast(s,kind)}

let db:IDBDatabase|undefined
const staleMessage='项目已在其他页面修改，本页改动未覆盖原记录。请先导出备份再刷新。'
function nextStamp(prior?:RecordSet){
 return Math.max(Date.now(),(prior?.value.updated??0)+1)
}
function collectPhotos(tx:IDBTransaction){
 // Read all references within the same transaction, including other tabs' copies and snapshots.
 const records=tx.objectStore('projects').getAll()
 const gallery=tx.objectStore('photos')
 const keys=gallery.getAllKeys()
 keys.onsuccess=()=>{
   const used=new Set<string>()
   for(const r of records.result as RecordSet[]){
     if(!r?.value||!Array.isArray(r.versions))return
     for(const p of [r.value,...r.versions]){
       if(!p||p.visits!=null&&!Array.isArray(p.visits))return
       for(const v of p.visits??[]){
         if(!Array.isArray(v?.photos))return
         for(const id of v.photos)used.add(id)
       }
     }
   }
   for(const key of keys.result)if(typeof key==='string'&&!used.has(key))gallery.delete(key)
 }
}
function write(id?:string,prior?:RecordSet){
 const {projects,active}=get()
 if(!db){set({issue:'本地存储不可用，记录仅保留至关闭页面。请导出项目文件。'});return}
 try{
   const record=id?projects[id]:undefined
   const removed=prior?.value.shops.filter(x=>!record?.value.shops.some(y=>x.id===y.id))??[]
   const cleanup=removed.length||prior?.versions.length===20&&prior.versions!==record?.versions||
     !!prior&&prior.value.visits.length>(record?.value.visits.length??0)
   const tx=db.transaction(cleanup?['projects','meta','photos','drafts']:['projects','meta'],'readwrite')
   let stale=false
   set(s=>({saving:s.saving+1}))
   if(id&&record){
     const store=tx.objectStore('projects')
     const check=store.get(id)
     check.onsuccess=()=>{
       if(check.result?.value.updated!==prior?.value.updated){stale=true;tx.abort();return}
       store.put(record,id)
       if(cleanup){
         for(const s of removed)tx.objectStore('drafts').delete(id+'/'+s.id)
         collectPhotos(tx)
       }
     }
   }
   tx.objectStore('meta').put(active??'','last')
   tx.oncomplete=()=>set(s=>({saving:s.saving-1,issue:id?'':s.issue}))
   tx.onabort=()=>set(s=>({saving:s.saving-1,issue:stale?staleMessage:'保存失败，可能是存储空间不足。请导出项目文件。'}))
 }catch{set({issue:'无法保存至当前浏览器，请导出项目文件。'})}
}
export function selectFieldProject(id:string){
 if(get().active===id)return
 set({active:id})
 write()
}
let booted=false,loading=false
export async function startLibrary(field=false){
 if(booted)return
 booted=true
 try{
   db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('shunlu-projects-v1',2)
    req.onupgradeneeded=()=>{for(const key of ['projects','meta','photos','drafts','outbox'])if(!req.result.objectStoreNames.contains(key))req.result.createObjectStore(key)}
    req.onsuccess=()=>resolve(req.result)
    req.onerror=req.onblocked=()=>reject(Error('storage'))
   })
   db.onversionchange=()=>{db?.close();db=undefined}
   const tx=db.transaction(['projects','meta'],'readonly')
   const records=tx.objectStore('projects').getAll(),last=tx.objectStore('meta').get('last')
   const stored=tx.objectStore('meta').getAll(IDBKeyRange.bound('industry/','industry/\uffff'))
   await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject()})
   const projects:Catalog['projects']={}
   let bad=0
   for(const r of records.result as RecordSet[]){
      try{
        const p=checkedProject(r.value)
        projects[p.id]={value:p,versions:r.versions.slice(0,20)}
      }catch{bad++}
   }
   const templates:IndustryTemplate[]=[]
   for(const t of stored.result)try{templates.push(industryTemplate(t))}catch{bad++}
   set({projects,templates,issue:bad?'有项目或模板格式异常，已保留原记录。':''})
   if(last.result&&projects[last.result]&&!get().active&&!get().dialog&&useApp.getState().view==='desk'&&!useApp.getState().tour){
     if(field){const p=projects[last.result].value;if(!p.demo)set({active:p.id,selected:p.shops[0]?.id})}
     else{
       await loadProject(projects[last.result].value,false)
       if(!standAlone&&new URLSearchParams(location.search).get('sync')==='1'){
         openDialog('team')
         history.replaceState(null,'',location.pathname)
       }
     }
   }
 }catch{set({issue:'浏览器未开放项目存储，可在本页使用并导出项目。'})}
 finally{
   const args=new URLSearchParams(location.search)
   set({ready:true,home:!field&&!get().active&&!get().dialog&&!args.has('sync')&&args.get('workspace')!=='1'&&!useApp.getState().tour})
 }
}
export type LocalStore='photos'|'drafts'|'outbox'|'meta'
function database(){
 if(!db)throw Error('浏览器存储不可用，请检查隐私设置或导出资料')
 return db
}
export async function localRead<T>(name:LocalStore,key:string){
 const req=database().transaction(name,'readonly').objectStore(name).get(key)
 return await new Promise<T|undefined>((resolve,reject)=>{
   req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(Error('读取本机资料失败'))
 })
}
function finished(tx:IDBTransaction){
 return new Promise<void>((ok,fail)=>{
   tx.oncomplete=()=>ok()
   tx.onabort=()=>fail(Error('本机保存失败，请确认浏览器有可用空间'))
 })
}
export async function localWrite(name:LocalStore,key:string,value?:unknown){
 const tx=database().transaction(name,'readwrite')
 if(value===undefined)tx.objectStore(name).delete(key)
 else tx.objectStore(name).put(value,key)
 await finished(tx)
}
export async function storeTemplate(template:IndustryTemplate,remove=false){
 const t=industryTemplate(template),name=t.customProfile.name
 const tx=database().transaction('meta','readwrite'),done=finished(tx)
 const meta=tx.objectStore('meta')
 if(remove)meta.delete('industry/'+name)
 else meta.put(t,'industry/'+name)
 await done
 set(s=>({templates:[...(remove?[]:[t]),...s.templates.filter(x=>x.customProfile.name!==name)]}))
}
export const readPhoto=(key:string)=>localRead<Blob>('photos',key)
// Photo references and the project enter the library in one transaction.
// Updating a project from another device always keeps its previous version.
export async function persistPack(p:Project,photos=new Map<string,Blob>(),backup=false,draftKey?:string,remaining?:unknown,activate=true){
 const before=get().projects[p.id]
 const value=checkedProject({...p,updated:nextStamp(before)})
 if(before&&backup&&before.value.demo!==value.demo)throw Error('合成演示与实勘资料不可覆盖')
 const versions=before?(backup?[before.value,...before.versions].slice(0,20):before.versions):[]
 const tx=database().transaction(['projects','meta','photos','drafts'],'readwrite')
 const done=finished(tx)
 const store=tx.objectStore('projects')
 const check=store.get(value.id)
 let stale=false
 check.onsuccess=()=>{
   if(check.result?.value.updated!==before?.value.updated){stale=true;tx.abort();return}
   store.put({value,versions},value.id)
   if(activate)tx.objectStore('meta').put(value.id,'last')
   if(backup&&before?.versions.length===20)collectPhotos(tx)
   if(draftKey)tx.objectStore('drafts').put(remaining,draftKey)
   const gallery=tx.objectStore('photos')
   for(const [id,image] of photos){
     const exists=gallery.getKey(id)
     exists.onsuccess=()=>{if(!exists.result)gallery.add(image,id)}
   }
 }
 try{await done}catch(e){if(stale)throw Error(staleMessage);throw e}
 set(s=>({projects:{...s.projects,[value.id]:{value,versions}},active:activate?value.id:s.active,undo:undefined,issue:''}))
 return value
}
export function saveProject(p:Project,version=false,keepUndo=false,makeActive=true){
 const {projects,active,undo}=get()
 const old=projects[p.id]
 const value={...p,route:p.demo&&p.route?routeOnly(p.route):undefined,updated:nextStamp(old)}
 const versions=version?[value,...(old?.versions??[])].slice(0,20):old?.versions??[]
 const record={value,versions}
 const rulesChanged=old&&samplingKey(old.value)!==samplingKey(value)
 if(rulesChanged)set({linkedNetwork:undefined,links:undefined,readyForMap:undefined})
 const linking=makeActive&&!active&&!p.demo&&useApp.getState().data?.network.source==='live'
 set({projects:{...projects,[value.id]:record},active:makeActive?value.id:active,
   undo:keepUndo?undo:undefined,...(linking?{links:candidateLinks(p,useApp.getState().data!),linkedNetwork:useApp.getState().data?.network}:{})})
 write(value.id,old)
 return value
}
export function snapshot(p:Project){
 saveProject(p,true,true)
 say('已创建手动版本，可从项目历史中恢复')
}
export async function loadProject(p:Project,save=true,preferredSite?:string){
 const state=useApp.getState()
 if(state.busy||state.pending||state.tour||state.checking||loading)throw Error('请先结束演示或等待计算完成')
 loading=true
 try{
   if(p.demo&&!p.selection)await restoreDemo(p.industry,p.route)
   else if(state.data?.network.source==='live')state.returnDemo()
   set({active:p.id,dialog:undefined,subject:undefined,undo:undefined,home:false,propertyTab:p.selection?(p.shops.length?'scores':'listings'):undefined,section:'shops',
     selected:preferredSite??(p.selection?scoreSites(p)[0]?.shop.id:p.shops[0]?.id),links:undefined,linkedNetwork:undefined,readyForMap:undefined})
   if(save)saveProject(p)
   else if(get().ready)write()
   go('properties')
 }finally{loading=false}
}
// Create every district in one transaction so a storage failure cannot leave
// half a comparison in the catalog. Existing projects are never overwritten.
export async function startStudy(items:Project[],area:string,preferredSite?:string){
 const records=items.map(p=>({value:checkedProject(p),versions:[] as Project[]}))
 const chosen=records.find(x=>x.value.area===area)?.value
 if(!chosen?.selection||items.length>3||records.some(x=>x.value.selection?.group!==chosen.selection!.group||get().projects[x.value.id]))
   throw Error('请重新核对商圈后保存')
 const state=useApp.getState()
 if(loading||state.busy||state.pending||state.tour||state.checking)throw Error('请等待当前操作完成')
 loading=true
 try{
   if(db){
     const tx=db.transaction(['projects','meta'],'readwrite'),done=finished(tx)
     for(const record of records)tx.objectStore('projects').add(record,record.value.id)
     tx.objectStore('meta').put(chosen.id,'last')
     await done
   }
   set(s=>({projects:{...s.projects,...Object.fromEntries(records.map(x=>[x.value.id,x]))},
     issue:db?'':'本机存储不可用，关闭页面前请导出项目。'}))
 }finally{loading=false}
 // Select the requested recommendation in the same commit as the page change.
 await loadProject(chosen,false,preferredSite)
}
export async function useDemo(industry:Industry='coffee'){
 loading=true
 try{
   await restoreDemo(industry)
   set({active:undefined,home:false,propertyTab:undefined,dialog:undefined,undo:undefined,selected:undefined,links:undefined,linkedNetwork:undefined,readyForMap:undefined,section:'shops'})
   write()
 }finally{loading=false}
}
export function cloneProject(p:Project){
 return {...p,id:uniqueId(),selection:p.selection?{...p.selection,group:uniqueId()}:undefined,name:(p.name.slice(0,105)+' · 副本'),updated:Date.now()}
}
export async function removeProject(p:Project){
 if(get().projects[p.id]?.value!==p)throw Error('本机项目已更改，请重新核对')
 if(db){
   const tx=db.transaction(['projects','drafts','photos','outbox','meta'],'readwrite')
   const done=finished(tx)
   const projects=tx.objectStore('projects'),read=projects.get(p.id)
   let stale=false
   read.onsuccess=()=>{
     if(read.result?.value.updated!==p.updated){stale=true;tx.abort();return}
     projects.delete(p.id)
     tx.objectStore('drafts').delete(IDBKeyRange.bound(p.id+'/',p.id+'/\uffff'))
     tx.objectStore('outbox').delete('team/'+p.id)
     const meta=tx.objectStore('meta'),last=meta.get('last')
     meta.delete('monitor/'+p.id)
     meta.delete('feeds/'+p.id)
     last.onsuccess=()=>{if(last.result===p.id)meta.delete('last')}
     collectPhotos(tx)
   }
   try{await done}catch(e){if(stale)throw Error(staleMessage);throw e}
 }
 if(get().active===p.id)await useDemo()
 const copy={...get().projects}
 delete copy[p.id]
 set({projects:copy,dialog:'library',subject:undefined})
}
export async function restoreVersion(id:string,index:number){
 const entry=get().projects[id]
 const p=checkedProject(entry.versions[index])
 const previous=entry.value
 await loadProject({...p,id})
 set(s=>({projects:{...s.projects,[id]:{value:s.projects[id].value,versions:[previous,...entry.versions].slice(0,20)}}}))
 write(id,get().projects[id])
 say('已恢复版本，恢复前的内容已留存')
}
export function commitPreview(p:Project,after:Project,route?:Data,next?:Data){
 if(route&&next)adoptCalculation(route,next)
 const value=saveProject({...after,...(next?{summary:planSummary(next),route:p.demo?next.settings:undefined}:{})})
 set({undo:{before:p,after:value,route,next},dialog:undefined,guiding:undefined})
 say(next?'已更新推荐与经营条件，可以撤销':'已应用比铺筛选，可以撤销')
}
export function undoPreview(){
 const change=get().undo
 if(!change)return
 if(change.route&&change.next&&useApp.getState().data===change.next){
   if(useApp.getState().history.at(-1)?.data===change.route)useApp.getState().undo()
 }
 saveProject(change.before)
 say('已恢复应用前的筛选与经营条件')
}
export function resumeMap(p:Project){
 if(standAlone)return
 set({readyForMap:p.id,dialog:undefined})
 ui({modal:'city',industryChoice:p.industry,place:{city:p.city,area:p.area}})
}
export function connectProject(p:Project){
 if(standAlone)return
 const candidates=p.shops.filter(s=>s.lng!=null&&s.lat!=null&&s.rent!=null)
 if(!candidates.length){say('请先为至少一个铺位补齐月租与高德经纬度','warning');return}
 replaceSiteDraft(siteKey(p),{stores:[],candidates:candidates.map(s=>({name:s.name,lng:String(s.lng),lat:String(s.lat),rent:String(s.rent)})),supplementCandidates:false})
 resumeMap(p)
}
export function rebindProject(p:Project,shops:Shop[]){
 // Discard stale manual bindings when a shop is added, moved or removed.
 if(!p.demo&&p.shops.some(x=>!shops.some(y=>y.id===x.id&&x.lng===y.lng&&x.lat===y.lat&&x.name===y.name)))
   set({links:undefined,linkedNetwork:undefined})
}

// Persist only user measurements and the calculation summary. Map material is session-only.
useApp.subscribe((state,prior)=>{
 const d=state.data,old=prior.data,p=activeProject()
 if(loading||!p||p.demo&&p.selection||!d||!old||state.tour||prior.tour||d===old||state.opening)return
 if(get().undo?.route===d&&get().undo?.next===old){saveProject(get().undo!.before);return}
 const n=d.network
 if(n!==old.network){
    const matches=p.demo===(n.source==='demo')&&samplingKey(p)===samplingKey(n)&&p.city===n.city&&p.area===n.area
    if(!matches){
      if(p.demo||n.source==='live'){
        set({active:undefined,links:undefined,linkedNetwork:undefined,readyForMap:undefined,undo:undefined,selected:undefined})
        write()
      }
      return
    }
    if(n.source==='live'){
       const links=linkShops(p,d)
       set({links,linkedNetwork:n,readyForMap:undefined})
       if(Object.keys(links).length===0){
         set({active:undefined,undo:undefined})
         write()
         return
       }
       saveProject({...p,summary:planSummary(d),applied:undefined,routeBase:undefined})
       return
    }
 }
 if(p.demo!==(n.source==='demo')||samplingKey(p)!==samplingKey(n))return
 const s=d.settings,prev=old.settings
 const map=get().links??linkShops(p,d)
 let quotes=p.quotes
 const shops=p.shops.map(shop=>{
    const k=map[shop.id]
    if(!k)return shop
    const change:Partial<Shop>={}
    if(s.rents[k]!==prev.rents[k])change.rent=s.rents[k]??n.candidates.find(x=>x.id===k)?.rent
    if(s.waitSeconds?.[k]!==prev.waitSeconds?.[k])change.waiting=s.waitSeconds?.[k]
    if(s.fieldNotes?.[k]!==prev.fieldNotes?.[k])change.note=s.fieldNotes?.[k]
    if(change.rent!=null)quotes=recordQuote(recordQuote(quotes,shop),{...shop,rent:change.rent,source:'工作台试算',date:undefined})
    return {...shop,...change}
 })
 const ops={...p.ops}
 for(const k of Object.keys(ops) as (keyof Project['ops'])[])if(s[k]!==prev[k])ops[k]=s[k]
 const weightsChanged=JSON.stringify(s.weights)!==JSON.stringify(prev.weights)
 const blocks=p.routeBase?.blocked?.filter(k=>s.exclude.includes(k))
 const routeBase=!s.limits?(blocks?.length?{excluded:blocks,blocked:blocks}:undefined)
   :weightsChanged&&p.routeBase?{...p.routeBase,weights:undefined}:p.routeBase
 const stale=weightsChanged||s.budget!==prev.budget||JSON.stringify(s.exclude)!==JSON.stringify(prev.exclude)||
    JSON.stringify(s.rents)!==JSON.stringify(prev.rents)||JSON.stringify(s.limits)!==JSON.stringify(prev.limits)||
    Object.keys(ops).some(k=>s[k as keyof Project['ops']]!==prev[k as keyof Project['ops']])
 saveProject({...p,shops,ops,quotes,routeBase,applied:stale?undefined:p.applied,summary:planSummary(d),route:p.demo?s:undefined,
    budget:s.budget===prev.budget?p.budget:s.budget,count:s.count===prev.count?p.count:s.count,
    limit:s.limit===prev.limit?p.limit:s.limit})
})
