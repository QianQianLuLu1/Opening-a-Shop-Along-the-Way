export type Industry='coffee'|'tea'|'convenience'|'restaurant'|'fastfood'|'bakery'|'pharmacy'|'fruit'
export type Strategy='coverage'|'balanced'|'profit'
export const strategyName={coverage:'覆盖优先',balanced:'综合权衡',profit:'盈利优先'}
export type Stress={rentRise:number,from:number,labor:number,unitRise:number,tax:number}
export type Projection={loss:number,curve:number[],stress?:Stress}
export type Earnings={monthly:number,revenue:number,needed:number|null,gap:number|null,payback:number|null}
export type Indoor={cpid:string,floor?:number,truefloor?:string}
export type Point={id:string,name:string,lng:number,lat:number,rent:number,poiId?:string|null,address?:string|null,category?:string|null,group?:string,brand?:string,rating?:number,hours?:string,observed?:boolean,sampledBy?:string[],indoor?:Indoor,anchor?:'entrance'|'exit'|'poi'|'stop'}
export type OnlineOptions={radius:number,exits:number,offices:number,candidates:number,competitors:number,rent:number,qps:number,maxRequests:number}
export const defaultOnlineOptions:OnlineOptions={radius:1500,exits:4,offices:12,candidates:8,competitors:25,rent:25000,qps:3,maxRequests:60}
export type InitialSites={stores:Point[],candidates:Point[],supplementCandidates:boolean}
export const originTitles={metro:'地铁出口',bus:'公交站',mixed:'地铁出口与公交站'}
export const destinationOptions=['写字楼','购物中心','电影院','住宅小区','商务园区','医院','菜市场','商业街','商业广场']
export const amenityOptions=['公交站','商务园区','便利店','购物中心','咖啡','餐厅','休闲娱乐','社区服务','快递站','诊所','医院','菜市场']
export type CustomProfile={name:string,origin:keyof typeof originTitles,rival:string,destinations:string[],amenities:string[],priorities:Priorities}
export type BusinessProfile={industry:Industry,customProfile?:CustomProfile}
export function samplingKey({industry,customProfile:p}:BusinessProfile){
 return p?JSON.stringify([industry,p.name,p.origin,p.rival,p.destinations,p.amenities]):industry
}
export function profileFor({industry,customProfile:p}:BusinessProfile){
 const base=profiles[industry]
 return p?{...base,name:p.name,store:p.name,icon:'店',scene:'自定义业态',from:originTitles[p.origin],to:p.destinations.join('与'),rival:p.rival}:base
}
export type AnalysisTarget={customProfile?:CustomProfile,city:string,area:string,centerPoiId?:string,industry:Industry}
export type ProjectDefaults=Pick<Settings,'count'|'budget'|'limit'|'price'|'variable'|'fixed'|'days'|'orders'>
export type OnlineInput=AnalysisTarget&{projectDefaults?:ProjectDefaults,webKey?:string,jsKey?:string,securityCode?:string,options:OnlineOptions,sites?:InitialSites}
export type PlaceItem={poiId:string,name:string,city:string,address:string,category:string,lng:number,lat:number}
export type PlaceDetail={name:string,address:string,city:string,category:string,district:string,
 poiLocation?:string,entrance?:string,exit?:string,indoor?:Indoor,brand?:string,rating?:number,hours?:string}
