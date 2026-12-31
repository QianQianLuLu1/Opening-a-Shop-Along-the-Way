import {useCallback,useEffect,useRef,useState,useLayoutEffect,useMemo} from 'react'
import type {CSSProperties,PointerEvent as PE} from 'react'
import {Plus,Minus,LocateFixed,MapPinPlus,ChevronDown,Layers,Coffee,Building2,MapPin,Scan,X,Check,Navigation,Search,TrainFront,Building,Compass,Satellite,MapPinned,CupSoda,Store} from 'lucide-react'
import {useApp,ui,onlineApi,type Leg,type Topic} from './store'
import {openMap,OnlineError,type MapViewport,type AMapSession} from './amap'
import {buildScene,coord,pointAt,type Coordinate,type HeatScope} from './mapScene'
import {nativeScene,labelPoints,indoorLayer,onIndoorRequest,type IndoorRequest,type NativeScene,type Track,type OverlayStatus} from './amapLayers'
import {RouteWorkbench,type RouteFocus} from './RouteWorkbench'
import {MapSurface,SceneDrawing,SceneLegend,TopicBar} from './SceneUI'
import {Explorer} from './Explorer'
import {allPoints,Point,currentPlan,distance,profileFor,showRivals} from './types'
import {pointSignature} from './scenarios'
import {drawStreets,geo,walk,walkingBoundary,xy} from './streets'
import {isReduced,ms,play,springEase,useReducedMotion} from './motion'
import {useExit} from './MotionUI'
import {ChangeMark,Spinner,useActivity} from './Feedback'
import {presentation} from './timing'
import './mapMotion.css'

type Pair=[number,number]
type Box=[number,number,number,number]
type Contact={pointer:number,target:HTMLElement}
type Gesture=Contact&{origin:Pair,offset:Pair,x:number,y:number,id?:string,moved:boolean,
  preview?:{point:Point,at:Pair},touch?:Pair,second?:Contact&{at:Pair,center:Pair,span:number,scale:number}}
type Preview={id:string,at:Pair,waiting?:Point,invalid?:boolean}
type RouteEvidence={path:Pair[],legs?:Leg[],direct?:Leg|null,seconds:number,meters:number,steps:string[],tools:string[],warnings:string[],mcpFirstLegSeconds?:number,calls?:number}
const groupTitles={candidates:'候选点位',stores:'已有门店',exits:'地铁出口',offices:'办公楼宇',competitors:'竞品门店',amenities:'周边配套',reach:'步行范围',flow:'新增路线'}
type Group=keyof typeof groupTitles
const groups=['offices','amenities','competitors','exits','stores','candidates'] as const
const home={scale:1,x:0,y:0}
const zoomScale=(scale:number)=>Math.max(.62,Math.min(3.6,scale))
function fingers([a,b]:Pair,[x,y]:Pair){
  return {center:[(a+x)/2,(b+y)/2] as Pair,span:Math.max(1,Math.hypot(a-x,b-y))}
}
function releaseContact({target,pointer}:Contact){
  if(target.hasPointerCapture(pointer))target.releasePointerCapture(pointer)
}
function viewportMetrics(w:number,h:number){
 const baseScale=Math.min(w/880,h/800)
 return {baseScale,padding:Math.max(14,Math.min(54,(w<=460?163:180)-h/2+232*baseScale))}
}
const locationKey=(p:Point)=>[p.id,p.lng,p.lat].join('/')
const frame=(a:Pair,b:Pair):Box=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1])]
const inside=([x,y]:Pair,[a,b,w,h]:Box)=>x>=a&&y>=b&&x<=a+w&&y<=b+h
const nameTag=(p:Point)=>p.name.length>10?p.name.slice(0,9)+'…':p.name

// Keep the geographic anchor fixed. Slide the label horizontally before
// trying the other side of the pin so neighboring candidates stay visible.
function captionLayout(candidates:Point[],ids:string[],screen:(p:Point)=>Pair,width:number,height:number){
  const small=window.innerWidth<=730, pad=small?36:47, line=small?24:30
  const top=width<=460?(window.innerHeight<=735?103:114):116
  const selected=candidates.filter(p=>ids.includes(p.id))
  const taken:Box[]=candidates.map(p=>{
    const [x,y]=screen(p),r=ids.includes(p.id)?(small?19:24):(small?14:17)
    return [x-r,y-r,2*r,2*r]
  })
  const labels=new Map<string,{below:boolean,shift:number}>()
  for(const p of selected){
    const [x,y]=screen(p)
    const size=Math.min(160,nameTag(p).length*(small?11:13)+(small?16:24))
    position:for(const below of [false,true]){
      const y0=below?y+pad-(small?16:20):y-pad+(small?16:20)-line
      if(y0<top||y0+line>height-58)continue
      for(const offset of [0,-12,12,-22,22,-36,36]){
        const left=Math.max(5,Math.min(width-size-5,x-size/2+offset))
        const shift=Math.round(left+size/2-x)
        if(Math.abs(shift)>size/2-6||left+size>width-57&&y0>height-300)continue
        if(taken.some(([a,b,w,h])=>left<a+w&&left+size>a&&y0<b+h&&y0+line>b))continue
        labels.set(p.id,{below,shift})
        taken.push([left-4,y0-3,size+8,line+6])
        break position
      }
    }
  }
  return labels
}

// Keep removed geometry for the exit only. A rapid toggle reuses the node,
// so there are never two live markers for one site.
function useDissolve<T extends {key:string}>(items:T[]){
 const previous=useRef(items)
 const reduced=useReducedMotion()
 const [expiry,expire]=useState(0)
 // Include departing keys in the very first commit. Recreating them one
 // layout effect later loses their opacity when a toggle is reversed.
 const removed=useMemo(()=>{
   if(reduced||previous.current===items)return []
   const keys=new Set(items.map(item=>item.key))
   return previous.current.filter(item=>!keys.has(item.key))
 },[items,reduced,expiry])
 useLayoutEffect(()=>{
   previous.current=items
   if(!removed.length)return
   const timer=window.setTimeout(()=>expire(t=>t+1),ms.fast+25)
   return ()=>clearTimeout(timer)
 },[items,removed])
 return useMemo(()=>[...items.map(item=>({...item,leaving:false})),
   ...removed.map(item=>({...item,leaving:true}))],[items,removed])
}

// All map layers read the same camera. A new gesture interrupts at the
// rendered position; rapid button/wheel events accumulate the intended zoom.
function useCamera(active:boolean){
 const [{camera,moving},setCamera]=useState({camera:home,moving:false})
 const destination=useRef(home),animation=useRef(0)
 const reduced=useReducedMotion()
 const stop=()=>{
   if(animation.current){
     cancelAnimationFrame(animation.current)
     animation.current=0
     setCamera({camera,moving:false})
   }
   destination.current=camera
 }
 function moveTo(next:typeof home,ms=0){
   if(next.x===camera.x&&next.y===camera.y&&next.scale===camera.scale){stop();return}
   cancelAnimationFrame(animation.current)
   destination.current=next
   if(!ms||!active||isReduced()){
     animation.current=0
     setCamera({camera:next,moving:false})
     return
   }
   const from=camera,start=performance.now()
   function tick(now:number){
     const t=Math.min(1,Math.max(0,(now-start)/ms))
     const blend=t===1?1:ms>250&&next.scale>=from.scale?springEase(t):1-(1-t)**3
     const lerp=(a:number,b:number)=>a+(b-a)*blend
     setCamera({moving:t<1,camera:t===1?next:{
       scale:lerp(from.scale,next.scale),x:lerp(from.x,next.x),y:lerp(from.y,next.y)
     }})
     animation.current=t<1?requestAnimationFrame(tick):0
   }
   animation.current=requestAnimationFrame(tick)
 }
 useLayoutEffect(()=>{
   if((reduced||!active)&&animation.current){cancelAnimationFrame(animation.current);animation.current=0;setCamera({camera:destination.current,moving:false})}
 },[active,reduced])
 useLayoutEffect(()=>()=>cancelAnimationFrame(animation.current),[])
 return {camera,moving,stop,moveTo,destination}
}

