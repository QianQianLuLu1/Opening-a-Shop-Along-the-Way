import {amount,canNegotiate,sizeStatus,compareFlow,linkShops,quoteAlert,quoteWarning,today,unavailable,weekend,yuan,type Project,type Shop} from './project'
import {projectYear} from './earnings'
import {openingNumbers,reviewState} from './opening'
import {cents,investmentBasis,meetsDeadline,ratio} from './businessMath'
import {samplingKey,type Data} from './types'

export const scoreMethod='同一商圈内，按优于自己的铺位数扣分。每项得分为权重 ×（1 − 更优家数 ÷ 可比家数），同值同分。至少两家有可比数据才计分。'
export const weights={profit:30,capital:20,flow:20,walk:15,rivals:15}
export type Factor=keyof typeof weights
export type ScorePart={key:Factor,title:string,weight:number,points:number|null,detail:string,action:string}
type Walk={seconds:number,note:string,withWait:boolean}
const rounded=(x:number)=>Math.round(x*100)/100

// Align weekdays/weekends and 15-minute time slots. An unobserved site
// cannot erase the observations of two other, genuinely comparable sites.
function flows(p:Project,shops:Shop[]){
 const date=today(),samples=p.flow.filter(x=>x.kind==='shop'&&x.date<=date)
 const keys=new Map<string,Set<string>>()
 const ids=new Set(shops.map(x=>x.id))
 for(const x of samples){
   if(!ids.has(x.id))continue
   const k=(weekend(x.date)?'周末':'工作日')+x.time
   if(!keys.has(k))keys.set(k,new Set())
   keys.get(k)!.add(x.id)
 }
 const largest=[...keys].sort(([a,x],[b,y])=>y.size-x.size||a.localeCompare(b,'zh-CN'))[0]?.[1]
 const cohort=largest&&largest.size>=2?[...largest]:[]
 const {rows,common}=compareFlow(samples,cohort)
 return {values:new Map(rows.map(r=>[r.id,r.value])),common}
}

// A live route is valid only for the bound shop and the current area.
// Use the same path population for everyone. Never compare a manual path
// against a multi-route average, or unknown costs against observed zero.
function walks(p:Project,shops:Shop[],links:Record<string,string>,d?:Data){
 const result=new Map<string,Walk>()
 const paths=new Map<string,Shop[]>()
 for(const s of shops){
   if(s.walkSeconds==null||!s.walkPath||!s.walkDate||s.walkDate>today())continue
   const path=s.walkPath.replace(/\s+/g,'')
   if(!paths.has(path))paths.set(path,[])
   paths.get(path)!.push(s)
 }
 const cohort=[...paths.values()].sort((a,b)=>b.length-a.length)[0]??[]
 if(cohort.length>=2){
   const withWait=cohort.every(s=>s.waiting!=null)
   for(const s of cohort)result.set(s.id,{seconds:s.walkSeconds!+(withWait?s.waiting!:0),withWait,
     note:s.walkPath+' · '+s.walkSource+' · '+s.walkDate})
   return result
 }
 if(!d)return result
 const mapped=shops.filter(s=>links[s.id])
 if(mapped.length<2||new Set(mapped.map(s=>links[s.id])).size!==mapped.length)return result
 const routes=d.result.routes.filter(r=>mapped.every(s=>r.walkVia[links[s.id]]!=null))
 if(!routes.length)return result
 const wait=(s:Shop)=>s.waiting??d.settings.waitSeconds?.[links[s.id]]
 const withWait=mapped.every(s=>wait(s)!=null)
 for(const s of mapped){
   const id=links[s.id]
   const seconds=rounded(routes.reduce((sum,r)=>sum+r.walkVia[id]!,0)/routes.length+(withWait?wait(s)!:0))
   result.set(s.id,{seconds,withWait,note:(p.demo?'合成路线':'本次高德核对')+' · '+routes.length+' 条共同路线'})
 }
 return result
}

