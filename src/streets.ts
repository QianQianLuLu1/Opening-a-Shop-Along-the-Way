// Original schematic for the offline case. All coordinates are local design units.
import type {Point} from './types'
export const xy=(p:Pick<Point,'lng'|'lat'>)=>[(p.lng-120.201)/.000023,(30.258-p.lat)/.00002] as [number,number]
export const geo=(x:number,y:number)=>({lng:+(120.201+x*.000023).toFixed(6),lat:+(30.258-y*.00002).toFixed(6)})
type Pair=[number,number]
export function walk(a:Pair,b:Pair):Pair[]{
 const [x,y]=a,[u,v]=b
 if((x<500)===(u<500))return [a,[x,v],b]
 const g=[230,460,650].sort((i,j)=>Math.abs(y-i)+Math.abs(v-i)-Math.abs(y-j)-Math.abs(v-j))[0]
 return [a,[x,g],[u,g],b]
}
// Keep the geometry in world coordinates. Neither the camera nor the
// recommendations affect a point's four-minute walking boundary.
const contours=new WeakMap<Point,string>()
export function walkingBoundary(p:Point){
 const known=contours.get(p)
 if(known)return known
 const start=xy(p),radius=240/1.65
 const points=Array.from({length:120},(_,i)=>{
   const a=i*Math.PI/60,sin=Math.sin(a),cos=Math.cos(a)
   let lo=0,hi=radius
   for(let j=0;j<10;j++){
     const d=(lo+hi)/2,parts=walk(start,[start[0]+d*sin,start[1]+d*cos])
     const length=parts.slice(1).reduce((n,b,j)=>n+Math.abs(b[0]-parts[j][0])+Math.abs(b[1]-parts[j][1]),0)
     if(length<=radius)lo=d;else hi=d
   }
   return (start[0]+lo*sin)+','+(start[1]+lo*cos)
 }).join(' ')
 contours.set(p,points)
 return points
}

// Batch the seeded buildings by paint and district. Panning only replays
// visible vector tiles and never reruns the random layout or reallocates pixels.
function makeDistricts(){
 const tiles=new Map<string,{x:number,y:number,shapes:Map<string,Path2D>,relief:Map<string,Path2D>,trails:Path2D}>()
 let seed=17
 const random=()=>{seed=(seed*16807)%2147483647;return seed/2147483647}
 for(let i=-16;i<=16;i++)for(let j=-16;j<=16;j++){
   const x=i*92,y=j*78
   const u=Math.floor(i/4)*368,v=Math.floor(j/4)*312,key=u+','+v
   if(!tiles.has(key))tiles.set(key,{x:u+184,y:v+156,shapes:new Map(),relief:new Map(),trails:new Path2D()})
   const tile=tiles.get(key)!
   const rect=(x:number,y:number,w:number,h:number,fill:string,r:number)=>{
     if(!tile.shapes.has(fill))tile.shapes.set(fill,new Path2D())
     tile.shapes.get(fill)!.roundRect(x,y,w,h,r)
   }
   // Orthographic building masses for the synthetic case. Height uses the
   // existing deterministic seed but never changes the generated street grid.
   function facade(color:string){
     if(!tile.relief.has(color))tile.relief.set(color,new Path2D())
     return tile.relief.get(color)!
   }
   function building(x:number,y:number,w:number,h:number){
     const z=3+(seed%100)/100*(Math.hypot(x,y)<420?16:8)
     const offset=z*.34,r=x+w,b=y+h
     const shadow=facade('#b9c9ce68')
     shadow.roundRect(x+z*.25,y+z*.24,w+z*.23,h,1.6)
     const side=facade('#bdcbd1')
     side.moveTo(r,y);side.lineTo(r-offset,y-z);side.lineTo(r-offset,b-z);side.lineTo(r,b);side.closePath()
     const front=facade('#d1dde1')
     front.moveTo(x,b);front.lineTo(x-offset,b-z);front.lineTo(r-offset,b-z);front.lineTo(r,b);front.closePath()
     facade('#f9fbfa').roundRect(x-offset,y-z,w,h,1.2)
     facade('#e6edef').roundRect(x-offset+.8,y-z+.8,w-1.6,h-1.6,1)
     if(z>11&&w>16&&h>12)facade('#d0dbdf').roundRect(x-offset+w*.24,y-z+h*.25,w*.39,h*.36,.6)
   }
   const park=random()<.079
   rect(x,y,87,72,park?'#cfe8d1':random()>.45?'#f1f2ef':'#ebeeed',4)
   if(!park){
    let n=2+Math.floor(random()*3),m=random()>.5?3:2
    const bw=78/n,bh=63/m
    for(let a=0;a<n;a++)for(let b=0;b<m;b++){
     if(random()<.19)continue
     const xx=x+5+a*bw,yy=y+5+b*bh
     const ww=bw-3-random()*6,hh=bh-3-random()*7
     rect(xx,yy,ww,hh,random()>.24?'#e1e6e7':'#e4e8e9',1.3)
     building(xx,yy,ww,hh)
     if(ww>21)rect(xx+ww*.36,yy+hh*.55,ww*.72,hh*.5,'#edf0f0',.8)
    }
   }else{
    tile.trails.addPath(new Path2D('M'+x+' '+(y+38)+' q20 -32 40 -2 t45 1'))
   }
 }
 return Array.from(tiles.values())
}
let tiles:ReturnType<typeof makeDistricts>|undefined
const roadsCache=new Map<string,Path2D>()