function splitPath(points:Pair[],via:Pair){
 // Legacy responses have only a joined path. Split at an actual vertex.
 let cut=0,min=Infinity
 points.forEach(([x,y],i)=>{
   const d=Math.hypot(x-via[0],y-via[1])
   if(d<min){min=d;cut=i}
 })
 return cut>0&&cut<points.length-1?[points.slice(0,cut+1),points.slice(cut)]:[points]
}
// Allocate the trace by ground distance, not screen pixels. Zooming or moving
// the camera must not restart either leg or desynchronise the three badges.
const traceTime=680
function traceSplit(legs:Pair[][]){
 if(legs.length!==2)return traceTime
 const [a,b]=legs.map(path=>path.reduce((total,p,i)=>i?total+distance(pointAt(path[i-1]),pointAt(p)):0,0))
 return Math.round(traceTime*Math.min(.78,Math.max(.22,a/(a+b||1))))
}
function RouteLine({legs,split,project}:{legs:Pair[][],split:number,project:(leg:Pair[])=>string}){
 return <g className="route-line">{legs.map((leg,i)=>
   <g key={i} style={{'--line-delay':(i?split:0)+'ms','--line-time':(i?traceTime-split:split)+'ms'} as CSSProperties}>
    <polyline points={project(leg)} pathLength="1" stroke="white" strokeWidth="8"/>
    <polyline points={project(leg)} pathLength="1" stroke="#2068ee" strokeWidth="4.5"/>
   </g>
 )}</g>
}

