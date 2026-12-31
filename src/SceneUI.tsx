import {Component,createRef,useEffect,useId,useState,useMemo,useLayoutEffect,useRef,type HTMLAttributes,type RefObject} from 'react'
import {ArrowLeftRight,ArrowUpRight,BarChart3,Check,ChevronDown,Flame,Landmark,Map as MapIcon,Route as RouteIcon,Store,X} from 'lucide-react'
import {ui,useApp,type Topic} from './store'
import {TimeSlots} from './Footfall'
import {ChangeMark,Reveal,Segments} from './Feedback'
import {isReduced,ms,play} from './motion'
import {duration,label,profileFor,type Data} from './types'
import {colors,heatRadius,ring,type Coordinate,type Difference,type HeatScope,type Pair,type Scene} from './mapScene'

const topics=[
  ['overview','总览','选址总览',MapIcon],['heat','热力','需求热力',Flame],['value','价值','点位价值',BarChart3],
  ['rivals','竞品','竞品分布',Store],['amenities','配套','周边配套',Landmark],
  ['flow','流向','需求流向',RouteIcon],['delta','差异','方案差异',ArrowLeftRight],
] as const
const keyNames={gain:'仅当前',lost:'仅对照',shared:'共同'}

type SurfaceProps=HTMLAttributes<HTMLDivElement>&{
  panel?:RefObject<HTMLDivElement>,scene:string,bottom?:boolean,resize?:boolean,closing?:boolean
}
// Snapshot only on a change of content. Panning and projecting markers must
// never read layout, and an interrupted move starts at its painted bounds.
export class MapSurface extends Component<SurfaceProps>{
  private own=createRef<HTMLDivElement>()
  private move?:Animation
  getSnapshotBeforeUpdate(prev:SurfaceProps){
    const {panel=this.own,scene,closing}=this.props
    const node=panel.current
    if(!node||scene===prev.scene||closing||isReduced())return null
    return {bounds:node.getBoundingClientRect(),opacity:this.move?.playState==='running'?getComputedStyle(node).opacity:undefined}
  }
  componentDidUpdate(_prev:SurfaceProps,_state:unknown,before:{bounds:DOMRect,opacity?:string}|null){
    const {panel=this.own,bottom,resize,closing}=this.props
    if(closing)this.move?.cancel()
    if(!before||!panel.current)return
    this.move?.cancel()
    const el=panel.current,from=before.bounds,to=el.getBoundingClientRect()
    if(!from.width||!from.height||!to.width||!to.height)return
    const dy=bottom?from.bottom-to.bottom:from.top-to.top
    const dx=from.left-to.left
    if(resize&&Math.abs(dy)+Math.abs(dx)+Math.abs(from.height-to.height)<1)return
    // Only the scrollable search panel should change its actual height.
    // The legend's lists and focus buttons extend beyond the glass surface.
    const size=(h:number)=>resize?{height:h+'px',maxHeight:h+'px'}:{}
    const scale=resize?1:Math.max(.95,Math.min(1.035,Math.sqrt(from.width*from.height/(to.width*to.height))))
    this.move=play(el,[
      {...size(from.height),transform:'translate('+dx+'px,'+dy+'px) scale('+scale+')',opacity:before.opacity??.76},
      {...size(to.height),transform:'none',opacity:1}
    ],Math.abs(dy)>48?ms.travel:ms.normal)
  }
  componentWillUnmount(){this.move?.cancel()}
  render(){
    const {panel=this.own,scene,bottom,resize,closing,...props}=this.props
    return <div ref={panel} {...props}/>
  }
}

export function TopicBar({topic,onSelect}:{topic:Topic,onSelect:(topic:Topic)=>void}){
  return <Segments selection={topic} className="topic-bar raised" aria-label="地图分析主题">
    {topics.map(([key,short,title,Icon])=><button key={key} aria-pressed={topic===key} aria-label={title} title={title} onClick={()=>onSelect(key)}>
      <Icon size={16}/><span>{short}</span></button>)}
  </Segments>
}

