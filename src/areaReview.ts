import {areaPriority,areaSource,studyMembers,type CurrentArea} from './selectionAreas'
import {ages,amount,demographicLabels,groups,mean,today,weekend,yuan,type AreaSummary,type Project} from './project'
import {rivalAnalysis} from './sourceData'
import {planNotices,planNote} from './marketPlans'

export function areaDelta(original:AreaSummary[],current:CurrentArea[],name:string){
 const i=original.findIndex(a=>a.name===name),j=current.findIndex(a=>a.name===name)
 const a=original[i],b=current[j]
 if(!b||b.missing)return '本机缺少此项目，保留首次资料供查阅'
 if(!a)return '新增商圈'
 const changed:string[]=[]
 const count=(n?:number)=>n==null?'待核实':n+' 处'
 if(i!==j)changed.push('顺序第 '+(i+1)+' 位 → 第 '+(j+1)+' 位')
 if(a.count!==b.count)changed.push('预算内在租 '+count(a.count)+' → '+count(b.count))
 if(a.rent!==b.rent)changed.push('月租中位数 '+yuan(a.rent)+' → '+yuan(b.rent))
 if(a.leadDate!==b.leadDate||a.leadSource!==b.leadSource)changed.push('报价资料有更新')
 if(a.people!==b.people||a.period!==b.period||a.spend!==b.spend||a.workers!==b.workers||a.residents!==b.residents||
   !!a.verified!==!!b.verified)changed.push('商圈调查有更新')
 return changed.join('，')||'与首次比较一致'
}

const average=(xs:number[])=>xs.length?Math.round(100*xs.reduce((a,b)=>a+b,0)/xs.length)/100:null
const sessions=[{title:'早间',start:6,end:10},{title:'午间',start:11,end:14},{title:'晚间',start:17,end:21}]

// These are descriptive samples, not a conversion to total district traffic
// or a replacement for the common 15-minute slots used to score individual shops.
export function areaEvidence(p:Project){
 const asOf=today()
 const ids=new Set(p.shops.map(s=>s.id))
 const samples=p.flow.filter(r=>r.kind==='shop'&&ids.has(r.id)&&r.date<=asOf)
 const flow=['工作日','周末'].map((title,i)=>{
   const records=samples.filter(r=>weekend(r.date)===!!i)
   return {title,bins:sessions.map(({title,start,end})=>{
     const slice=records.filter(r=>+r.time.slice(0,2)>=start&&+r.time.slice(0,2)<end)
     return {title,value:mean(slice),count:slice.length}
   })}
 })
 const latest=[...new Map(p.audience.filter(a=>a.date<=asOf&&ids.has(a.id))
   .sort((a,b)=>a.date.localeCompare(b.date)).map(a=>[a.id,a])).values()]
 const distribution=(keys:readonly (typeof groups[number]|typeof ages[number])[])=>keys.flatMap(k=>{
   const values=latest.flatMap(a=>a[k]??[])
   return values.length?[{title:demographicLabels[k],value:average(values)!,count:values.length}]:[]
 }).sort((a,b)=>b.value-a.value)
 const priced=latest.flatMap(a=>a.spend??[])
 const surveys=p.shops.map(s=>rivalAnalysis(p,s.id))
 const measured=surveys.filter(x=>x.trading.some(r=>r.distance!=null))
 const rivals=measured.length?{shops:measured.length,
   bands:measured[0].bands.map(({label},i)=>({label,count:measured.reduce((v,x)=>v+x.bands[i].shops.length,0)}))}:null
 return {flow,count:samples.length,audience:distribution(groups),age:distribution(ages),spend:average(priced),rivals}
}

export function evidenceLines(p:Project){
 const stats=areaEvidence(p),lines:string[]=[]
 if(stats.count)for(const row of stats.flow)lines.push(row.title+'每 15 分钟门前人次 · '+row.bins.map(b=>b.title+' '+
   (b.count?amount(b.value)+'（'+b.count+' 次）':'待采样')).join('，'))
 for(const part of [stats.audience,stats.age])if(part.length)lines.push(part.map(x=>x.title+' '+amount(x.value)+'%（'+x.count+' 处）').join('，'))
 if(stats.spend!=null)lines.push('客群记录中的均次消费 '+yuan(stats.spend))
 if(stats.rivals)lines.push(stats.rivals.shops+' 处铺位的竞品样本 · '+stats.rivals.bands.map(b=>b.label+' '+b.count+' 条').join('，'))
 return lines
}

export const evidenceNote='门前客流按 06–10、11–14、17–21 时的 15 分钟记录分别取平均。客群按各铺位最新记录等权平均。竞品按铺位分别计数，可能重叠。均为样本，不推算全商圈。'

export function comparisonReport(p:Project,current:CurrentArea[],members:Project[]=[p]){
 const study=p.selection!
 const related=studyMembers(p,members)
 const safe=(s:string)=>s.replace(/[|<>\r\n\\\[\]*\x60]/g,' ')
 const lines=['# '+safe(p.city)+' · 商圈复查',p.demo?'本组为模拟资料。':'根据本机记录比较，签约前需复核。',
  '首次 '+(study.comparedOn??'日期未记录')+'，总月租预算 '+yuan(study.budget??p.budget)+'。最新 '+today()+'，预算 '+yuan(p.budget)+'。',
  safe(areaPriority(current.filter(x=>!x.missing))),'统计近 30 天内确认在租、面积合适且有报价的铺位。按预算内数量、核实状态、原有地点样本及租金排序。']
 for(const a of current){
   const initial=study.areas.find(x=>x.name===a.name)
   const describe=(x:CurrentArea)=>'预算内 '+(x.count==null?'待核实':x.count+' 处')+'，月租中位数 '+yuan(x.rent)+'。'+safe(areaSource(x))
   lines.push('## '+safe(a.name),safe(areaDelta(study.areas,current,a.name)))
   if(initial)lines.push('首次 · '+describe(initial))
   if(!a.missing)lines.push('最新 · '+describe(a))
   const m=related.find(m=>m.area===a.name)
   if(!m||a.missing)continue
   lines.push(...evidenceLines(m))
   const notices=planNotices(m,today())
   if(notices.length){
     lines.push('### 本项目的规划事项',planNote)
     for(const {row,expected,warning} of notices){
       lines.push('- '+safe(row.scope)+' · '+safe(row.planName)+'（'+row.planKind+'，'+row.planStage+'）'+
         ' · 公告 '+row.date+' · '+expected+' · 来源 '+safe(row.source)+'（'+(row.verified?'已核实':'待核实')+
         '）。'+warning+(row.sourceUrl?' 原文 '+safe(row.sourceUrl):''))
     }
   }
 }
 return [...lines,evidenceNote].join('\n\n')
}
