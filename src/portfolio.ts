import {cents,funding,meetsDeadline} from './businessMath'
import {combine,projectYear} from './earnings'
import {amount,quoteWarning,today,unavailable,yuan,type Project,type Shop} from './project'
import {scoreSites} from './scoreSites'
import {studyMembers} from './selectionAreas'
import {normal,physicalKey} from './listingIdentity'

export type Trial={budget:number,count:number,cash?:number,months?:number,strictPayback?:boolean}
export function portfolioPool(p:Project,projects:Project[],t:Trial){
 const members=studyMembers(p,projects)
 return members.flatMap(m=>{
   // Store filters must not constrain an independent, shared trial. Apply the
   // time target to total investment / total stable profit in manualPlan.
   const candidate={...m,budget:t.budget,count:t.count,goals:{...m.goals,months:t.months,cash:t.cash,strictPayback:false}}
   return scoreSites(candidate).map(({shop:s,blocked,pending,warnings})=>{
     const year=projectYear(s,m.ops)
     const {investment}=funding(s)
     const problems=[...blocked,...pending]
     const advice=[...warnings]
     if(year.needed==null)problems.push('补齐开店投入、押金和周转资金')
     if(!s.lease)advice.push('核实租期')
     const newer=m.listings?.find(l=>normal(l.name)===normal(s.name)&&
       (!s.address||!l.address||normal(s.address)===normal(l.address))&&l.date<=today()&&l.date>=(s.date??'')&&
       (unavailable(l)||l.date!==(s.date??'')&&(l.rent!==s.rent||l.availability!=='available')))
     if(newer)problems.push(quoteWarning(newer,m.reviewDays)||'另有更新的招租信息，请复核候选报价')
     const estimate=year.stable?{monthly:year.stable.profit,revenue:year.stable.revenue,needed:year.needed,gap:year.gap,investment}:null
     const path=s.walkPath&&s.walkDate&&s.walkDate<=today()&&s.walkSeconds!=null?normal(s.walkPath):''
     return {key:m.id+':'+s.id,id:s.id,area:m.area,name:s.name,rent:s.rent??null,
       physical:physicalKey(m.area,s),path,estimate,problems,advice,source:s.source,date:s.date}
   })
 })
}
export type TrialSite=ReturnType<typeof portfolioPool>[number]

function routes(sites:TrialSite[]){
 if(sites.length<2)return '单店无需比较分流'
 const paths=sites.map(x=>x.path).filter(Boolean)
 const shared=paths.some((path,i)=>paths.indexOf(path)<i)
 if(!shared)return '缺少共同路线，客流重叠未评估'
 return '有共同实走路线，存在分流风险。重叠比例未评估，请调整各店分流假设后复算'
}

export function manualPlan(pool:TrialSite[],keys:string[],t:Trial){
 if(!keys.length||keys.length>t.count||new Set(keys).size!==keys.length)throw Error('请选择 1 至 '+t.count+' 家不同的候选铺位')
 const sites=keys.map(k=>{
   const s=pool.find(x=>x.key===k)
   if(!s)throw Error('候选铺位已变更，请重新选择')
   return s
 })
 const combined=combine(sites.map(x=>x.estimate))
 const problems=sites.flatMap(x=>x.problems.map(reason=>x.name+' · '+reason))
 const advice=sites.flatMap(x=>x.advice.map(reason=>x.name+' · '+reason))
 const rent=sites.every(x=>x.rent!=null)?sites.reduce((v,x)=>v+cents(x.rent!),0)/100:null
 const investment=sites.every(x=>x.estimate?.investment!=null)?sites.reduce((v,x)=>v+cents(x.estimate!.investment!),0)/100:null
 const needed=combined?.needed??null,monthly=combined?.monthly??null,payback=combined?.payback??null
 const shortfall=needed!=null&&t.cash!=null?Math.max(0,cents(needed)-cents(t.cash))/100:null
 if(new Set(sites.map(x=>x.physical)).size!==sites.length)problems.push('疑似同一铺位，请核对地址及门牌')
 if(rent!=null&&cents(rent)>cents(t.budget))problems.push('总月租超出预算 '+yuan((cents(rent)-cents(t.budget))/100))
 if(shortfall)problems.push('开店资金缺口 '+yuan(shortfall))
 const onTime=t.months?meetsDeadline(investment,monthly,t.months):null
 if(t.months&&onTime!==true)(t.strictPayback?problems:advice).push(onTime==null?'组合回本期待核实':'组合回本期超过 '+t.months+' 个月')
 return {sites,problems,advice,overlap:routes(sites),rent,investment,needed,monthly,payback,shortfall,onTime,gap:combined?.gap??null}
}
export type TrialPlan=ReturnType<typeof manualPlan>