export function SceneDrawing({scene,project,draw,circle,reduced,compact}:{compact:boolean,scene:Scene,project:(p:Coordinate)=>Pair,draw:boolean,circle:boolean,reduced:boolean}){
  const {topic,dots,target}=scene
  const gradient=useId()
  const spots=useMemo(()=>topic==='heat'?dots.slice().sort((a,b)=>a.value-b.value)
    .map(dot=>({...dot,boundary:ring(dot.point,heatRadius,8)})):[],[topic,dots])
  if(topic==='overview')return null
  if(topic==='rivals'||topic==='amenities'){
    if(!target||!circle)return null
    const points=ring(target,500).map(project)
    return <polygon points={points.join(' ')} fill={colors[topic]} fillOpacity=".075" stroke={colors[topic]} strokeWidth="2" strokeDasharray="6 5"/>
  }
  if(!draw&&topic!=='value')return null
  if(topic==='heat')return <>
    <defs>{['#13bec3','#f7b339','#df4027'].map((color,i)=>
      <radialGradient id={gradient+i} key={color}>
        <stop stopColor={color} stopOpacity=".95"/><stop offset=".28" stopColor={i===2?'#ff8b27':color} stopOpacity=".78"/>
        <stop offset=".53" stopColor={i?'#f6e057':'#28d8be'} stopOpacity=".52"/>
        <stop offset=".78" stopColor="#1ec4a2" stopOpacity=".28"/><stop offset="1" stopColor="#229cce" stopOpacity="0"/>
      </radialGradient>)}</defs>
    {spots.map(({point,value,boundary})=>{
      const [x,y]=project(point)
      const rx=Math.abs(project(boundary[0])[0]-x),ry=Math.abs(project(boundary[2])[1]-y)
      const scale=value/scene.max
      return <ellipse key={point.id} cx={x} cy={y} rx={Math.max(16,rx)} ry={Math.max(16,ry)}
        opacity={.42+.58*Math.sqrt(scale)} fill={'url(#'+gradient+(scale>.69?2:scale>.32?1:0)+')'}/>
    })}
  </>
  if(topic==='value')return <>{dots.map(({point,color,value})=>{
    const [x,y]=project(point),h=draw?(compact?33:64)*value/scene.max:0
    return <g key={point.id} transform={'translate('+x+' '+(y-13)+')'} className="value-pillar">
      {draw&&value>0&&<g>
        <path d={'M-12 0 V-'+h+' l12 6 v'+h+'Z'} fill={color} opacity=".9"/>
        <path d={'M0 6 V'+(6-h)+' l12 -6 v'+h+'Z'} fill={color}/>
        <path d={'M-12 '+(-h)+' l12 -6 12 6 -12 6Z'} fill={color} stroke="white" strokeWidth="1"/>
        <path d={'M0 6 V'+(6-h)+' l12 -6 v'+h+'Z'} fill="#0a2345" opacity=".23"/>
      </g>}
      <text textAnchor="middle" fill={color} y={-h-(compact?9:13)}>{value}</text>
    </g>
  })}</>
  return <>{(topic==='delta'?scene.edges:scene.flows).map(({start,end,id,kind},i)=>{
    const [a,b]=project(start),[x,y]=project(end),color=topic==='delta'?colors[kind]:colors.flow
    const shared=topic==='delta'&&kind==='shared'
    const curve='M'+a+' '+b+' Q'+((x+a)/2+(y-b)*.16)+' '+((y+b)/2-(x-a)*.16)+' '+x+' '+y
    return <g key={id} fill="none" strokeLinecap="round" opacity={shared?.48:.91}>
      <path d={curve} stroke={color} strokeWidth={shared?1.4:2.2} strokeDasharray={kind==='lost'?'6 5':undefined} opacity=".76"/>
      {!shared&&!reduced&&<path d={curve} className="flow-dash" stroke={color} strokeWidth="4" pathLength="100" style={{animationDelay:(-i*.32)+'s'}}/>}
    </g>
  })}</>
}

