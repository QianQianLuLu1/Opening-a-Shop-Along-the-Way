import {memo,useCallback,useLayoutEffect,useRef,useState,type PointerEvent} from 'react'
import {easeOut,ms,useReducedMotion} from './motion'
import {Check,Undo2,X} from 'lucide-react'
import {asMapData} from './amapLayers'
import type {AMapSession} from './amap'
import {coord,pointAt,ring,type Coordinate,type Pair} from './mapScene'
import {validPolygon,type Item} from './poi'

export type Projection={screen:(p:Coordinate)=>Pair,toGeo:(x:number,y:number)=>Coordinate}
export type Drawing='box'|'polygon'
const corners=([x,y]:Pair,[u,v]:Pair):Pair[]=>[[x,y],[u,y],[u,v],[x,v]]
export function DrawRegion({mode,onComplete,toGeo}:{mode:Drawing,onComplete:(shape:Pair[])=>void}&Pick<Projection,'toGeo'>){
 const [vertices,setVertices]=useState<Pair[]>([])
 const start=useRef<Pair>()
 const [error,setError]=useState('')
 const at=(e:PointerEvent):Pair=>{
   const b=e.currentTarget.getBoundingClientRect()
   return [Math.min(Math.max(0,e.clientX-b.left),b.width),Math.min(Math.max(0,e.clientY-b.top),b.height)]
 }
 function finish(path:Pair[]){
   const geo=path.map(p=>coord(toGeo(...p)))
   if(!validPolygon(geo)){setError('范围过小或边线交叉，请重新绘制');return}
   onComplete(geo)
 }
 return <>
  <div className="poi-draw" aria-label="地图选区画布" onPointerDown={e=>{
    if(e.button!==0||!e.isPrimary)return
    e.stopPropagation();setError('')
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current=at(e)
    if(mode==='box')setVertices([])
  }} onPointerMove={e=>{
    if(mode==='box'&&start.current&&e.isPrimary)setVertices(corners(start.current,at(e)))
  }} onPointerUp={e=>{
    if(!start.current||!e.isPrimary)return
    const p=at(e),a=start.current;start.current=undefined
    if(mode==='box'){
      if(Math.abs(a[0]-p[0])<10||Math.abs(a[1]-p[1])<10){setError('请拖出更大的矩形');return}
      finish(corners(a,p))
    }else if(vertices.length>=16)setError('最多支持 16 个顶点')
    else setVertices(v=>[...v,p])
  }} onPointerCancel={()=>{start.current=undefined}}>
    <svg aria-hidden="true"><polygon points={vertices.join(' ')}/>{vertices.map(([cx,cy],i)=><circle key={i} cx={cx} cy={cy} r="4"/>)}</svg>
  </div>
  <div className="poi-draw-controls raised">
   <span>{error||(mode==='box'?'拖动绘制矩形范围':'点击添加顶点 · '+vertices.length+'/16')}</span>
   {mode==='polygon'&&<>
    <button disabled={!vertices.length} aria-label="撤销顶点" onClick={()=>{setError('');setVertices(v=>v.slice(0,-1))}}><Undo2 size={16}/></button>
    <button disabled={vertices.length<3} aria-label="完成多边形" onClick={()=>finish(vertices)}><Check size={17}/>完成</button></>}
   <button aria-label="取消绘制" onClick={()=>onComplete([])}><X size={16}/></button>
  </div>
 </>
}
type Link=(id?:string)=>void
type OverlayProps={items:Item[],session?:AMapSession,selected?:Item,anchor?:Item,select:(p:Item)=>void,
  linked?:string,link:Link,boundary:Pair[],nearby?:Coordinate,radius:number,screen:Projection['screen']}

function removeOverlay(session:AMapSession,overlay:any){
 if(overlay)try{session.map.remove(overlay)}catch{/* The SDK may already be disposed. */}
}

type NativeProps={session:AMapSession,item:Item,position:Coordinate,index:number,selected:boolean,linked:boolean,
  link:Link,select:(p:Item)=>void,failed:(s:AMapSession)=>void,reduced:boolean}
type Pin={marker:any,node:HTMLButtonElement,lng:number,lat:number,zIndex:number}

