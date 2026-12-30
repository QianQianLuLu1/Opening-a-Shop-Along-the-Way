import {cents,investmentBasis,meetsDeadline,ratio,shopFinance} from './businessMath'
import {projectYear} from './earnings'
import {reviewState} from './opening'
import {physicalKey,preferredQuote} from './listingIdentity'
import {amount,quoteWarning,sizeStatus,today,yuan,type Listing,type Project,type Shop} from './project'
import {sameCity} from './placeNames'

function identity(a:Shop,b:Shop){
 const clean=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s/g,'')
 return clean(a.name)===clean(b.name)&&(!a.address||!b.address||clean(a.address)===clean(b.address))
}
// Real, reviewed shop inputs may refine the preview in memory. Do not import
// another project's attachments or carry its operation details into a new one.
export function evaluateLeads(items:Project[],originals:Project[]=[]){
 const chosen=new Map<string,Listing>(),asOf=today()
 for(const p of items)for(const l of p.listings??[]){
   const key=physicalKey(p.area,l),old=chosen.get(key)
   if(!old||preferredQuote(l,old,asOf))chosen.set(key,l)
 }
 return items.flatMap(p=>{
   const evidence=originals.filter(m=>m.demo===p.demo&&sameCity(m.city,p.city)&&m.area===p.area&&m.industry===p.industry&&!m.customProfile)
     .sort((a,b)=>b.updated-a.updated).flatMap(m=>m.shops)
   const leads=p.listings??[]
   return leads.map(lead=>{
     const source=p.shops.find(x=>x.id===lead.id&&identity(x,lead))??evidence.find(x=>identity(x,lead))
     const shop:Shop={...source,...lead,transfer:lead.transfer??source?.transfer}
     const problems:string[]=[]
     const risk:string[]=[]
     if(chosen.get(physicalKey(p.area,lead))!==lead)problems.push('与其他商圈记录同址，请核对最新报价和门牌')
     const warning=quoteWarning(lead)
     if(warning)problems.push(warning)
     else if(lead.availability!=='available')problems.push('出租状态待核实')
     if(lead.rent==null)problems.push('缺少月租')
     else if(cents(lead.rent)>cents(p.budget))problems.push('月租超预算')
     const size=sizeStatus(lead.area,p.selection)
     if(size!=='match')problems.push(size==='unknown'?'面积待核实':'面积不符')
     const review=reviewState(p,shop)
     if(review.failed.length)problems.push('开店条件未通过')
     const base=shopFinance(shop.id,shop.rent??0,p.ops,shop)
     const year=projectYear(shop,p.ops)
     const monthly=year.stable?.profit??null
     const {investment,estimated,minimum,conflict}=investmentBasis(shop,p.selection?.investment)
     if(conflict)problems.push('已填费用超过预估投入')
     if(estimated)risk.push('回本期采用单店预估投入，需核实费用明细')
     if(p.goals.cash!=null&&Math.max(cents(year.needed??0),cents(minimum))>cents(p.goals.cash))problems.push('可用资金不足')
     if(monthly!=null&&monthly<=0)problems.push('预计无法盈利')
     const payback=monthly!=null&&monthly>0&&investment!=null?ratio(cents(investment),cents(monthly)):null
     const onTime=p.goals.months?meetsDeadline(investment,monthly,p.goals.months):null
     if(p.goals.months&&onTime!==true){
       const message=onTime==null?'回本期待核实':'超出目标回本期'
       if(p.goals.strictPayback)problems.push(message)
       else risk.push(message)
     }
     if(shop.lease&&meetsDeadline(investment,monthly,shop.lease)===false)risk.push('租期短于回本期')
     if(base.conservative<0)risk.push('订单下降 20% 将出现亏损')
     if(shop.rivals!=null&&p.goals.maxRivals!=null&&shop.rivals>p.goals.maxRivals)risk.push('同业超过上限')
     if(review.pending.length)risk.push('核实经营许可和租约')
     const reason=lead.rent!=null&&lead.rent<p.budget?'比总月租上限低 '+yuan(p.budget-lead.rent):'月租在预算内'
     return {p,lead,problems,risk,reason,payback,monthly,onTime,breakEven:base.breakEven,
       daily:shop.orders??p.ops.orders,investment,estimated,needed:year.needed,scenarios:[base.conservative,base.base,base.optimistic]}
   })
 })
}
export type LeadReview=ReturnType<typeof evaluateLeads>[number]
export function selectVisits(reviews:LeadReview[]){
 return reviews.filter(x=>!x.problems.length).sort((x,y)=>(y.monthly??0)-(x.monthly??0)||
   (x.lead.rent??0)-(y.lead.rent??0)||y.lead.date.localeCompare(x.lead.date)||x.lead.id.localeCompare(y.lead.id)).slice(0,3)
}
export function shortlist(items:Project[],originals:Project[]=[]){
 return selectVisits(evaluateLeads(items,originals))
}

export function visitSummary(x:LeadReview){
 return x.lead.name+' · '+x.p.area+'，月租 '+yuan(x.lead.rent)+'，按日均 '+amount(x.daily)+' 单试算，保本 '+
   (x.breakEven==null?'待核实':amount(x.breakEven)+' 单/日')+'，稳定月结余 '+yuan(x.monthly)+'，'+
   (x.payback==null?'回本期待核实':amount(x.payback)+' 个月回本')+'。'
}
