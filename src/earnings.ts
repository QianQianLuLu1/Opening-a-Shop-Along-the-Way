import {cents,funding,ratio,type Operations} from './businessMath.ts'
import type {ShopBudget,Projection,Earnings} from './types'

type AnnualInput=ShopBudget&Partial<Projection>&{rent?:number}
export const flatYear=()=>Array<number>(12).fill(100)
export function forecastInput(s:AnnualInput,ops:Operations){
 return {orders:s.orders??ops.orders,price:s.price??ops.price,variable:s.variable??ops.variable,
   days:s.days??ops.days,fixed:s.fixed??ops.fixed,loss:s.loss??0,curve:s.curve??flatYear(),stress:s.stress}
}
const portion=(value:number,basis:number)=>Number((BigInt(value)*BigInt(basis)+5000n)/10000n)
export function period(ops:Operations&Pick<Projection,'stress'|'loss'>,rent:number,percent:number,month=12){
 const units=BigInt(ops.orders*ops.days)*BigInt(10000-cents(ops.loss))*BigInt(cents(percent))
 // Keep fractional expected orders until the final currency rounding.
 const cash=(price:number)=>Number((units*BigInt(price)+50000000n)/100000000n)
 const stress=ops.stress
 const paidRent=stress&&month>=stress.from?portion(cents(rent),10000+cents(stress.rentRise)):cents(rent)
 const revenue=cash(cents(ops.price)),variable=cash(portion(cents(ops.variable),10000+cents(stress?.unitRise??0)))
 const tax=portion(revenue,cents(stress?.tax??0))
 const profit=revenue-variable-cents(ops.fixed)-paidRent-cents(stress?.labor??0)-tax
 return {orders:Number(units)/1e8,revenue:revenue/100,variable:variable/100,rent:paidRent/100,tax:tax/100,profit:profit/100}
}
export function projectYear(s:AnnualInput,ops:Operations){
 const input=forecastInput(s,ops)
 const {investment,fullCash}=funding(s)
 const stable=s.rent==null?null:period(input,s.rent,100)
 const downside=s.rent==null?null:period(input,s.rent,80).profit
 let stock=cents(s.stock??0),prepaid=cents(s.prepaid??0),balance=cents(s.reserve??0),min=balance
 const months=s.rent==null?[]:input.curve.map((pct,i)=>{
   const row=period(input,s.rent!,pct,i+1)
   const rentUsed=Math.min(prepaid,cents(row.rent)),stockUsed=Math.min(stock,cents(row.variable))
   prepaid-=rentUsed;stock-=stockUsed
   const net=cents(row.profit)+rentUsed+stockUsed
   balance+=net;min=Math.min(min,balance)
   return {month:i+1,pct,...row,net:fullCash==null?null:net/100,balance:fullCash==null?null:balance/100,
     prepaidRemaining:s.prepaid==null?null:prepaid/100,stockRemaining:s.stock==null?null:stock/100}
 })
 const gap=fullCash==null||s.rent==null?null:Math.max(0,-min)/100
 const needed=gap==null||fullCash==null?null:(cents(fullCash)+cents(gap))/100
 const payback=investment!=null&&stable&&stable.profit>0?ratio(cents(investment),cents(stable.profit)):null
 return {input,months,stable,downside,payback,gap,needed}
}

export function projectionFor(own:ShopBudget|undefined,rent:number,ops:Operations){
 if(!own?.projection||own.availability==='unavailable')return null
 const year=projectYear({...own,...own.projection,rent},ops)
 return {monthly:year.stable!.profit,revenue:year.stable!.revenue,needed:year.needed,gap:year.gap,
   investment:funding(own).investment}
}
export type Estimate=ReturnType<typeof projectionFor>
export function combine(rows:Estimate[]):Earnings|null{
 if(!rows.length||rows.some(x=>x==null))return null
 const sum=(k:keyof NonNullable<Estimate>)=>rows.some(x=>x![k]==null)?null:rows.reduce((total,x)=>total+cents(x![k]!),0)/100
 const monthly=sum('monthly')!,investment=sum('investment')
 return {monthly,revenue:sum('revenue')!,gap:sum('gap'),needed:sum('needed'),
   payback:monthly>0&&investment!=null?ratio(cents(investment),cents(monthly)):null}
}
export function earningOrder(a:Earnings,b:Earnings){
 return b.monthly-a.monthly||(a.gap??Infinity)-(b.gap??Infinity)||(a.payback??Infinity)-(b.payback??Infinity)||0
}
export const withinCash=(e:Earnings,cap?:number|null)=>cap==null||e.needed!=null&&e.needed<=cap
export function profitReason(count:number,eligible:number,reviewed:number,within:number,passing:number){
 return passing?'':!count?'开店数量为 0，仅评估已有门店。':!eligible?'没有满足条件且能新增覆盖的组合。':
  !reviewed?'请先确认候选铺位的经营参数，并检查出租状态。':!within?'建议备款超出上限或开店费用未填全。':
  '分流后没有月结余为正的可行组合，建议暂缓开店。'
}