function GapList({data}:{data:Data}){
  const {network:n,result:r}=data,{missed,origins,unknown,options}=r.gap
  const {traceRoute,pending,busy}=useApp()
  const [site,setSite]=useState('')
  const extra=options.find(item=>item.id===site)??options[0]
  return <div className="gap-list">
    <p>{missed.length?'按路线权重排列，点起点可定位。':'没有确认未覆盖的正权重样本。'}{unknown>0?'另有 '+unknown+' 条待核实。':''}</p>
    {origins.map(({id,count,weight})=><button key={id} disabled={pending||busy} onClick={()=>ui({focus:{id}})}>
      <span>{n.exits.find(p=>p.id===id)?.name}</span><small>{count} 条 · 权重 {Number(weight.toFixed(2))}</small><ArrowUpRight size={13}/></button>)}
    {extra?<section>
      <label>假设再加一店<select aria-label="选择补点" value={extra.id} onChange={e=>setSite(e.target.value)}>
        {options.map(item=><option key={item.id} value={item.id}>{item.id} · 补 {item.covered.length} 条 · 权重 {Number(item.weight.toFixed(2))}</option>)}
      </select></label>
      <p>保留当前组合，{extra.id} 点月租 {extra.rent.toLocaleString('zh-CN')} 元。{extra.extraSlots?'需多开 1 家。':''}
        {extra.extraBudget>0?'预算还差 '+extra.extraBudget.toLocaleString('zh-CN')+' 元。':'月租预算充足。'}</p>
      {extra.covered.map(id=>{
        const row=r.routes.find(x=>x.id===id)!
        return <button key={id} disabled={pending||busy} onClick={()=>traceRoute(id,extra.id)}>
          <span>{n.exits.find(p=>p.id===row.exit)?.name} → {n.offices.find(p=>p.id===row.office)?.name}</span>
          <small>经 {extra.id} · +{duration(row.via[extra.id]!)}</small><ArrowUpRight size={13}/></button>
      })}
    </section>:missed.length>0&&<p>本轮其他候选点均无法确认补上这些路线。</p>}
  </div>
}
type Detail='rows'|'gain'|'lost'|'shared'|'places'|'values'|'heat'
type Props={scene:Scene,data:Data,scope:HeatScope,setScope:(s:HeatScope)=>void,against:'baseline'|'other',fallback:boolean,short:boolean,reach:boolean}
export function SceneLegend({scene,data,scope,setScope,against,fallback,short,reach}:Props){
  const {network:n,result:r,settings:s}=data
  const {target,counts,topic,dots,edges,flows,reference,plan}=scene
  const {focus,show,traceRoute,busy,pending,tally}=useApp()
  const field=scope==='field'?tally:undefined
  const [open,selectDetail]=useState<{topic:Topic,item:Detail}>()
  const detail=open?.topic===topic?open.item:undefined
  const setDetail=(item?:Detail)=>selectDetail(item?{topic,item}:undefined)
  const legend=useRef<HTMLDivElement>(null)
  const toggle=(item:Detail)=>setDetail(detail===item?undefined:item)
  useLayoutEffect(()=>{
    const opener=document.activeElement
    if(!detail||!(opener instanceof HTMLElement)||!opener.matches(':focus-visible'))return
    const panel=legend.current?.querySelector<HTMLElement>('.scene-list')
    panel?.querySelector<HTMLButtonElement>('header button')?.focus({preventScroll:true})
    return ()=>{
      if(!panel?.contains(document.activeElement))return
      // On narrow screens the list replaces its trigger until it becomes inert.
      queueMicrotask(()=>{
        if(opener.isConnected&&!useApp.getState().modal&&(panel.contains(document.activeElement)||document.activeElement===document.body))
          opener.focus({preventScroll:true})
      })
    }
  },[detail])
  const [collapsed,setCollapsed]=useState(short)
  const fold=useRef<HTMLButtonElement>(null)
  const returnFocus=useRef(false)
  function toggleLegend(){
    returnFocus.current=!!fold.current?.matches(':focus-visible')
    setCollapsed(!collapsed)
  }
  useLayoutEffect(()=>{
    if(returnFocus.current)fold.current?.focus({preventScroll:true})
    returnFocus.current=false
  },[collapsed])
  useLayoutEffect(()=>setCollapsed(short),[short])
  const routeRows=detail==='rows'?flows:edges.filter(e=>e.kind===detail)
  useLayoutEffect(()=>{
    setDetail(undefined)
  },[topic,focus,against,data,scope])
  useEffect(()=>{
    if(!detail)return
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')setDetail(undefined)}
    document.addEventListener('keydown',esc)
    return ()=>document.removeEventListener('keydown',esc)
  },[detail])
  const siteTopic=topic==='rivals'||topic==='amenities'
  const count=dots.filter(d=>!d.point.observed).length
  const seen=dots.length-count
  const choose=(id:string)=>ui({focus:{id,site:id}})
  const title=topics.find(row=>row[0]===topic)![2]
  const switchRef=()=>ui({deltaAgainst:against==='baseline'?'other':'baseline'})
  const refTitle=against==='baseline'?'单店排名':s.strategy==='coverage'?'综合权衡':'覆盖优先'
  if(topic==='overview')return <MapSurface panel={legend} bottom scene={topic} className="legend raised">
    <span><i className="dot pick"/>推荐点</span><span><i className="dot normal"/>候选点</span><span><i className="dot old"/>已有店</span>
    {reach&&<span><i className="swatch"/>{n.source==='demo'?'4 分钟步行圈':'目的地新增覆盖'}</span>}
  </MapSurface>
  if(collapsed)return <MapSurface panel={legend} bottom scene={topic+'/fold'} className="scene-legend raised collapsed">
    <button ref={fold} aria-label="展开图例" aria-expanded={false} onClick={toggleLegend}><BarChart3 size={14}/>{title} · 图例</button>
  </MapSurface>
  return <MapSurface panel={legend} bottom scene={topic} className="scene-legend raised" aria-label={title+'图例'}>
    {!detail&&<button ref={fold} className="fold-legend" aria-label="收起图例" aria-expanded={true} onClick={toggleLegend}><ChevronDown size={15}/></button>}
    <Reveal floating className="scene-list raised">{detail&&<>
      <header><b>{detail==='heat'?(field?field.times[field.slot]+' 起 · 15 分钟人次':scope==='gap'?'未覆盖起点与补点测算':'各起终点的热力权重'):detail==='places'?title:detail==='values'?'单店新增与综合系数':detail==='rows'?'新增覆盖的路线':keyNames[detail]+'的路线'}</b>
        <button aria-label="关闭明细" onClick={()=>setDetail(undefined)}><X size={16}/></button></header>
      {detail==='heat'?(field?n.exits.map(p=>
        <button key={p.id} disabled={busy||pending} onClick={()=>ui({focus:{id:p.id}})}>
          <span>{p.name}</span><small>{field.counts[p.id]?.[field.slot]??'未采集'}</small><ArrowUpRight size={13}/></button>):
        scope==='gap'?<GapList data={data}/>:dots.length?[...dots].sort((a,b)=>b.value-a.value).map(({point,value})=>
        <button key={point.id} disabled={busy||pending} onClick={()=>ui({focus:{id:point.id}})}>
          <span>{point.name}</span><small>{Number(value.toFixed(3))}</small><ArrowUpRight size={13}/></button>):<p>没有正权重样本。</p>):
       detail==='places'||detail==='values'?dots.map(({point:p,color,value})=>
        <button key={p.id} disabled={busy||pending} onClick={()=>{
          if(detail==='values')show('site',p.id)
          else {ui({focus:{id:p.id,site:target.id,group:focus?.group}});setDetail(undefined)}
        }}><i style={{background:color}}/><span>{detail==='values'?p.id+' · ':''}{p.name}</span>
          <small>{detail==='values'?value+' 条 · '+r.context.sites[p.id].factor.toFixed(3):value+' 米'}</small><ArrowUpRight size={13}/></button>):
        routeRows.map(edge=>{
          const row=r.routes.find(x=>x.id===edge.id)!
          return <button key={edge.id} disabled={busy||pending} onClick={()=>{setDetail(undefined);traceRoute(edge.id,edge.via)}}>
            <span>{edge.start.name} → {edge.end.name}</span><small>经 {edge.via} · +{duration(row.via[edge.via]!)}</small><ArrowUpRight size={13}/></button>
        })}
    </>}</Reveal>
    {topic==='heat'&&<>
      <div className="legend-title"><b>{field?'实勘人次':'需求热力'}</b><span className="heat-ramp"/>
        <button aria-label={field?'查看各起点人次':scope==='gap'?'查看缺口与补点':'查看热力权重'} aria-expanded={detail==='heat'} onClick={()=>toggle('heat')}>
          <ChangeMark value={scene.heatRows}>{scene.heatRows}{field?' 个起点':' 条样本'}</ChangeMark> <ChevronDown size={13}/></button></div>
      <Segments selection={scope} multiline className="legend-buttons" aria-label="热力范围">{([['all','全部'],['covered','已覆盖'],['gap','未覆盖'],['field','实勘']] as const).map(([id,name])=>
        <button key={id} aria-pressed={scope===id} onClick={()=>id==='field'&&!tally?show('footfall'):setScope(id)}>{name}</button>)}</Segments>
      {field?<TimeSlots tally={field}/>:<p>{scope==='gap'?'排除待核实路线，热力仅作参考。':'起终点各计一半权重，颜色表示相对强度。无实测客流数据。'}
        {scope==='gap'&&<button aria-expanded={detail==='heat'} onClick={()=>toggle('heat')}>补点测算</button>}</p>}</>}
    {topic==='value'&&<>
      <div className="legend-title"><b>柱高 · 单店新增</b><button disabled={!dots.length} aria-expanded={detail==='values'} onClick={()=>toggle('values')}>查看数值 <ChevronDown size={13}/></button></div>
      <p>综合系数 <i style={{background:'#008463'}}/> ≥ 0.85　<i style={{background:'#3787bf'}}/> ≥ 0.70　<i style={{background:'#c67c2e'}}/> 其余</p></>}
    {siteTopic&&target&&<>
      <div className="legend-title">
        <select aria-label="周边分析中心" value={target.id} onChange={e=>choose(e.target.value)}>
          {n.candidates.map(p=><option key={p.id} value={p.id}>{p.id} · {p.name}</option>)}
        </select>
        <button aria-expanded={detail==='places'} onClick={()=>toggle('places')} disabled={!dots.length}><ChangeMark value={target.id+'-'+count}>{topic==='rivals'?'竞品':focus?.group||'配套'} {scene.unknown&&!count?'待核':count}</ChangeMark> <ChevronDown size={13}/></button>
      </div>
      <p>直线半径 500 米{scene.unknown?' · 部分样本待核':n.source==='live'?' · 首屏抽样':' · 合成样本'}{seen>0?' · 另观察 '+seen+' 家':''}
      {focus?.group&&<button onClick={()=>choose(target.id)}>看全部</button>}</p>
    </>}
    {topic==='flow'&&<>
      <div className="legend-title"><b>{profileFor(n).from} → {profileFor(n).to}</b>
        <button disabled={!flows.length} aria-expanded={detail==='rows'} onClick={()=>toggle('rows')}><ChangeMark value={flows.length}>{flows.length} 条新增</ChangeMark> <ChevronDown size={13}/></button></div>
      <p>弧线表示需求联系，点击明细复核经店步行路径。</p></>}
    {topic==='delta'&&<>
      <div className="legend-title"><b>{label(plan)}</b><button aria-label="切换对照方案" onClick={switchRef}><ArrowLeftRight size={13}/><ChangeMark value={against}>{refTitle} {label(reference)}</ChangeMark></button></div>
      <div className="legend-buttons">{(Object.keys(counts) as Difference[]).map(key=>
        <button key={key} disabled={!counts[key]} aria-expanded={detail===key} onClick={()=>toggle(key)}><i style={{background:colors[key]}}/><ChangeMark value={counts[key]}>{keyNames[key]} {counts[key]}</ChangeMark></button>)}</div>
      <p>按确认新增路线对比，弧线表示需求联系。</p>
    </>}
    {fallback&&<small>当前使用简化图层</small>}
  </MapSurface>
}