export type Priorities={coverage:number,amenities:number,competition:number}
export type RouteReview={exit:string,site:string,office:string,direct:number,first:number,second:number,coords:string}
export type ShopBudget={
 projection?:Projection,
 availability?:'available'|'unavailable'|'unknown'|'leased'|'expired',price?:number|null,variable?:number|null,fixed?:number|null,
 orders?:number|null,days?:number|null,renovation?:number|null,equipment?:number|null,franchise?:number|null,
 transfer?:number|null,deposit?:number|null,stock?:number|null,prepaid?:number|null,reserve?:number|null,promotion?:number|null
}
export type InvestmentLimits={maxNeeded?:number|null,fullCapital?:boolean,availableOnly?:boolean,maxPayback?:number|null,maxCapital?:number|null}
export type Investment={fullCash:number|null,investment:number|null,capital:number|null,payback:(number|null)[],annualRoi:(number|null)[]}
export type Settings={
 business?:Record<string,ShopBudget>, limits?:InvestmentLimits,
 strategy:Strategy,priorities:Priorities,budget:number,count:number,limit:number,closed:string[],exclude:string[],
 rents:Record<string,number>,weights:Record<string,number>,price:number,variable:number,fixed:number,days:number,orders:number,
 waitSeconds?:Record<string,number>,reviews?:RouteReview[],fieldNotes?:Record<string,string>,observedSites?:string[]
}
export type Network={customProfile?:CustomProfile,industry:Industry,center?:[number,number]|null,centerPoiId?:string|null,amenities:Point[],sampled:Record<string,string[]>,clipped?:Record<string,string[]>,measured:Record<string,string>,calls:number,stopReason?:'auth'|'budget'|'quota'|'rate',source:'live'|'demo',city:string,area:string,exits:Point[],offices:Point[],candidates:Point[],stores:Point[],competitors:Point[],times:Record<string,Record<string,number|null>>,tools:string[],historyTools?:string[],warnings:string[]}
export type SiteContext={counts:Record<string,number|null>,amenities:number|null,rivals:number|null,nearest:number|null,competition:number|null,walking:number|null,factor:number}
export type Context={sites:Record<string,SiteContext>,notes:string[],weights:number[],coverageValue:number,balancedValue:number,profitValue?:number}
export type Plan={earnings?:Earnings,ids:string[],gain:number,upper:number,weight:number,detour:number,overlap:number,duplicate:number,rent:number,covered:string[]}
export type Route={id:string,exit:string,office:string,direct:number,weight:number,old:boolean,unknown:boolean,
 via:Record<string,number|null>,walkVia:Record<string,number|null>,reviewed:string[]}
export type Inspection={exit:string,site:string,office:string,routeId:string,walk:number|null,wait:number,
 slack:number|null,testWait:number|null,after:Plan|null,reason:string}
export type Gap = {
 missed:string[],unknown:number,origins:{id:string,count:number,weight:number}[],
 options:{id:string,covered:string[],weight:number,rent:number,extraBudget:number,extraSlots:number}[]
}
export type Finance=Partial<Investment>&{id:string,rent:number,threshold:number|null,breakEven:number|null,maxRent:number,conservative:number,base:number,optimistic:number}
export type Result={profit:Plan,profitReason:string,best:Plan,balanced:Plan,context:Context,gap:Gap,inspections:Inspection[],second:Plan|null,baseline:Plan,singles:Plan[],plans:Plan[],total:number,existing:number,checked:number,uncertain:number,routes:Route[],finance:Finance[],stability:{label:string,ids:string[],gain:number,weight:number}[],methods:{label:string,ids:string[],gain:number,rent:number}[],warnings:string[],
  alternatives?:{runnerUp:Plan|null,bySite:Record<string,string[]>}}
export type Data={network:Network,settings:Settings,result:Result}
export type ModelInput={apiKey:string,baseUrl:string,model:string}
export type ModelConfig={source:'env'|'session'|'local'|'none',model:string,baseUrl?:string,revision?:string,persisted?:boolean}
export type Config={web:boolean,live:boolean,jsKey:string,llm:boolean,model:string,llmConfig?:ModelConfig,publicMode?:boolean,
  amap?:{source:'env'|'session'|'local'|'none',missing:string[],options:OnlineOptions,revision:string,persisted?:boolean}}
export type View='desk'|'lab'|'report'|'properties'|'analysis'
export type Module='offers'|'city'|'cost'|'help'|'trace'|'import'|'site'|'options'|'comparison'|'point'|'route'|'add'|'footfall'
// Private, temporary observations. Deliberately outside Network and Settings.
export type Footfall={day:string,times:string[],counts:Record<string,(number|null)[]>,slot:number}
export type Message={q:string,a:string,error?:boolean}
export type TipKind='info'|'success'|'warning'|'error'
export const allPoints=(n:Network)=>[...n.candidates,...n.exits,...n.offices,...n.stores,...n.competitors,...n.amenities]
export const currentPlan=(d:Data)=>d.settings.strategy==='profit'?d.result.profit:d.settings.strategy==='balanced'?d.result.balanced:d.result.best
export const existingSummary=(r:Result)=>
 '已有门店覆盖 '+r.existing+' / '+r.total+' 条路线，新增覆盖 0 条，新增月租 0 元。'
