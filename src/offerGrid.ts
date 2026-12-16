import {solve} from './browserEngine'
import {currentPlan} from './types'
import type {Data,Plan} from './types'
import {scenarioSettings,decisionReason} from './scenarios'

type Trial={wait:number,quote:number,current:boolean,plan:Plan,reason:string}
export type OfferGrid={
  waits:number[],quotes:number[],trigger:number|null,threshold:number|null,
  reference:number,cells:Trial[],walk:number|null
}

// The nine examples include the user's actual input, a boundary and its
// neighbour. They are scenarios, not a sample of demand or a probability.
function three(values:Array<number|null>,max:number){
  const picks=new Set<number>()
  for(const v of values){
    if(v!=null&&Number.isFinite(v)&&v>=0&&v<=max)picks.add(v)
    if(picks.size===3)break
  }
  if(picks.size<3)throw new Error('可用取值不足。')
  return [...picks].sort((a,b)=>a-b)
}

export async function offerGrid(data:Data,site:string,routeId?:string,signal?:AbortSignal,
                                yieldFrame:()=>Promise<void>=()=>Promise.resolve()):Promise<OfferGrid>{
  signal?.throwIfAborted()
  const {network,settings,result}=data
  const point=network.candidates.find(p=>p.id===site)
  if(!point||settings.exclude.includes(site))throw new Error('请先选择未排除的候选店。')
  const wait=settings.waitSeconds?.[site]??0, rent=settings.rents[site]??point.rent
  const preferred=routeId??result.inspections.find(row=>row.site===site)?.routeId
  const candidates=result.routes.flatMap(row=>{
    const walk=row.walkVia[site]
    if(row.old||row.unknown||row.weight<=0||walk==null)return []
    const edge=Math.floor(settings.limit-walk)+1
    return edge>0&&edge<=3600?[{edge,walk,priority:row.id===preferred?-1:Math.abs(edge-wait)}]:[]
  }).sort((a,b)=>a.priority-b.priority)
  const trigger=candidates[0]?.edge??null
  const waits=three([wait,trigger,trigger==null?null:trigger-1,0,wait+15,wait-15,30,60],3600)
  const reference=trigger??wait
  async function simulate(w:number,q:number){
    signal?.throwIfAborted()
    if(w===wait&&q===rent)return data
    await yieldFrame()
    signal?.throwIfAborted()
    const s=scenarioSettings(settings,site,w,q)
    return {network,settings:s,result:solve(network,s)}
  }
  const atEdge=await simulate(reference,rent)
  const threshold=atEdge.result.finance.find(x=>x.id===site)?.threshold??null
  const increment=Math.max(100,Math.round(rent/1000)*100)
  const quotes=three([rent,threshold,threshold!=null?threshold+1:null,point.rent,
    Math.round(rent-increment),Math.round(rent+increment),0,100,200],1e9)
  const cells:Trial[]=[]
  for(const w of waits)for(const q of quotes){
    const after=w===reference&&q===rent?atEdge:await simulate(w,q)
    cells.push({wait:w,quote:q,current:w===wait&&q===rent,plan:currentPlan(after),reason:decisionReason(data,after,site)})
  }
  return {waits,quotes,cells,threshold,trigger,reference,walk:candidates[0]?.walk??null}
}
