import {
 checkedProject,hasMarketFacts,hasMarketMeasures,newProject,quoteWarning,readPreferences,sameMarketRecord,sizeStatus,readLead,today,uniqueId,yuan,
 type AreaSummary,type Listing,type Market,type Preferences,type Project
} from './project'
import {normal,physicalKey,preferredQuote} from './listingIdentity'
import {profiles,type Industry} from './types'
import {cents,type Operations} from './businessMath'

export type Criteria=Preferences&{strictPayback?:boolean,ops?:Operations,city:string,industry:Industry,budget:number,count:number,cash?:number,months?:number}
export type Option={walk?:{from:Anchor,to:Anchor},summary:AreaSummary,listings:Listing[],markets:Market[]}
import {cityKey,referenceNames,referenceSource,sameCity} from './placeNames'
export {cityKey,referenceNames,sameCity} from './placeNames'
const placeKey=(s:string)=>normal(s).replace(/商圈$/,'')
function uniqueListings(list:Listing[]){
 const fresh=new Map<string,Listing>(),asOf=today()
 for(const x of list){
   const key=physicalKey(x.district,x)
   const old=fresh.get(key)
   // Field records arrive first on a tied date. A closure still wins, and
   // a future-dated offer must not suppress the last known valid record.
   if(!old||preferredQuote(x,old,asOf))fresh.set(key,x)
 }
 // IDs on two independent files can coincide. Do not overwrite either record.
 const ids=new Set<string>()
 return [...fresh.values()].sort((a,b)=>b.date.localeCompare(a.date)).map(item=>{
   const row=ids.has(item.id)?{...item,id:'L'+uniqueId().slice(0,12)}:item
   ids.add(row.id)
   return row
 })
}
const latest=(a:{date:string},b:{date:string})=>b.date.localeCompare(a.date)
export function refreshSummary(option:Option,criteria:Criteria):Option{
 const listings=uniqueListings(option.listings)
 const ids=new Set<string>()
 const markets=option.markets.slice().sort(latest).map(m=>{
   const record=ids.has(m.id)?{...m,id:'M'+uniqueId().slice(0,16)}:m
   ids.add(record.id)
   return record
 })
 // A project announcement is not a new measurement of actual demand.
 const now=today(),m=markets.find(x=>x.date<=now&&hasMarketMeasures(x))??
   markets.find(x=>x.date<=now&&!x.planName&&hasMarketFacts(x))
 const summary={...option.summary}
 if(m){
   const {date,source,people,period,workers,residents,spend,verified}=m
   Object.assign(summary,{date,source,people,period,workers,residents,spend,verified})
 }
 if(listings.length){
   const confirmed=listings.filter(x=>x.availability==='available'&&!quoteWarning(x)&&x.rent!=null&&sizeStatus(x.area,criteria)==='match')
   const prices=confirmed.map(x=>cents(x.rent!)).sort((a,b)=>a-b),n=prices.length
   summary.count=confirmed.filter(x=>cents(x.rent!)<=cents(criteria.budget)).length
   summary.rent=n?Math.round((prices[Math.floor((n-1)/2)]+prices[Math.floor(n/2)])/2)/100:undefined
   const evidence=confirmed.length?confirmed:listings
   summary.leadSource=[...new Set(evidence.map(x=>x.source))].join('、').slice(0,100)
   summary.leadDate=evidence[0].date
   if(!m&&summary.source==='本机资料'){summary.source=summary.leadSource;summary.date=summary.leadDate}
 }
 return {summary,listings,markets}
}

