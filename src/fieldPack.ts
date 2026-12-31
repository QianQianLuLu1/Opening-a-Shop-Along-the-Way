import {samplingKey} from './types'
import {surveyKey} from './competitorIdentity'
import {checkNames,checkStates,type CheckKey} from './opening'
import {preparationNames,type PreparationKey} from './preparation.ts'
import {sameMarket,checkedProject,decodeProject,editSite,token,flowKey,exitFields,yuan,type Project,type Shop,type Flow} from './project'

// A small binary envelope keeps JPEGs out of JSON, version history and route requests.
export const maxPackBytes=64*1024*1024
export const maxProjectBytes=8*1024*1024
export type Share={photos?:boolean,contacts?:boolean}
export type Pack={project:Project,photos:Map<string,Blob>}
const tag='SLP2\n'
export function sharedProject(p:Project,options:Share={}){
 const out=checkedProject(p)
 if(!options.contacts)for(const s of out.shops){delete s.contact;delete s.phone}
 if(!options.photos)for(const v of out.visits)v.photos=[]
 return out
}
export function photoKeys(p:Project){return [...new Set(p.visits.flatMap(v=>v.photos))]}
export async function checkJPEG(blob:Blob){
 const head=new Uint8Array(await blob.slice(0,3).arrayBuffer())
 const tail=new Uint8Array(await blob.slice(-2).arrayBuffer())
 if(blob.size>2*1024*1024||head[0]!==255||head[1]!==216||head[2]!==255||tail[0]!==255||tail[1]!==217)
   throw Error('实勘照片格式错误或超过 2 MB')
}
export async function packProject(p:Project,options:Share={},get?:(id:string)=>Promise<Blob|undefined>){
 const project=sharedProject(p,options)
 const items:{key:string,bytes:number}[]=[],blobs:Blob[]=[]
 let total=0
 for(const key of photoKeys(project)){
   const b=await get?.(key)
   if(!b)throw Error('有照片未保存在此设备，请恢复附件或取消包含照片')
   await checkJPEG(b)
   items.push({key,bytes:b.size});blobs.push(b);total+=b.size
   if(total>maxPackBytes)throw Error('资料包过大，请减少照片或选择只导出资料')
 }
 const header=new TextEncoder().encode(JSON.stringify({schema:'shunlu.project.v2',project,items}))
 const prefix=tag+header.length.toString().padStart(8,'0')+'\n'
 if(header.length>maxProjectBytes||header.length+prefix.length+total>maxPackBytes)throw Error('资料超过容量限制，请减少照片或拆分项目')
 return new Blob([prefix,header,...blobs],{type:'application/octet-stream'})
}
export async function unpackProject(file:Blob):Promise<Pack>{
 if(file.size>maxPackBytes)throw Error('资料包不能超过 64 MB')
 const prefix=await file.slice(0,14).text()
 if(!prefix.startsWith(tag)){
   if(file.size>maxProjectBytes)throw Error('项目文件不能超过 8 MB')
   return {project:sharedProject(decodeProject(await file.text()),{contacts:true}),photos:new Map()}
 }
 const invalid=()=>Error('资料包不完整或附件无效，请重新导出')
 if(!/^SLP2\n\d{8}\n$/.test(prefix))throw invalid()
 const len=Number(prefix.slice(5,13))
 if(!len||len>maxProjectBytes||file.size<14+len)throw invalid()
 const raw=await file.slice(14,14+len).text()
 const project=decodeProject(raw)
 const {items}=JSON.parse(raw)
 const ids=new Set(photoKeys(project))
 if(!Array.isArray(items)||items.length!==ids.size)throw invalid()
 const photos=new Map<string,Blob>()
 let offset=14+len
 for(const {key,bytes} of items){
   if(!ids.delete(token(key))||!Number.isSafeInteger(bytes)||bytes<=0||offset+bytes>file.size)throw invalid()
   const b=file.slice(offset,offset+bytes,'image/jpeg')
   await checkJPEG(b)
   photos.set(key,b);offset+=bytes
 }
 if(offset!==file.size)throw invalid()
 return {project,photos}
}
export function saveFile(blob:Blob,name:string){
 const url=URL.createObjectURL(blob)
 const link=document.createElement('a')
 link.href=url;link.download=name.replace(/[\\/:*?"<>|]/g,'-')
 document.body.append(link);link.click();link.remove()
 setTimeout(()=>URL.revokeObjectURL(url),30000)
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const minutes=(t:string)=>parseInt(t)*60+Number(t.slice(3))
const overlaps=(a:Flow,b:Flow)=>a.id===b.id&&a.kind===b.kind&&a.date===b.date&&Math.abs(minutes(a.time)-minutes(b.time))<15
const fieldKeys=['name','address','rent','area','lease','availability','source','date','rivals','waiting','transfer','deposit','note','contact','phone','payment','validUntil','sourceUrl','walkSeconds','walkPath','walkDate','walkSource'] as const
export function mergeField(local:Project,incoming:Project,take=new Set<string>()){
 let p=checkedProject(local)
 const remote=checkedProject(incoming)
 if(p.demo!==remote.demo||p.city!==remote.city||p.area!==remote.area||samplingKey(p)!==samplingKey(remote))
   throw Error('仅可合并相同城市、商圈、业态和类型的项目。合成演示与实勘资料单独保存。')
 const conflicts:{key:string,text:string}[]=[]
 let added=0,duplicates=0
 function replace(key:string,text:string){
   conflicts.push({key,text})
   return take.has(key)
 }
 const skipped=new Set<string>()
 for(const s of remote.shops){
   const prev=p.shops.find(x=>x.id===s.id)
   if(!prev){p=editSite(p,s);added++;continue}
   const updates:Partial<Shop>={}
   for(const k of fieldKeys)if(s[k]!=null&&s[k]!==prev[k])Object.assign(updates,{[k]:s[k]})
   if(updates.date||updates.rent!=null||updates.source){
     updates.validUntil=s.validUntil
     updates.sourceUrl=s.sourceUrl
   }
   if(!Object.keys(updates).length){duplicates++}
   else {
   const uncertain=prev.name!==s.name
   const label=prev.id+' · '+prev.name+' → '+s.name+'，月租 '+(prev.rent??'待核')+' → '+(s.rent??'待核')+' 元'
   if(replace('shop/'+s.id,label+'，有 '+Object.keys(updates).length+' 项不同'+(uncertain?'。名称不同，勾选前请确认是同一铺位':''))){
      p=editSite(p,{...prev,...updates})
   }else if(uncertain){skipped.add(s.id);continue}
   }
   for(const k of Object.keys(s.checks??{}) as CheckKey[]){
     const old=prev.checks?.[k],row=s.checks![k]!
     if(same(old,row)){duplicates++;continue}
     if(old&&!replace('check/'+s.id+'/'+k,s.id+' · '+checkNames[k]+' '+checkStates[old.status]+' → '+checkStates[row.status]+' · '+row.date+' '+(row.note??'')))continue
     if(!old)added++
     const shop=p.shops.find(x=>x.id===s.id)!
     shop.checks={...shop.checks,[k]:row}
   }
   const shop=p.shops.find(x=>x.id===s.id)!
   for(const k of Object.keys(s.preparation??{}) as PreparationKey[]){
     const old=shop.preparation?.[k],row=s.preparation![k]!
     if(same(old,row)){duplicates++;continue}
     const label=(t:typeof row)=>(t.done?'已完成':'未完成')+' · '+(t.due??'无截止日')
     if(old&&!replace('prep/'+s.id+'/'+k,s.id+' · '+preparationNames[k]+' '+label(old)+' → '+label(row)))continue
     if(!old)added++
     shop.preparation={...shop.preparation,[k]:row}
   }
   // An exit scenario is one set of assumptions. Never combine individual amounts
   // from two different plans, or infer deletion from a legacy project.
   if(s.exitPlan){
     const old=shop.exitPlan,row=s.exitPlan
     if(same(old,row))duplicates++
     else{
       const details=old?(Object.keys(exitFields) as (keyof typeof exitFields)[]).filter(k=>old[k]!==row[k])
         .map(k=>exitFields[k]+' '+yuan(old[k])+' → '+yuan(row[k])):[]
       if(old&&old.month!==row.month)details.unshift('第 '+old.month+' 月 → 第 '+row.month+' 月')
       if(!old||replace('exit/'+s.id,s.id+' · 退租试算 '+details.join('，'))){
         if(!old)added++
         shop.exitPlan=row
       }
     }
   }
 }
 for(const f of remote.flow){
   if(f.kind==='shop'&&skipped.has(f.id))continue
   const old=p.flow.filter(x=>overlaps(x,f))
   if(old.some(x=>same(x,f))){duplicates++;continue}
   if(old.length&&!replace('flow/'+flowKey(f),f.id+' · '+f.date+' '+f.time+' 的 '+f.people+' 人次与原有 '+old.map(x=>x.time+' '+x.people+' 人次').join('、')+' 重叠'))continue
   if(old.length)p.flow=p.flow.filter(x=>!old.includes(x))
   else added++
   p.flow.push(f)
 }
 for(const v of remote.visits){
   if(skipped.has(v.id))continue
   const i=p.visits.findIndex(x=>x.key===v.key)
   if(i<0){p.visits.push(v);added++;continue}
   const prev=p.visits[i]
   if(!v.photos.length)v.photos=prev.photos
   if(same(prev,v)){duplicates++;continue}
   if(replace('visit/'+v.key,v.id+' · '+v.date+' '+v.time+' 实勘内容不同'))p.visits[i]=v
 }
 const bySurveyId=new Map(p.surveys.map((s,i)=>[s.key,i]))
 const byObservation=new Map(p.surveys.map((s,i)=>[surveyKey(s),i]))
 for(const s of remote.surveys){
   if(skipped.has(s.id))continue
   const identity=surveyKey(s),i=bySurveyId.get(s.key)??byObservation.get(identity)
   if(i==null){
     bySurveyId.set(s.key,p.surveys.length);byObservation.set(identity,p.surveys.length)
     p.surveys.push(s);added++;continue
   }
   if(same({...p.surveys[i],key:s.key},s)){duplicates++;continue}
   if(replace('survey/'+s.key,s.id+' · '+s.name+(s.branchId?' · '+s.branchId:'')+' '+s.date+' 竞品调查不同')){
     if(p.surveys[i].id!==s.id||byObservation.has(identity)&&byObservation.get(identity)!==i)throw Error('竞品调查编号与铺位或分店冲突，请先核对两边的调查')
     byObservation.delete(surveyKey(p.surveys[i]))
     bySurveyId.delete(p.surveys[i].key)
     p.surveys[i]=s
     bySurveyId.set(s.key,i);byObservation.set(identity,i)
   }
 }
 for(const a of remote.audience){
   if(skipped.has(a.id))continue
   const i=p.audience.findIndex(x=>x.id===a.id)
   if(i<0){p.audience.push(a);added++;continue}
   if(same(p.audience[i],a)){duplicates++;continue}
   if(replace('audience/'+a.id,a.id+' · '+a.date+' 客群画像不同'))p.audience[i]=a
 }
 for(const m of remote.markets){
   const i=p.markets.findIndex(x=>sameMarket(x,m))
   if(i<0){p.markets.push(m);added++;continue}
   const local=p.markets[i]
   if(same({...local,id:m.id},m)){duplicates++;continue}
   if(replace('market/'+m.id,'商圈 · '+m.scope+' · '+m.date+' 的统计资料不同'))p.markets[i]={...m,id:local.id}
 }
 for(const lead of remote.listings??[]){
   const rows=p.listings??(p.listings=[])
   const idx=rows.findIndex(x=>x.id===lead.id)
   if(idx<0){rows.push(lead);added++;continue}
   if(same(rows[idx],lead)){duplicates++;continue}
   if(replace('listing/'+lead.id,lead.id+' · '+lead.name+' 招租线索不同'))rows[idx]=lead
 }
 for(const q of remote.quotes){
   if(skipped.has(q.id))continue
   if(!p.quotes.some(x=>same(x,q))){p.quotes.push(q);added++}
 }
 // Review baselines and actuals, map bindings and forecasts remain the computer's.
 return {project:checkedProject({...p,applied:undefined}),conflicts,added,duplicates}
}
