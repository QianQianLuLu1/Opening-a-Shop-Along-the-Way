import {currentPlan, distance, showRivals, type Data, type Point, type Footfall} from './types'
import type {Topic} from './store'

export type Coordinate = Pick<Point,'lng'|'lat'>
export type Pair = [number,number]
export type Focus = {id:string,site?:string,group?:string}
export type HeatScope = 'all'|'covered'|'gap'|'field'
export type Difference = 'gain'|'lost'|'shared'
export type Edge = {id:string,start:Point,end:Point,via:string,kind:Difference}
export type Dot = {point:Point,value:number,color:string}
export const colors = {gain:'#008569',lost:'#e56c27',shared:'#6682a1',flow:'#1474c4',rivals:'#d75b28',amenities:'#176bc6'}
export const coord = (point:Coordinate):Pair=>[point.lng,point.lat]
export const pointAt = ([lng,lat]:Pair):Coordinate=>({lng,lat})
export const heatRadius = 215

// A projected circle needs a geographic radius even when centred on a tilted map.
export function ring(point:Coordinate,radius:number,segments=48):Coordinate[]{
  const perDegree=111195,scale=perDegree*Math.cos(point.lat*Math.PI/180)
  return Array.from({length:segments},(_,i)=>{
    const a=i*2*Math.PI/segments
    return {lng:point.lng+radius*Math.cos(a)/scale,lat:point.lat+radius*Math.sin(a)/perDegree}
  })
}

export function buildScene(data:Data, topic:Topic, scope:HeatScope, against:'baseline'|'other', focus?:Focus, tally?:Footfall) {
  const {network:n,settings:s,result:r}=data, plan=currentPlan(data)
  const reference=against==='baseline'?r.baseline:s.strategy==='coverage'?r.balanced:r.best
  const target=n.candidates.find(p=>p.id===(focus?.site||focus?.id)) ??
    n.candidates.find(p=>plan.ids.includes(p.id)) ?? n.candidates[0]
  const ctx=target&&r.context.sites[target.id]
  const base=new Set(reference.covered), selected=new Set(plan.covered)
  const missed=new Set(r.gap.missed)
  const points=new Map([...n.exits,...n.offices].map(p=>[p.id,p]))
  const edges:Edge[]=[], totals=new Map<string,number>(), heat=new Map<string,number>()
  const counts={gain:0,lost:0,shared:0}
  let heatRows=0
  for(const row of r.routes){
    const current=selected.has(row.id),previous=base.has(row.id)
    const covered=current||row.old
    const show=scope==='all'||(scope==='covered'?covered:missed.has(row.id))
    // Conserve the sample weight. A trip contributes half to each endpoint.
    if(show && row.weight>0)heatRows++
    for(const key of [row.exit,row.office]){
      totals.set(key,(totals.get(key)??0)+row.weight/2)
      if(show)heat.set(key,(heat.get(key)??0)+row.weight/2)
    }
    if(!current&&!previous)continue
    const kind=current?previous?'shared':'gain':'lost'
    counts[kind]++
    const ids=current?plan.ids:reference.ids
    const via=ids.filter(id=>row.via[id]!=null&&row.via[id]!<=s.limit)
      .sort((a,b)=>row.via[a]!-row.via[b]!)[0]
    const start=points.get(row.exit),end=points.get(row.office)
    if(via&&start&&end)edges.push({id:row.id,kind,start,end,via})
  }
  const flows=edges.filter(edge=>edge.kind!=='lost')
  const dots:Dot[]=[]
  let unknown=false
  if(topic==='heat'&&scope==='field'&&tally){
    // Share the colour scale across periods. A measured zero is a valid entry.
    heatRows=0
    totals.clear()
    for(const point of n.exits){
      const counts=tally.counts[point.id]
      if(!counts)continue
      totals.set(point.id,Math.max(0,...counts.map(v=>v??0)))
      const value=counts[tally.slot]
      if(value==null)continue
      heatRows++
      if(value>0)dots.push({point,value,color:'#ed7045'})
    }
  }else if(topic==='heat'){
    for(const [key,value] of heat){
      const point=points.get(key)
      if(point&&value>0)dots.push({point,value,color:'#ed7045'})
    }
  }else if(topic==='value'){
    for(const p of n.candidates){
      if(s.exclude.includes(p.id))continue
      const value=r.routes.filter(row=>!row.old&&!row.unknown&&row.via[p.id]!=null&&row.via[p.id]!<=s.limit).length
      const factor=r.context.sites[p.id].factor
      const color=factor>=.85?'#008463':factor>=.7?'#3787bf':'#c67c2e'
      dots.push({point:p,value,color})
    }
  }else if(topic==='amenities'||topic==='rivals'){
    const competition=topic==='rivals'
    const valid=(key:string)=>ctx?.counts[key]!=null
    unknown=!ctx||(competition?ctx.rivals==null:focus?.group?!valid(focus.group):ctx.amenities==null)
    const pool=competition?showRivals(n.competitors):n.amenities
    for(const p of pool){
      if(!target||distance(p,target)>500)continue
      if(competition?!p.observed&&unknown:!p.group||!valid(p.group)||(focus?.group&&p.group!==focus.group))continue
      dots.push({point:p,value:distance(p,target),color:p.observed?'#8653bf':colors[topic]})
    }
    dots.sort((a,b)=>a.value-b.value)
  }else if(topic==='overview'){
    for(const p of n.offices){
      const value=flows.filter(e=>e.end.id===p.id).length
      if(value)dots.push({point:p,value,color:colors.gain})
    }
  }
  return {topic,plan,reference,target,counts,edges,flows,dots,unknown,heatRows,
    max:Math.max(.01,...(topic==='heat'?totals.values():dots.map(d=>d.value)))}
}
export type Scene = ReturnType<typeof buildScene>