export function orderAreas(options:Option[]){
 return options.slice().sort(({summary:a},{summary:b})=>
   (b.count??0)-(a.count??0)||Number(!!b.verified)-Number(!!a.verified)||
   (b.destinations??-1)-(a.destinations??-1)||(b.stops??-1)-(a.stops??-1)||
   (a.rivals??Infinity)-(b.rivals??Infinity)||(a.rent??Infinity)-(b.rent??Infinity))
}
export function localAreas(c:Criteria,projects:Project[],requested:string[]):Option[]{
 const options=new Map<string,Option>()
 const names=requested.map(x=>x.trim()).filter(Boolean)
 if(names.some(x=>x.length>80||!placeKey(x))||names.length>3||new Set(names.map(placeKey)).size!==names.length)
    throw Error('请填 1 至 3 个不同的商圈，每个最多 80 字。')
 function area(name:string,source='本机资料'){
   const key=placeKey(name)
   if(!key||name.length>80)return
   if(!options.has(key))options.set(key,{summary:{name,date:today(),source},listings:[],markets:[]})
   return options.get(key)
 }
 for(const name of names)area(name,'手动指定')
 // Prepend the most recent field edit, even when a copied listing has
 // the same date. Unavailable notices are handled by uniqueListings.
 const fields=new Map<Option,Listing[]>()
 for(const p of projects.slice().sort((a,b)=>b.updated-a.updated)){
   if(p.demo||!sameCity(p.city,c.city))continue
   const relevant=(label:string,address='')=>!c.district||p.selection?.district===c.district||p.area===c.district||
     label.includes(c.district)||address.includes(c.district)||names.some(n=>placeKey(n)===placeKey(label))
   for(const l of p.listings??[])if(sameCity(l.city,c.city)&&relevant(l.district,l.address))area(l.district)?.listings.push(l)
   for(const m of p.markets){
     if(m.scope.includes('城市条目')||sameCity(m.scope,c.city))continue
     const prefix=cityKey(c.city),rest=m.scope.slice(prefix.length)
     const label=m.scope.startsWith(prefix)&&/^市?[ ·-]+/.test(rest)?rest.replace(/^市?[ ·-]+/,''):m.scope
     if(!relevant(label))continue
     const group=area(label)
     if(group&&!group.markets.some(y=>sameMarketRecord(y,m)))group.markets.push(m)
   }
   // Carry only the leasing evidence, never photos, owners, phone numbers or notes.
   if(p.area.length<=80&&!p.customProfile&&p.industry===c.industry)for(const s of p.shops){
     if(!s.source||!s.date||!relevant(p.area,s.address))continue
     const group=area(p.area)
     if(!group)continue
     if(!fields.has(group))fields.set(group,[])
     fields.get(group)!.push(readLead({...s,district:p.area,city:p.city}))
   }
 }
 for(const [group,rows] of fields)group.listings=[...rows,...group.listings]
 if(!options.size&&c.district)area(c.district,'指定区县参考')
 if(!options.size)for(const name of referenceNames(c.city))area(name,referenceSource(c.city,name))
 if(!options.size&&c.city.trim())area('全市待选片区','城市范围参考')
 const found=names.length?names.map(x=>options.get(placeKey(x))!):[...options.values()]
 return orderAreas(found.map(row=>refreshSummary(row,c))).slice(0,3)
}

export function areaPriority(areas:AreaSummary[]){
 const candidates=areas.filter(a=>a.count).sort((a,b)=>b.count!-a.count!)
 if(!candidates.length)return '还没有预算内的有效报价。先核实出租状态和月租，再决定去哪看铺。'
 const top=candidates[0]
 if(areas.length===1)return top.name+'有 '+top.count+' 处预算内的确认报价，可逐条核实。'
 if(top.count!==candidates[1]?.count)return '先看'+top.name+'，有 '+top.count+' 处预算内的确认报价，在本组最多。'
 const tied=candidates.filter(a=>a.count===top.count)
 const key=(a:AreaSummary)=>a.destinations??-1
 const first=tied.slice().sort((a,b)=>key(b)-key(a))
 if(first.every(a=>a.destinations!=null)&&key(first[0])>key(first[1]))
   return '预算内的确认报价数量相同，'+first[0].name+'周边目标地点样本最多，可优先核实门前客流。'
 return tied.map(a=>a.name).join('、')+'的预算内报价数量相同，建议挑同一时段到场比较。'
}

export function areaReason(a:AreaSummary,budget:number){
 const reasons:string[]=[],risks:string[]=[]
 if(a.count)reasons.push(a.rent!=null&&a.rent<budget?'月租中位数比预算低 '+yuan(budget-a.rent):'有预算内的确认报价')
 else risks.push(a.count===0?'近期没有符合预算的确认报价':'尚无可核实的在租报价')
 if(a.rent!=null&&a.rent>budget)risks.push('月租中位数高于预算 '+yuan(a.rent-budget))
 if(a.destinations&&a.stops)reasons.push('可沿车站至目标地点实走')
 else if(a.destinations)reasons.push('周边采样到 '+a.destinations+' 处目标地点')
 else if(a.stops)reasons.push('附近有 '+a.stops+' 处交通站点样本')
 if(a.people==null)risks.push('需实测门前客流')
 else if(!a.verified)risks.push('复核客流统计口径')
 if(a.rivals)risks.push('核对 '+a.rivals+' 处同业样本的营业状态')
 return {reason:reasons.join('，')||'可先查找招租公告，再实地核对通行条件',risk:risks.join('，')||'签约前再核实客流和报价'}
}

export function createStudy(c:Criteria,options:Option[]){
 if(!options.length||options.length>3)throw Error('请选择 1 至 3 个商圈')
 const selection={group:uniqueId(),areas:options.map(x=>x.summary),budget:c.budget,comparedOn:today(),...readPreferences(c)}
 return options.map(({summary:a,listings,markets})=>{
   const label=a.name+' · '+profiles[c.industry].store
   const p=newProject(label,c.city,a.name,c.industry)
   return checkedProject({...p,selection,markets,listings,ops:c.ops??p.ops,count:c.count,budget:c.budget,goals:{cash:c.cash,months:c.months,strictPayback:c.strictPayback}})
 })
}

export type Anchor={district?:string,name:string,lng:number,lat:number,businessArea?:string}
export type DiscoveryQuery={city:string,keywords:string,types?:string,center?:[number,number],radius?:number,size:number}
export type SearchAreas=(query:DiscoveryQuery)=>Promise<{items:Anchor[]}>
export const destinations:Record<Industry,string>={coffee:'写字楼',tea:'购物中心',convenience:'住宅小区',restaurant:'购物中心',
 fastfood:'商务园区',bakery:'写字楼',pharmacy:'医院',fruit:'住宅小区'}