// The SDK owns the geographic transform. Only the button inside the iframe
// responds to the matching list row. Camera updates don't touch these nodes.
const NativePoint=memo(function NativePoint({session,item,position,index,selected,linked,link,select,failed,reduced}:NativeProps){
 const pin=useRef<Pin>()
 useLayoutEffect(()=>()=>{
   if(!pin.current)return
   const {node,marker}=pin.current
   node.onclick=node.onfocus=node.onblur=node.onpointerenter=node.onpointerleave=null
   removeOverlay(session,marker)
   pin.current=undefined
 },[session])
 useLayoutEffect(()=>{
   const {lng,lat}=position,zIndex=selected?260:210
   const old=pin.current
   try{
     const moved=old&&(old.lng!==lng||old.lat!==lat),raised=old&&old.zIndex!==zIndex
     const node=old?.node??session.frame.document.createElement('button')
     if(!old){
       node.type='button'
       node.style.cssText='display:block;width:29px;height:29px;padding:0;color:white;border:2px solid white;box-shadow:0 2px 5px #18414550;cursor:pointer;border-radius:50%;font:bold 14px Arial'
       node.onpointerenter=e=>{if(e.pointerType!=='touch')link(item.id)}
       node.onpointerleave=()=>link()
       node.onfocus=()=>link(item.id)
       node.onblur=()=>link()
     }
     node.onclick=()=>{if(!selected)select(item)}
     if(node.title!==item.name){node.title=item.name;node.setAttribute('aria-label','查看 '+item.name)}
     if(node.textContent!==String(index))node.textContent=String(index)
     node.setAttribute('aria-pressed',String(selected))
     node.style.transition=reduced?'none':'background-color '+ms.fast+'ms, scale '+ms.normal+'ms cubic-bezier('+easeOut+')'
     node.style.backgroundColor=selected||linked?'#bc531b':'#143d62'
     node.style.scale=!reduced&&(selected||linked)?'1.1':'1'
     // Some SDK builds expose only construction options. Replace just the
     // affected marker and reuse its button, keeping all siblings in place.
     const setIndex=old?.marker.setzIndex??old?.marker.setZIndex
     if(!old||(moved&&!old.marker.setPosition)||(raised&&!setIndex)){
       removeOverlay(session,old?.marker)
       const marker=new session.A.Marker({content:node,anchor:'center',zIndex,position:asMapData(session,[lng,lat])})
       pin.current={node,marker,lng,lat,zIndex}
       session.map.add(marker)
     }else{
       if(moved)old.marker.setPosition(asMapData(session,[lng,lat]))
       if(raised)setIndex.call(old.marker,zIndex)
       Object.assign(old,{lng,lat,zIndex})
     }
   }catch{failed(session)}
 },[session,item,position,index,selected,linked,link,select,failed,reduced])
 return null
})

export function SearchOverlays({session,items,selected,anchor,select,linked,link,screen,boundary,nearby,radius}:OverlayProps){
 const callback=useRef(select)
 const [failed,setFailed]=useState<AMapSession>()
 const native=session!==failed?session:undefined
 const reduced=useReducedMotion()
 useLayoutEffect(()=>{callback.current=select})
 const choose=useCallback((item:Item)=>callback.current(item),[])
 useLayoutEffect(()=>{
   if(!native)return
   const {A,map}=native
   let shape:any
   try{
     const style={strokeColor:'#137c67',strokeWeight:2,fillOpacity:.08,fillColor:'#149969',bubble:true,zIndex:60}
     if(nearby)shape=new A.Circle({...style,radius,center:asMapData(native,coord(nearby))})
     else if(boundary.length)shape=new A.Polygon({...style,path:asMapData(native,boundary)})
     if(shape)map.add(shape)
   }catch{setFailed(native)}
   return ()=>removeOverlay(native,shape)
 },[native,boundary,nearby,radius])
 if(native)return <>{items.map((p,i)=><NativePoint key={p.id} session={native} item={p} index={i+1}
   position={p===selected&&anchor?anchor:p} selected={p===selected} linked={p.id===linked}
   link={link} select={choose} failed={setFailed} reduced={reduced}/>)}</>
 const polygon=nearby?ring(nearby,radius):boundary.map(pointAt)
 return <>
   {!!polygon.length&&<svg className="search-bounds" aria-hidden="true"><polygon points={polygon.map(screen).join(' ')}/></svg>}
   {items.map((p,i)=>{
     const [left,top]=screen(selected===p&&anchor?anchor:p)
     return <button key={p.id} aria-label={'查看 '+p.name} aria-pressed={p===selected} className="poi-number"
       data-linked={p.id===linked||undefined} onFocus={()=>link(p.id)} onBlur={()=>link()}
       onPointerEnter={e=>{if(e.pointerType!=='touch')link(p.id)}} onPointerLeave={()=>link()}
       style={{left,top}} onClick={()=>{if(selected!==p)select(p)}}>{i+1}</button>
   })}
 </>
}
