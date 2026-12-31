import {amount,flowKey,isEmpty,mean,readFlow,today,weekend,type Flow,type Project} from './project'
import type {RefreshRow} from './refresh'
import {sameCity} from './cityIdentity'
import {normal} from './listingIdentity'

type Slot={sample:Flow,line:number,conflict?:string}
const minutes=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3))
const reading=(x:Flow)=>amount(x.people)+' 人次 · '+x.source
const areaName=(name:string)=>normal(name).replace(/商圈$/,'')
export const sameSourceArea=(a:string,b:string)=>areaName(a)===areaName(b)

// Keep the original line numbers. A collision in a new batch disqualifies
// both observations, even when the later row would otherwise be skipped.
export function flowChanges(p:Project,rows:Record<string,unknown>[],requireCity=false):RefreshRow<Flow>[]{
 const end=today(),shops=new Map(p.shops.map(s=>[s.id,s.name]))
 const slots=new Map<string,Slot>()
 for(const sample of p.flow)slots.set(flowKey(sample),{sample,line:0})
 const preview=rows.map((raw,index):RefreshRow<Flow>=>{
   const line=index+1
   if(requireCity&&isEmpty(raw.city))return {line,label:'第 '+line+' 条客流',kind:'invalid',detail:'未返回城市，无法核对所属项目'}
   if(raw.city!=null&&String(raw.city).trim()&&!sameCity(String(raw.city),p.city))
     return {line,label:'第 '+line+' 条客流',kind:'invalid',detail:'城市与当前项目不符'}
   if(!isEmpty(raw.district)&&!sameSourceArea(String(raw.district),p.area))
     return {line,label:'第 '+line+' 条客流',kind:'invalid',detail:'商圈与当前项目不符'}
   let sample:Flow
   try{sample=readFlow(raw)}catch(e){
     return {line,label:'第 '+line+' 条客流',kind:'invalid',detail:(e as Error).message}
   }
   const {kind,id,date,time}=sample
   const label=kind==='origin'?'路线起点 '+id:'铺位 '+id+(shops.has(id)?' · '+shops.get(id):'')
   const unbound=kind==='origin'&&!Object.hasOwn(p.route?.weights??{},id)&&!Object.hasOwn(p.routeBase?.weights??{},id)
   const detail=date+' '+time+' · '+reading(sample)+(unbound?' · 请核实起点编号':'')
   if(date>end)return {line,label,kind:'invalid',detail:detail+' · 采样日期晚于今天'}
   if(kind==='shop'&&!shops.has(id))return {line,label,kind:'invalid',detail:detail+' · 未找到对应铺位'}
   const key=flowKey(sample),prior=slots.get(key)
   if(!prior)slots.set(key,{sample,line})
   else{
     const same=prior.sample.people===sample.people&&prior.sample.source===sample.source
     if(!prior.line)return same?{line,label,kind:'duplicate',detail:detail+' · 已记录'}:
       {line,label,kind:'conflict',detail:detail+' · 已保留原记录 '+reading(prior.sample)}
     if(!same)prior.conflict='同批第 '+prior.line+'、'+line+' 条的人次或来源不一致'
   }
   return {line,label,detail,kind:'add',value:sample}
 })

 // Sorted starts for each site and day need only be checked against their
 // neighbours. Every observation spans exactly 15 minutes.
 let last:Slot|undefined
 for(const key of [...slots.keys()].sort()){
   const current=slots.get(key)!,x=current.sample,prev=last?.sample
   if(last&&prev&&x.kind===prev.kind&&x.id===prev.id&&x.date===prev.date&&minutes(x.time)-minutes(prev.time)<15){
     current.conflict??='与 '+prev.time+' 开始的采样重叠'
     last.conflict??='与 '+x.time+' 开始的采样重叠'
   }
   last=current
 }
 return preview.map((item):RefreshRow<Flow>=>{
   const {value,...row}=item
   if(!value)return item
   const slot=slots.get(flowKey(value))!
   if(slot.conflict)return {...row,kind:'conflict',detail:row.detail+' · '+slot.conflict}
   if(slot.line!==row.line)return {...row,kind:'duplicate',detail:row.detail+' · 与第 '+slot.line+' 条重复'}
   // Capacity depends on the rows actually selected, not their order in the file.
   if(p.flow.length>=5000)return {...row,kind:'invalid',detail:row.detail+' · 每个项目最多 5000 条客流记录'}
   return item
 })
}