// Search is deliberately sequential and bounded. A partial quota must not
// silently turn the last, unqueried area into an area with zero competition.
export async function discoverAreas(c:Criteria,projects:Project[],names:string[],search?:SearchAreas,
  progress?:(step:string)=>void){
 const initial=localAreas(c,projects,names)
 if(!search)return {options:initial,warning:''}
 const centres=new Map<string,Anchor>()
 let options=initial.filter(x=>x.listings.length||x.markets.length||!x.summary.source.includes('参考'))
 let warning=''
 try{
   const dest=destinations[c.industry]
   if(!names.length&&options.length<3){
     progress?.('查找'+c.city+'的'+dest+'和周边商圈')
     const city=await search({city:c.city,keywords:(c.district??'')+dest,size:20})
     for(const point of city.items){
       if(c.district&&point.district&&point.district!==c.district)continue
       const name=(point.businessArea?.trim()||point.name+'周边').slice(0,80)
       if(!placeKey(name)||options.some(x=>placeKey(x.summary.name)===placeKey(name)))continue
       centres.set(name,point)
       options.push({summary:{name,date:today(),source:'高德地点采样'},listings:[],markets:[]})
       if(options.length===3)break
     }
   }
   if(!options.length)options=initial
   const missing:string[]=[]
   for(const option of options){
     const a=option.summary
     if(a.source==='城市范围参考')continue
     progress?.('核对'+a.name+'周边的交通、'+dest+'和同业')
     const keywords=c.district&&!a.name.includes(c.district)?c.district+a.name:a.name
     const center=centres.get(a.name)??(await search({city:c.city,keywords:keywords.length>80?a.name:keywords,size:c.district?5:1})).items.find(x=>!c.district||!x.district||x.district===c.district)
     if(!center){missing.push(a.name);continue}
     a.mapDate=today()
     a.anchor=center.name.slice(0,100)
     const around={city:c.city,center:[center.lng,center.lat] as [number,number],size:20,radius:800}
     const stops=(await search({...around,keywords:'',types:'150500|150700'})).items
     a.stops=stops.length
     const targets=(await search({...around,keywords:dest})).items
     a.destinations=targets.length
     const valid=(x:Anchor)=>x.name&&Number.isFinite(x.lng)&&Number.isFinite(x.lat)&&(!c.district||!x.district||x.district===c.district)
     const from=stops.find(valid)
     const to=from&&targets.find(x=>valid(x)&&(x.lng!==from.lng||x.lat!==from.lat))
     if(from&&to)option.walk={from,to}
     a.rivals=(await search({...around,keywords:profiles[c.industry].rival})).items.length
   }
   if(missing.length)warning=missing.join('、')+' 未找到参照点，请换用附近地标。'
 }catch(e){
   if((e as Error).name==='AbortError')throw e
   warning=((e as Error).message||'地图查询中断')+'。保留现有资料，缺失项未计作零。'
 }
 return {options:options.length?orderAreas(options):initial,warning}
}

export function areaSource(a:AreaSummary){
 const sources=[a.source+' · '+a.date+(a.verified?'（已核实）':'')]
 if(a.leadDate&&(a.leadSource!==a.source||a.leadDate!==a.date))sources.push('招租 '+(a.leadSource||'本机记录')+' · '+a.leadDate)
 if(a.mapDate)sources.push('高德 · '+(a.anchor||a.name)+' · '+a.mapDate)
 return sources.join(' / ')
}


// Only compare materials from the same study. Never copy sibling photos,
// notes or credentials to a project just to refresh the comparison.
export function studyMembers(p:Project,projects:Project[]){
 const study=p.selection
 if(!study)return [p]
 const candidates=projects.filter(x=>x.selection?.group===study.group&&sameCity(x.city,p.city)&&
   x.industry===p.industry&&x.demo===p.demo).sort((a,b)=>b.updated-a.updated)
 return study.areas.flatMap(a=>a.name===p.area?p:candidates.find(x=>x.area===a.name)??[])
}

export type CurrentArea=AreaSummary&{missing?:boolean}
export function latestAreas(p:Project,projects:Project[],budget=p.budget):CurrentArea[]{
 const members=studyMembers(p,projects)
 const criteria:Criteria={city:p.city,industry:p.industry,budget,count:p.count,minArea:p.selection?.minArea,maxArea:p.selection?.maxArea}
 const rows:Option[]=[],missing:CurrentArea[]=[]
 for(const original of p.selection?.areas??[]){
   const member=members.find(x=>x.area===original.name)
   if(!member){
     missing.push({name:original.name,date:original.date,source:'本机缺少此项目',missing:true})
     continue
   }
   const {name,anchor,mapDate,stops,rivals,destinations}=original
   const row=localAreas(criteria,[{...member,demo:false}],[name])[0]
   const summary={...row.summary,anchor,mapDate,stops,rivals,destinations}
   if(summary.source==='手动指定')summary.source=summary.leadSource??(p.demo?'模拟调查':'本机复核')
   rows.push({...row,summary})
 }
 return [...orderAreas(rows).map(r=>r.summary),...missing]
}
