import {availabilityLabels,isEmpty,readLead,today,unavailable,yuan,type Listing,type Project,type Shop} from './project'
import {normal,physicalKey} from './listingIdentity'
import {cityKey,sameCity} from './cityIdentity'
import type {RefreshRow} from './refresh'

type Change=RefreshRow<Listing>
type Entry={line:number,lead:Listing,old?:Listing,conflict?:string,duplicate?:number}
const scope=(l:Listing)=>[cityKey(l.city),normal(l.district),l.source]
const named=(l:Listing)=>JSON.stringify([...scope(l),normal(l.name)])
const place=(l:Listing)=>JSON.stringify([...scope(l),physicalKey(l.district,l)])
const compatible=(a:Shop,b:Shop)=>normal(a.name)===normal(b.name)&&
  (!a.address||!b.address||normal(a.address)===normal(b.address))
const status=(l:Listing,now:string)=>l.availability==='expired'||l.validUntil&&l.validUntil<now?
  '已过期':availabilityLabels[l.availability??'unknown']

function group<T>(groups:Map<string,T[]>,key:string,item:T){
 const list=groups.get(key)
 if(list)list.push(item)
 else groups.set(key,[item])
}

// Select at most one row per identity, independently of file order. An
// explicit same-day withdrawal wins only when the remaining identity agrees.
function compareBatch(entries:Entry[],now:string){
 if(entries.length<2)return
 const first=entries[0].lead
 const same=entries.every(({lead})=>lead.id===first.id&&named(lead)===named(first)&&
   place(lead)===place(first)&&lead.date===first.date)
 const closed=entries.filter(x=>unavailable(x.lead,now))
 const preferred=closed.length?closed:entries
 const winner=preferred[0]
 const fingerprint=JSON.stringify(winner.lead)
 if(!same||preferred.some(e=>JSON.stringify(e.lead)!==fingerprint)){
   for(const e of entries)e.conflict='同批编号或铺位对应多条不同记录，请核对后只保留一条'
   return
 }
 for(const e of entries)if(e!==winner){
   if(closed.length&&!unavailable(e.lead,now))e.conflict='同日停租或失效记录优先，请核对第 '+winner.line+' 条'
   else e.duplicate=winner.line
 }
}

function classify(entry:Entry,p:Project,now:string):Change{
 const {lead:l,old,line,conflict,duplicate}=entry
 const label=l.name+' · '+l.id
 const context=l.district+' · '+l.source+' · '+l.date+' · '
 const skip=(detail:string,kind:'conflict'|'duplicate'|'invalid'='conflict'):Change=>
   ({line,label,kind,detail:context+detail})
 if(conflict)return skip(conflict)
 if(duplicate)return skip('与本批第 '+duplicate+' 条相同','duplicate')
 if(l.date>now)return skip('资料日期晚于今天，请更正','invalid')
 const closed=unavailable(l,now)
 const stale=Date.parse(now)-Date.parse(l.date)>(p.reviewDays??30)*86400000
 if(old&&old.date<=now&&old.date>l.date)return skip('早于已有记录 '+old.date+'，保留原记录')
 if(old&&old.date===l.date&&unavailable(old,now)&&!closed)return skip('同日已有停租或失效记录，需重新核实')
 if(old?.rent!=null&&l.rent==null&&!closed)return skip('缺少月租，不能用新日期刷新原报价')

 // A new notice supplies its own price, date and validity. In particular,
 // a closure without a price must not re-date the previous rent.
 const value:Listing=old?{...l,id:old.id,name:old.name,city:old.city,district:old.district,source:old.source,
   address:old.address??l.address,area:l.area??old.area,payment:l.payment??old.payment,
   transfer:l.transfer??old.transfer,lease:l.lease??old.lease}:l
 if(old&&Object.keys(value).every(k=>value[k as keyof Listing]===old[k as keyof Listing]))
   return skip('与已存线索相同','duplicate')
 if(old&&stale)return skip('超过项目的报价复核间隔，保留原记录')
 for(const s of p.shops){
   if(s.id===l.id&&!compatible(s,value))return skip('候选铺位编号相同，名称或地址不同')
   if(!old&&s.id===l.id&&s.source&&s.source!==l.source)return skip('候选铺位编号已被其他来源使用，请核对编号')
   const address=s.address&&value.address&&normal(s.address)===normal(value.address)
   if(s.id!==l.id&&!address&&!(normal(p.area)===normal(l.district)&&compatible(s,value)))continue
   if(!s.date||!s.source||s.date>now)continue
   if(s.date>l.date)return skip('已有更新的候选实勘记录 '+s.date)
   if(s.date===l.date&&(!closed||unavailable(s,now)))return skip('同日候选实勘记录优先，请在铺位资料中核对')
 }
 if(!old)return {line,label,value,kind:'add',detail:context+status(value,now)+' · 月租 '+yuan(value.rent)+
   (stale?' · 已超过复核间隔':'')}
 const kind=closed?'closed':old.rent==null||l.rent==null||old.rent===l.rent?'update':
   l.rent>old.rent?'increase':'decrease'
 const price=l.rent==null&&closed?'本次未报价，候选原报价保留':'月租 '+yuan(old.rent)+' → '+yuan(l.rent)
 const extras={area:'面积',payment:'押付方式',lease:'租期',transfer:'转让费',address:'地址',sourceUrl:'原始链接',validUntil:'有效期'}
 const changed=(Object.keys(extras) as (keyof typeof extras)[]).filter(k=>old[k]!==value[k]).map(k=>extras[k])
 return {line,label,value,kind,detail:l.district+' · '+l.source+' · '+old.date+' → '+l.date+' · '+
   status(old,now)+' → '+status(value,now)+' · '+price+(changed.length?' · 变更'+changed.join('、'):'')}
}

