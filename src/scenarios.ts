import type {Data,Network,Settings,Point,Plan} from './types'

export const pointSignature=(points:Point[])=>points.map(p=>p.lng.toFixed(6)+','+p.lat.toFixed(6)).join('|')
export const yuan=(value:number)=>value.toLocaleString('zh-CN',{maximumFractionDigits:2})
export function scenarioSettings(settings:Settings,site:string,wait:number,rent?:number,
  field?:{note:string,closed?:boolean}):Settings{
  const observed=new Set(settings.observedSites)
  const next={...settings,waitSeconds:{...settings.waitSeconds,[site]:wait}}
  if(rent!==undefined)next.rents={...settings.rents,[site]:rent}
  if(field){
    observed.add(site)
    next.fieldNotes={...settings.fieldNotes,[site]:field.note.trim()}
    if(field.closed!==undefined){
      const excluded=new Set(settings.exclude)
      if(field.closed)excluded.add(site)
      else excluded.delete(site)
      next.exclude=[...excluded]
    }
  }else if(wait!==settings.waitSeconds?.[site] || (rent!==undefined&&rent!==settings.rents[site])){
    observed.delete(site)
  }
  return {...next,observedSites:[...observed]}
}

// Point letters are only local identifiers. A shop at a new address must not
// inherit observations or a planned walk from its predecessor.
export function pruneEvidence({settings:s,network:old}:Data,network:Network):Settings{
  const sameLocation=new Set<string>(),keep=new Set<string>()
  for(const group of ['exits','offices','stores','candidates'] as const){
    const prior=new Map(old[group].map(p=>[p.id,p]))
    for(const p of network[group]){
      const before=prior.get(p.id)
      if(!before)continue
      // Re-imported CSV rows can reuse a local ID and the same building.
      // Only a matching POI can carry shop records across an anchor move.
      const samePoint=pointSignature([before])===pointSignature([p])
      const sameShop=p.poiId?p.poiId===before.poiId:!before.poiId&&samePoint&&p.name===before.name
      if(!sameShop)continue
      if(samePoint)sameLocation.add(p.id)
      if(group==='stores'||group==='candidates')keep.add(p.id)
    }
  }
  const filter=<T>(map?:Record<string,T>)=>Object.fromEntries(Object.entries(map??{}).filter(([id])=>keep.has(id)))
  return {...s,
    reviews:(s.reviews??[]).filter(r=>[r.exit,r.site,r.office].every(id=>sameLocation.has(id))),
    waitSeconds:filter(s.waitSeconds),fieldNotes:filter(s.fieldNotes),observedSites:(s.observedSites??[]).filter(id=>keep.has(id)),
    ...(s.business?{business:filter(s.business)}:{}),rents:filter(s.rents),exclude:s.exclude.filter(id=>keep.has(id))}
}

export function scenarioSummary(old:Plan,next:Plan){
  const prior=new Set(old.covered),current=new Set(next.covered)
  const gained=next.covered.filter(id=>!prior.has(id))
  const lost=old.covered.filter(id=>!current.has(id))
  const cost=Math.round((next.rent-old.rent)*100)/100
  return {gained,lost,cost,changed:old.ids.join('|')!==next.ids.join('|'),
    rent:cost?'月租'+(cost<0?'减少 ':'增加 ')+yuan(Math.abs(cost))+' 元':'月租不变'}
}

// The previous portfolio may have left the shortlist. Score its stores
// against the *current* rows, including current waits, reviews and weights.
function scorePortfolio(data:Data,ids:string[]){
  let gain=0, weight=0, elapsed=0, value=0
  const roundEven=(v:number)=>v-Math.floor(v)===.5?Math.floor(v)+Math.floor(v)%2:Math.round(v)
  for(const row of data.result.routes){
    if(row.old||row.unknown)continue
    let shortest=Infinity, factor=0
    for(const id of ids){
      const time=row.via[id]
      if(time==null||time>data.settings.limit)continue
      shortest=Math.min(shortest,time)
      factor=Math.max(factor,data.result.context.sites[id].factor)
    }
    if(!Number.isFinite(shortest))continue
    gain++
    weight+=row.weight
    elapsed+=shortest*row.weight
    value+=roundEven(factor*row.weight*1e8)
  }
  return {gain,weight:roundEven(weight*1e8)/1e8,value:value/1e8,avg:roundEven(elapsed/(weight||1)*1e8)/1e8}
}