function evaluate(p:Project,shop:Shop){
 const plan=projectYear(shop,p.ops),opening=openingNumbers(p,shop)
 const monthly=plan.stable?.profit??null
 const blocked:string[]=[],pending:string[]=[],warnings:string[]=[]
 const review=reviewState(p,shop)
 if(!p.count)blocked.push('开店数量为 0')
 if(unavailable(shop))blocked.push(quoteWarning(shop,p.reviewDays)||'铺位不可租')
 else{
   if(shop.availability!=='available')pending.push('确认铺位仍在出租')
   const warning=quoteWarning(shop,p.reviewDays)
   if(!p.demo&&warning)pending.push(warning)
   if(!shop.source)pending.push('补充报价来源')
 }
 if(shop.rent==null)pending.push('补充月租')
 else if(cents(shop.rent)>cents(p.budget))blocked.push('月租超预算 '+yuan(shop.rent-p.budget))
 const size=sizeStatus(shop.area,p.selection)
 if(size==='unknown')pending.push('核实铺位面积')
 if(size==='outside')blocked.push('面积不在所选范围')
 if(review.failed.length)blocked.push('开店必需条件不符合')
 if(review.pending.length)warnings.push(review.pending.length+' 项开店条件待核实')
 const {investment,estimated,conflict,minimum}=investmentBasis(shop,p.selection?.investment)
 if(conflict)blocked.push('已填费用超过预估投入，请补齐明细')
 if(estimated)warnings.push('回本期采用预估投入 '+yuan(investment)+'，请核实费用明细')
 if(p.goals.cash!=null){
   const excess=cents(plan.needed??minimum)-cents(p.goals.cash)
   if(excess>0)blocked.push((plan.needed==null?'已知资金需求至少':'建议备款')+'超出资金上限 '+yuan(excess/100))
 }
 if(monthly!=null&&monthly<=0)blocked.push('稳定月结余不足，无法回本')
 const payback=monthly!=null&&monthly>0&&investment!=null?ratio(cents(investment),cents(monthly)):null
 const onTime=p.goals.months==null?null:meetsDeadline(investment,monthly,p.goals.months)
 if(onTime===false&&monthly!=null&&monthly>0){
   const reason='回本慢于 '+p.goals.months+' 个月的目标'+(payback===p.goals.months?'（显示值已取整）':'')
   if(p.goals.strictPayback)blocked.push(reason)
   else warnings.push(reason)
 }
 if(p.goals.strictPayback&&p.goals.months&&onTime==null&&!blocked.length)pending.push('回本期未能核实，请补齐投入与月租')
 const shortLease=shop.lease!=null&&meetsDeadline(investment,monthly,shop.lease)===false&&monthly!=null&&monthly>0
 if(shortLease)warnings.push('租期短于回本期')
 if(shop.rivals!=null&&p.goals.maxRivals!=null&&shop.rivals>p.goals.maxRivals)warnings.push('同业数量超出目标')
 const alert=quoteAlert(p,shop)
 if(alert)warnings.unshift(alert)
 return {shop,alert,negotiable:canNegotiate(p,shop,alert),onTime,monthly,payback,shortLease,downside:plan.downside,estimated,needed:plan.needed,opening,blocked,pending,warnings}
}

export function scoreSites(p:Project,d?:Data,bindings?:Record<string,string>){
 const rows=p.shops.map(s=>evaluate(p,s))
 const n=d?.network
 const matched=d&&n&&!(p.demo&&p.selection)&&p.demo===(n.source==='demo')&&n.city===p.city&&n.area===p.area&&samplingKey(p)===samplingKey(n)
 const links=matched?(bindings??linkShops(p,d)):{}
 for(const row of rows){
   const id=links[row.shop.id]
   if(id&&d?.settings.exclude?.includes(id)&&!p.routeBase?.excluded.includes(id)&&!row.blocked.length)
     row.blocked.push('当前地图方案已手动排除')
 }
 const pool=rows.filter(x=>!x.blocked.length&&!x.pending.length)
 const sites=pool.map(x=>x.shop)
 const {values,common}=flows(p,sites),walking=walks(p,sites,links,d)
 const enriched=rows.map(row=>{
   const {shop}=row,flow=values.get(shop.id)??null,walk=walking.get(shop.id)
   if(flow!=null&&p.goals.minFlow!=null&&flow<p.goals.minFlow)row.warnings.push('可比时段客流低于目标')
   if(walk&&walk.seconds>p.limit)row.warnings.push('绕行用时超出上限')
   if(walk&&!walk.withWait&&shop.waiting==null)row.warnings.push('补充等待秒数，确认无需等待时填 0')
   return {...row,flow,walk,eligible:pool.includes(row)}
 })
 type Row=typeof enriched[number]
 function rank(self:Row,read:(r:Row)=>number|null|undefined,higher=false){
   const value=read(self)
   if(value==null||!self.eligible)return null
   const others=enriched.filter(r=>r.eligible).map(read).filter((x):x is number=>x!=null)
   if(others.length<2)return null
   return (others.length-others.filter(x=>higher?x>value:x<value).length)/others.length
 }
 const scored=enriched.map(row=>{
   const {shop:s,flow,walk,needed,monthly,payback}=row
   function part(key:Factor,title:string,detail:string,action:string,...scores:(number|null)[]):ScorePart{
     const weight=weights[key]
     const points=scores.some(x=>x==null)?null:rounded(weight*scores.reduce<number>((a,b)=>a+b!,0)/scores.length)
     return {key,title,weight,points,detail,action}
   }
   const parts=[
     part('profit','盈利与回本','稳定月结余 '+yuan(monthly)+' · '+(payback!=null?amount(payback)+' 个月回本':monthly!=null&&monthly<=0?'无法回本':'回本期待补充'),
       '核对订单及开店投入',rank(row,x=>x.payback==null?null:x.monthly,true),rank(row,x=>x.payback)),
     part('capital','资金与月租','建议备款 '+yuan(needed)+' · 月租 '+yuan(s.rent),'补齐押金、备货与周转资金',
       rank(row,x=>x.needed),rank(row,x=>x.needed==null?null:x.shop.rent)),
     part('flow','门前客流',flow==null?'缺少共同采样时段':amount(flow)+' 人次 / 15 分钟 · '+common.length+' 个共同时间段',
       '在工作日或周末同时段采样',rank(row,x=>x.flow,true)),
     part('walk','步行便利度',walk?amount(walk.seconds)+(walk.withWait?' 秒（含等待）':' 秒（同组未计等待）')+' · '+walk.note:'缺少共同路线',
       '核对同一起终点的步行时间',rank(row,x=>x.walk?.seconds)),
     part('rivals','周边竞争',s.rivals==null?'500 米同业数待核实':'500 米内 '+s.rivals+' 家同业',
       '核实 500 米同业数',rank(row,x=>x.shop.rivals))
   ]
   const max=parts.reduce((a,b)=>a+(b.points==null?0:b.weight),0)
   const points=rounded(parts.reduce((a,b)=>a+(b.points??0),0))
   return {...row,parts,points,max,rank:null as number|null}
 })
 const complete=scored.filter(x=>x.max===100)
 if(complete.length>=2)for(const x of complete)x.rank=1+complete.filter(y=>y.points>x.points).length
 return scored.sort((a,b)=>(a.rank??99)-(b.rank??99)||Number(!!a.blocked.length)-Number(!!b.blocked.length)||b.max-a.max||a.shop.id.localeCompare(b.shop.id))
}
export type SiteScore=ReturnType<typeof scoreSites>[number]

