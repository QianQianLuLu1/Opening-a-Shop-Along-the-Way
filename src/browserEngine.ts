/** Browser-only counterpart of server/engine.py. No network requests or storage. */
import {combine,earningOrder,profitReason,projectionFor,withinCash} from './earnings.ts'
import {shopFinance,investmentWindow} from './businessMath.ts'
import type { Network, Plan, Point, Result, Route, Settings, Context, Inspection } from './types'

// Python round(x) and NumPy's decimal rounding use ties-to-even.
function even(x:number) {
  const lo=Math.floor(x)
  return x-lo===.5 ? lo+(lo%2===0?0:1) : Math.round(x)
}
function rounded(x:number, digits:number) {
  // Only exact binary half-steps need special handling before toFixed.
  if (Number.isInteger(x*2**(digits+1))) return even(x*10**digits)/10**digits
  return Number(x.toFixed(digits))
}
const round8=(x:number)=>even(x*1e8)/1e8
const cents=(x:number)=>Math.round((x+Number.EPSILON*Math.abs(x))*100)
const round6=(x:number)=>Math.round(x*1e6)/1e6
function coverageGap(routes:Route[],plan:Plan,singles:Plan[],s:Settings):Result['gap']{
  const origins=new Map<string,{id:string,count:number,weight:number}>()
  const served=new Set(plan.covered),missed=new Set<string>()
  let unknown=0
  for(const row of routes){
    if(row.old||served.has(row.id)||row.weight<=0)continue
    if(row.unknown||plan.ids.some(id=>row.via[id]==null)){unknown++;continue}
    missed.add(row.id)
    const entry=origins.get(row.exit)??{id:row.exit,count:0,weight:0}
    entry.count++;entry.weight+=row.weight
    origins.set(row.exit,entry)
  }
  const options=singles.flatMap(p=>{
    const covered=p.covered.filter(id=>missed.has(id))
    if(!covered.length)return []
    const hits=new Set(covered)
    const weight=routes.reduce((n,row)=>n+(hits.has(row.id)?row.weight:0),0)
    return [{id:p.ids[0],covered,weight,rent:p.rent,extraSlots:Number(plan.ids.length>=s.count),
      extraBudget:Math.max(0,cents(p.rent)+cents(plan.rent)-cents(s.budget))/100}]
  })
  return {missed:[...missed].sort(),unknown,
    origins:[...origins.values()].sort((a,b)=>b.weight-a.weight||b.count-a.count||(a.id<b.id?-1:1)),
    options:options.sort((a,b)=>b.weight-a.weight||a.rent-b.rent||(a.id<b.id?-1:1))}
}

