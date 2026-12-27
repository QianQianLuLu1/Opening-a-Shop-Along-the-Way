import {useMemo} from 'react'
import {create} from 'zustand'
import {type Data,type Industry,type View} from './types'
import {adoptCalculation,restoreDemo,standAlone,useApp,ui} from './store'
import {linkShops,projectFor,routeOnly,planSummary,uniqueId,type Project,type Section,type Shop,checkedProject} from './project'
import {replaceSiteDraft,siteKey} from './siteDraft'

type RecordSet={value:Project,versions:Project[]}
export type Dialog='library'|'create'|'rules'|'shop'|'flow'|'audience'|'import'|'preview'|'assistant'|'history'|'versions'|'delete'|'rename'|'remove'|'guide'
type Change={before:Project,after:Project,route?:Data,next?:Data}
type Catalog={
 ready:boolean,projects:Record<string,RecordSet>,active?:string,selected?:string,dialog?:Dialog,subject?:string,
 section:Section,issue:string,saving:number,undo?:Change,links?:Record<string,string>,readyForMap?:string,linkedNetwork?:Data['network']
}
export const useProjects=create<Catalog>(()=>({ready:false,projects:{},section:'shops',issue:'',saving:0}))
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
  if(!p.demo&&linked===d.network&&savedLinks)return savedLinks
  if(!p.demo&&d.network.source==='live'&&!activeProject())return candidateLinks(p,d)
  return linkShops(p,d)
 },[p,d,savedLinks,linked])
}
export function selectSite(id:string){set({selected:id})}
export function go(view:View){useApp.getState().goto(view)}
export function say(s:string,kind:'success'|'error'|'warning'|'info'='success'){useApp.getState().toast(s,kind)}