/** Explain the first deciding condition, using the active objective in each snapshot. */
export function decisionReason(before:Data,after:Data,focusSite?:string):string{
  const {settings:s,result:r}=after
  if(!s.count)return '开店上限为 0 家，仅评估已有门店。'
  const prior=before.settings.strategy
  const old=before.result[prior==='coverage'?'best':prior]
  if(s.strategy==='profit'){
    const e=r.profit.earnings
    if(!e)return r.profitReason
    const alt=r.alternatives?.runnerUp
    return r.profit.ids.join(' + ')+' 分流后稳定月结余 '+yuan(e.monthly)+' 元。'+
      (alt?.earnings?alt.ids.join(' + ')+' 为 '+yuan(alt.earnings.monthly)+' 元。':'')+
      '同额时依次比较首年缺口、回本期、加权覆盖、租金与绕行。'
  }
  const winner=s.strategy==='balanced'?r.balanced:r.best
  const pick=winner.ids.join(' + ')
  const changed=pick!==old.ids.join(' + ')
  const site=focusSite??after.network.candidates.find(({id})=>
    s.rents[id]!==before.settings.rents[id]||s.waitSeconds?.[id]!==before.settings.waitSeconds?.[id])?.id
  if(!(changed&&old.ids.length)&&site&&s.exclude.includes(site))return site+' 店已排除，本轮不参与比较。'
  const rival=changed&&old.ids.length?old.ids:
    (site?r.alternatives?.bySite[site]:undefined)??r.alternatives?.runnerUp?.ids
  if(!rival?.length){
    if(!pick)return '当前预算和时间上限内，没有可确认新增覆盖的组合。'
    const price=r.finance.find(f=>f.id===site)?.rent
    if(price!=null&&price>s.budget)return site+' 店月租超出总预算 '+yuan(price-s.budget)+' 元。'
    if(site&&r.alternatives?.bySite[site])return winner.ids.includes(site)?
      '当前约束下，没有可替换 '+site+' 店的有效组合。':'当前约束下，包含 '+site+' 店的组合无法确认新增覆盖。'
    return '当前约束下，只有 '+pick+' 能确认新增覆盖。'
  }
  const other=rival.join(' + ')
  const excluded=rival.filter(id=>!r.finance.some(f=>f.id===id))
  if(excluded.length)return excluded.join('、')+' 店已排除，原组合 '+other+' 不再可选。'
  if(rival.length>s.count)return other+' 需要 '+rival.length+' 家店，超过当前 '+s.count+' 家上限。'
  const otherRent=rival.reduce((sum,id)=>sum+Math.round(r.finance.find(f=>f.id===id)!.rent*100),0)
  const overspend=otherRent-Math.round(s.budget*100)
  if(overspend>0)return other+' 月租 '+yuan(otherRent/100)+' 元，超出总预算 '+yuan(overspend/100)+' 元。'
  if(!pick)return other+' 已无可确认的正权重新增覆盖，暂缓开店。'
  const a=scorePortfolio(after,winner.ids),b=scorePortfolio(after,rival)
  const display=(v:number,other:number,digits:number)=>String(Number(v.toFixed(digits)===other.toFixed(digits)?v.toFixed(8):v.toFixed(digits)))
  if(s.strategy==='balanced'&&a.value!==b.value)
    return '综合权衡按每条路线取最高点位系数。'+pick+' 得分 '+display(a.value,b.value,3)+'，高于 '+other+' 的 '+display(b.value,a.value,3)+'。'
  if(a.weight!==b.weight){
    if(r.routes.some(row=>row.weight!==1))
      return pick+' 加权新增覆盖 '+a.weight+'，高于 '+other+' 的 '+b.weight+'。'
    return '按当前条件，'+pick+' 新增 '+a.gain+' 条，'+other+' 新增 '+b.gain+' 条。'
  }
  const tie=a.gain===b.gain?'都新增 '+a.gain+' 条':'加权新增覆盖相同'
  const saving=otherRent-Math.round(winner.rent*100)
  if(saving>0)return pick+' 与 '+other+' '+tie+'，'+pick+' 每月少付 '+yuan(saving/100)+' 元。'
  const same=pick+' 与 '+other+' '+tie+'，月租同为 '+yuan(winner.rent)+' 元。'
  if(a.avg!==b.avg)return same+pick+' 平均额外耗时 '+display(a.avg,b.avg,1)+' 秒，短于 '+other+' 的 '+display(b.avg,a.avg,1)+' 秒。'
  return same+'平均额外耗时也相同，按'+(winner.ids.length!==rival.length?'门店更少':'点位编号顺序')+'选 '+pick+'。'
}
