import {useLayoutEffect,useRef,useState,type PointerEvent} from 'react'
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
type OverlayProps={items:Item[],session?:AMapSession,selected?:Item,anchor?:Item,select:(p:Item)=>void,
  boundary:Pair[],nearby?:Coordinate,radius:number,screen:Projection['screen']}

export function SearchOverlays({session,items,selected,anchor,select,screen,boundary,nearby,radius}:OverlayProps){
 const callback=useRef(select)
 const [native,setNative]=useState(false)
 useLayoutEffect(()=>{callback.current=select})
 useLayoutEffect(()=>{
   if(!session)return
   const {A,map,frame}=session,remove:(()=>void)[]=[]
   const clear=()=>{for(const fn of remove.splice(0).reverse()){try{fn()}catch{/* disposed map */}}}
   const add=(overlay:any)=>{
     remove.push(()=>map.remove(overlay))
     map.add(overlay)
   }
   try{
     const style={strokeColor:'#137c67',strokeWeight:2,fillOpacity:.08,fillColor:'#149969',bubble:true,zIndex:60}
     if(nearby)add(new A.Circle({...style,radius,center:asMapData(session,coord(nearby))}))
     else if(boundary.length)add(new A.Polygon({...style,path:asMapData(session,boundary)}))
     items.forEach((item,i)=>{
       const node=frame.document.createElement('button')
       node.textContent=String(i+1)
       node.title=item.name;node.setAttribute('aria-label','查看 '+item.name)
       node.style.cssText='width:29px;height:29px;background:'+(selected===item?'#ea6726':'#143d62')+';color:white;border:2px solid white;box-shadow:0 2px 5px #18414550;cursor:pointer;border-radius:50%;font:bold 14px Arial'
       const click=()=>{if(selected!==item)callback.current(item)}
       node.addEventListener('click',click)
       remove.push(()=>node.removeEventListener('click',click))
       const position=selected===item&&anchor?anchor:item
       add(new A.Marker({content:node,anchor:'center',zIndex:selected===item?260:210,position:asMapData(session,coord(position))}))
     })
     setNative(true)
   }catch{clear();setNative(false)}
   return clear
 },[session,items,selected,anchor,boundary,nearby,radius])
 if(native)return null
 const polygon=nearby?ring(nearby,radius):boundary.map(pointAt)
 return <>
   {!!polygon.length&&<svg className="search-bounds" aria-hidden="true"><polygon points={polygon.map(screen).join(' ')}/></svg>}
   {items.map((p,i)=>{
     const [left,top]=screen(selected===p&&anchor?anchor:p)
     return <button key={p.id} aria-label={'查看 '+p.name} aria-pressed={p===selected} className="poi-number"
       style={{left,top}} onClick={()=>{if(selected!==p)select(p)}}>{i+1}</button>
   })}
 </>
}
