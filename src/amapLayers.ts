import type {AMapSession} from './amap'
import type {Indoor,Point} from './types'
import {colors,coord,heatRadius,type Edge,type Pair,type Scene} from './mapScene'

export type Track = {key:string,path:Pair[],legs?:{path:Pair[]}[],direct?:{path:Pair[]}|null,highlight?:Pair[]}
export type OverlayStatus = {route:boolean,circle:boolean,loca:boolean}
export type RenderOptions = {scene:Scene,track?:Track,reach:boolean,reduced:boolean,exploring:boolean}
type Feature = {properties?:{value?:number,color?:string}}
const empty:OverlayStatus={route:false,circle:false,loca:false}

// Keep JS API objects and data in the iframe's realm. Coordinates from the host
// otherwise fail instanceof Array checks inside some JS API and Loca methods.
export function asMapData<T>(session:AMapSession, data:T):T{
  return session.frame.JSON.parse(JSON.stringify(data))
}
function line(coordinates:Pair[]){
  return {type:'Feature',properties:{},geometry:{type:'LineString',coordinates}}
}
function layerGroup(){
  const cleanup:(()=>void)[]=[]
  return {
    keep(fn:()=>void){cleanup.push(fn)},
    clear(){
      for(const fn of cleanup.splice(0).reverse()){
        try{fn()}catch{/* SDK may already be disposing the renderer. */}
      }
    }
  }
}
export function nativeScene(session:AMapSession){
  const {map,A,frame}=session
  const vector=layerGroup(),visual=layerGroup(),imagery=layerGroup()
  let L:any, container:any, running=false, animated=false, disposed=false
  const data=<T,>(x:T)=>asMapData(session,x)
  function destroyLoca(){
    setAnimation(false)
    visual.clear()
    try{container?.destroy()}finally{container=undefined;L=undefined}
  }
  function setAnimation(allow:boolean){
    const next=!!container&&animated&&allow
    if(running===next)return
    if(next)container?.animate?.start()
    else container?.animate?.pause()
    running=next
  }
  async function load(){
    const SDK=await session.coverage()
    if(disposed)return
    L=SDK
    container=new L.Container({map})
    if(L.AmbientLight)new L.AmbientLight({intensity:.85,color:'#fff'},container)
    if(L.DirectionalLight)new L.DirectionalLight(data({intensity:.45,color:'#fff',target:[0,0,0],position:[0,-1,1]}),container)
  }
  function addLayer(name:string,features:unknown[],style:object,zIndex:number,opacity=1){
    if(!features.length)return
    const source=new L.GeoJSONSource({data:data({type:'FeatureCollection',features})})
    visual.keep(()=>source.destroy?.())
    const layer=new L[name]({loca:container,zooms:frame.Array.of(3,20),visible:true,opacity,zIndex})
    visual.keep(()=>{try{container.remove?.(layer)}finally{layer.destroy?.()}})
    layer.setSource(source)
    layer.setStyle(style)
  }
  function links(edges:Edge[],color:string,reduced:boolean,dim=false){
    if(!edges.length)return
    const lines=edges.map(({start,end})=>line([coord(start),coord(end)]))
    const animatedLink=!reduced&&!dim
    animated ||= animatedLink
    addLayer('PulseLinkLayer',lines,{
      lineColors:frame.Array.of(color,color),unit:'px',lineWidth:frame.Array.of(dim?1:2,dim?1:2.5),
      height:session.three?75:0,smoothSteps:36,maxHeightScale:.5,
      speed:72,flowLength:animatedLink?36:0,headColor:'#fbfff5',trailColor:color,
    },dim?51:55,dim?.43:.88)
  }
  function visuals({scene,track,reach,reduced}:RenderOptions){
    const {topic,dots,flows,edges}=scene
    if(track){
      if(track.highlight)return
      if(!reduced){
        const parts=track.legs?.length?track.legs.map(p=>line(p.path)):[line(track.path)]
        addLayer('PulseLineLayer',parts,{lineWidth:3,interval:.35,duration:3000,altitude:2,
          headColor:'#ffffff',trailColor:'rgba(153,241,255,0)'},140)
        animated=true
      }
      return
    }
    if(topic==='flow')return links(flows,colors.flow,reduced)
    if(topic==='delta'){
      for(const kind of ['shared','gain','lost'] as const)
        links(edges.filter(e=>e.kind===kind),colors[kind],reduced,kind==='shared')
      return
    }
    if(!dots.length||topic==='overview'&&!reach)return
    const features=dots.map(({point,value,color})=>({type:'Feature',properties:{value,color,id:point.id},
      geometry:{type:'Point',coordinates:coord(point)}}))
    // The renderer may reorder or cull points after tiling.
    const value=(i:number,feature?:Feature)=>feature?.properties?.value??dots[i]?.value??0
    const color=(i:number,feature?:Feature)=>feature?.properties?.color??dots[i]?.color??colors.flow
    if(topic==='heat'){
      addLayer('HeatMapLayer',features,{unit:'meter',radius:heatRadius,min:0,max:scene.max,value,
        gradient:data({.05:'#316dd4',.27:'#13b7c8',.48:'#37ce95',.68:'#ffdc69',.87:'#ff912d',1:'#e7432d'}),
        opacity:frame.Array.of(0,.85),height:session.three?70:0},47)
    }else if(topic==='value'){
      addLayer('PrismLayer',features,{unit:'meter',radius:28,sideNumber:6,
        height:(i:number,f?:Feature)=>180*value(i,f)/scene.max,topColor:color,sideTopColor:color,
        sideBottomColor:'rgba(18,85,109,.22)',altitude:0},57,.94)
    }else{
      addLayer('ScatterLayer',features,{unit:'px',borderWidth:0,color,
        size:(i:number,f?:Feature)=>{
          const v=topic==='overview'?18+42*Math.sqrt(value(i,f)/scene.max):27
          return frame.Array.of(v,v)
        }},45,topic==='overview'?.47:.28)
    }
  }
  function addVector(overlay:any){
    vector.keep(()=>map.remove?.(overlay))
    map.add(overlay)
  }
  function render(options:RenderOptions):OverlayStatus{
    const {scene,track}=options
    const status={...empty}
    setAnimation(false)
    animated=false
    vector.clear();visual.clear()
    if(disposed)return status
    if(options.exploring&&!track)return {...empty,loca:!!container}
    try{
      if(track&&A.Polyline){
        const draw=(path:Pair[],direct=false)=>addVector(new A.Polyline(data({
          path,isOutline:!direct,outlineColor:'#fff',borderWeight:2,
          strokeColor:direct?'#576574':'#1864d7',strokeOpacity:track.highlight ? .42 : .98,strokeWeight:direct?4:6,
          strokeStyle:direct?'dashed':'solid',lineJoin:'round',lineCap:'round',
          showDir:!direct,zIndex:direct?91:92,bubble:true,
        })))
        if(track.direct)draw(track.direct.path,true)
        if(track.legs?.length)track.legs.forEach(leg=>draw(leg.path))
        else draw(track.path)
        if(track.highlight)addVector(new A.Polyline(data({
          path:track.highlight,isOutline:true,outlineColor:'#fff',borderWeight:2,
          strokeColor:'#de6518',strokeWeight:7,strokeStyle:'solid',lineJoin:'round',lineCap:'round',
          showDir:true,zIndex:156,bubble:true
        })))
        status.route=true
      }else if(!track&&scene.target&&A.Circle&&(scene.topic==='rivals'||scene.topic==='amenities')){
        const color=colors[scene.topic]
        addVector(new A.Circle(data({center:coord(scene.target),radius:500,strokeWeight:2,strokeColor:color,
          strokeStyle:'dashed',fillColor:color,fillOpacity:.065,zIndex:23,bubble:true})))
        status.circle=true
      }
    }catch{vector.clear()}
    if(container){
      try{visuals(options);status.loca=true}
      catch{visual.clear();animated=false}
    }
    return status
  }
  function satellite(on:boolean){
    imagery.clear()
    if(!on)return true
    try{
      for(const Layer of [A.TileLayer.Satellite,A.TileLayer.RoadNet]){
        const tile=new Layer()
        imagery.keep(()=>map.remove(tile))
        map.add(tile)
      }
      return true
    }catch{imagery.clear();return false}
  }
  function dispose(){
    if(disposed)return
    disposed=true
    vector.clear();imagery.clear()
    destroyLoca()
  }
  return {load,render,setAnimation,satellite,dispose}
}
export type NativeScene = ReturnType<typeof nativeScene>

