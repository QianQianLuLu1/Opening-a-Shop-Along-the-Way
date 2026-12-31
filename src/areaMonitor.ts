import {cents} from './businessMath'
import {normal,physicalKey,preferredQuote} from './listingIdentity'
import {sameCity} from './cityIdentity'
import {dateOf,quoteWarning,sizeStatus,today,type Project,type Shop} from './project'
import {latestCompetitors} from './competitorIdentity'

// Only these aggregates go into the local review history. In particular, keep
// the physical addresses and the names used for deduplication in memory.
export type AreaSnapshot={
 date:string,demo:boolean,budget:number,minArea:number|null,maxArea:number|null,
 available:number,affordable:number|null,median:number|null,expired:number,reviewable:number,unverified:number,
 rivals:number|null,unknownRivals:number,quoteDate:string|null,surveyDate:string|null
}
const areaKey=(s:string)=>normal(s).replace(/商圈$/,'')
const latest=(dates:string[])=>dates.sort().at(-1)??null
const day=86400000
export const historyLimit=24

export function monitorSnapshot(p:Project,asOf=today()):AreaSnapshot{
 const offers=new Map<string,Shop>()
 const missing=new Set<string>()
 // Match the comparison page. A field observation wins an ordinary tie,
 // but a same-day closure overrides it. IDs can collide across sources.
 function consider(s:Shop){
   const key=physicalKey(p.area,s)
   if(!s.date||s.date>asOf||!s.source){missing.add(key);return}
   const old=offers.get(key)
   if(!old||preferredQuote(s,old,asOf))offers.set(key,s)
 }
 p.shops.forEach(consider)
 for(const offer of p.listings??[]){
   if(sameCity(offer.city,p.city)&&areaKey(offer.district)===areaKey(p.area))consider(offer)
 }
 const prices:number[]=[],dates:string[]=[]
 let expired=0,reviewable=0,unverified=0
 for(const key of missing)if(!offers.has(key))unverified++
 for(const s of offers.values()){
   if(s.availability==='leased'||s.availability==='unavailable')continue
   const size=sizeStatus(s.area,p.selection)
   if(size==='outside')continue
   if(quoteWarning(s,30,asOf)){expired++;continue}
   if(size==='unknown'||s.availability!=='available'||s.rent==null){unverified++;continue}
   // A shorter project review interval raises a reminder without changing
   // the fixed 30-day rent sample used on the area comparison page.
   if(quoteWarning(s,p.reviewDays,asOf))reviewable++
   prices.push(cents(s.rent))
   dates.push(s.date!)
 }
 prices.sort((a,b)=>a-b)
 const n=prices.length
 const median=n?Math.round((prices[Math.floor((n-1)/2)]+prices[Math.floor(n/2)])/2)/100:null

 // The same competitor may be observed from several candidate storefronts.
 // An unverified status never counts as an observed opening or closure.
 const rivals=latestCompetitors(p.surveys,asOf)
 const known=rivals.filter(s=>s.status&&s.status!=='待核实')
 return {date:asOf,demo:p.demo,budget:p.budget,minArea:p.selection?.minArea??null,maxArea:p.selection?.maxArea??null,
   available:n,affordable:n?prices.filter(price=>price<=cents(p.budget)).length:null,
   median,expired,reviewable,unverified,quoteDate:latest(dates),
   rivals:known.length?known.filter(s=>s.status==='营业中').length:null,
   unknownRivals:rivals.length-known.length,surveyDate:latest(rivals.map(s=>s.date))}
}

const sameScope=(a:AreaSnapshot,b:AreaSnapshot)=>a.budget===b.budget&&a.minArea===b.minArea&&a.maxArea===b.maxArea
// Histories are newest first, including multiple confirmations on a single
// day. Never plot an unconfirmed preview or a different set of filters.
export function trendRows(history:AreaSnapshot[],now:AreaSnapshot){
 const days=new Map<string,AreaSnapshot>()
 for(const row of history.slice(0,historyLimit)){
   if(row.demo!==now.demo||row.date>now.date||!sameScope(row,now)||days.has(row.date))continue
   days.set(row.date,row)
 }
 return [...days.values()].reverse()
}

export function trendSeries(rows:AreaSnapshot[],key:'affordable'|'available'|'median'|'rivals'){
 const runs:{index:number,value:number}[][]=[]
 let peak=0
 for(const [index,row] of rows.entries()){
   const value=row[key]
   if(value==null)continue
   peak=Math.max(peak,value)
   const last=runs.at(-1)
   if(last&&last.at(-1)!.index===index-1)last.push({index,value})
   else runs.push([{index,value}])
 }
 return {peak,runs}
}

const sameData=(a:AreaSnapshot,b:AreaSnapshot)=>a.available===b.available&&a.affordable===b.affordable&&
 a.median===b.median&&a.expired===b.expired&&a.reviewable===b.reviewable&&a.unverified===b.unverified&&a.rivals===b.rivals&&
 a.unknownRivals===b.unknownRivals&&a.quoteDate===b.quoteDate&&a.surveyDate===b.surveyDate

export function reviewStatus(now:AreaSnapshot,previous?:AreaSnapshot,days=30){
 const nextDate=previous?new Date(Date.parse(previous.date)+days*day).toISOString().slice(0,10):null
 const changed=!!previous&&!sameData(now,previous)
 const criteriaChanged=!!previous&&!sameScope(now,previous)
 const duplicate=previous?.date===now.date&&!changed&&!criteriaChanged
 const due=!!nextDate&&nextDate<=now.date
 const future=!!previous&&previous.date>now.date
 return {nextDate,changed,criteriaChanged,duplicate,due,future}
}

export function recordReview(history:AreaSnapshot[],now:AreaSnapshot){
 if(history.some(s=>s.demo!==now.demo))throw Error('模拟和实勘复查记录不能混用')
 const {future,duplicate}=reviewStatus(now,history[0])
 if(future)throw Error('最近复查日期晚于今天，请核对本机日期')
 if(duplicate)return history
 return [now,...history.filter(s=>!reviewStatus(now,s).duplicate)].slice(0,historyLimit)
}

// Never discard an unreadable history by silently replacing it with an empty list.
export function readReviews(value:unknown,demo:boolean):AreaSnapshot[]{
 if(value===undefined)return []
 if(!Array.isArray(value)||value.length>historyLimit)throw Error('复查历史格式异常')
 const number=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0
 for(const [i,s] of value.entries()){
   if(!s||s.demo!==demo||dateOf(s.date)!==s.date||i&&s.date>value[i-1].date||
     !number(s.budget)||![s.available,s.expired,s.reviewable,s.unverified,s.unknownRivals].every(n=>number(n)&&Number.isInteger(n))||
     ![s.minArea,s.maxArea,s.median,s.affordable,s.rivals].every(n=>n===null||number(n))||
     ![s.quoteDate,s.surveyDate].every(d=>d===null||dateOf(d)===d&&d<=s.date))
       throw Error('复查记录与当前项目不匹配')
 }
 return value
}