// Reuse the painted canvas as a single moving layer. Keep a margin for pans
// and zoom-outs. A centred zoom-in can reuse the last exact frame directly.
// The live projection for markers, routes and hit testing never changes.
type Projection={x:number,y:number,k:number}
type StreetRaster=Projection&{w:number,h:number,relief:boolean,d:number}
const rasters=new WeakMap<HTMLCanvasElement,StreetRaster>()
export function drawStreets(canvas:HTMLCanvasElement,w:number,h:number,k:number,dx:number,dy:number,relief:boolean,moving:boolean,goal?:Projection){
 const cached=rasters.get(canvas)
 const d=Math.min(devicePixelRatio,2.5)
 function paint(width:number,height:number,view:Projection,density=d){
   background(canvas,width,height,view.k,view.x,view.y,relief,density)
   rasters.set(canvas,{...view,w:width,h:height,relief,d:density})
 }
 if(!moving){
   canvas.style.transform=''
   if(!cached||cached.d!==d||cached.w!==w||cached.h!==h||cached.k!==k||
     cached.x!==dx||cached.y!==dy||cached.relief!==relief)paint(w,h,{x:dx,y:dy,k})
   return
 }
 function project(view:Projection,width:number,height:number){
   const ratio=k/view.k
   const x=dx-view.x*ratio,y=dy-view.y*ratio
   if(ratio>1.65||x>.01||y>.01||x+width*ratio<w-.01||y+height*ratio<h-.01)return false
   canvas.style.transform='matrix('+[width*ratio/w,0,0,height*ratio/h,x,y].join(',')+')'
   return true
 }
 if(cached&&cached.relief===relief&&project(cached,cached.w,cached.h))return
 // For a zoom-out, the final view usually contains every intermediate view.
 // Draw it once, then the last frame needs only to clear the transform.
 if(goal&&goal.k<k&&project(goal,w,h)){paint(w,h,goal);return}
 const pad=112,width=w+pad*2,height=h+pad*2
 const region={x:dx+pad,y:dy+pad,k}
 paint(width,height,region,Math.min(d,1.5,Math.sqrt(5_000_000/(width*height))))
 project(region,width,height)
}