// Only the background text participates in automatic collision avoidance.
// Important pins remain buttons with full names, keyboard focus and drag support.
export function labelPoints(session:AMapSession,exits:Point[],offices:Point[]){
  const {map,A,frame}=session
  if(!A.LabelsLayer||!A.LabelMarker||!(exits.length+offices.length))return
  const pending=layerGroup()
  try{
    const layer=new A.LabelsLayer({zooms:frame.Array.of(14,20),collision:true,allowCollision:true,zIndex:64})
    pending.keep(()=>map.remove(layer))
    map.add(layer)
    const labels=frame.Array.from([...exits,...offices],point=>{
      const exit=exits.includes(point)
      return new A.LabelMarker(asMapData(session,{
        position:coord(point),rank:exit?12:4,zooms:[exit?14:16,20],
        text:{content:point.name.slice(0,15),direction:'bottom',offset:[0,18],style:{
          fontSize:12,fontWeight:'bold',fillColor:exit?'#225ab0':'#476678',strokeColor:'#fff',strokeWidth:2
        }}
      }))
    })
    pending.keep(()=>layer.clear?.())
    layer.add(labels)
    return pending.clear
  }catch{pending.clear()}
}

export type IndoorRequest={point:Point,indoor:Indoor}
// POI details can open either inside a map search or from a separate dialog.
// Scope the command to the currently mounted, verified map.
const indoorRequests=new EventTarget()
export function inspectIndoor(request:IndoorRequest){
  indoorRequests.dispatchEvent(new CustomEvent('inspect',{detail:request}))
}
export function onIndoorRequest(open:(request:IndoorRequest)=>void){
  const handler=(event:Event)=>open((event as CustomEvent<IndoorRequest>).detail)
  indoorRequests.addEventListener('inspect',handler)
  return ()=>indoorRequests.removeEventListener('inspect',handler)
}