function inspections(routes:Route[],plan:Plan,other:Plan|null,singles:Plan[],stores:Point[],
                     s:Settings,trial:(site:string,wait:number)=>Plan):Inspection[]{
  const affordable=singles.filter(t=>t.rent<=s.budget).map(t=>t.ids[0])
  if(!affordable.length||!s.count)return []
  const compared=new Set(other?.covered)
  const priority=[...new Set([...plan.ids,...other?.ids??[],...affordable])]
  type Probe={rank:number,weight:number,item:Inspection}
  const probes:Probe[]=[],pending:Probe[]=[]
  for(const row of routes){
    if(row.old||row.weight<=0)continue
    const via=row.via
    const unique=plan.ids.filter(i=>via[i]!=null&&via[i]!<=s.limit)
    let site:string,reason:string,rank:number
    if(row.unknown){
      if(!affordable.some(i=>via[i]==null||via[i]!<=s.limit))continue
      site=stores.find(p=>via[p.id]==null)!.id
      reason='旧店路径待核实，影响新增判定'
      rank=0
    }else if(unique.length===1){
      site=unique[0]
      const different=other&&!compared.has(row.id)
      reason=different?'备选未覆盖这条路线':'当前组合仅此店可覆盖'
      rank=different?0:1
    }else if(!unique.length){
      const missing=priority.find(i=>via[i]==null)
      if(!missing)continue
      site=missing
      reason='经店路径待核实，暂未计入覆盖'
      rank=plan.ids.includes(site)?1:2
    }else continue
    const walk=row.walkVia[site],wait=s.waitSeconds?.[site]??0
    const slack=walk==null?null:s.limit-via[site]!
    const trigger=walk==null?null:Math.floor(s.limit-walk)+1
    const item:Inspection={exit:row.exit,office:row.office,site,routeId:row.id,walk,wait,slack,
      testWait:trigger!=null&&trigger<=3600?trigger:null,after:null,reason}
    const list=walk==null?pending:probes
    list.push({rank,weight:row.weight,item})
  }
  const lexical=(a:string,b:string)=>a<b?-1:a>b?1:0
  const order=(a:Probe,b:Probe)=>a.rank-b.rank||(a.item.slack??0)-(b.item.slack??0)||b.weight-a.weight||
    lexical(a.item.routeId,b.item.routeId)||lexical(a.item.site,b.item.site)
  const flips:Inspection[]=[],stable:Inspection[]=[]
  for(const {item} of probes.sort(order)){
    if(item.testWait!=null){
      item.after=trial(item.site,item.testWait)
      const ids=item.after.ids
      if(ids.length!==plan.ids.length||ids.some((id,i)=>plan.ids[i]!==id)){
        item.reason+='，试算后推荐改变'
        flips.push(item)
        if(flips.length===3)return flips
        continue
      }
    }
    stable.push(item)
  }
  return [...flips,...pending.sort(order).map(p=>p.item),...stable].slice(0,3)
}

function evidence(n:Network,s:Settings,eligible:Point[]):Context {
  const groups=n.customProfile?.amenities??{coffee:['商务园区','公交站'],tea:['餐厅','休闲娱乐'],convenience:['社区服务','快递站'],
   restaurant:['休闲娱乐','公交站'],
   fastfood:['便利店','公交站'],
   bakery:['咖啡','购物中心'],
   pharmacy:['社区服务','诊所'],
   fruit:['快递站','社区服务']}[n.industry]
  const known=(p:Point,k:string)=>n.source==='demo'||n.sampled[p.id]?.includes(k)
  const hasAmenities=eligible.every(p=>groups.every(k=>known(p,k)))
  const hasRivals=eligible.every(p=>known(p,'competition'))
  const w=s.priorities,weights=[w.coverage,hasAmenities?w.amenities:0,hasRivals?w.competition:0]
  if(!weights.some(Boolean))weights[0]=1
  const notes=[],sites:Context['sites']={}
  if(!hasAmenities)notes.push('部分点位缺少配套检索结果，本轮所有点位均不计配套权重。')
  if(!hasRivals)notes.push('部分点位缺少竞品检索结果，本轮所有点位均不计竞争权重。')
  for(const p of n.candidates) {
    const dist=(q:Point)=>Math.round(111195*Math.hypot(p.lat-q.lat,(p.lng-q.lng)*Math.cos((p.lat+q.lat)*Math.PI/360)))
    const counts=Object.fromEntries(groups.map(k=>[k,known(p,k)?n.amenities.filter(a=>a.group===k&&dist(a)<=500).length:null]))
    const amenities=Object.values(counts).includes(null)?null:Object.values(counts).filter(Boolean).length/groups.length
    const ds=n.competitors.filter(x=>!x.observed).map(dist).filter(d=>d<=500)
    const relief=known(p,'competition')?500/(500+ds.reduce((v,d)=>v+500-d,0)):null
    const factor=round6((weights[0]+weights[1]*(amenities??0)+weights[2]*(relief??0))/weights.reduce((a,b)=>a+b))
    const walks=n.exits.filter(e=>!s.closed.includes(e.id)).map(e=>n.times[e.id]?.[p.id]).filter((t):t is number=>t!=null)
    sites[p.id]={counts,amenities,rivals:relief==null?null:ds.length,nearest:relief==null||!ds.length?null:Math.min(...ds),
      walking:walks.length?Math.min(...walks):null,competition:relief==null?null:round6(relief),factor}
  }
  return {notes,weights,sites,balancedValue:0,coverageValue:0}
}
const xy=(p:Point)=>[rounded((p.lng-120.201)/.000023,4),rounded((30.258-p.lat)/.000020,4)]
function walk(a:Point,b:Point) {
  const [x,y]=xy(a), [u,v]=xy(b)
  const vertical=(x<500)===(u<500)?Math.abs(y-v):Math.min(...[230,460,650].map(k=>Math.abs(y-k)+Math.abs(v-k)))
  const seconds=even((Math.abs(x-u)+vertical)*1.65)
  return seconds<=86400?seconds:null
}

