import {cityKey} from './cityIdentity'
import {normal} from './listingIdentity'
import type {Market,Project} from './project'

type Plan=Market&Required<Pick<Market,'planName'|'planKind'|'planStage'>>
export const planNote='按范围、类型和名称查看最新公告。规划进度不计入评分，也不折算成客流或订单。'

function risk(row:Plan,asOf:string){
 if(row.planStage==='已取消')return '原计划已取消，请排除这项配套带来的预期需求。'
 if(row.planStage==='已延期')return '请先核对延期后的工期，再安排开业。'
 if(row.planStage==='已落地')return '请实地核对开放范围和实际客流。'
 if(row.expectedOn&&row.expectedOn<asOf)return '预计日期已过，请查阅最新公告确认进度。'
 if(row.planStage==='建设中')return '请核实施工围挡、通行变化和交付时间。'
 return '请核实审批和开工进度，预留计划调整的余地。'
}

function planScope(scope:string,city:string){
 const prefix=cityKey(city),rest=scope.slice(prefix.length)
 const label=scope.startsWith(prefix)&&/^市?[ ·-]+/.test(rest)?rest.replace(/^市?[ ·-]+/,''):scope
 return normal(label).replace(/商圈$/,'')
}

// Use the announcement date, never the target date, to order revisions.
// Keep every source on the latest day so conflicting notices are visible.
export function planNotices(p:Pick<Project,'city'|'markets'>,asOf:string){
 const groups=new Map<string,Plan[]>()
 const rows=p.markets.filter((m):m is Plan=>!!m.planName&&!!m.planKind&&!!m.planStage&&m.date<=asOf)
 for(const row of rows.sort((a,b)=>b.date.localeCompare(a.date))){
   const key=JSON.stringify([planScope(row.scope,p.city),row.planKind,normal(row.planName)])
   const group=groups.get(key)
   if(!group)groups.set(key,[row])
   else if(group[0].date===row.date)group.push(row)
 }
 return [...groups.values()].flatMap(group=>{
   const first=group[0]
   const conflict=group.some(m=>m.planStage!==first.planStage||m.expectedOn!==first.expectedOn)
   return group.map(row=>{
     const past=row.planStage==='已取消'||row.planStage==='已落地'
     const expected=row.expectedOn?(past?'原预计落地 ':'预计落地 ')+row.expectedOn:'未注明预计落地日期'
     const warning=conflict?'同日公告的状态或日期不同，请对照原文核实。':risk(row,asOf)
     return {row,expected,warning,conflict}
   })
 })
}
