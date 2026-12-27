import {allPoints,distance,profiles,samePlace,type Network,type PlaceDetail,type Point} from './types'
import {coord,pointAt,type Coordinate,type Pair} from './mapScene'
import {OnlineError,type AMapSession} from './amap'
import {asMapData} from './amapLayers'
import {onlineApi} from './store'

export const categories=[
 ['','全部类别'],['050000','餐饮服务'],['060000','购物服务'],['120000','商务住宅'],
 ['150000','交通设施'],['080000','体育休闲'],['070000','生活服务'],
] as const
export type Item=Point&{entrance?:Pair|null,exit?:Pair|null,detail?:PlaceDetail}
export type WalkAnchor='poi'|'entrance'|'exit'
export const anchorLabels={poi:'POI 坐标',entrance:'导航入口',exit:'导航出口',stop:'站点坐标'}
export type Query={keywords:string,city:string,types:string,page:number,size:number,center?:Pair,radius:number,polygon:Pair[]}
export type Results={items:Item[],more:boolean,page:number,service:string}

// Use the same boundary convention for drawn shapes, screen corners and v5 results.
const cross=(a:Pair,b:Pair,c:Pair)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
const onLine=(a:Pair,b:Pair,p:Pair)=>Math.abs(cross(a,b,p))<1e-13&&
 p[0]>=Math.min(a[0],b[0])&&p[0]<=Math.max(a[0],b[0])&&p[1]>=Math.min(a[1],b[1])&&p[1]<=Math.max(a[1],b[1])
export function insidePolygon(p:Pair,polygon:Pair[]){
 let inside=false
 for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
  const a=polygon[i],b=polygon[j]
  if(onLine(a,b,p))return true
  if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside
 }
 return inside
}
export function validPolygon(ring:Pair[]){
 const n=ring.length
 if(n<3||n>16||new Set(ring.map(p=>p.join(','))).size!==n)return false
 if(ring.some(p=>!Number.isFinite(p[0])||!Number.isFinite(p[1])||Math.abs(p[0])>180||Math.abs(p[1])>90))return false
 let area=0
 for(let i=0;i<n;i++){
  const a=ring[i],b=ring[(i+1)%n]
  area+=cross(ring[0],a,b)
  for(let j=i+2;j<n;j++){
   if(!i&&j===n-1)continue
   const c=ring[j],d=ring[(j+1)%n]
   if(onLine(a,b,c)||onLine(a,b,d)||onLine(c,d,a)||onLine(c,d,b)||
      cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)return false
  }
 }
 return Math.abs(area)>1e-11
}
function inScope(p:Coordinate,q:Query){
 if(q.center&&distance(p,pointAt(q.center))>q.radius)return false
 return !q.polygon.length||insidePolygon(coord(p),q.polygon)
}
export const identical=samePlace
const text=(raw:unknown,len=180)=>typeof raw==='string'?raw.trim().slice(0,len):''
export function xy(value:any):Pair|undefined{
 const raw=typeof value==='string'?value.split(','):value
 const x=raw?.lng??raw?.[0],y=raw?.lat??raw?.[1]
 if(Array.isArray(raw)&&raw.length!==2)return
 if(![x,y].every(v=>typeof v==='number'||typeof v==='string'&&v.trim())||!(Math.abs(+x)<=180&&Math.abs(+y)<=90))return
 return [+x,+y]
}
export function walkAnchors(point:Item, detail?:PlaceDetail){
 const locations:Partial<Record<WalkAnchor,Pair>>={
   poi:xy(detail?.poiLocation),entrance:xy(detail?.entrance)??point.entrance??undefined,
   exit:xy(detail?.exit)??point.exit??undefined
 }
 // The saved coordinate can already be an entrance or exit. Never invent a
 // POI centre from it when the provider omits the original location.
 if(point.anchor!=='stop')locations[point.anchor??'poi']=coord(point)
 return locations
}

