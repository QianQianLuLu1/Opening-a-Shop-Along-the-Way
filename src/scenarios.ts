import type {Data,Network,Settings,Point,Plan} from './types'

export const pointSignature=(points:Point[])=>points.map(p=>p.lng.toFixed(6)+','+p.lat.toFixed(6)).join('|')
export const yuan=(value:number)=>value.toLocaleString('zh-CN',{maximumFractionDigits:2})
export function scenarioSettings(settings:Settings,site:string,wait:number,rent?:number,
  field?:{note:string,closed:boolean}):Settings{
  const observed=new Set(settings.observedSites)
  const next={...settings,waitSeconds:{...settings.waitSeconds,[site]:wait}}
  if(rent!==undefined)next.rents={...settings.rents,[site]:rent}
  if(field){
    observed.add(site)
    next.fieldNotes={...settings.fieldNotes,[site]:field.note.trim()}
    const excluded=new Set(settings.exclude)
    if(field.closed)excluded.add(site)
    else excluded.delete(site)
    next.exclude=[...excluded]
  }else if(wait!==settings.waitSeconds?.[site] || (rent!==undefined&&rent!==settings.rents[site])){
    observed.delete(site)
  }
  return {...next,observedSites:[...observed]}
}

// Point letters are only local identifiers. A shop at a new address must not
// inherit observations or a planned walk from its predecessor.
export function pruneEvidence({settings:s,network:old}:Data,network:Network):Settings{
  const all=(n:Network)=>[...n.exits,...n.offices,...n.stores,...n.candidates]
  const prior=new Map(all(old).map(p=>[p.id,p]))
  const keep=new Set(all(network).filter(p=>{
    const before=prior.get(p.id)
    return before&&pointSignature([before])===pointSignature([p])&&before.poiId===p.poiId
  }).map(p=>p.id))
  const filter=<T>(map?:Record<string,T>)=>Object.fromEntries(Object.entries(map??{}).filter(([id])=>keep.has(id)))
  return {...s,
    reviews:(s.reviews??[]).filter(r=>[r.exit,r.site,r.office].every(id=>keep.has(id))),
    waitSeconds:filter(s.waitSeconds),fieldNotes:filter(s.fieldNotes),observedSites:(s.observedSites??[]).filter(id=>keep.has(id)),
    rents:filter(s.rents),exclude:s.exclude.filter(id=>keep.has(id))}
}

export function scenarioSummary(old:Plan,next:Plan){
  const prior=new Set(old.covered),current=new Set(next.covered)
  const gained=next.covered.filter(id=>!prior.has(id))
  const lost=old.covered.filter(id=>!current.has(id))
  const cost=Math.round((next.rent-old.rent)*100)/100
  return {gained,lost,cost,changed:old.ids.join('|')!==next.ids.join('|'),
    rent:cost?'月租'+(cost<0?'减少 ':'增加 ')+yuan(Math.abs(cost))+' 元':'月租不变'}
}
