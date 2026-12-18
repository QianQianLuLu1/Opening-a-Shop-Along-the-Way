import {currentPlan,label,storeCoverageChange} from './types'
import type {Data,Plan,Route} from './types'
import {decisionReason,scenarioSummary} from './scenarios'

// Compare two committed snapshots only. A recommendation can change because
// a shop stopped serving a route, or because a better portfolio displaced it.
export function changeTrace(before:Data,after:Data){
  const old=currentPlan(before), now=currentPlan(after)
  const delta=scenarioSummary(old,now)
  const from=label(old), to=label(now)
  const title=delta.changed?from+' → '+to:now.ids.length?'仍选 '+to:'继续暂缓开店'
  const changed=after.network.candidates.find(({id})=>
    after.settings.waitSeconds?.[id]!==before.settings.waitSeconds?.[id]||
    after.settings.rents[id]!==before.settings.rents[id]||
    after.settings.exclude.includes(id)!==before.settings.exclude.includes(id))
  const coverage=storeCoverageChange(before,after)
  const reason=coverage+decisionReason(before,after,changed?.id)
  const text=delta.gained.length||delta.lost.length?
    (coverage?'新增覆盖中，':'')+'获得 '+delta.gained.length+' 条，失去 '+delta.lost.length+' 条':
    coverage?'新增覆盖路线不变':'覆盖路线不变'
  return {...delta,title,text,reason}
}

function fastest(route:Route|undefined,plan:Plan){
  if(!route)return
  return plan.ids.filter(id=>route.via[id]!=null).sort((a,b)=>route.via[a]!-route.via[b]!)[0]
}

export function changedWalks(before:Data,after:Data){
  const delta=changeTrace(before,after)
  const {network:n}=after
  const points=new Map([...n.exits,...n.offices].map(p=>[p.id,p.name]))
  const current=new Map(after.result.routes.map(r=>[r.id,r]))
  const previous=new Map(before.result.routes.map(r=>[r.id,r]))
  const rows=(change:'lost'|'gained')=>delta[change].map(id=>{
    const row=(change==='lost'?previous:current).get(id)!
    const site=fastest(row,currentPlan(change==='lost'?before:after))
    const name=points.get(row.exit)+' → '+points.get(row.office)
    const present=current.get(id)
    const canTrace=!!present&&!!site&&n.candidates.some(p=>p.id===site)
    const seconds=site&&present?.via[site]
    const status=!present?'已移出样本':site&&after.settings.exclude.includes(site)?'点位已排除':
      present.old?'已有店覆盖':present.unknown||seconds==null?'待复核':site+' 店 · '+seconds+' 秒'
    return {id,name,site,change,canTrace,status}
  })
  return [...rows('lost'),...rows('gained')]
}