export function placeInfo(point:Item, detail:PlaceDetail):Item{
 return {...point,address:detail.address||point.address,category:detail.category||point.category,
   brand:detail.brand||point.brand,rating:detail.rating??point.rating,hours:detail.hours||point.hours,
   indoor:detail.indoor??point.indoor}
}

function normalise(raw:any,q:Query,index:number):Item|null{
 const loc=xy(raw.location??raw),name=text(raw.name)
 const city=text(raw.cityname)||text(raw.city)
 if(!loc||!name||!inScope(pointAt(loc),q))return null
 if(city&&!/^\d+$/.test(q.city)&&city.replace(/市$/,'')!==q.city.replace(/市$/,''))return null
 const id=text(raw.poiId??raw.id,128), b=raw.business??raw.biz_ext??raw
 const rating=Number(b.rating),hours=text(b.opentime_today,160)||text(b.opentime_week,160)||text(b.open_time,160)||text(raw.hours,160)
  const cpid=text(raw.indoor?.cpid,128),floor=raw.indoor?.floor
  const indoor=raw.indoor?.indoor_map!=='0'&&/^[a-zA-Z0-9_-]+$/.test(cpid)?{
    cpid,truefloor:text(raw.indoor?.truefloor,32)||undefined,
    floor:floor!=null&&floor!==''&&Number.isInteger(+floor)?+floor:undefined
  }:undefined
 return {id:'R'+q.page+'-'+index,poiId:/^[a-zA-Z0-9_-]+$/.test(id)?id:null,name,...pointAt(loc),rent:0,
    indoor,anchor:'poi',
  address:text(raw.address,500),category:text(raw.category)||text(raw.type),brand:text(b.brand,80)||text(raw.brand,80)||undefined,
  rating:rating>0&&rating<=5?rating:undefined,hours:hours||undefined,
  entrance:xy(raw.navi?.entr_location??raw.entr_location??raw.entrance),
  exit:xy(raw.navi?.exit_location??raw.exit_location??raw.exit)}
}
function localPage(n:Network,q:Query):Results{
 const profile=profiles[n.industry]
 function classify(p:Point):[string,string]{
   if(n.candidates.includes(p))return ['120000','候选点位']
   if(n.exits.includes(p))return ['150000',profile.from]
   if(n.offices.includes(p))return [n.industry==='tea'?p.name.includes('影')?'080000':'060000':'120000',profile.to]
   if(n.amenities.includes(p))return [({'公交站':'150000','商务园区':'120000','餐厅':'050000','休闲娱乐':'080000'} as Record<string,string>)[p.group!]||'070000',p.group!]
   return [n.industry==='pharmacy'?'090000':['convenience','fruit'].includes(n.industry)?'060000':'050000',profile.store+(n.stores.includes(p)?' 已有门店':' 竞品')+(n.industry==='tea'?' 奶茶':'')]
 }
 const rows=allPoints(n).filter(p=>{
   if(p.observed)return false
   const [type,desc]=classify(p)
   const haystack=[p.id,p.name,p.address,p.category,p.brand,desc,categories.find(c=>c[0]===type)?.[1]].join(' ').toLowerCase()
   return (!q.types||q.types===type)&&inScope(p,q)&&q.keywords.toLowerCase().split(/\s+/).every(word=>haystack.includes(word))
 })
 if(q.center)rows.sort((a,b)=>distance(a,pointAt(q.center!))-distance(b,pointAt(q.center!)))
 const end=q.size*q.page
 return {items:rows.slice(end-q.size,end),more:rows.length>end,service:'本机合成样本',page:q.page}
}