export function listingChanges(p:Project,rows:Record<string,unknown>[],requireCity=false):Change[]{
 const now=today(),existing=p.listings??[]
 const ids=new Map(existing.map(x=>[x.id,x]))
 const names=new Map<string,Listing[]>(),places=new Map<string,Listing[]>()
 for(const l of existing){
   group(names,named(l),l)
   group(places,place(l),l)
 }
 const reserved=new Set([...ids.keys(),...p.shops.map(s=>s.id),...rows.map(r=>String(r.id??'').trim())])
 const generated=new Map<string,string>()
 let serial=1
 function fresh(key:string){
   if(!generated.has(key)){
     while(reserved.has('L'+serial))serial++
     generated.set(key,'L'+serial++)
   }
   return generated.get(key)!
 }
 const batch=new Map<string,Entry[]>(),batchNames=new Map<string,Entry[]>()
 const entries=rows.map((row,i):Entry|Change=>{
   const line=i+1
   try{
     if(requireCity&&isEmpty(row.city))throw Error('未返回城市，无法核对所属项目')
     const hasId=!isEmpty(row.id)
     const lead=readLead({...row,id:hasId?(typeof row.id==='number'?String(row.id):row.id):'L',
       city:isEmpty(row.city)?p.city:row.city,district:isEmpty(row.district)?p.area:row.district})
     if(!sameCity(lead.city,p.city))throw Error('城市与当前项目不符，请分开导入')
     const matches=(names.get(named(lead))??[]).filter(x=>compatible(x,lead))
     const old=hasId?ids.get(lead.id):matches.length===1?matches[0]:undefined
     const e:Entry={line,lead,old}
     if(old&&(named(old)!==named(lead)||!compatible(old,lead)))e.conflict='相同编号的来源、区域、名称或地址不一致'
     else if(matches.some(x=>x!==old)||places.get(place(lead))?.some(x=>x!==old))
       e.conflict='已有同来源的相似铺位，请核对原编号和地址'
     if(!hasId)lead.id=old?.id??fresh(place(lead))
     if(old&&!lead.address)lead.address=old.address
     if(old&&old.date===lead.date){
       lead.validUntil??=old.validUntil
       lead.sourceUrl??=old.sourceUrl
       if(isEmpty(row.availability)&&old.rent===lead.rent)lead.availability=old.availability??'unknown'
     }
     group(batch,'id/'+lead.id,e)
     group(batch,'site/'+place(lead),e)
     group(batchNames,named(lead),e)
     return e
   }catch(error){
     return {line,label:String(row.name||row.id||'招租线索').slice(0,100),kind:'invalid',detail:(error as Error).message}
   }
 })
 for(const entries of batchNames.values()){
   if(entries.some(x=>!x.lead.address)&&entries.some(x=>x.lead.address))
     for(const e of entries)e.conflict='同批同名铺位缺少完整地址，请补充门牌号后再比较'
 }
 for(const group of batch.values())compareBatch(group,now)
 return entries.map(e=>'lead' in e?classify(e,p,now):e)
}