// Explain a ranked site against the leader, or the leader against the runner-up.
// Compare the same rounded contributions the owner sees in the table.
export function explainScore(scores:SiteScore[],row:SiteScore){
 if(row.rank==null)return ''
 const peer=scores.find(x=>x.rank!=null&&x.shop.id!==row.shop.id)
 if(!peer)return ''
 const diffs=row.parts.map((x,i)=>({title:x.title,diff:rounded(x.points!-peer.parts[i].points!)}))
   .sort((a,b)=>b.diff-a.diff)
 const high=diffs[0],low=diffs[diffs.length-1],details:string[]=[]
 if(high.diff>0)details.push(high.title+'高 '+amount(high.diff)+' 分')
 if(low.diff<0)details.push(low.title+'低 '+amount(-low.diff)+' 分')
 const name=peer.shop.name+(row.shop.name===peer.shop.name?'（'+peer.shop.id+'）':'')
 if(!details.length)return '与'+name+'的五项得分相同，建议同一时段实地核对。'
 return '与'+name+'相比，'+details.join('，')+'。'
}

export function scoreLabel(r:SiteScore){
 if(r.blocked.length)return '已排除'
 if(r.pending.length)return '待核实'
 if(r.rank!=null)return '第 '+r.rank+' 名'
 return r.max===100?'待比较':r.max?'部分评分':'待补充'
}
export function scoreText(r:SiteScore){
 return r.max?amount(r.points)+' / '+r.max:'未计分'
}
export function paybackText(r:SiteScore){
 return r.payback!=null?amount(r.payback)+' 个月':r.monthly!=null&&r.monthly<=0?'无法回本':'待补充'
}
export function verification(r:SiteScore){
 const actions=[...r.blocked,...r.pending,...r.warnings]
 if(r.eligible){
   if(r.payback==null)actions.push('核对预计订单和一次性投入')
   if(r.needed==null)actions.push('补齐押金、进货、推广、预付与储备')
   if(r.flow==null)actions.push('在工作日或周末的相同时段采样')
   if(!r.walk)actions.push('选择相同起终点实走或核对共同路线')
   if(r.shop.rivals==null)actions.push('核实 500 米同业数')
   if(!r.rank)actions.push('需另一处符合条件、资料齐全的铺位才能排名')
 }
 if(r.opening.reduce&&r.negotiable)actions.push('争取月租至少下调 '+yuan(r.opening.reduce))
 if(!actions.length)actions.push('复核租赁条款和分时段客流')
 return actions
}