let db:IDBDatabase|undefined
function write(id?:string,remove=false){
 const {projects,active}=get()
 if(!db){set({issue:'本地存储不可用，记录仅保留至关闭页面。请导出项目文件。'});return}
 try{
   const tx=db.transaction(['projects','meta'],'readwrite')
   set(s=>({saving:s.saving+1}))
   if(id){
     const store=tx.objectStore('projects')
     if(remove)store.delete(id)
     else store.put(projects[id],id)
   }
   tx.objectStore('meta').put(active??'','last')
   tx.oncomplete=()=>set(s=>({saving:s.saving-1,issue:''}))
   tx.onabort=()=>set(s=>({saving:s.saving-1,issue:'保存失败，可能是存储空间不足。请导出项目文件。'}))
 }catch{set({issue:'无法保存至当前浏览器，请导出项目文件。'})}
}
let booted=false,loading=false
export async function startLibrary(){
 if(booted)return
 booted=true
 try{
   db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('shunlu-projects-v1',1)
    req.onupgradeneeded=()=>{for(const key of ['projects','meta'])req.result.createObjectStore(key)}
    req.onsuccess=()=>resolve(req.result)
    req.onerror=req.onblocked=()=>reject(Error('storage'))
   })
   db.onversionchange=()=>{db?.close();db=undefined}
   const tx=db.transaction(['projects','meta'],'readonly')
   const records=tx.objectStore('projects').getAll(),last=tx.objectStore('meta').get('last')
   await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject()})
   const projects:Catalog['projects']={}
   let bad=0
   for(const r of records.result as RecordSet[]){
      try{
        const p=checkedProject(r.value)
        projects[p.id]={value:p,versions:r.versions.slice(0,20)}
      }catch{bad++}
   }
   set({projects,issue:bad?'有项目格式异常，已保留原记录。':''})
   if(last.result&&projects[last.result]&&!get().active&&!get().dialog&&useApp.getState().view==='desk'&&!useApp.getState().tour){
     await loadProject(projects[last.result].value,false)
   }
 }catch{set({issue:'浏览器未开放项目存储，可在本页使用并导出项目。'})}
 finally{set({ready:true})}
}
export function saveProject(p:Project,version=false,keepUndo=false,makeActive=true){
 const {projects,active,undo}=get()
 const value={...p,route:p.demo&&p.route?routeOnly(p.route):undefined,updated:Date.now()}
 const old=projects[value.id]
 const versions=version?[value,...(old?.versions??[])].slice(0,20):old?.versions??[]
 const record={value,versions}
 const linking=makeActive&&!active&&!p.demo&&useApp.getState().data?.network.source==='live'
 set({projects:{...projects,[value.id]:record},active:makeActive?value.id:active,
   undo:keepUndo?undo:undefined,...(linking?{links:candidateLinks(p,useApp.getState().data!),linkedNetwork:useApp.getState().data?.network}:{})})
 write(value.id)
 return value
}
export function snapshot(p:Project){
 saveProject(p,true,true)
 say('已创建手动版本，可从项目历史中恢复')
}
export async function loadProject(p:Project,save=true){
 const state=useApp.getState()
 if(state.busy||state.pending||state.tour||state.checking||loading)throw Error('请先结束演示或等待计算完成')
 loading=true
 try{
   if(p.demo)await restoreDemo(p.industry,p.route)
   else if(state.data?.network.source==='live')state.returnDemo()
   set({active:p.id,dialog:undefined,subject:undefined,undo:undefined,section:'shops',
     selected:p.shops[0]?.id,links:undefined,linkedNetwork:undefined,readyForMap:undefined})
   if(save)saveProject(p)
   go('properties')
 }finally{loading=false}
}
export async function useDemo(industry:Industry='coffee'){
 loading=true
 try{
   await restoreDemo(industry)
   set({active:undefined,dialog:undefined,undo:undefined,selected:undefined,links:undefined,linkedNetwork:undefined,readyForMap:undefined,section:'shops'})
   write()
 }finally{loading=false}
}
export function cloneProject(p:Project){
 return {...p,id:uniqueId(),name:(p.name.slice(0,105)+' · 副本'),updated:Date.now()}
}
export async function removeProject(p:Project){
 const {projects,active}=get()
 if(active===p.id)await useDemo()
 const copy={...projects}
 delete copy[p.id]
 set({projects:copy,dialog:'library',subject:undefined})
 write(p.id,true)
}
export async function restoreVersion(id:string,index:number){
 const entry=get().projects[id]
 const p=checkedProject(entry.versions[index])
 const previous=entry.value
 await loadProject({...p,id})
 set(s=>({projects:{...s.projects,[id]:{value:s.projects[id].value,versions:[previous,...entry.versions].slice(0,20)}}}))
 write(id)
 say('已恢复版本，恢复前的内容已留存')
}
export function commitPreview(p:Project,after:Project,route?:Data,next?:Data){
 if(route&&next)adoptCalculation(route,next)
 const value=saveProject({...after,...(next?{summary:planSummary(next),route:p.demo?next.settings:undefined}:{})})
 set({undo:{before:p,after:value,route,next},dialog:undefined})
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
 if(loading||!p||!d||!old||state.tour||prior.tour||d===old||state.opening)return
 if(get().undo?.route===d&&get().undo?.next===old){saveProject(get().undo!.before);return}
 const n=d.network
 if(n!==old.network){
    const matches=p.demo===(n.source==='demo')&&p.industry===n.industry&&p.city===n.city&&p.area===n.area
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
 if(p.demo!==(n.source==='demo'))return
 const s=d.settings,prev=old.settings
 const map=get().links??linkShops(p,d)
 const shops=p.shops.map(shop=>{
    const k=map[shop.id]
    if(!k)return shop
    const change:Partial<Shop>={}
    if(s.rents[k]!==prev.rents[k])change.rent=s.rents[k]??n.candidates.find(x=>x.id===k)?.rent
    if(s.waitSeconds?.[k]!==prev.waitSeconds?.[k])change.waiting=s.waitSeconds?.[k]
    if(s.fieldNotes?.[k]!==prev.fieldNotes?.[k])change.note=s.fieldNotes?.[k]
    return {...shop,...change}
 })
 const ops={...p.ops}
 for(const k of Object.keys(ops) as (keyof Project['ops'])[])if(s[k]!==prev[k])ops[k]=s[k]
 const weightsChanged=JSON.stringify(s.weights)!==JSON.stringify(prev.weights)
 const routeBase=!s.limits?undefined:weightsChanged&&p.routeBase?{...p.routeBase,weights:undefined}:p.routeBase
 const stale=weightsChanged||s.budget!==prev.budget||JSON.stringify(s.exclude)!==JSON.stringify(prev.exclude)||
    JSON.stringify(s.rents)!==JSON.stringify(prev.rents)||JSON.stringify(s.limits)!==JSON.stringify(prev.limits)||
    Object.keys(ops).some(k=>s[k as keyof Project['ops']]!==prev[k as keyof Project['ops']])
 saveProject({...p,shops,ops,routeBase,applied:stale?undefined:p.applied,summary:planSummary(d),route:p.demo?s:undefined,
    budget:s.budget===prev.budget?p.budget:s.budget,count:s.count===prev.count?p.count:s.count,
    limit:s.limit===prev.limit?p.limit:s.limit})
})
