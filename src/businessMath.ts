import type {Finance, ShopBudget, InvestmentLimits, Settings} from './types'

export type Operations=Pick<Settings,'price'|'variable'|'orders'|'days'|'fixed'>
export const cents=(x:number)=>Math.round((x+Number.EPSILON*Math.abs(x))*100)
export const ratio=(n:number,d:number,multiple=1)=>{
 const q=BigInt(Math.abs(n))*BigInt(multiple)
 return Math.sign(n)*Number((q*200n+BigInt(d))/(2n*BigInt(d)))/100
}
export const expenses=['renovation','equipment','franchise','transfer'] as const
export function funding(own:ShopBudget){
 const cost=expenses.some(k=>own[k]==null)?null:expenses.reduce((v,k)=>v+cents(own[k]!),cents(own.promotion??0))
 const basic=cost==null||own.deposit==null?null:cost+cents(own.deposit)
 const total=basic==null||own.stock==null||own.prepaid==null||own.promotion==null||own.reserve==null?
   null:basic+cents(own.stock)+cents(own.prepaid)+cents(own.reserve)
 return {investment:cost==null?null:cost/100,capital:basic==null?null:basic/100,fullCash:total==null?null:total/100}
}
export function shopFinance(id:string,rent:number,s:Operations,own?:ShopBudget):Finance {
 const price=own?.price??s.price,variable=own?.variable??s.variable,days=own?.days??s.days
 const daily=(cents(price)-cents(variable))*days,fixed=cents(own?.fixed??s.fixed)
 const overhead=fixed+cents(rent),contribution=daily*(own?.orders??s.orders)
 // Round to nearest cent; five as the denominator excludes half-cent ties.
 const profits=[4,5,6].map(k=>Math.round(contribution/5*k)-overhead)
 const out:Finance={id,rent,threshold:null,breakEven:daily>0?Math.ceil(overhead/daily):null,
   maxRent:(contribution-fixed)/100,conservative:profits[0]/100,base:profits[1]/100,optimistic:profits[2]/100}
 if(!own)return out
 const {investment,capital,fullCash}=funding(own)
 return {...out,investment,capital,fullCash,
   payback:profits.map(p=>investment!=null&&p>0?ratio(cents(investment),p):null),
   annualRoi:profits.map(p=>investment?ratio(p,cents(investment),1200):null)}
}

export function investmentWindow(f:Finance,own?:ShopBudget,limits?:InvestmentLimits){
 const reasons:string[]=[]
 if(limits?.availableOnly&&own?.availability!=='available')reasons.push(own?.availability==='unavailable'?'不可租':'在租状态未确认')
 let ceiling=Infinity
 if(limits?.maxPayback!=null){
    if(f.investment==null)reasons.push('一次性投入未填全')
    else ceiling=cents(f.maxRent)-Math.max(1,Math.ceil(cents(f.investment)/limits.maxPayback))
 }
 const capital=limits?.fullCapital?f.fullCash:f.capital
 if(limits?.maxCapital!=null&&capital==null)reasons.push(limits.fullCapital?'完整开店资金未填全':'投入或押金未填全')
 return {ceiling,reasons,cash:cents(capital??0)}
}