export function background(canvas:HTMLCanvasElement,w:number,h:number,k:number,dx:number,dy:number,relief:boolean,d=Math.min(devicePixelRatio,2.5)){
 if(!w||!h||!k)return
 if(canvas.width!==Math.round(w*d))canvas.width=Math.round(w*d)
 if(canvas.height!==Math.round(h*d))canvas.height=Math.round(h*d)
 const c=canvas.getContext('2d')!
 c.setTransform(1,0,0,1,0,0)
 c.fillStyle='#edf0ee';c.fillRect(0,0,canvas.width,canvas.height)
 c.setTransform(d*k,0,0,d*k,d*dx,d*dy)
 c.lineCap='round';c.lineJoin='round'
 const path=(desc:string,fill:string,width=0)=>{
  if(!roadsCache.has(desc))roadsCache.set(desc,new Path2D(desc))
  const p=roadsCache.get(desc)!
  if(width){c.strokeStyle=fill;c.lineWidth=width;c.stroke(p)}else{c.fillStyle=fill;c.fill(p)}
 }
 const text=(t:string,x:number,y:number,size:number,color='#818c93',a=0,bold=500)=>{
  c.save();c.translate(x,y);c.rotate(a);c.textAlign='center';c.textBaseline='middle'
  c.font=bold+' '+(Math.max(10/k,size/Math.sqrt(k)))+'px "Microsoft YaHei",sans-serif'
  c.strokeStyle='rgba(255,255,255,.92)';c.lineWidth=3/k;c.strokeText(t,0,0);c.fillStyle=color;c.fillText(t,0,0)
  c.restore()
 }
 c.save()
 c.translate(505,440);c.rotate(-.135)
 const cos=Math.cos(-.135),sin=Math.sin(-.135)
 for(const tile of tiles??=makeDistricts()){
   const x=dx+k*(505+tile.x*cos-tile.y*sin),y=dy+k*(440+tile.x*sin+tile.y*cos)
   if(x+220*k<0||x-220*k>w||y+190*k<0||y-190*k>h)continue
   for(const color of ['#cfe8d1','#f1f2ef','#ebeeed','#e1e6e7','#e4e8e9','#edf0f0']){
     const shape=tile.shapes.get(color)
     if(shape){c.fillStyle=color;c.fill(shape)}
   }
   if(relief)for(const [color,path] of tile.relief){c.fillStyle=color;c.fill(path)}
   c.strokeStyle='#ffffffa0';c.lineWidth=2;c.stroke(tile.trails)
 }
 for(let i=-16;i<=16;i++){
  const ln='M-1800 '+(i*78-3)+'h3600 M'+(i*92-2)+' -1800v3600'
  path(ln,'#fff',i%3?3:6.4)
 }
 c.restore()
 path('M-90 520L145 413L159 502L86 638L-90 660Z M351 591L414 552L505 639L503 704L435 715L390 674Z M690 122L789 46L832 132L740 169Z M262 291Q384 225 363 322L290 361Z','#c6e5cd')
 path('M-100 375 Q125 428 88 540 T-160 780 M-100 91 C123 190 240 -70 348 33 S530 105 661 -120','#b5ddf5',17)
 const roads=[
  'M-100 685L460 -65','M-40 736L514 -62','M-90 88L442 775','M151 -170L768 611','M321 -190L963 551',
  'M-250 370L20 329L228 168L531 -152','M-50 966L80 712L726 290L1031 80','M339 807L278 637Q258 559 202 480L-130 66',
  'M-70 140L798 809','M110 819L1066 210','M-100 426L833 -120','M-110 538L1050 382','M495 6L1050 229',
  'M440 909L340 457L321 238L354 -16','M910 475L793 108L761 -165',
  'M88 -125L160 173L398 495L685 849','M72 185L267 402L839 930','M-208 673L513 552L891 499',
  'M63 1070L182 705L195 516L177 199L141 -165'
 ]
 for(const r of roads)path(r,'#fcfdfd',7.5)
 const arteries=['M-800 770L64 593L470 275L949 -64L1460 -101','M-190 153L184 271L605 337L1204 166',
 'M-150 2L297 411L470 606L670 858','M500 -650V1200','M-390 492L182 485L500 460L1168 373',
 'M-200 258L256 255L500 230L1383 134','M-800 772L500 650L968 590','M210 1026L180 899L306 720L1315 62']
 for(const r of arteries)path(r,'#d9dfdf',15)
 for(const r of arteries)path(r,'#ffffff',13)
 for(const r of arteries.slice(0,4))path(r,'#faedcc',7.4)
 path('M500 -600V1200','#fff',1.5)
 for(const y of [230,460,650])path('M488 '+y+'h24','#fff',10)
 // An arc of waterfront park follows the river.
 path('M-650 1477L1240 245L1590 55','#c7e7d0',72)
 path('M-650 1485L1240 253L1590 63','#ecf7e9',27)
 path('M-650 1459L1240 227L1590 39','#fff',8)
 path('M-1000 1764L2200 -322L2400 2000H-1000Z','#a7d8f7')
 path('M-1000 1770L2200 -316','#d7eef9',5)
 path('M-1000 1786L2200 -300','#b5def8',11)
 for(const r of ['M821 116L876 400L895 476Q901 496 916 517L1458 1295','M-19 575L424 1410']){
   path(r,'#8cbdd95e',22);path(r,'white',16);path(r,'#f9e9be',11);path(r,'#fff',2)
 }
 // Transit lines are schematic; walking geometry is computed separately.
 for(const [road,color] of [['M150 -100L230 212Q233 236 245 260L425 505L605 335L790 210L1172 -62','#99c2e1'],
 ['M-200 514L413 505Q425 505 430 509L718 813','#e7b4ae']]){
  path(road,'#ffffff',5);path(road,color,3)
 }
 text('钱 江 新 城',520,379,22,'#71818c',0,650)
 text('钱   塘   江',807,674,24,'#4996c8',-.56,500)
 text('富 春 路',330,422,12,'#889495',-.67)
 text('新 业 路',510,551,12,'#92948a',Math.PI*.5)
 text('庆 春 东 路',238,127,13,'#888f8a',-.67)
 text('解 放 东 路',243,354,13,'#8b9396',.73)
 text('之 江 路',624,602,12,'#85928d',-.58)
 text('钱 江 路',629,443,12,'#85928d',-.12)
 text('庆春路过江隧道',880,342,13,'#87989c',1.36)
 text('江 干',912,34,18,'#8c999e')
 text('市民公园',434,636,13,'#609871')
 text('新塘河',178,67,13,'#6b9dbb',-.55)
 text('森林公园',313,307,12,'#5e996e')
 text('四季青',65,185,16)
 text('钱江苑',795,115,15)
 text('凯旋街道',72,378,16)
 text('采荷街道',392,83,16)
 text('城市阳台',332,776,14,'#508a77',-.58)
 text('钱塘公园',66,720,14,'#679977')
 text('滨江绿道',799,492,14,'#508a77',-.58)
}