// Independent plugin, so a floor request cannot change the normal city view.
export function indoorLayer(session:AMapSession,request:IndoorRequest,report:(ok:boolean)=>void){
  const {map,A}=session,{indoor,point}=request
  const cleanup=layerGroup()
  let alive=true,confirmed=false
  const failed=()=>{
    if(!alive)return
    alive=false
    cleanup.clear()
    report(false)
  }
  const timer=window.setTimeout(failed,8500)
  cleanup.keep(()=>clearTimeout(timer))
  const mount=()=>{
    if(!alive)return
    try{
      const layer=new A.IndoorMap({alwaysShow:true})
      cleanup.keep(()=>map.remove(layer))
      // showIndoorMap only starts a request. A completion can also refer to
      // the nearest venue or its default floor while our target is loading.
      const check=()=>{
        if(!alive)return
        try{
          const building=layer.getSelectedBuilding?.()
          const id=building?.id??building?.poiID??building?.poiid??building?.cpid
          const floor=building?.selectedFloor??building?.floor??layer.getSelectedFloor?.()
          const matches=String(id??'')===indoor.cpid&&(indoor.floor==null||
            (typeof floor==='number'||typeof floor==='string'&&floor.trim()!=='')&&Number(floor)===indoor.floor)
          if(!matches){
            if(confirmed)failed()
            return
          }
          if(confirmed)return
          confirmed=true
          clearTimeout(timer)
          clearInterval(poll)
          report(true)
        }catch{/* A plugin may not expose its selection until it has rendered. */}
      }
      const poll=window.setInterval(check,250)
      cleanup.keep(()=>clearInterval(poll))
      for(const [event,handler] of [['error',failed],['complete',check],['floorchange',check]] as const){
        layer.on?.(event,handler)
        cleanup.keep(()=>layer.off?.(event,handler))
      }
      map.add(layer)
      if(!alive)return
      if(indoor.floor!=null){
        if(point.poiId&&point.poiId!==indoor.cpid)layer.showIndoorMap(indoor.cpid,indoor.floor,point.poiId)
        else layer.showIndoorMap(indoor.cpid,indoor.floor)
      }else layer.showIndoorMap(indoor.cpid)
    }catch{failed()}
  }
  try{
    if(A.IndoorMap)mount()
    else A.plugin('AMap.IndoorMap',mount)
  }catch{failed()}
  return ()=>{alive=false;cleanup.clear()}
}
