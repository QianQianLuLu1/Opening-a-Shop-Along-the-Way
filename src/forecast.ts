import {cents,funding,ratio,type Operations} from './businessMath'
import {dateOf,editSite,idOf,isEmpty,numeric,today,validateOps,type Project,type Shop} from './project'

export type Actual={id:string,month:string,days:number,orders:number,revenue:number,cost:number,profit:number}
import type {Projection,Stress} from './types'
export type Launch=Operations&Projection&{id:string,start:string,lockedOn?:string,rent:number,investment:number}
export function readStress(value:unknown):Stress|undefined{
 if(value==null)return
 if(typeof value!=='object')throw Error('经营压力参数格式错误')
 const x=value as Stress
 return {rentRise:numeric(x.rentRise,'涨租比例',300),from:numeric(x.from,'涨租生效月',12,1,0),
   labor:numeric(x.labor,'新增月人工'),unitRise:numeric(x.unitRise,'成本涨幅',300),tax:numeric(x.tax,'税费比例',100)}
}
import {forecastInput,period} from './earnings'
export {flatYear,forecastInput,projectYear} from './earnings'
export function readCurve(raw:unknown){
 if(!Array.isArray(raw)||raw.length!==12)throw Error('请填写 12 个月的订单达成率')
 return Array.from(raw,x=>numeric(x,'月订单达成率',300,0,2))
}
function month(v:unknown){
 if(typeof v!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(v))throw Error('月份请按 YYYY-MM 填写')
 return v
}
export function readActual(x:Record<string,unknown>):Actual{
 const id=idOf(x.id),orders=numeric(x.orders,'总订单',31000000,0,0)
 const days=numeric(x.days,'实际营业天数',31,0,0)
 const revenue=numeric(x.revenue,'营业额',1e12),cost=numeric(x.cost,'总成本',1e12)
 if(!days&&(orders||revenue))throw Error('营业天数为 0 时，请检查订单与收入')
 const profit=isEmpty(x.profit)?(cents(revenue)-cents(cost))/100:numeric(x.profit,'实际利润',1e12,-1e12)
 return {id,month:month(x.month),orders,days,revenue,cost,profit}
}
export function readLaunch(x:Launch):Launch{
 return {...validateOps({...x}),id:idOf(x.id),start:month(x.start),rent:numeric(x.rent,'基准租金'),
   ...(x.lockedOn===undefined?{}:{lockedOn:dateOf(x.lockedOn)}),
   stress:readStress(x.stress),loss:numeric(x.loss,'订单分流',100),curve:readCurve(x.curve),investment:numeric(x.investment,'基准投入',5e9)}
}
export function freezeLaunch(p:Project,id:string,start:string):Project{
 const site=p.shops.find(s=>s.id===id)
 if(!site||site.rent==null)throw Error('请先补齐月租')
 const investment=funding(site).investment
 if(investment==null)throw Error('请先补齐一次性投入')
 if(p.launches.some(x=>x.id===id))throw Error('该铺位已有开业预测，不能覆盖')
 const launch=readLaunch({...forecastInput(site,p.ops),id,start,lockedOn:today(),rent:site.rent,investment})
 return {...p,launches:[...p.launches,launch]}
}
function serial(m:string){return Number(m.slice(0,4))*12+Number(m.slice(5))}
export function reviewFor(p:Project,id:string){
 const launch=p.launches.find(x=>x.id===id)
 const rows=p.actuals.filter(x=>x.id===id).sort((a,b)=>a.month.localeCompare(b.month)).map(actual=>{
   const index=launch?serial(actual.month)-serial(launch.start):-1
   const forecast=launch&&index>=0?period(launch,launch.rent,launch.curve[index]??100,index+1):null
   return {actual,forecast,index,diff:forecast?(cents(actual.profit)-cents(forecast.profit))/100:null}
 })
 const since=rows.filter(x=>x.forecast)
 const total=since.reduce((acc,r)=>acc+cents(r.actual.profit),0)/100
 const missed=(since.at(-1)?.index??-1)+1-since.length
 const progress=launch&&launch.investment>0&&since.length?ratio(cents(total),cents(launch.investment),100):null
 return {launch,rows,total,missed,progress}
}
export function adoptMonth(p:Project,a:Actual){
 const site=p.shops.find(x=>x.id===a.id)
 if(!site||!a.days||!a.orders)throw Error('需有营业天数及订单才能推算日单量和客单价')
 return editSite(p,{...site,orders:Math.round(a.orders/a.days),price:ratio(cents(a.revenue),a.orders*100),days:a.days})
}