export function refreshDemo(n:Network):Network {
  if(n.source!=='demo') throw Error('合成路网只能用于演示')
  const sites=[...n.stores,...n.candidates]
  const row=(a:Point,targets:Point[])=>Object.fromEntries(targets.map(b=>[b.id,walk(a,b)]))
  const times=Object.fromEntries([
    ...n.exits.map(a=>[a.id,row(a,[...n.offices,...sites])]),
    ...sites.map(a=>[a.id,row(a,n.offices)])
  ])
  return {...n,times}
}

function combinations(n:number,count:number){
  const all:number[][]=[]
  function collect(group:number[],start:number,remaining:number){
    if(!remaining) {all.push(group);return}
    for(let i=start;i<=n-remaining;i++) collect([...group,i],i+1,remaining-1)
  }
  for(let size=1;size<=Math.min(n,Math.max(count,1));size++) collect([],0,size)
  all.push([])
  return all
}

type Score = {
  ix:number, group:number[], rent:number, weight:number, avg:number,
  added:number[], delays:number[]
}
type Selection = {ix:number, weight:number, avg:number, rent:number, gain:number}
const compare=(a:Omit<Selection,'gain'>,b:Omit<Selection,'gain'>)=>
  b.weight-a.weight || a.rent-b.rent || a.avg-b.avg || a.ix-b.ix