export const samplingPeriods=[
 {label:'早间',start:'06:00',end:'10:00',suggested:'08:00'},
 {label:'午间',start:'11:00',end:'14:00',suggested:'12:00'},
 {label:'晚间',start:'17:00',end:'21:00',suggested:'18:00'}
]

// Compare two complete sets of weekdays and weekends. A time observed more
// often in one fortnight must not receive more weight in that fortnight.
export function flowTrend(p:Project,id:string,end=today()){
 const ago=(n:number)=>new Date(Date.parse(end)-n*86400000).toISOString().slice(0,10)
 const start=ago(27),recent=ago(13)
 const records=p.flow.filter(x=>x.kind==='shop'&&x.id===id&&x.date>=start&&x.date<=end)
 const groups=['工作日','周末'].map((label,i)=>{
   const rows=records.filter(x=>weekend(x.date)===(i===1))
   const cells=samplingPeriods.map(slot=>{
     const byTime=new Map<string,{before:Flow[],after:Flow[]}>()
     for(const row of rows){
       if(row.time<slot.start||row.time>=slot.end)continue
       if(!byTime.has(row.time))byTime.set(row.time,{before:[],after:[]})
       byTime.get(row.time)![row.date<recent?'before':'after'].push(row)
     }
     const days=(samples:Flow[])=>new Set(samples.map(x=>x.date)).size
     const common=[...byTime.keys()].sort().filter(time=>{
       const pair=byTime.get(time)!
       return days(pair.before)>=2&&days(pair.after)>=2
     })
     function estimate(period:'before'|'after'){
       if(!common.length)return null
       const sum=common.reduce((acc,time)=>{
         const samples=byTime.get(time)![period]
         return acc+samples.reduce((n,x)=>n+x.people,0)/samples.length
       },0)
       return Math.round(sum/common.length*100)/100
     }
     const before=estimate('before'),after=estimate('after')
     const delta=before==null||after==null?null:Math.round((after-before)*100)/100
     const sources=new Set(common.flatMap(time=>{
       const pair=byTime.get(time)!
       return [...pair.before,...pair.after].map(row=>row.source)
     }))
     return {label:slot.label,before,after,delta,common,sources:[...sources]}
   })
   return {label,cells}
 })
 return {start,previousEnd:ago(14),recent,end,groups}
}

export function flowCoverage(p:Project,id:string){
 const end=today()
 // The input is a local calendar date. UTC arithmetic keeps the window at
 // exactly 30 calendar days when a daylight-saving transition falls inside it.
 const start=new Date(Date.parse(end)-29*86400000).toISOString().slice(0,10)
 const samples=p.flow.filter(x=>x.kind==='shop'&&x.id===id&&x.date<=end)
 const latest=samples.reduce<Flow|undefined>((last,x)=>!last||x.date+x.time>last.date+last.time?x:last,undefined)
 const recent=samples.filter(x=>x.date>=start)
 const days=new Set(recent.map(x=>x.date)).size
 const groups=['工作日','周末'].map((label,index)=>{
   const records=recent.filter(x=>weekend(x.date)===(index===1))
   const cells=samplingPeriods.map(slot=>{
     const observed=records.filter(x=>x.time>=slot.start&&x.time<slot.end)
     return {...slot,count:observed.length,days:new Set(observed.map(x=>x.date)).size,average:mean(observed)}
   })
   return {label,cells}
 })
 return {days,count:recent.length,latest,groups}
}

export function flowCoverageLine(p:Project,id:string){
 const {days,count,latest,groups}=flowCoverage(p,id)
 const summary=(p.demo?'模拟 · ':'')+'近 30 天门前采样 '+days+' 天、'+count+' 次'
 const source=latest?'，最近一次 '+latest.date+' '+latest.time+' · '+latest.source:''
 if(!count)return summary+source+'。工作日、周末的早午晚均待补采。'
 const averages=groups.map(group=>group.label+' '+group.cells.map(cell=>cell.average==null?'未采集':amount(cell.average)).join(' / '))
 return summary+source+'。早 / 午 / 晚平均人次（每 15 分钟）为'+averages.join('，')+'。'
}
