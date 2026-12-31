import {cents,rentAdvice,shopFinance} from './businessMath'
import {cityKey,sameCity} from './cityIdentity'
import {physicalKey,preferredQuote} from './listingIdentity'
import {numeric,quoteWarning,today,yuan,type Project,type Shop} from './project'
import {profiles,type Industry} from './types'

export type IndustryInputs={
 city:string,count:number,cash?:number,budget?:number,months?:number,investment?:number,projects:Project[]
}
export type IndustryDigest={
 rent:'entered'|'unknown'
 funding:'short'|'partial'|'unknown'
 candidates:{industry:Industry,downside:'positive'|'even'|'loss'|'unknown',quotes:'available'|'missing'}[]
}

// The city-wide listing pool is shared. Field observations only apply to
// their surveyed industry. Resolve newer closures before counting offers.
function localQuotes(city:string,projects:Project[],asOf:string){
 const listings=new Map<string,Shop>(),fields=new Map<Industry,Map<string,Shop>>()
 function add(pool:Map<string,Shop>,area:string,s:Shop){
   if(!s.date||s.date>asOf||!s.source?.trim())return
   const key=physicalKey(area,s),old=pool.get(key)
   if(!old||preferredQuote(s,old,asOf))pool.set(key,s)
 }
 const local=projects.filter(p=>!p.demo&&cityKey(city)&&sameCity(p.city,city)).sort((a,b)=>b.updated-a.updated)
 for(const p of local){
   for(const l of p.listings??[])if(sameCity(l.city,city))add(listings,l.district,l)
   if(p.customProfile)continue
   const pool=fields.get(p.industry)??new Map<string,Shop>()
   for(const s of p.shops)add(pool,p.area,s)
   fields.set(p.industry,pool)
 }
 return (industry:Industry)=>{
   const offers=new Map(fields.get(industry))
   for(const [key,l] of listings){
     const observed=offers.get(key)
     if(!observed||preferredQuote(l,observed,asOf))offers.set(key,l)
   }
   const prices:number[]=[]
   for(const s of offers.values()){
     if(s.availability==='available'&&s.rent!=null&&!quoteWarning(s,30,asOf))prices.push(cents(s.rent))
   }
   return prices
 }
}

export function compareIndustries({city,count,budget,months,cash,investment,projects}:IndustryInputs,asOf=today()){
 numeric(count,'开店数量',4,1,0)
 if(budget!=null)numeric(budget,'月租预算')
 if(cash!=null)numeric(cash,'可用资金',2e10)
 if(investment!=null)numeric(investment,'单店一次性投入',2e10)
 if(months!=null)numeric(months,'目标回本期',1200,1,0)
 const rent=budget==null?null:Math.ceil(cents(budget)/count)/100
 const upfront=investment==null?null:cents(investment)*count/100
 const shortfall=cash==null||upfront==null?null:Math.max(0,cents(upfront)-cents(cash))/100
 const quotes=localQuotes(city,projects,asOf)
 const rows=(Object.keys(profiles) as Industry[]).map(industry=>{
   const ops={...profiles[industry].finance,days:30}
   const ceiling=rentAdvice(ops,count,months,investment).each
   const trial=rent==null?null:shopFinance(industry,rent,ops)
   const prices=quotes(industry)
   // An uneven share is rounded up for costs, but never round the total
   // budget up when checking whether identical leases would fit.
   const affordable=ceiling==null?null:prices.filter(price=>
     price<=cents(ceiling)&&(budget==null||price*count<=cents(budget))).length
   return {industry,ceiling,trial,quotes:prices.length,affordable}
 })
 rows.sort((a,b)=>a.trial&&b.trial?b.trial.conservative-a.trial.conservative:
   (b.ceiling??-1)-(a.ceiling??-1))

 // Explicit allow-list. Never send the location, figures, raw brief, or project records.
 const digest:IndustryDigest={
   rent:rent==null?'unknown':'entered',
   funding:shortfall==null?'unknown':shortfall>0?'short':'partial',
   candidates:rows.map(({industry,trial,quotes})=>({
     industry,quotes:quotes?'available':'missing',
     downside:!trial?'unknown':trial.conservative<0?'loss':trial.conservative>0?'positive':'even'
   }))
 }
 return {rows,rent,upfront,shortfall,digest}
}

// This is a suggestion for the next field check, based on the same rows the
// visitor sees. Do not turn a ceiling or an unverified listing into a forecast.
export function industryFocus({rows,rent,shortfall}:ReturnType<typeof compareIndustries>,count:number){
 if(shortfall)return {title:'先调整开店投入',text:'减少计划门店数或核减一次性开支，再比较店型。'}
 const hasQuotes=rows.some(r=>r.quotes>0)
 const feasible=rows.filter(r=>r.ceiling!=null&&(rent==null||rent<=r.ceiling))
 if(!feasible.length)return {title:'当前条件下没有合适的店型',
   text:'请先核对租金和回本目标，再按实际成本调整经营假设。'}
 if(!hasQuotes)return {title:'先按预设比较，补充同城报价后再筛选',
   text:'可在下方粘贴招租公告或导入租金。表中的订单量和成本来自业态预设，实际需求仍需到现场核实。'}
 const matched=feasible.filter(r=>r.affordable!=null&&r.affordable>=count)
 if(!matched.length)return {title:'限内报价不足以覆盖计划店数',
   text:'可补充已核实的在租报价，或调整店数和租金条件后再比较。'}
 const top=matched[0],profile=profiles[top.industry]
 return {title:'可先考察'+profile.store+'的铺位',
   text:'有 '+top.affordable+' 处报价在限内。'+(rent==null?'按预设每店最高可承受月租 '+yuan(top.ceiling)+'。':
     '按填写的月租试算，订单少 20% 时每店月结余 '+yuan(top.trial?.conservative)+'。')+
     '建议观察'+profile.scene+'时段从'+profile.from+'到'+profile.to+'的客流，再核对店铺用途。'}
}