type Pick={keys:string[],monthly:number,gap:number,needed:number,rent:number}

// At most C(60,1)+...+C(60,4) subsets. Only allocate output for a new
// top-five entry. A missed payback target can improve with another shop,
// so prune on budget and duplicates only, never on an intermediate return.
export function rankPlans(pool:TrialSite[],t:Trial){
 const candidates=pool.filter(x=>!x.problems.length&&x.estimate?.needed!=null&&x.rent!=null).map(x=>({
   key:x.key,physical:x.physical,rent:cents(x.rent!),monthly:cents(x.estimate!.monthly),
   needed:cents(x.estimate!.needed!),gap:cents(x.estimate!.gap!),investment:cents(x.estimate!.investment!)
 }))
 const budget=cents(t.budget),cash=t.cash==null?Infinity:cents(t.cash)
 const top:Pick[]=[],keys:string[]=[],used:string[]=[]
 const months=t.strictPayback?t.months:undefined
 let total=0
 function explore(start:number,rent:number,monthly:number,needed:number,gap:number,investment:number){
   for(let i=start;i<candidates.length;i++){
     const s=candidates[i],r=rent+s.rent,n=needed+s.needed
     if(r>budget||n>cash||used.includes(s.physical))continue
     const m=monthly+s.monthly,g=gap+s.gap,c=investment+s.investment
     keys.push(s.key)
     used.push(s.physical)
     if(!months||BigInt(c)<=BigInt(m)*BigInt(months)){
       total++
       let at=0
       for(;at<top.length;at++){
         const x=top[at]
         if((m-x.monthly||x.gap-g||x.needed-n||x.rent-r)>0)break
       }
       if(at<5){
         top.splice(at,0,{keys:keys.slice(),monthly:m,gap:g,needed:n,rent:r})
         if(top.length>5)top.pop()
       }
     }
     if(keys.length<t.count)explore(i+1,r,m,n,g,c)
     used.pop()
     keys.pop()
   }
 }
 if(t.count>0&&t.count<=4)explore(0,0,0,0,0,0)
 return {total,top:top.map(x=>manualPlan(pool,x.keys,t))}
}

export function trialReport(p:Project,t:Trial,plan:TrialPlan){
 const safe=(s:string)=>s.replace(/[|<>\r\n\\\[\]*\x60]/g,' ')
 const lines=['# '+safe(p.city)+' · 多店组合试算',
   today()+' · '+(p.demo?'模拟资料，仅供练习':'本机候选资料，签约前需核实')+' · '+(plan.problems.length?'未通过试算条件':'符合本次试算条件'),
   '最多 '+t.count+' 家，月租合计上限 '+yuan(t.budget)+'，可用资金 '+(t.cash==null?'未设':yuan(t.cash))+
    (t.months?'，回本目标 '+t.months+' 个月'+(t.strictPayback?'（严格筛选）':'（风险提示）'):'')+'。',
   '|商圈|编号及铺位|月租|建议备款|稳定月结余|报价日期|',
   '|---|---|---:|---:|---:|---|',
   ...plan.sites.map(s=>'|'+[safe(s.area),s.id+' '+safe(s.name),yuan(s.rent),yuan(s.estimate?.needed),
       yuan(s.estimate?.monthly),s.date??'待核实'].join('|')+'|'),
   '总月租 '+yuan(plan.rent)+'，建议备款 '+yuan(plan.needed)+'，开店资金缺口 '+(t.cash==null?'未设上限':yuan(plan.shortfall))+'。',
   '一次性投入 '+yuan(plan.investment)+'，稳定月结余 '+yuan(plan.monthly)+'，组合回本期 '+
    (plan.payback!=null?amount(plan.payback)+' 个月':plan.monthly!=null&&plan.monthly<=0?'无法回本':'待补充')+'。',
   '备款为各店完整开店资金和首年周转缺口之和。组合回本期按合计一次性投入除以稳定月结余之和计算，可退押金不计入投入。',
   '## 核实事项',plan.overlap+'。只计入各店已填写的分流及压力假设。',
   ...plan.problems.map(x=>'- 未通过 · '+safe(x)),...plan.advice.map(x=>'- 请核对 · '+safe(x))]
 return lines.join('\n\n').replace(/\|\n\n\|/g,'|\n|')
}