export function solve(n:Network,s:Settings):Result {
  if(n.candidates.length>20 || !Number.isInteger(s.count) || s.count<0 || s.count>4)
    throw Error('最多 20 个候选点，每次可新增 0 至 4 家店。')
  const candidates=n.candidates.filter(p=>!s.exclude.includes(p.id)).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
  const sites=[...candidates,...n.stores]
  if(Object.values(s.waitSeconds??{}).some(t=>!Number.isInteger(t)||t<0||t>3600))
    throw Error('每店等待时间须为 0 至 3600 的整秒数。')
  const waits=sites.map(p=>s.waitSeconds?.[p.id]??0)
  const key=(a:string,p:string,b:string)=>JSON.stringify([a,p,b])
  const signature=(p:Point)=>p.lng.toFixed(6)+','+p.lat.toFixed(6)
  const reviews=new Map((s.reviews??[]).map(r=>{
    if([r.first,r.second,r.direct].some(t=>!Number.isFinite(t)||t<=0||t>86400))
      throw Error('完整复核需三段有效步行用时。')
    return [key(r.exit,r.site,r.office),r] as const
  }))
  const rents=candidates.map(p=>cents(s.rents[p.id]??p.rent))
  const budget=cents(s.budget), size=candidates.length
  const rawFinance=candidates.map((p,j)=>shopFinance(p.id,rents[j]/100,s,s.business?.[p.id]))
  const windows=rawFinance.map(f=>investmentWindow(f,s.business?.[f.id],s.limits))
  const cashCap=s.limits?.maxCapital==null?Infinity:cents(s.limits.maxCapital)
  function accepts(group:number[],ignore=-1,raised=-1){
    if(!s.limits)return true
    let cash=0
    for(const j of group){
      const w=windows[j]
      if(w.reasons.length||(j!==ignore&&(j===raised?even(rents[j]*1.2):rents[j])>w.ceiling))return false
      cash+=w.cash
    }
    return cash<=cashCap
  }
  const groups=combinations(size,s.count)
  const ids=(ix:number)=>groups[ix].map(j=>candidates[j].id)
  const routes:Route[]=[]
  const detours:number[][]=[], straight:number[][]=[], walking:number[][]=[]
  let missing=0,inconsistent=0,stale=0,outside=0
  for(const a of n.exits) {
    if(s.closed.includes(a.id)) continue
    for(const b of n.offices) {
      const direct=n.times[a.id]?.[b.id]
      if(direct==null) {missing++;continue}
      if(direct>900) continue
      const first=sites.map(p=>n.times[a.id]?.[p.id]??NaN)
      const reviewed:string[]=[]
      const walkingExtra=sites.map((p,i)=>{
        let review=reviews.size?reviews.get(key(a.id,p.id,b.id)):undefined
        if(review&&review.coords!==[a,p,b].map(signature).join('|')){
          stale++
          review=undefined
        }
        const sum=review?review.first+review.second:first[i]+(n.times[p.id]?.[b.id]??NaN)
        const reference=review?.direct??direct
        if(reference>900){outside++;return NaN}
        if(sum<reference-1) {inconsistent++;return NaN}
        if(review)reviewed.push(p.id)
        return Math.max(sum-reference,0)
      })
      const extra=walkingExtra.map((t,i)=>t+waits[i])
      straight.push(sites.map(p=>111195*Math.hypot(a.lat-p.lat,(a.lng-p.lng)*Math.cos((a.lat+p.lat)*Math.PI/360))))
      walking.push(first)
      detours.push(extra)
      const old=extra.slice(size).some(t=>t<=s.limit)
      routes.push({
        id:a.id+'-'+b.id,exit:a.id,office:b.id,direct,old,weight:s.weights[a.id]??1,
        unknown:!old && extra.slice(size).some(Number.isNaN),reviewed,
        walkVia:Object.fromEntries(sites.map((p,i)=>[p.id,Number.isNaN(walkingExtra[i])?null:walkingExtra[i]])),
        via:Object.fromEntries(sites.map((p,i)=>[p.id,Number.isNaN(extra[i])?null:extra[i]]))
      })
    }
  }
  const unknown=routes.filter((r,i)=>r.unknown||detours[i].slice(0,size).some(Number.isNaN)).length
  const costs=groups.map(group=>group.reduce((v,j)=>v+rents[j],0))
  const all=groups.map((_,i)=>i)
  function scores(matrix:number[][],limit:number,indices=all):Score[] {
    const available=matrix.map(row=>!row.slice(size).some(t=>Number.isNaN(t)||t<=limit))
    return indices.map(ix=>{
      const group=groups[ix]
      let w=0, time=0
      const added:number[]=[], delays:number[]=[]
      for(let i=0;i<routes.length;i++){
        if(!available[i])continue
        let min=Infinity
        for(const j of group) if(matrix[i][j]<min)min=matrix[i][j]
        if(min>limit)continue
        w+=routes[i].weight
        time+=min*routes[i].weight
        added.push(i);delays.push(min)
      }
      return {ix,group,rent:costs[ix],weight:round8(w),avg:round8(time/(w||1)),added,delays}
    })
  }
  const table=scores(detours,s.limit)
  const empty=table[table.length-1]
  const order=[...table].sort(compare)
  const feasible=order.filter(t=>t.group.length<=s.count && t.rent<=budget && accepts(t.group))
  const ranked=feasible.filter(t=>t.weight>0)
  const first=ranked[0]??empty
  function plan(t:Score,matrix=detours):Plan {
    let upper=0,overlap=0,duplicate=0
    routes.forEach((route,i)=>{
      const times=t.group.map(j=>matrix[i][j])
      const hits=times.filter(v=>v<=s.limit).length
      if(!route.old && (hits>0||times.some(Number.isNaN))) upper++
      if(route.old && hits>0) overlap++
      if(hits>1) duplicate++
    })
    return {ids:ids(t.ix),rent:t.rent/100,gain:t.added.length,upper,weight:t.weight,
      detour:rounded(t.avg,1),overlap,duplicate,covered:t.added.map(i=>routes[i].id)}
  }
  const singleRows=order.filter(t=>t.group.length===1)
  const picks:number[]=[]
  let cost=0
  for(const t of singleRows) {
    if(picks.length>=s.count)break
    if(t.weight>0 && cost+t.rent<=budget && accepts([...picks,...t.group])) {picks.push(t.group[0]);cost+=t.rent}
  }
  const baseline=table.find(t=>t.group.length===picks.length && t.group.every(j=>picks.includes(j)))!
  function threshold(j:number) {
    const rival=feasible.find(t=>!t.group.includes(j))!
    let max=-1
    for(const t of table) {
      if(t.group.length>s.count || !t.group.includes(j) || t.weight<=0 || t.weight<rival.weight || !accepts(t.group,j))continue
      const loses=t.avg>rival.avg || (t.avg===rival.avg && t.ix>rival.ix)
      const cap=t.weight===rival.weight?Math.min(budget,rival.rent-Number(loses)):budget
      max=Math.max(max,cap-t.rent+rents[j])
    }
    max=Math.min(max,windows[j].ceiling)
    return max<0?null:Math.floor(max/100)
  }
  const finance=rawFinance.map((f,j)=>({...f,threshold:threshold(j)}))
  // Re-evaluate costs or weights without recomputing a walking matrix.
  function select(rows:Score[], cap=budget, raise=-1, exit='', close=false):Selection {
    let winner:Selection={ix:empty.ix,weight:0,avg:0,rent:0,gain:0}
    for(const t of rows){
      if(t.group.length>s.count || !t.added.length)continue
      const rent=t.rent+(raise>=0 && t.group.includes(raise)?even(rents[raise]*1.2)-rents[raise]:0)
      if(rent>cap || !accepts(t.group,-1,raise))continue
      let weight=t.weight,avg=t.avg,gain=t.added.length
      if(exit){
        let w=0,time=0
        for(let i=0;i<t.added.length;i++){
          const route=routes[t.added[i]]
          if(close && route.exit===exit){gain--;continue}
          const priority=route.weight*(route.exit===exit?2:1)
          w+=priority;time+=priority*t.delays[i]
        }
        weight=round8(w);avg=round8(time/(w||1))
      }
      const item={ix:t.ix,weight,avg,rent,gain}
      if(weight>0 && (winner.weight===0 || compare(item,winner)<0))winner=item
    }
    return winner
  }
  const stability:Result['stability']=[]
  function add(label:string,choice:Selection){
    stability.push({label,ids:ids(choice.ix),gain:choice.gain,weight:choice.weight})
  }
  for(const limit of [Math.max(0,s.limit-60),Math.min(3600,s.limit+60)])
    if(limit!==s.limit)add('绕行 '+limit+' 秒',select(scores(detours,limit)))
  add('预算减少 20%',select(table,even(budget*.8)))
  add('预算增加 20%',select(table,even(budget*1.2)))
  for(const j of first.group) add(candidates[j].id+' 月租上涨 20%',select(table,budget,j))
  for(const p of n.exits) {
    if(!routes.some(r=>r.exit===p.id))continue
    add('关闭 '+p.id+' 出口',select(table,budget,-1,p.id,true))
    add(p.id+' 权重翻倍',select(table,budget,-1,p.id))
  }
  function method(label:string,ix:number) {
    return {label,ids:ids(ix),gain:table[ix].added.length,rent:costs[ix]/100}
  }
  const methods=[method('直线距离',select(scores(straight,300)).ix),
    method('入口步行',select(scores(walking,240)).ix),method(!n.customProfile&&n.industry==='coffee'?'通勤绕行':'顺路绕行',first.ix)]
  const warnings=[...n.warnings]
  if(missing) warnings.push(missing+' 条直达路线缺失，未纳入 15 分钟样本。')
  if(inconsistent) warnings.push(inconsistent+' 个经过门店的用时比直达少超过 1 秒，已按未知处理，请核对导航入口。')
  if(stale) warnings.push(stale+' 条复核记录与当前坐标不符，已忽略并沿用步行矩阵。')
  if(outside) warnings.push(outside+' 条详细复核的直达用时超过 15 分钟，相关经店路径按未知处理。')
  if(unknown) warnings.push(unknown+' 条样本存在未核实路段，按确定新增下界排序。')
  if(s.count>0&&!ranked.length) warnings.push('当前约束下没有可确认新增覆盖的可行组合，建议暂缓开店。')
  if(s.price<=s.variable) warnings.push('单均贡献不为正，当前经营假设无法通过增加单量保本。')
  const estimates=candidates.map((p,j)=>projectionFor(s.business?.[p.id],rents[j]/100,s))
  const earnings=estimates.some(Boolean)?groups.map(group=>combine(group.map(j=>estimates[j]))):[]
  const reviewed=ranked.filter(t=>earnings[t.ix])
  const within=reviewed.filter(t=>withinCash(earnings[t.ix]!,s.limits?.maxNeeded))
  const byProfit=(a:Score,b:Score)=>earningOrder(earnings[a.ix]!,earnings[b.ix]!)||compare(a,b)
  const profitable=within.filter(t=>earnings[t.ix]!.monthly>0).sort(byProfit)
  const profitMode=s.strategy==='profit'
  const profitPlan=(t:Score)=>({...plan(t),earnings:earnings[t.ix]!})
  const profit=profitable.length?profitPlan(profitable[0]):plan(empty)
  const reason=profitReason(s.count,ranked.length,reviewed.length,within.length,profitable.length)
  if(reason&&profitMode&&ranked.length)warnings.push(reason)
  const plans=profitMode?profitable.slice(0,10).map(profitPlan):ranked.slice(0,10).map(t=>plan(t))
  const context=evidence(n,s,candidates),factors=candidates.map(p=>context.sites[p.id].factor)
  function adjusted(row:Score,matrix:number[][]){
    let value=0
    for(const i of row.added){
      let max=0
      for(const j of row.group)if(matrix[i][j]<=s.limit)max=Math.max(max,factors[j])
      value+=even(max*routes[i].weight*1e8)
    }
    return value/1e8
  }
  function byValue(rows:Score[],matrix:number[][]){
    const values=new Map(rows.map(t=>[t,adjusted(t,matrix)]))
    return {values,order:[...rows].sort((a,b)=>values.get(b)!-values.get(a)!||compare(a,b))}
  }
  const weighted=byValue(ranked,detours),balanced=weighted.order[0]??empty
  context.coverageValue=weighted.values.get(first)??0
  context.balancedValue=weighted.values.get(balanced)??0
  if(profitable.length)context.profitValue=weighted.values.get(profitable[0])??0
  const best=plan(first),other=plan(balanced),singles=singleRows.map(t=>plan(t))
  const active=profitMode?profit:s.strategy==='balanced'?other:best,second=plans[1]??null
  const viable=new Set(profitable.flatMap(t=>t.group))
  const eligible=singles.filter((_,i)=>accepts(singleRows[i].group)&&(!profitMode||viable.has(singleRows[i].group[0])))
  const activeIndices=(profitMode?profitable[0]??empty:s.strategy==='balanced'?balanced:first).group
  const extras=eligible.filter(p=>{
    const j=candidates.findIndex(c=>c.id===p.ids[0])
    if(!accepts([...activeIndices,j]))return false
    if(!profitMode||s.limits?.maxNeeded==null)return true
    const need=estimates[j]?.needed
    return need!=null&&cents(need)+cents(profit.earnings?.needed??0)<=cents(s.limits.maxNeeded)
  })
  const gap=coverageGap(routes,active,extras,s)
  // An increased queue can only worsen portfolios containing that site.
  // Stop at the first unaffected alternative and keep the original tie order.
  const trialOrder=profitMode?profitable:s.strategy==='balanced'?weighted.order:ranked
  // The best alternative that selects (or drops) a given shop is not
  // necessarily among the ten coverage plans sent to the comparison table.
  const rival=trialOrder.length>1?(profitMode?profitPlan:plan)(trialOrder[1]):null
  const bySite=Object.fromEntries(candidates.map((p,j)=>{
    const selected=active.ids.includes(p.id)
    const contender=trialOrder.find(row=>row.group.includes(j)!==selected)
    return [p.id,contender?ids(contender.ix):[]]
  }))
  const trials=new Map<string,Plan>()
  function contenders(j:number){
    const indices:number[]=[]
    for(const row of trialOrder){
      indices.push(row.ix)
      if(!row.group.includes(j))break
    }
    // As in the service, sweep thresholds for dense searches. Retain full
    // summation when subtracting decimal weights could move a rounding tie.
    if(profitMode||indices.length<12||routes.some(r=>!Number.isInteger(r.weight*1024)))return (_:number)=>indices
    const site=candidates[j].id
    const events=table[j].added.filter(i=>routes[i].weight>0).map(i=>({
      i,at:Math.floor(s.limit-routes[i].walkVia[site]!)+1
    })).sort((a,b)=>a.at-b.at)
    const balancedMode=s.strategy==='balanced'
    const loss=new Float64Array(indices.length*events.length)
    const valueLoss=balancedMode?new Float64Array(loss.length):undefined
    for(const [index,ix] of indices.entries()){
      if(!groups[ix].includes(j))continue
      let delta=0,quality=0
      for(let e=0;e<events.length;e++){
        const {i}=events[e],w=routes[i].weight
        let alternative=-1
        for(const k of groups[ix])if(k!==j&&detours[i][k]<=s.limit)alternative=Math.max(alternative,factors[k])
        if(alternative<0)delta+=w
        const offset=index*events.length+e
        loss[offset]=delta
        if(valueLoss){
          quality+=Math.max(0,even(factors[j]*w*1e8)-even(Math.max(0,alternative)*w*1e8))
          valueLoss[offset]=quality
        }
      }
    }
    return (wait:number)=>{
      let event=-1
      while(event+1<events.length&&events[event+1].at<=wait)event++
      if(event<0)return indices
      let bestValue=-1,bestWeight=-1,bestRent=Infinity
      const keep:number[]=[]
      for(let p=0;p<indices.length;p++){
        const ix=indices[p],offset=p*events.length+event
        const weight=table[ix].weight-loss[offset],rent=table[ix].rent
        if(weight<=0)continue
        const value=valueLoss?Math.round(weighted.values.get(table[ix])!*1e8)-valueLoss[offset]:0
        const diff=value-bestValue||weight-bestWeight||bestRent-rent
        if(diff<0)continue
        if(diff>0){keep.length=0;bestValue=value;bestWeight=weight;bestRent=rent}
        keep.push(ix)
      }
      return keep
    }
  }
  const shortlist=new Map<number,(wait:number)=>number[]>()
  function trial(site:string,wait:number){
    const id=site+'|'+wait
    const previous=trials.get(id)
    if(previous)return previous
    const j=candidates.findIndex(p=>p.id===site)
    if(!shortlist.has(j))shortlist.set(j,contenders(j))
    const indices=shortlist.get(j)!(wait)
    const matrix=detours.map((row,i)=>{
      const copy=row.slice()
      copy[j]=(routes[i].walkVia[site]??NaN)+wait
      return copy
    })
    const rows=scores(matrix,s.limit,indices).filter(t=>t.weight>0).sort(profitMode?byProfit:compare)
    const pick=s.strategy==='balanced'?byValue(rows,matrix).order[0]:rows[0]
    const result=plan(pick??empty,matrix)
    trials.set(id,result)
    return result
  }
  const checks=inspections(routes,active,rival,eligible,n.stores,s,trial)
  return {best,profit,profitReason:reason,balanced:other,context,gap,inspections:checks,alternatives:{runnerUp:rival,bySite},second,baseline:plan(baseline),singles,
    plans,total:routes.length,existing:routes.filter(r=>r.old).length,checked:feasible.length-1,
    uncertain:unknown,routes,finance,stability,methods,warnings}
}