// A lost existing-store route may become a new-store gain even as total
// coverage declines. Show all three counts when changing existing waits.
export function storeCoverageChange(before:Data,after:Data){
 if(!after.network.stores.some(({id})=>before.settings.waitSeconds?.[id]!==after.settings.waitSeconds?.[id]))return ''
 const from=before.result.existing,to=after.result.existing
 const old=currentPlan(before).gain,now=currentPlan(after).gain
 return '已有店覆盖 '+from+' → '+to+' 条，新增覆盖 '+old+' → '+now+' 条，合计覆盖 '+(from+old)+' → '+(to+now)+' 条。'
}
export function gapSummary({network:n,result:{gap}}:Data){
 const unknown=gap.unknown?'另有 '+gap.unknown+' 条路线待核实。':''
 if(!gap.missed.length)return '当前没有确认未覆盖的正权重路线。'+unknown
 const tops=gap.origins.slice(0,2).map(v=>n.exits.find(p=>p.id===v.id)?.name+' '+v.count+' 条').join('、')
 const text='当前有 '+gap.missed.length+' 条正权重路线确认未覆盖。按权重看，优先核验'+tops+'。'+unknown
 const item=gap.options[0]
 if(!item)return text+'其余候选点均无法确认补上这些路线，可在缺口附近另选点复核。'
 return text+'保留当前组合，再加 '+item.id+' 点可补 '+item.covered.length+' 条，月租增加 '+item.rent.toLocaleString('zh-CN')+' 元。'+
  (item.extraSlots?'需多开 1 家。':'')+(item.extraBudget?'预算还差 '+item.extraBudget.toLocaleString('zh-CN')+' 元。':'')+'这是扩店假设，未改变当前推荐。'
}
export const profiles={
 coffee:{name:'咖啡',store:'咖啡店',scene:'早高峰通勤',from:'地铁出口',to:'办公楼',rival:'咖啡',icon:'杯',finance:{price:22,variable:8,fixed:24000,orders:150}},
 tea:{name:'茶饮',store:'茶饮店',scene:'商圈休闲',from:'交通站点',to:'商场与影院',rival:'奶茶',icon:'茶',finance:{price:18,variable:7,fixed:22000,orders:165}},
 convenience:{name:'便利店',store:'便利店',scene:'社区归家',from:'交通站点',to:'住宅小区',rival:'便利店',icon:'店',finance:{price:25,variable:18,fixed:18000,orders:230}},
 restaurant:{name:'正餐',store:'餐厅',scene:'下班聚餐',from:'交通站点',to:'写字楼与商场',rival:'中餐厅',icon:'餐',finance:{price:78,variable:33,fixed:52000,orders:86}},
 fastfood:{name:'快餐',store:'快餐店',scene:'工作日午餐',from:'交通站点',to:'办公楼与园区',rival:'快餐',icon:'饭',finance:{price:26,variable:12,fixed:30000,orders:175}},
 bakery:{name:'烘焙',store:'烘焙店',scene:'早餐与下午茶',from:'交通站点',to:'写字楼与社区',rival:'面包店',icon:'麦',finance:{price:32,variable:13,fixed:29000,orders:125}},
 pharmacy:{name:'药店',store:'药店',scene:'就医与社区购药',from:'交通站点',to:'医院与社区',rival:'药房',icon:'药',finance:{price:56,variable:36,fixed:26000,orders:115}},
 fruit:{name:'水果店',store:'水果店',scene:'下班采购',from:'交通站点',to:'小区与菜市场',rival:'水果店',icon:'果',finance:{price:38,variable:24,fixed:19000,orders:140}},
}
export const distance=(a:Pick<Point,'lng'|'lat'>,b:Pick<Point,'lng'|'lat'>)=>Math.round(111195*Math.hypot(a.lat-b.lat,(a.lng-b.lng)*Math.cos((a.lat+b.lat)*Math.PI/360)))
export const samePlace=(a:Point,b:Point)=>!!a.poiId&&a.poiId===b.poiId||a.name===b.name&&distance(a,b)<15
// An observation can already be a sampled competitor. Keep one geographic
// marker without changing which POIs are allowed to affect the model.
export const showRivals=(items:Point[])=>items.filter(p=>!p.observed||!items.some(x=>!x.observed&&samePlace(p,x)))
export const money=(x:number)=>Number((x/10000).toFixed(6))+' 万'
export const label=(p:Plan)=>p.ids.join(' + ')||'暂缓开店'
export const duration=(s:number)=>s<60?Math.round(s)+' 秒':Math.floor(s/60)+' 分'+(s%60>=1?' '+Math.floor(s%60)+' 秒':'')