export default function MapView(){
 const {data,opening,mapEpoch,config,active,modal,mode,routeId,routeAttempt,show,run,toast,visible,pending,busy,task,taskSource,hovered,temp,panel,focus,view,topic,tour,deltaAgainst='baseline'}=useApp()
 const bundle=(opening??data)!,{network:n,settings:s,result:r}=bundle
 const demo=n.source==='demo',selected=currentPlan(bundle).ids,profile=profileFor(n)
 const Shop=n.customProfile?Store:n.industry==='coffee'?Coffee:n.industry==='tea'?CupSoda:Store
 const tally=useApp(s=>s.tally)
 const scope=useApp(s=>s.heatScope)??'all'
 const setScope=(heatScope:HeatScope)=>ui({heatScope})
 const scene=useMemo(()=>buildScene(bundle,topic,scope,deltaAgainst,focus,tally),[bundle,topic,scope,deltaAgainst,focus,tally])
 const [exploring,setExploring]=useState(false)
 // A rapid reopen gets a fresh search, even during the old panel's fade-out.
 const [searchEpoch,nextSearch]=useState(0)
 const searchPanel=useExit(exploring?searchEpoch:undefined)
 const searchButton=useRef<HTMLButtonElement>(null)
 const closeExplorer=useCallback(()=>{
   setExploring(false)
   searchButton.current?.focus({preventScroll:true})
 },[])
 const [indoor,setIndoor]=useState<IndoorRequest>()
 const indoorCard=useExit(indoor)
 const exitIndoor=useRef<HTMLButtonElement>(null)
 const indoorKeyboard=useRef(false)
 const [floorStatus,setFloorStatus]=useState<'loading'|'ready'>('loading')
 const [labelsReady,setLabelsReady]=useState(false)
 const [session,setSession]=useState<AMapSession>()
 const [relief,setRelief]=useState(true)
 const [panning,setPanning]=useState(false)
 const [satellite,setSatellite]=useState(false),[flat,setFlat]=useState(false)
 const [native,setNative]=useState<OverlayStatus>({route:false,circle:false,loca:false})
 const [locaState,setLocaState]=useState<'pending'|'available'|'fallback'>('pending')
 const managerRef=useRef<NativeScene>()
 const areaMode=topic==='amenities'||topic==='rivals'
 const reduced=useReducedMotion()
 const venue=[n.source,n.city,n.area].join('|')
 const canvas=useRef<HTMLCanvasElement>(null),box=useRef<HTMLDivElement>(null),host=useRef<HTMLDivElement>(null)
 const [size,setSize]=useState([800,720]),[w,h]=size
 const {camera,moving:traveling,stop,moveTo,destination}=useCamera(view==='desk'&&(panel==='map'||!window.matchMedia('(max-width:1000px)').matches))
 const [layers,setLayers]=useState<Record<Group,boolean>>({candidates:true,stores:true,exits:true,offices:true,competitors:false,amenities:false,reach:true,flow:false})
 const [menu,setMenu]=useState(false),[dragged,setDragged]=useState<Preview>(),[rect,setRect]=useState<Box>()
 const [cursor,setCursor]=useState<Pair>()
 const menuButton=useRef<HTMLButtonElement>(null),menuPanel=useRef<HTMLDivElement>(null)
 const layerMenu=useExit(menu?true:undefined),hint=useExit(mode==='pan'?undefined:mode)
 const map=useRef<any>()
 const [,paint]=useState(0)
 const viewport=useRef<MapViewport>()
 const [loaded,setLoaded]=useState(false)
 const ready=demo||loaded
 const mapNotice=useExit(ready?undefined:'正在加载高德地图')
 useActivity(!ready)
 const scan=useExit(task==='analyze'?taskSource??task:!ready?'basemap':undefined)
 // Starting analysis closes the editor and clears temp. Keep only its visual
 // anchor until the committed network supplies the actual new marker.
 const [addition,setAddition]=useState<Point>()
 const adding=task==='analyze'&&taskSource==='add'
 useLayoutEffect(()=>{if(!adding)setAddition(temp)},[adding,temp])
 const drag=useRef<Gesture>(),rollback=useRef<Animation>()
 const revision=useRef(0)
 // Keep the northernmost labels below the floating toolbar, even at 320px.
 const short=h<300
 const {baseScale,padding}=viewportMetrics(w,h), k=baseScale*camera.scale
 const dx=w/2-486*k+camera.x,dy=h/2-418*k+padding+camera.y
 const points=useMemo(()=>allPoints(n),[n])
 const sub=points.find(p=>p.id===active)
 const route=r.routes.find(p=>p.id===routeId)
 const tripKey=route&&sub?[venue,route.id,locationKey(sub),routeAttempt].join('|'):''
 const trip=useMemo<[Point,Point,Point]|undefined>(()=>{
   if(modal!=='route'||!route||!sub)return
   const a=n.exits.find(p=>p.id===route.exit),b=n.offices.find(p=>p.id===route.office)
   if(a&&b)return [a,sub,b]
 },[modal,n,route,sub])
 // The decision engine accepts a review only for the exact three anchors.
 // Its saved times are sufficient for reopening the review, without a paid search.
 const saved=useMemo(()=>{
   if(demo||!trip||!route?.reviewed?.includes(trip[1].id))return
   const coords=pointSignature(trip)
   return s.reviews?.find(r=>r.exit===trip[0].id&&r.site===trip[1].id&&r.office===trip[2].id&&r.coords===coords)
 },[demo,trip,route,s.reviews])
 const [refresh,setRefresh]=useState<{key:string}>()
 const requestRoute=!saved||refresh?.key===tripKey
 function refreshRoute(){
   setTrack(undefined)
   setHighlight(undefined)
   ui({evidence:undefined,routeError:undefined})
   setRefresh({key:tripKey})
 }
 const demoPaths=useMemo(()=>{
   if(!demo||!trip)return
   const leg=(a:Point,b:Point)=>walk(xy(a),xy(b)).map(([x,y])=>coord(geo(x,y)))
   return {first:leg(trip[0],trip[1]),second:leg(trip[1],trip[2]),direct:leg(trip[0],trip[2])}
 },[demo,trip])
 const [highlight,setHighlight]=useState<RouteFocus>()
 const [track,setTrack]=useState<Track>()
 const routeTrack=useMemo(()=>trip&&track?.key===tripKey?
   {...track,highlight:highlight?.path}:undefined,[trip,track,tripKey,highlight])
 const reviewPath=useMemo(()=>highlight?.path??(demoPaths?
   [...demoPaths.first,...demoPaths.second,...demoPaths.direct]:
   routeTrack?.path.concat(routeTrack.direct?.path??[])??trip?.map(coord)),[demoPaths,routeTrack,highlight,trip])
 const hideAnalysis=exploring||!!indoor||!!trip
 useLayoutEffect(()=>{setHighlight(undefined)},[tripKey])
 useEffect(()=>{if(modal==='route'&&!trip)show()},[trip,modal,show])
 useLayoutEffect(()=>{
  const ob=new ResizeObserver(([e])=>{
   const {width,height}=e.contentRect
     if(width&&height)setSize(old=>old[0]===width&&old[1]===height?old:[width,height])
  })
  ob.observe(box.current!);return ()=>ob.disconnect()
 },[])
 // The dock changes the grid in one commit. Preserve the world-to-screen
 // transform for that frame, then let fitReview ease toward the new framing.
 function viewportOrigin(){
   // Offset geometry excludes transforms on an entering page or mobile tab.
   const el=box.current!,column=el.parentElement!
   return {left:el.offsetLeft+column.offsetLeft,top:el.offsetTop+column.offsetTop}
 }
 function alignViewport(before:ReturnType<typeof viewportOrigin>){
   if(!box.current||reduced||!demo)return false
   const {width,height}=box.current.getBoundingClientRect()
   const {left,top}=viewportOrigin()
   if(!width||!height||(width===w&&height===h))return false
   const next=viewportMetrics(width,height)
   setSize([width,height])
   moveTo({scale:k/next.baseScale,x:dx+before.left-left-width/2+486*k,
     y:dy+before.top-top-height/2+418*k-next.padding})
   return true
 }
 function beforeResize(){
   if(!demo||reduced||!box.current)return
   const before=viewportOrigin()
   return ()=>{alignViewport(before)}
 }
 useLayoutEffect(()=>{
   moveTo(home);setDragged(undefined);setMenu(false)
   return ()=>{revision.current++;rollback.current?.cancel()}
 },[venue])
 useLayoutEffect(()=>{
   if(!demo||!canvas.current)return
   const end=destination.current,zoom=baseScale*end.scale
   drawStreets(canvas.current,w,h,k,dx,dy,relief,panning||traveling,traveling?{
     k:zoom,x:w/2-486*zoom+end.x,y:h/2-418*zoom+padding+end.y
   }:undefined)
 },[demo,w,h,k,dx,dy,relief,panning,traveling])
 function screen(p:Coordinate):Pair{
   if(demo){const [x,y]=xy(p);return [dx+k*x,dy+k*y]}
   const a=viewport.current?.project(p)
   return a?[a.x,a.y]:[-500,-500]
 }
 const projection=useRef(screen)
 useLayoutEffect(()=>{projection.current=screen})
 function toGeo(x:number,y:number){
  if(demo)return geo((x-dx)/k,(y-dy)/k)
  const {lng,lat}=viewport.current!.unproject(x,y);return {lng,lat}
 }
 function fit(initial=false){
  rollback.current?.cancel()
  if(!initial)ui({focus:undefined})
  if(demo){moveTo(home,340);return}
  const height=host.current?.clientHeight||h
  const top=Math.min(168,Math.max(105,Math.round(height*.29)))
  const bottom=Math.min(118,Math.max(70,Math.round(height*.21)))
  viewport.current?.fit([...n.exits,...n.offices,...n.candidates,...n.stores],initial||isReduced(),[top,64,bottom,54])
 }
 useLayoutEffect(()=>{
  if(demo)return
  const controller=new AbortController()
  const {signal}=controller
  let raf=0
  const update=()=>{
    if(signal.aborted||raf)return
    raf=requestAnimationFrame(()=>{raf=0;if(!signal.aborted)paint(v=>v+1)})
  }
  const point=n.center?pointAt(n.center):points[0]
  const key=config?.jsKey??''
  if(!point||!key){
    useApp.getState().mapReady(mapEpoch,new OnlineError('在线地图缺少点位或 JS API Key。','config'))
    return
  }
  const events=['mapmove','zoomchange','resize','rotatechange','pitchchange','viewchange','moveend']
  openMap(host.current!,key,[point.lng,point.lat],signal,!isReduced()).then(instance=>{
    if(signal.aborted)return
    const {map:inst,view}=instance
    map.current=inst
    viewport.current=view
    events.forEach(event=>inst.on(event,update))
    const manager=nativeScene(instance)
    managerRef.current=manager
    setSession(instance);setFlat(!instance.three)
    fit(true);setLoaded(true);update()
    useApp.getState().mapReady(mapEpoch)
    manager.load().then(()=>{
      if(!signal.aborted)setLocaState('available')
    }).catch(()=>{
      if(!signal.aborted){
        setLocaState('fallback')
        toast('Loca 暂不可用，已切换为简化图层，仍可复核高德步行路线。','warning')
      }
    })
  }).catch(error=>{
    if(!signal.aborted)useApp.getState().mapReady(mapEpoch,error instanceof OnlineError?error:
      new OnlineError('高德地图初始化失败，请重新核对地图配置。','map'))
  })
  return ()=>{
    cancelAnimationFrame(raf)
    events.forEach(event=>map.current?.off?.(event,update))
    try{managerRef.current?.dispose()}finally{
      managerRef.current=undefined
      controller.abort()
      map.current=undefined;viewport.current=undefined
    }
  }
 },[mapEpoch])
 useEffect(()=>{
  if(!session)return
  session.map.setStatus({dragEnable:mode==='pan',animateEnable:!reduced})
 },[session,mode,reduced])
 useLayoutEffect(()=>{
   if(!session||demo)return
   return onIndoorRequest(request=>{
     const state=useApp.getState()
     if(state.mapEpoch!==mapEpoch||state.busy||state.pending||state.opening)return
     indoorKeyboard.current=!!document.activeElement?.matches(':focus-visible')
     setMenu(false);setExploring(false)
     if(managerRef.current?.satellite(false))setSatellite(false)
     show()
     ui({view:'desk',panel:'map',focus:undefined})
     setFloorStatus('loading')
     setIndoor(request)
   })
 },[session,demo,mapEpoch,show])
 useLayoutEffect(()=>{
   if(!indoorKeyboard.current)return
   if(indoor)exitIndoor.current?.focus({preventScroll:true})
   else{
     indoorKeyboard.current=false
     if(view==='desk'&&!modal)searchButton.current?.focus({preventScroll:true})
   }
 },[indoor])
 useLayoutEffect(()=>{
   if(!session||!indoor)return
   const {map,buildings}=session
   const pitch=map.getPitch?.(),rotation=map.getRotation?.()
   map.setPitch?.(0,true);map.setRotation?.(0,true)
   buildings?.hide?.()
   map.setZoomAndCenter?.(18.7,session.frame.Array.from(coord(indoor.point)),true)
   const remove=indoorLayer(session,indoor,ok=>{
     if(ok){setFloorStatus('ready');return}
     setIndoor(undefined)
     fit()
     toast('室内图未能确认，已恢复室外地图和点位。请到店核实楼层与入口。','warning')
   })
   return ()=>{
     remove()
     if(!session.frame.document)return
     buildings?.show?.()
     if(pitch!=null)map.setPitch?.(pitch,true)
     if(rotation!=null)map.setRotation?.(rotation,true)
   }
 },[session,indoor])
 useEffect(()=>{
   if(!indoor)return
   if(busy||modal||view!=='desk'){setIndoor(undefined);return}
   const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){setIndoor(undefined);fit()}}
   const sdk=session?.frame.document
   document.addEventListener('keydown',close)
   sdk?.addEventListener('keydown',close)
   return ()=>{
     document.removeEventListener('keydown',close)
     sdk?.removeEventListener('keydown',close)
   }
 },[indoor,session,busy,modal,view])
 useLayoutEffect(()=>{
   const clear=!hideAnalysis&&session&&topic==='overview'?
     labelPoints(session,layers.exits?n.exits:[],layers.offices?n.offices:[]):undefined
   setLabelsReady(!!clear)
   return clear
 },[hideAnalysis,n,session,layers.exits,layers.offices,topic])
 useLayoutEffect(()=>{
   if(!session||!managerRef.current)return
   const status=managerRef.current.render({scene,track:routeTrack,reach:layers.reach,reduced,exploring:hideAnalysis})
   setNative(old=>old.route===status.route&&old.circle===status.circle&&old.loca===status.loca?old:status)
 },[session,locaState,scene,routeTrack,layers.reach,reduced,hideAnalysis])
 useEffect(()=>{
   if(!session)return
   const compact=window.matchMedia('(max-width:1000px)')
   const play=()=>managerRef.current?.setAnimation(!reduced&&!document.hidden&&view==='desk'&&(!compact.matches||panel==='map'))
   document.addEventListener('visibilitychange',play)
   compact.addEventListener('change',play)
   play()
   return ()=>{
     document.removeEventListener('visibilitychange',play)
     compact.removeEventListener('change',play)
     managerRef.current?.setAnimation(false)
   }
 },[session,reduced,view,panel,scene,routeTrack,locaState,layers.reach,hideAnalysis])
 function fly(point:Coordinate,close=false){
   if(demo){
     const [x,y]=xy(point),scale=close?2.05:areaMode?Math.min(2.3,Math.max(.85,Math.min(w-48,h-210)/(460*baseScale))):1.43,unit=baseScale*scale
     const offset=exploring&&w<570?-Math.min(h*.14,52):0
     moveTo({scale,x:(486-x)*unit,y:(418-y)*unit-padding+offset},410)
   }else if(session){
     session.map.setZoomAndCenter?.(close?17.8:16,session.frame.Array.from(coord(point)),isReduced(),480)
   }
 }
 function street(){
   if(!session?.three)return
   session.map.setPitch?.(55,reduced,400);session.map.setRotation?.(-15,reduced,400)
   setFlat(false)
   if(scene.target)fly(scene.target,true)
 }
 const priorTopic=useRef(topic)
 useLayoutEffect(()=>{
   if(!ready||view!=='desk'||indoor||trip)return
   const switched=priorTopic.current!==topic
   priorTopic.current=topic
   if(!focus){
     if(switched)fit()
     return
   }
   const next=points.find(p=>p.id===focus.id)
   if(next)fly(next,topic==='value'||focus.site!==focus.id&&!!focus.site)
 },[ready,focus,view,topic])
 function fitReview(){
   if(!reviewPath?.length)return
   const top=Math.min(82,h*.28),bottom=Math.min(demo?42:76,h*.21)
   if(!demo){
     const stride=Math.max(1,Math.floor(reviewPath.length/60))
     const sample=reviewPath.filter((_,i)=>i%stride===0||i===reviewPath.length-1).map(pointAt)
     if(!highlight&&trip)sample.push(...trip)
     session?.view.fit(sample,isReduced(),[top,64,bottom,36],highlight?19:18)
     return
   }
   const path=reviewPath.map(p=>xy(pointAt(p)))
   const xs=path.map(p=>p[0]),ys=path.map(p=>p[1])
   const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys)
   const scale=Math.min(3.6,Math.max(.62,Math.min((w-106)/(r-l||1),(h-top-bottom-44)/(b-t||1))/baseScale))
   const unit=baseScale*scale
   moveTo({scale,x:(486-(l+r)/2)*unit-12,y:(418-(t+b)/2)*unit-padding+(top-bottom)/2},320)
 }
 const reviewing=useRef(false)
 const reviewBounds=useRef<ReturnType<typeof viewportOrigin>>()
 useLayoutEffect(()=>{
   if(trip&&demo&&view==='desk')reviewBounds.current=viewportOrigin()
   if(!trip&&reviewing.current&&view==='desk'&&!indoor){
     const before=reviewBounds.current
     reviewBounds.current=undefined
     if(before&&alignViewport(before))return
     const target=points.find(p=>p.id===focus?.id)
     if(target)fly(target,topic==='value'||!!focus?.site&&focus.site!==target.id)
     else fit()
   }
   reviewing.current=!!trip
   if(trip&&reviewPath&&view==='desk')fitReview()
 },[session,reviewPath,trip,w,h,view])
 useEffect(()=>{
  setTrack(undefined)
  if(demo||!route||!sub||!trip||!requestRoute)return
  const controller=new AbortController()
  const reveal=presentation(200,controller.signal)
  const current=()=>{
   const state=useApp.getState()
   return !controller.signal.aborted&&state.modal==='route'&&state.routeAttempt===routeAttempt&&
     state.routeId===route.id&&state.active===sub.id&&state.data?.network===n
  }
  // Name and id are required by the local Point schema. Use role names instead
  // of a user's private branch names. Walking only needs location and POI hints.
  const anchors=trip.map(({lng,lat,poiId,indoor,anchor},i)=>({
    id:['start','site','end'][i],name:['起点','门店','终点'][i],lng,lat,
    // A POI hint could snap a deliberately selected exit back to its entrance.
    poiId:i===1&&anchor==='exit'?undefined:poiId||undefined,indoor:indoor?{cpid:indoor.cpid}:undefined
  }))
  onlineApi<RouteEvidence>('route',{points:anchors,compareDirect:true},controller.signal).then(async v=>{
   if(!current())return
   if(!Array.isArray(v?.path)||v.path.length<2||v.path.some(p=>!Array.isArray(p)||!Number.isFinite(p[0])||!Number.isFinite(p[1]))||
     !Number.isFinite(v.seconds)||!Number.isFinite(v.meters)||![v.steps,v.tools,v.warnings].every(Array.isArray)){
     throw new Error('步行路线数据不完整，请重新复核。')
   }
   const valid=(leg:Leg)=>Array.isArray(leg?.path)&&leg.path.length>1&&leg.path.every(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1]))
   if(v.direct&&!valid(v.direct))v.direct=null
   if(!Array.isArray(v.legs)||v.legs.length!==2||!v.legs.every(valid))v.legs=undefined
   setTrack({key:tripKey,path:v.path,legs:v.legs,direct:v.direct})
   await reveal()
   if(!current())return
   ui({evidence:v,routeError:undefined})
  }).catch(e=>{
    if(current())ui({routeError:e instanceof TypeError?'无法连接步行路线服务，请检查网络后重试。':
      e instanceof SyntaxError?'步行路线响应不完整，请重试。':e?.message||'步行路线复核失败，请重试。'})
  })
  return ()=>controller.abort()
 },[tripKey,n,routeAttempt,modal,refresh,requestRoute])
 function zoom(factor:number,px=w/2,py=h/2,wheel=false){
  if(drag.current)return
  rollback.current?.cancel()
  if(!demo){if(factor>1)map.current?.zoomIn(isReduced());else map.current?.zoomOut(isReduced());return}
  const c=destination.current
  const scale=zoomScale(c.scale*factor),ratio=scale/c.scale
  if(scale===c.scale)return
  moveTo({scale,x:(c.x+w/2-px)*ratio-w/2+px,y:(c.y+h/2+padding-py)*ratio-h/2+py-padding},wheel?175:310)
 }
 function local(e:PE):Pair{
   const b=box.current!.getBoundingClientRect()
   return [e.clientX-b.left,e.clientY-b.top]
 }
 function clearHover(id:string){
   if(useApp.getState().hovered===id)ui({hovered:undefined})
 }
 function hoverCandidate(id:string){
   if(!drag.current&&!modal&&mode==='pan')ui({hovered:id})
 }
 function release(){
   const gesture=drag.current
   drag.current=undefined
   // Repaint fractional street coordinates exactly on release or cancellation.
   if(gesture?.moved)setPanning(false)
   if(gesture)releaseContact(gesture)
   if(gesture?.second)releaseContact(gesture.second)
   setRect(undefined);setCursor(undefined)
 }
 function cancel(){
   const gesture=drag.current
   release()
   if(!gesture)return
   if(gesture.id)clearHover(gesture.id)
   // The window listener can predate both the drag and the current camera.
   // Use the last rendered preview and the live projection for cancellation.
   if(gesture.preview){
     const {at,point}=gesture.preview
     rewind(gesture.target,at,projection.current(point))
   }
 }
 useLayoutEffect(()=>{
   cancel()
   // A released pin can still be awaiting analysis when the user restores
   // the sample or leaves the map. Its late reply must not move the new pin.
   if(view!=='desk'||task==='restore'||(panel!=='map'&&window.matchMedia('(max-width:1000px)').matches)){
     revision.current++;rollback.current?.cancel();setDragged(undefined)
   }
   if(view!=='desk'||modal||mode!=='pan'||busy){setMenu(false);setExploring(false)}
 },[view,panel,modal,mode,venue,busy,pending,task])
 useEffect(()=>{
   if(view!=='desk')return
   const escape=(e:KeyboardEvent)=>{
     if(e.key!=='Escape'||useApp.getState().modal)return
     if(menu){setMenu(false);menuButton.current?.focus();return}
     cancel()
     if(mode!=='pan')ui({mode:'pan'})
   }
   const outside=(e:PointerEvent)=>{
     if(menu&&!menuPanel.current?.contains(e.target as Node)&&!menuButton.current?.contains(e.target as Node))setMenu(false)
   }
   window.addEventListener('blur',cancel)
   document.addEventListener('keydown',escape)
   document.addEventListener('pointerdown',outside,true)
   return ()=>{
     window.removeEventListener('blur',cancel)
     document.removeEventListener('keydown',escape)
     document.removeEventListener('pointerdown',outside,true)
   }
 },[menu,mode,view])
 function cancelPointer(e:PE){
   const d=drag.current
   if(d&&(e.pointerId===d.pointer||e.pointerId===d.second?.pointer))cancel()
 }
 function down(e:PE,id?:string){
   if(e.button!==0||(!demo&&!loaded))return
   const d=drag.current
   const target=e.currentTarget as HTMLElement
   const touch=e.pointerType==='touch'
   if(d){
     // Only the synthetic map handles touch. Online maps own their gestures.
     if(!demo||mode!=='pan'||!touch||!d.touch||d.second||e.pointerId===d.pointer)return
     const at=local(e)
     target.setPointerCapture(e.pointerId)
     if(d.preview)rewind(d.target,d.preview.at,projection.current(d.preview.point))
     if(d.id)clearHover(d.id)
     drag.current={...d,id:undefined,preview:undefined,moved:true,x:camera.x,y:camera.y,
       second:{target,pointer:e.pointerId,at,...fingers(d.touch,at),scale:camera.scale}}
     setPanning(true)
     return
   }
   if((busy||pending||tour)&&(id||mode!=='pan'))return
   if(!demo&&!id&&mode==='pan')return
   stop();rollback.current?.cancel()
   e.stopPropagation()
   target.setPointerCapture(e.pointerId)
   const origin=local(e),point=points.find(p=>p.id===id)
   const [x,y]=point?screen(point):origin
   drag.current={pointer:e.pointerId,target,origin,offset:[x-origin[0],y-origin[1]],x:camera.x,y:camera.y,id,
     touch:touch?origin:undefined,moved:false}
   setMenu(false)
   if(mode==='add')setCursor(origin)
 }
 function onWater([x,y]:Pair){return demo&&(y-dy+.65*(x-dx))/k>1100}
 const invalid=(p:Pair)=>!inside(p,[0,0,w,h])||onWater(p)
 function hit(area:Box){return n.candidates.filter(p=>inside(screen(p),area)).map(p=>p.id)}
 function move(e:PE){
   const d=drag.current
   if(!d){
     if(mode==='add')setCursor((e.target as HTMLElement).classList.contains('surface')?local(e):undefined)
     return
   }
   const second=d.second
   if(d.pointer!==e.pointerId&&second?.pointer!==e.pointerId)return
   const here=local(e)
   if(d.pointer===e.pointerId&&d.touch)d.touch=here
   if(second&&d.touch){
     if(e.pointerId===second.pointer)second.at=here
     // Scale about the original midpoint and follow its translation, including
     // at the zoom limits. The same projection drives every marker and layer.
     const {center:[x,y],span}=fingers(d.touch,second.at)
     const scale=zoomScale(second.scale*span/second.span),ratio=scale/second.scale
     moveTo({scale,x:(d.x+w/2-second.center[0])*ratio+x-w/2,
       y:(d.y+h/2+padding-second.center[1])*ratio+y-h/2-padding})
     return
   }
   const [x,y]=here,[a,b]=d.origin
   if(!d.moved){
     if(Math.hypot(a-x,b-y)<4)return
     d.moved=true
     if(demo&&mode==='pan'&&!d.id)setPanning(true)
   }
   if(mode==='box')setRect(frame(d.origin,[x,y]))
   else if(mode==='add')setCursor([x,y])
   else if(d.id&&!busy&&!pending){
     const point=n.candidates.find(p=>p.id===d.id)
     if(!point)return
     const at:Pair=[x+d.offset[0],y+d.offset[1]]
     d.preview={point,at}
     setDragged({id:d.id,at,invalid:invalid(at)})
   }else if(demo&&!d.id)moveTo({...camera,x:d.x+x-a,y:d.y+y-b})
 }
 function rewind(el:HTMLElement,from:Pair,to:Pair){
   setDragged(undefined)
   rollback.current=play(el,[
     {translate:(from[0]-to[0])+'px '+(from[1]-to[1])+'px'},
     {translate:'0px 0px'}
   ],340,'cubic-bezier(.2,.85,.27,1.08)')
 }
 async function finish(e:PE){
   const d=drag.current
   if(!d||d.pointer!==e.pointerId&&d.second?.pointer!==e.pointerId)return
   if(d.second&&d.touch){
     move(e)
     const first=e.pointerId===d.pointer
     const {target,pointer}=first?d.second:d
     const origin=first?d.second.at:d.touch
     const {x,y}=destination.current
     // The remaining finger continues panning. It cannot click or edit a pin.
     drag.current={target,pointer,origin,offset:[0,0],x,y,touch:origin,moved:true}
     releaseContact(first?d:d.second)
     return
   }
   const end=local(e)
   release()
   if(demo&&d.moved&&!d.id&&mode==='pan'){
     // Pointerup may carry a newer coordinate than the last coalesced move.
     moveTo({...camera,x:d.x+end[0]-d.origin[0],y:d.y+end[1]-d.origin[1]})
   }
   if(tour)return
   if(mode==='box'){
    const ids=hit(frame(d.origin,end))
    ui({mode:'pan',hovered:undefined})
    if(ids.length){ui({visible:ids,panel:'result'});show('comparison')}else toast('选区没有候选点，请重新框选','warning')
    return
   }
   const original=n.candidates.find(p=>p.id===d.id)
   if(d.id&&!d.moved){
    if(areaMode&&original&&scene.target?.id!==d.id){ui({focus:{id:d.id,site:d.id}});return}
    show(original?'site':'point',d.id);return
   }
   if(mode==='pan'&&(!original||busy||pending))return
   const at:Pair=mode==='add'?end:[end[0]+d.offset[0],end[1]+d.offset[1]]
   if(invalid(at)){
     if(original&&mode==='pan')rewind(d.target,at,screen(original))
     toast(onWater(at)?'请在示意图的陆地区域选点':'请在地图范围内放置点位','warning')
     return
   }
   const p=toGeo(...at)
   if(original&&mode==='pan'){
     const moved=demo?{...original,...p}:{id:original.id,...p,rent:original.rent,name:'自选点 '+original.id}
     const seq=++revision.current
     setDragged({id:original.id,at,waiting:moved})
     const ok=await run({source:'move',network:{...n,candidates:n.candidates.map(v=>v.id===original.id?moved:v)}})
     if(seq!==revision.current)return
     const current=useApp.getState()
     if(!d.target.isConnected||current.task==='restore'||(!ok&&current.data?.network!==n)){
       setDragged(undefined);return
     }
     if(!ok){rewind(d.target,projection.current(moved),projection.current(original));return}
     setDragged(undefined)
     play(d.target.querySelector('b'),[{scale:'.92'},{scale:'1.13',offset:.5},{scale:'1'}],310)
     return
   }
   const id='ABCDEFGHIJKLMNOPQRST'.split('').find(i=>!n.candidates.some(q=>q.id===i))
   if(!id){ui({mode:'pan'});toast('最多支持 20 个候选点','warning');return}
   ui({temp:{...p,id,name:'自选点 '+id,rent:demo?25000:config?.amap?.options.rent??25000}});show('add')
 }
 function line(x:string,y:string,z:string){
   const [a,b,c]=[x,y,z].map(id=>xy(points.find(p=>p.id===id)!))
   return [...walk(a,b),...walk(b,c).slice(1)]
 }
 const reach=useDissolve(useMemo(()=>demo&&layers.reach&&topic==='overview'&&!exploring?n.candidates
   .filter(p=>selected.includes(p.id))
   .map(p=>({key:locationKey(p),id:p.id,points:walkingBoundary(p)})):[],[demo,layers.reach,n.candidates,selected,topic,exploring]))
 const flow=useDissolve(useMemo(()=>demo&&layers.flow&&topic==='overview'&&!exploring?r.routes.flatMap(v=>{
   if(!scene.plan.covered.includes(v.id))return []
   const via=selected.filter(id=>v.via[id]!=null).sort((a,b)=>v.via[a]!-v.via[b]!)[0]
   return via?[{key:v.id+'-'+via,points:line(v.exit,via,v.office).join(' ')}]:[]
 }):[],[demo,layers.flow,n,r,scene,exploring]))
 const markers=useDissolve(useMemo(()=>groups.flatMap(group=>{
   if(indoor)return []
   if(trip)return n[group].filter(p=>trip.includes(p)).map(p=>({key:venue+group+p.id,p,group}))
   if(!layers[group]&&!(areaMode&&group===(topic==='amenities'?'amenities':'competitors')))return []
   if(group!=='candidates'&&(topic==='value'||areaMode&&group!=='stores'&&group!=='amenities'&&group!=='competitors'))return []
   const pool=areaMode&&(group==='competitors'||group==='amenities')?
    (topic==='rivals'?group==='competitors':group==='amenities')?scene.dots.map(d=>d.point):[]:group==='competitors'?showRivals(n.competitors):n[group]
   return pool.map(p=>({key:venue+group+p.id,p,group}))
 }).sort((a,b)=>Number(selected.includes(a.p.id))-Number(selected.includes(b.p.id))),[n,layers,selected,areaMode,scene,topic,trip,indoor]))
 const legs=useMemo(()=>demoPaths?[demoPaths.first,demoPaths.second]:
   trip&&routeTrack?routeTrack.legs?.map(leg=>leg.path)??splitPath(routeTrack.path,coord(trip[1])):[],
   [demoPaths,trip,routeTrack])
 const split=useMemo(()=>traceSplit(legs),[legs])
 const drawings=useDissolve(useMemo(()=>ready&&!hideAnalysis&&topic!=='overview'?
   [{key:[topic,scope,deltaAgainst,scope==='field'?tally?.slot:'',areaMode?scene.target?.id:''].join('/'),scene}]:[],
   [ready,hideAnalysis,topic,scope,deltaAgainst,tally,scene,areaMode]))
 const boxed=rect?hit(rect):[]
 const directPath=routeTrack?.direct?.path??demoPaths?.direct
 const projectPath=(path:Pair[])=>path.map(p=>screen(pointAt(p))).join(' ')
 const captions=captionLayout(n.candidates,selected,screen,w,h)
 const overview=()=>{
   if(indoor&&session){
     session.map.setZoomAndCenter?.(18.7,session.frame.Array.from(coord(indoor.point)),isReduced())
   }else if(trip){
     if(highlight)setHighlight(undefined)
     else fitReview()
   }else fit()
 }
 function selectTopic(next:Topic){
   setMenu(false);setExploring(false)
   const sameArea=areaMode&&(next==='amenities'||next==='rivals')
   const nextFocus=sameArea&&focus&&scene.target?{id:scene.target.id,site:scene.target.id}:undefined
   setLayers(old=>({...old,candidates:true}))
   ui({topic:next,focus:nextFocus,mode:'pan',heatScope:'all',deltaAgainst:next==='delta'?'other':deltaAgainst})
   if(next==='overview'&&topic==='overview')fit()
 }
 function toggleSatellite(){
   const next=!satellite
   if(managerRef.current?.satellite(next))setSatellite(next)
   else toast('卫星影像未能加载，已保留矢量底图。','warning')
 }
 function changeView(){
   if(!session?.three)return
   if(flat){street();return}
   session.map.setPitch?.(0,reduced,380);session.map.setRotation?.(0,reduced,380)
   setFlat(true)
 }
 const previewPoint=adding?addition:modal==='add'?temp:undefined
 const preview=previewPoint?screen(previewPoint):mode==='add'?cursor:undefined
 return <><div className={'mapview '+mode+(ready?' ready':'')+(pending?' recomputing':'')} ref={box}
   data-topic={topic} data-short={short||undefined} data-basemap={demo?'demo':satellite?'satellite':flat||indoor?'flat':'3d'}
   data-loca={demo?'offline':native.loca?'ready':locaState==='pending'?'pending':'fallback'} data-search={exploring||undefined}
   data-review={trip?'active':undefined} data-indoor={indoor?floorStatus:undefined}
   style={{'--scene-height':h+'px','--via-time':split+'ms','--trace-time':traceTime+'ms'} as CSSProperties}
   onPointerMove={move} onPointerUp={finish} onPointerLeave={()=>{if(!drag.current)setCursor(undefined)}}
   onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}
   onWheel={e=>{
     if(demo&&e.deltaY&&!(e.target as HTMLElement).closest('button:not(.pin),.layer-menu,.poi-panel,.scene-legend,.poi-draw-controls,.poi-draw')){
       const b=box.current!.getBoundingClientRect()
       zoom(e.deltaY<0?1.13:.885,e.clientX-b.left,e.clientY-b.top,true)
     }
   }}>
 {demo?<canvas ref={canvas} aria-label="杭州钱江新城合成街区示意图"/>:<div className="live-base" ref={host} aria-busy={!loaded}/>} 
 {scan.item&&<div className={'map-scan'+(scan.closing?' map-out':'')} data-operation={scan.item} aria-hidden="true"/>}
 <div className="surface" style={{pointerEvents:demo||mode!=='pan'?'auto':'none'}} onPointerDown={e=>down(e)}/>
 <svg className="map-overlay" width={w} height={h} aria-hidden="true">
  {demo&&!trip&&<g transform={'translate('+dx+' '+dy+') scale('+k+')'}>
   {reach.map(area=><polygon key={area.key} className={'reach-area'+(area.leaving?' map-out':'')+(area.id===dragged?.id?' stale-area':'')}
    points={area.points} fill="#12b888" fillOpacity=".125" stroke="#149c78" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" strokeWidth="1.7" strokeLinejoin="round"/>)}
   {flow.map((edge,i)=><polyline key={edge.key} className={'flow-line'+(edge.leaving?' map-out':'')}
    style={{animationDelay:edge.leaving?'0ms':Math.min(i*13,140)+'ms'}}
    points={edge.points} pathLength="1" fill="none" stroke="#00986d" opacity=".45" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>)}
  </g>}
  {!hideAnalysis&&drawings.map(layer=>layer.leaving&&!demo?null:
   <g className={'scene-drawing'+(layer.leaving?' map-out':'')} key={layer.key}>
    <SceneDrawing scene={layer.scene} project={screen} reduced={reduced||layer.leaving} compact={w<460||h<520}
      draw={demo||!native.loca} circle={demo||!native.circle}/>
   </g>)}
  {!demo&&!native.loca&&topic==='overview'&&layers.reach&&!hideAnalysis&&scene.dots.map(({point,value})=>{
    const [cx,cy]=screen(point)
    return <circle key={point.id} cx={cx} cy={cy} r={10+value*4} fill="#008569" opacity=".32"/>
  })}
  {!native.route&&<g className="review-lines" opacity={highlight?.path ? .42 : 1}>
    {directPath&&<polyline points={projectPath(directPath)} fill="none" stroke="#576574" strokeWidth="4" strokeDasharray="7 5"/>}
    {!!legs.length&&<RouteLine key={tripKey} legs={legs} split={split} project={projectPath}/>}
  </g>}
  {!native.route&&highlight&&<polyline key={highlight.id} className="leg-focus" pathLength="1" points={projectPath(highlight.path)} fill="none" stroke="#de6518"
    strokeWidth="7" strokeLinecap="round" strokeLinejoin="round"/>}
  {dragged&&n.candidates.filter(p=>p.id===dragged.id).map(p=>{
    const [x,y]=screen(p),[a,b]=dragged.waiting?screen(dragged.waiting):dragged.at
    return <g key={p.id} className={'pin-guide'+(dragged.invalid?' invalid':'')}>
     <line x1={x} y1={y} x2={a} y2={b} strokeDasharray="4 4" strokeWidth="2"/>
     <circle cx={x} cy={y} r="5" strokeWidth="2" fill="white"/>
    </g>
  })}
 </svg>
 {ready&&markers.map(({p,group,key,leaving})=>{
  if(indoor||trip&&!trip.includes(p))return null
  const moving=dragged?.id===p.id?dragged:undefined
  const [x,y]=moving?moving.waiting?screen(moving.waiting):moving.at:screen(p)
  const candidate=group==='candidates',pick=selected.includes(p.id),excluded=s.exclude.includes(p.id)||s.closed.includes(p.id)
  const offscreen=!moving&&!inside([x,y],[0,0,w,h])
  const linked=p.id===hovered,boxedIn=boxed.includes(p.id)
  const waypoint=route&&sub?(p.id===route.exit?'起':p.id===sub.id?'经':p.id===route.office?'终':''):''
  const caption=captions.get(p.id)
  const css=['pin',group,pick&&'best',(p.id===active||p.id===focus?.id)&&'focused',p.observed&&'observed',areaMode&&p.id===scene.target?.id&&'radius-center',excluded&&'excluded',
    candidate&&(rect?!boxedIn:visible&&!visible.includes(p.id))&&'dim',boxedIn&&'boxed-in',linked&&'linked',
    moving&&(moving.waiting?'map-wait':'is-moving'),moving?.invalid&&'invalid',leaving&&'map-out',
    offscreen&&'pin-offscreen',waypoint&&'waypoint',caption?.below&&'caption-below',!caption&&'no-caption'].filter(Boolean).join(' ')
  return <button key={key} title={p.name} aria-label={p.id+' '+p.name} aria-hidden={leaving||offscreen} aria-disabled={busy||pending||leaving||!!tour||!!trip}
    data-point-id={p.id} aria-busy={!!moving?.waiting} tabIndex={leaving||offscreen||trip?-1:0} onPointerDown={e=>down(e,p.id)}
    disabled={!!trip||!!tour}
   onPointerEnter={e=>{if(candidate&&e.pointerType!=='touch')hoverCandidate(p.id)}} onPointerLeave={()=>clearHover(p.id)}
   onFocus={e=>{if(candidate&&e.currentTarget.matches(':focus-visible'))hoverCandidate(p.id)}} onBlur={()=>clearHover(p.id)}
    onClick={e=>{if(e.detail===0&&!leaving&&!busy&&!pending)show(candidate?'site':'point',p.id)}}
    style={{left:x,top:y}} className={css}>
   {candidate?<><b>{p.id}</b><span className="pin-caption" aria-hidden="true"
    style={{'--label-shift':(caption?.shift??0)+'px'} as CSSProperties}>{nameTag(p)}</span></>:
    group==='stores'?<Shop size={15} strokeWidth={2.6}/>:group==='offices'?<><Building2 size={12}/>{!labelsReady&&(k>1.1||['O2','O5','O9','O11'].includes(p.id))&&<small>{p.name}</small>}</>:
    group==='exits'?<><TrainFront size={14} strokeWidth={2.5}/>{!labelsReady&&<small>{p.name.replaceAll(' ','')}</small>}</>:group==='amenities'?<Building size={13}/>:<Shop size={14}/>}
   {!candidate&&p.id===focus?.id&&<span className="focus-name">{p.name}</span>}
   {moving?.waiting&&<Spinner className="pin-spinner" size={17}/>}
   {waypoint&&<i key={tripKey} aria-hidden="true" className={'trip-step step-'+waypoint+(legs.length?' drawing':'')}>{waypoint}</i>}
  </button>
 })}
 {preview&&<div aria-hidden="true" className={'drop-preview'+(!adding&&invalid(preview)?' invalid':'')+(previewPoint?' placed':'')+(adding?' map-wait':'')}
   style={{left:preview[0],top:preview[1]}}>{previewPoint?.id||<Plus size={19}/>}
   {adding&&<Spinner className="pin-spinner" size={17}/>}
 </div>}
 {rect&&<div className="box-drag" style={{left:rect[0],top:rect[1],width:rect[2],height:rect[3]}}/>}
 {!demo&&mapNotice.item&&<div className={'map-waiting'+(mapNotice.closing?' map-out':'')} role="status" aria-hidden={mapNotice.closing}>
    <Spinner size={17}/><span>{mapNotice.item}</span>
 </div>}
 {!indoor&&!trip&&<div className="map-tools">
  <button className="map-search raised" title={n.city+' · '+n.area} disabled={!!tour} onClick={()=>show('city')}><MapPin size={17} color="var(--green)"/><span>{n.city}</span><ChevronDown size={13}/><i/><span>{n.area}</span></button>
  <div className="raised tools">
   <button ref={searchButton} aria-label="探索地点" title="搜索地图上的地点" aria-pressed={exploring} disabled={!ready||busy||pending} className={exploring?'on':'poi-launch'}
    onClick={()=>{ui({mode:'pan'});setMenu(false);if(!exploring)nextSearch(id=>id+1);setExploring(!exploring)}}><Search size={17}/><span>搜地点</span></button>
   <button aria-label="添加点位" title={tour?'退出演示后可添加点位':'点选添加候选位置'} aria-pressed={mode==='add'} disabled={!!tour||!ready||busy||pending} className={mode==='add'?'on':''}
    onClick={()=>{setLayers(v=>({...v,candidates:true}));ui({mode:mode==='add'?'pan':'add'})}}><MapPinPlus size={18}/><span>添加点位</span></button>
   <button aria-label="框选对比" title="框选对比" aria-pressed={mode==='box'} disabled={!!tour||!ready||busy||pending} className={mode==='box'?'on':''}
    onClick={()=>{setLayers(v=>({...v,candidates:true}));ui({mode:mode==='box'?'pan':'box'})}}><Scan size={18}/></button>
   <button ref={menuButton} aria-label="地图图层" title="地图图层" aria-expanded={menu} className={menu?'on':''}
    onClick={()=>{ui({mode:'pan'});setExploring(false);setMenu(!menu)}}><Layers size={18}/></button>
  </div>
 </div>}
 {ready&&!hideAnalysis&&!menu&&mode==='pan'&&<TopicBar topic={topic} onSelect={selectTopic}/>}
 {searchPanel.item!=null&&<Explorer key={searchPanel.item} data={bundle} session={session} width={w} height={h} screen={screen} toGeo={toGeo} fly={fly}
    closing={searchPanel.closing} close={closeExplorer}/>}
 {hint.item&&<button data-surface="hint" className={'map-hint'+(hint.closing?' map-out':'')} disabled={hint.closing} onClick={()=>ui({mode:'pan'})}>
   {hint.item==='add'?'点击地图添加候选位置':rect?<ChangeMark value={boxed.length}>已框选 {boxed.length} 个候选点</ChangeMark>:'拖动框选候选点'} <X size={14}/></button>}
 {layerMenu.item&&<div ref={menuPanel} className={'layer-menu raised'+(layerMenu.closing?' map-out':'')} aria-hidden={layerMenu.closing}>
  {(Object.keys(groupTitles) as Group[]).filter(g=>demo||g!=='flow').map(g=><button key={g}
   aria-pressed={layers[g]} disabled={layerMenu.closing} onClick={()=>setLayers(old=>({...old,[g]:!old[g]}))}>
   {g==='reach'?(demo?'4 分钟步行范围':'目的地新增覆盖'):g==='offices'?profile.to:g==='exits'?profile.from:groupTitles[g]}<Check size={15}/></button>)}
 </div>}
 <div className="map-zoom">
  {demo&&!hideAnalysis&&<button className="raised relief-toggle" title={relief?'切换平面示意':'切换立体示意'} aria-label="合成立体街区" aria-pressed={relief} onClick={()=>setRelief(!relief)}><Building size={17}/></button>}
  {!demo&&session&&!hideAnalysis&&<div className="raised camera-controls">
    <button aria-label={flat?'切换三维视角':'切换二维俯视'} title={session.three?flat?'切换三维视角':'切换二维俯视':'当前设备使用二维地图'} disabled={!session.three} onClick={changeView}>{flat?'2D':'3D'}</button>
    {session.three&&<button aria-label="街区近景" title="街区近景" onClick={street}><Building size={17}/></button>}
    <button aria-label="卫星影像" aria-pressed={satellite} title="卫星影像与路网" onClick={toggleSatellite}><Satellite size={17}/></button>
    {session.three&&<button aria-label="指北复位" title="指北复位" onClick={()=>session.map.setRotation?.(0,isReduced(),330)}>
      <Compass size={18} style={{transform:'rotate('+(session.map.getRotation?.()||0)+'deg)'}}/></button>}
  </div>}
  <button className="raised" aria-label="复位地图" disabled={!ready} onClick={overview}><LocateFixed size={19}/></button>
  <div className="raised"><button aria-label="放大地图" disabled={!ready} onClick={()=>zoom(1.25)}><Plus size={20}/></button><button aria-label="缩小地图" disabled={!ready} onClick={()=>zoom(.8)}><Minus size={20}/></button></div>
 </div>
 {!hideAnalysis&&<SceneLegend short={short} scene={scene} data={bundle} scope={scope} setScope={setScope}
   reach={layers.reach} against={deltaAgainst} fallback={!demo&&!native.loca&&locaState!=='pending'}/>}
 {trip&&(!!legs.length||saved)&&<MapSurface className="route-key raised" scene={!legs.length?'saved':highlight?.id??'whole'}>
   {!legs.length?<span>仅显示三处点位 · 刷新轨迹会消耗额度</span>:
    highlight?<><i className="focus-line"/><span key={highlight.id} title={highlight.label}>{highlight.label}</span>
     <button onClick={()=>setHighlight(undefined)} aria-label="显示整条路线">看全程</button></>:
     <><i/>经店路径{directPath&&<><i/>直达</>}{demo&&' · 合成路网'}</>}
 </MapSurface>}
 {indoorCard.item&&<section className={'indoor-card raised'+(indoorCard.closing?' map-out':'')} aria-hidden={indoorCard.closing||undefined}>
  {floorStatus==='loading'?<Spinner size={18}/>:<Building2 size={18}/>}
  <div><b>{indoorCard.item.point.name}</b>
    <small role="status"><ChangeMark value={floorStatus}>{floorStatus==='loading'?'正在核实场馆和楼层…':
      '室内图 · '+(indoorCard.item.indoor.floor==null?'楼层待核':indoorCard.item.indoor.truefloor??'楼层索引 '+indoorCard.item.indoor.floor)+' · 通行请实勘'}</ChangeMark></small></div>
  <button ref={exitIndoor} disabled={indoorCard.closing} aria-label="退出室内地图" onClick={()=>{setIndoor(undefined);fit()}}><X size={16}/></button>
 </section>}
 {demo&&<span className="map-credit"><Navigation size={11} fill="currentColor"/> 合成路网示意 · 非实测地图</span>}
 </div>
 {trip&&route&&<RouteWorkbench key={tripKey} anchor={box} beforeResize={beforeResize} data={bundle} route={route} points={trip}
  demoPaths={demoPaths} saved={saved} requested={requestRoute} onRefresh={refreshRoute}
  highlight={highlight} onHighlight={setHighlight}/>}</>
}