// JS API calls cannot be cancelled at the transport. Ignore late callbacks and
// free timeout/listener state when the search panel or credential session ends.
function plugin<T>(signal:AbortSignal,call:(done:(result:T)=>void,fail:(e:Error)=>void)=>void){
 return new Promise<T>((resolve,reject)=>{
  signal.throwIfAborted()
  let finished=false
  const abort=()=>end(()=>reject(signal.reason))
  const timer=window.setTimeout(()=>end(()=>reject(new Error('地点服务超时'))),6500)
  function end(fn:()=>void){
    if(finished)return
    finished=true;clearTimeout(timer);signal.removeEventListener('abort',abort);fn()
  }
  signal.addEventListener('abort',abort,{once:true})
  try{call(value=>end(()=>resolve(value)),e=>end(()=>reject(e)))}
  catch{end(()=>reject(new Error('地点插件暂不可用')))}
 })
}
export function suggestions(session:AMapSession,city:string,input:string,signal:AbortSignal){
 return plugin<string[]>(signal,done=>{
  const ac=new session.A.AutoComplete({city,citylimit:true})
  ac.search(input,(status:string,result:any)=>{
    const names:string[]=status==='complete'&&Array.isArray(result?.tips)?result.tips.map((t:any)=>text(t?.name,80)).filter(Boolean):[]
    done([...new Set(names)].slice(0,5))
  })
 })
}

function jsPage(session:AMapSession,q:Query,signal:AbortSignal){
 return plugin<{rows:any[],more:boolean}>(signal,(done,fail)=>{
   const {A}=session
   const search=new A.PlaceSearch({city:q.city,citylimit:true,type:q.types,pageIndex:q.page,pageSize:q.size,
      extensions:'all',autoFitView:false})
   const cb=(status:string,result:any)=>{
     if(status==='no_data'){done({rows:[],more:false});return}
     const list=result?.poiList
     if(status==='complete'&&Array.isArray(list?.pois)){
       const count=Number(list.count)
       done({rows:list.pois,more:count>0?q.page*q.size<count:list.pois.length>=q.size})
       return
     }
     const reason=String(result?.info??result)
     const code=String(result?.infocode??result?.code??reason)
     if(/OVER_LIMIT|QPS|EXCEEDED|TOO_FREQUENT|DAILY_LIMIT|QUOTA/i.test(reason)||
       /^(?:429|100(?:03|04|10|14|15|19|20|21|29|44|45))$/.test(code))
       fail(new OnlineError('地点查询受限，请核对配额或稍后重试。','quota'))
     else if(/INVALID_USER|USERKEY|PRIVILEGES|NO_EFFECTIVE_INTERFACE|USER_KEY_RECYCLED/i.test(reason)||
       /^(?:401|403|100(?:01|02|05|06|07|08|09|12|13|22|23|26|41))$/.test(code))
       fail(new OnlineError('地点搜索未获授权，请核对 JS API 配置。','auth'))
     else fail(new Error('JS 地点查询暂不可用'))
   }
   if(q.center)search.searchNearBy(q.keywords,asMapData(session,q.center),q.radius,cb)
   else if(q.polygon.length)search.searchInBounds(q.keywords,new A.Polygon({path:asMapData(session,q.polygon)}),cb)
   else search.search(q.keywords,cb)
 })
}
export async function searchPage(n:Network,session:AMapSession|undefined,q:Query,signal:AbortSignal):Promise<Results>{
 if(n.source==='demo')return localPage(n,q)
 if(!session)throw new Error('正在等待地图授权。')
 let rows:any[],more:boolean,service:string
 try{
   const page=await jsPage(session,q,signal)
   rows=page.rows;more=page.more;service='高德 JS · PlaceSearch'
 }catch(e){
   signal.throwIfAborted()
   if(e instanceof OnlineError)throw e
   const fallback=await onlineApi<Results>('amap/search',q,signal)
   rows=fallback.items;more=fallback.more;service='高德 Web · '+fallback.service.split('/').pop()
 }
 signal.throwIfAborted()
 const items:Item[]=[]
 rows.slice(0,q.size).forEach((raw,index)=>{
   const point=raw&&normalise(raw,q,index)
   if(point&&!items.some(x=>identical(x,point)))items.push(point)
 })
  return {items,more:more&&q.page*q.size<200,page:q.page,service}
}
