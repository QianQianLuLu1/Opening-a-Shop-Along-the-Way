/** Private, user-supplied records. Never serialize the app store, raw map or credentials. */
import {combine,earningOrder,flatYear,profitReason,projectionFor,withinCash} from './earnings'
import type {Earnings} from './types'
import Papa from 'papaparse'
import {checkNames,checkStates,reviewState,type CheckKey,type Checks} from './opening'
import {preparationNames,type PreparationKey,type PreparationProgress} from './preparation.ts'
import {pendingQuote,unavailableAt} from './listingIdentity'
import {surveyKey} from './competitorIdentity'
import {planNotices} from './marketPlans'
import {projectYear,readStress,readCurve,readActual,readLaunch,reviewFor,freezeLaunch,type Launch,type Actual} from './forecast'
import {profiles,profileFor,samplingKey,originTitles,destinationOptions,amenityOptions,type CustomProfile, type Industry, type Settings, type Data, type ShopBudget,type Stress, type InvestmentLimits, type Finance, currentPlan} from './types'
import {cents, funding, shopFinance, investmentWindow, type Operations} from './businessMath'

export const exitFields={
 depositRefund:'押金退回',prepaidRefund:'预付租金退回',stockResale:'余货回收',equipmentResale:'设备转卖',
 penalty:'另付违约金',clearance:'清场费'
}
export type ExitPlan={month:number}&Record<keyof typeof exitFields,number>
export type Shop=ShopBudget & {
 preparation?:PreparationProgress,exitPlan?:ExitPlan,
 walkSeconds?:number,walkPath?:string,walkSource?:string,walkDate?:string,
 checks?:Checks,passers?:number,delivery?:number,targetNet?:number,rentMonths?:number,
 id:string,name:string,address?:string,area?:number,rent?:number,lease?:number,lng?:number,lat?:number,
 source?:string,date?:string,validUntil?:string,sourceUrl?:string,note?:string,rivals?:number,waiting?:number,contact?:string,phone?:string,payment?:string,loss?:number,curve?:number[],stress?:Stress
}
export type Indicator={name:string,unit:string,value:number}
export type Listing=Pick<Shop,'id'|'name'|'address'|'rent'|'lease'|'payment'|'area'|'transfer'|'availability'|'validUntil'|'sourceUrl'> & {city:string,district:string,source:string,date:string}
export const planKinds=['轨道交通','住宅小区','商业综合体','其他'] as const
export const planStages=['规划中','建设中','已落地','已延期','已取消'] as const
export type Market={extra?:Indicator[],sourceUrl?:string,verified?:boolean,amenities?:string,id:string,scope:string,date:string,source:string,period?:string,residents?:number,workers?:number,spend?:number,people?:number,
 planName?:string,planKind?:typeof planKinds[number],planStage?:typeof planStages[number],expectedOn?:string}
export type Flow={kind:'shop'|'origin',id:string,date:string,time:string,people:number,source:string}
export const ages=['young','adult','middle','senior'] as const
export const groups=['office','resident','student','visitor'] as const
export const demographicLabels={young:'24 岁及以下',adult:'25–39 岁',middle:'40–59 岁',senior:'60 岁及以上',office:'上班族',resident:'居民',student:'学生',visitor:'游客'}
export type Audience={id:string,spend?:number,date:string,source:string,sampleSize?:number,period?:string}&Partial<Record<(typeof ages)[number]|(typeof groups)[number],number>>
export type Pin={lng:number,lat:number,accuracy:number}
export const inspectionFields={visibility:'门店可见度',sign:'招牌辨识度',obstructions:'遮挡情况',access:'入口与通行',frontage:'门面与展示',retake:'补拍与核实建议'}
export type Assessment={photo:number,ai:boolean}&Partial<Record<keyof typeof inspectionFields,string>>
export function assessmentText(row:Assessment){
 return (row.photo?'照片 '+row.photo:'现场')+' · '+(row.ai?'AI 辅助，已人工核对':'人工核对')+' · '+
   (Object.keys(inspectionFields) as (keyof typeof inspectionFields)[]).filter(k=>row[k]).map(k=>inspectionFields[k]+'：'+row[k]).join('，')
}
export type Visit={assessments?:Assessment[],key:string,id:string,date:string,time:string,source:string,photos:string[],position?:Pin,note?:string,waiting?:number}
export type Quote={id:string,rent:number,availability?:Shop['availability'],date?:string,source?:string,payment?:string,sourceUrl?:string,validUntil?:string}
export const rivalStates=['营业中','暂停营业','已停业','待核实'] as const
export type Survey={status?:typeof rivalStates[number],product?:string,review?:string,key:string,id:string,date:string,source:string,name:string,branchId?:string,brand?:string,rating?:number,
 hours?:string,price?:number,queue?:number,sales?:number,period?:string,note?:string,distance?:number}
export type Goals={strictPayback?:boolean,months?:number,cash?:number,minFlow?:number,maxRivals?:number}
export type Rules=InvestmentLimits&{weighted?:boolean,profit?:boolean}
export type Filters={rules:Rules,ids:string[],at:string}
type RouteBase={weights?:Record<string,number>,excluded:string[],blocked?:string[]}
// A dated comparison is deliberately small. Neither search prompts, raw POIs
// nor private details from the other projects travel with a project backup.
export type AreaSummary={
 name:string,date:string,source:string,count?:number,rent?:number,leadSource?:string,leadDate?:string,
 people?:number,period?:string,spend?:number,residents?:number,workers?:number,verified?:boolean,
 stops?:number,destinations?:number,rivals?:number,mapDate?:string,anchor?:string
}
export type Priority='profit'|'payback'|'downside'
export type Preferences={district?:string,minArea?:number,maxArea?:number,investment?:number,budgetOrigin?:'entered'|'guidance',priority?:Priority}
export type Selection=Preferences&{group:string,areas:AreaSummary[],budget?:number,comparedOn?:string}
export function sizeStatus(area?:number,preferences:Preferences={}){
 const {minArea,maxArea}=preferences
 if(minArea==null&&maxArea==null)return 'match'
 if(area==null)return 'unknown'
 return (minArea!=null&&area<minArea)||(maxArea!=null&&area>maxArea)?'outside':'match'
}
export function readPreferences(raw:Raw):Preferences{
 const out:Preferences={}
 if(raw.priority!=null){
   if(raw.priority!=='profit'&&raw.priority!=='payback'&&raw.priority!=='downside')throw Error('推荐偏好无效')
   out.priority=raw.priority
 }
 if(!isEmpty(raw.district))out.district=required(raw.district,'区县',40)
 for(const k of ['minArea','maxArea'] as const)if(!isEmpty(raw[k]))out[k]=numeric(raw[k],'铺位面积',1e6,.01)
 if(out.minArea!=null&&out.maxArea!=null&&out.maxArea<out.minArea)throw Error('最大面积不能小于最小面积')
 if(!isEmpty(raw.investment))out.investment=numeric(raw.investment,'单店一次性投入',2e10)
 if(raw.budgetOrigin!=null){
   if(raw.budgetOrigin!=='entered'&&raw.budgetOrigin!=='guidance')throw Error('预算依据无效')
   out.budgetOrigin=raw.budgetOrigin
 }
 return out
}
export type Project={
 selection?:Selection,
 id:string,name:string,city:string,area:string,industry:Industry,customProfile?:CustomProfile,demo:boolean,updated:number,ops:Operations,
 budget:number,count:number,limit:number,goals:Goals,listings?:Listing[],shops:Shop[],flow:Flow[],audience:Audience[],markets:Market[],
 visits:Visit[],surveys:Survey[],quotes:Quote[],launches:Launch[],actuals:Actual[],
 reviewDays?:number,applied?:Filters,summary?:string,route?:RouteInputs,routeBase?:RouteBase
}
export type RouteInputs=Pick<Settings,'budget'|'limit'|'count'|'strategy'|'priorities'|'closed'|'exclude'|'weights'|'rents'|'waitSeconds'|'observedSites'|'fieldNotes'|'business'|'limits'|keyof Operations>
export type Severity='高风险'|'需关注'|'待核实'|'正常'
export type Risk={level:Severity,title:string,text:string}
export type Measurement={shop:Shop,failed:CheckKey[],needed:number|null,finance:Finance|null,average:number|null,risks:Risk[],audience?:Audience,level:Severity}
export const severity:Severity[]=['高风险','需关注','待核实','正常']
export const amount=(x?:number|null)=>x==null?'待补充':x.toLocaleString('zh-CN',{maximumFractionDigits:2})
export const yuan=(x?:number|null)=>x==null?'待补充':'¥'+amount(x)
export const ratioText=(x?:number|null)=>x==null?'—':amount(x)+'%'
export const availabilityLabels={available:'确认在租',unknown:'待核实',unavailable:'不可租',leased:'已出租',expired:'已失效'}
export const periodText=(f:Finance|null,k=1)=>!f||f.investment==null?'待补充':f.payback?.[k]==null?'无法回本':amount(f.payback[k])+' 个月'
export const uniqueId=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('')
export const today=()=>{const d=new Date();return new Date(d.valueOf()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}
export type IndustryTemplate=Pick<Project,'industry'|'ops'|'budget'|'count'|'limit'|'goals'|'reviewDays'> & {customProfile:CustomProfile}
export function newProject(name:string,city:string,area:string,industry:Industry,template?:IndustryTemplate):Project{
 return {id:uniqueId(),name,city,area,industry,demo:false,updated:Date.now(),ops:{...profiles[industry].finance,days:30},
   budget:60000,count:2,limit:180,goals:{},shops:[],flow:[],audience:[],markets:[],visits:[],surveys:[],quotes:[],launches:[],actuals:[],...(template?industryTemplate(template):{})}
}
type Raw=Record<string,unknown>
export const isEmpty=(x:unknown)=>x==null||typeof x==='string'&&!x.trim()
export const required=(v:unknown,label:string,max=100)=>{
 if(typeof v!=='string'||!v.trim()||v.trim().length>max||/[\u0000-\u001f]/.test(v))throw Error(label+'须填写 1 至 '+max+' 个有效字符')
 return v.trim()
}
export function idOf(v:unknown){
 const key=required(v,'编号',24)
 if(!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(key)||Object.hasOwn(Object.prototype,key))throw Error('编号请用字母、数字、短横线或下划线，并以字母或数字开头')
 return key
}
export function numeric(v:unknown,label:string,max=1e9,min=0,digits=2){
 const raw=String(v).trim()
 if(isEmpty(v)||!['number','string'].includes(typeof v)||!(/^-?\d+(\.\d+)?$/.test(raw))||!Number.isFinite(+raw)||
    +raw<min||+raw>max||(raw.split('.')[1]?.length??0)>digits)
   throw Error(label+'应为 '+min+' 至 '+max+(digits?' 的数值，最多 '+digits+' 位小数':' 的整数'))
 return +raw
}
export function dateOf(v:unknown){
 const date=required(v,'日期',10)
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
   throw Error('日期请按年-月-日填写，如 2026-10-08')
 return date
}
export const operatingFields={price:'客单价',variable:'单均变动成本',fixed:'月固定支出（不含租金）',days:'月营业天数',orders:'预计日订单'}
export const cashFields={stock:'首批进货',prepaid:'预付租金',promotion:'开业推广',reserve:'周转储备'}
export const costFields={renovation:'装修费',equipment:'设备费',franchise:'加盟费',transfer:'转让费',deposit:'可退押金'}
export function missingCosts(shop:Shop,rules:Rules){
 const full=rules.profit&&rules.maxNeeded!=null||rules.fullCapital&&rules.maxCapital!=null
 const capital=full||rules.maxCapital!=null
 if(!capital&&rules.maxPayback==null)return []
 const labels={...costFields,...cashFields}
 const keys=Object.keys(labels) as (keyof typeof labels)[]
 return keys.filter(k=>shop[k]==null&&(k==='deposit'?capital:full||Object.hasOwn(costFields,k))).map(k=>labels[k])
}
const shopNumbers={rent:'月租',area:'面积',lease:'租期月数',lng:'高德经度',lat:'高德纬度',waiting:'等待秒数',rivals:'500 米同业数',...costFields,...cashFields,...operatingFields}
const constraints:Record<string,[number,number,number]>={
 fixed:[1e9,0,2],days:[31,1,0],orders:[1e6,0,0],price:[1e6,0,2],variable:[1e6,0,2],area:[1e6,0.01,2],
 lease:[1200,1,0],rivals:[10000,0,0],waiting:[3600,0,0],lng:[180,-180,9],lat:[90,-90,9]
}
function quoteFields(raw:Raw){
 const result:Pick<Shop,'sourceUrl'|'validUntil'>={}
 if(!isEmpty(raw.validUntil)){
   result.validUntil=dateOf(raw.validUntil)
 }
 if(!isEmpty(raw.sourceUrl)){
   const value=required(raw.sourceUrl,'原始链接',600)
   try{
      const url=new URL(value)
      if(!/^https?:$/.test(url.protocol)||url.username||url.password||url.href.length>600)throw Error()
      result.sourceUrl=url.href
   }catch{throw Error('原始链接请填写不含账号和密码的 HTTP 或 HTTPS 网址')}
 }
 return result
}
export const unavailable=(s:Shop,asOf=today())=>unavailableAt(s,asOf)
// A rent simulation is not a new verification of the listing.
export function trialRent(s:Shop,rent:number):Shop{
 if(s.rent===rent)return s
 const availability=unavailable(s)?(s.availability==='leased'||s.availability==='unavailable'?s.availability:'expired'):'unknown'
 return {...s,rent,source:'经营助手试算',date:undefined,sourceUrl:undefined,validUntil:undefined,availability}
}
export function quoteAlert(p:Project,s:Shop,asOf=today()){
 const lead=pendingQuote(p,s,asOf)
 if(!lead)return ''
 const status=unavailable(lead,asOf)?quoteWarning(lead,p.reviewDays,asOf):
   availabilityLabels[lead.availability??'unknown']+'，月租 '+yuan(lead.rent)
 return lead.date+' 的招租线索显示'+status+'，候选资料尚未更新'
}
export function canNegotiate(p:Project,s:Shop,alert=quoteAlert(p,s)){
 return !alert&&!unavailable(s)&&!reviewState(p,s).failed.length
}
export function quoteWarning(s:Shop,days=30,asOf=today()){
 if(s.validUntil&&s.validUntil<asOf)return '报价已到期，请复核'
 if(unavailable(s,asOf))return availabilityLabels[s.availability!]
 if(!s.date)return '尚未记录核实日期'
 if(s.date>asOf)return '核实日期晚于今天，请更正'
 if(Date.parse(asOf)-Date.parse(s.date)>days*86400000)return '已超过 '+days+' 天，请复核租金与出租状态'
 return ''
}
function isRecord(value:unknown):value is Raw{
 return !!value&&typeof value==='object'&&!Array.isArray(value)
}
export function readExitPlan(raw:unknown):ExitPlan{
 if(!isRecord(raw)||Object.keys(raw).some(k=>k!=='month'&&!Object.hasOwn(exitFields,k)))
   throw Error('退租试算格式不正确')
 const plan={month:numeric(raw.month,'退出月份',12,1,0)} as ExitPlan
 for(const key of Object.keys(exitFields) as (keyof typeof exitFields)[]){
   plan[key]=numeric(raw[key],exitFields[key])
 }
 return plan
}
function readPreparation(raw:unknown):PreparationProgress{
 if(!isRecord(raw))throw Error('筹备进度格式不正确')
 const result:PreparationProgress={}
 for(const [key,row] of Object.entries(raw)){
   if(!Object.hasOwn(preparationNames,key)||!isRecord(row)||typeof row.done!=='boolean'||Object.keys(row).some(k=>k!=='done'&&k!=='due'))
     throw Error('请核对筹备任务和完成状态')
   result[key as PreparationKey]={done:row.done,...(row.due===undefined?{}:{due:dateOf(row.due)})}
 }
 return result
}
export function readShop(raw:Raw):Shop{
 const id=idOf(raw.id),name=required(raw.name,'铺位名称',100)
 const s:Shop={id,name,availability:'unknown',...quoteFields(raw)}
 if(raw.preparation!=null)s.preparation=readPreparation(raw.preparation)
 if(raw.exitPlan!=null)s.exitPlan=readExitPlan(raw.exitPlan)
 if(!isEmpty(raw.availability)){
   const choice=(Object.keys(availabilityLabels) as (keyof typeof availabilityLabels)[]).find(k=>k===raw.availability||availabilityLabels[k]===raw.availability)
   if(!choice)throw Error('出租状态请填写确认在租、待核实、不可租、已出租或已失效')
   s.availability=choice
 }
 for(const [key,label] of Object.entries(shopNumbers)){
   if(!isEmpty(raw[key]))Object.assign(s,{[key]:numeric(raw[key],label,...(constraints[key]??[1e9,0,2] as const))})
 }
 for(const [key,label,max,min,digits] of [['passers','全天门前客流',1e9,0,0],['delivery','日均外卖单量',1e6,0,0],['targetNet','目标月结余',1e12,0,2],['rentMonths','谈租回本期限',1200,1,0]] as const){
   if(!isEmpty(raw[key]))s[key]=numeric(raw[key],label,max,min,digits)
 }
 if(raw.checks!=null){
   if(typeof raw.checks!=='object'||Array.isArray(raw.checks))throw Error('铺位核查格式不正确')
   s.checks={}
   for(const [key,x] of Object.entries(raw.checks)){
     if(!Object.hasOwn(checkNames,key)||!x||typeof x.status!=='string'||!Object.hasOwn(checkStates,x.status))throw Error('请核对开店条件和状态')
     s.checks[key as CheckKey]={status:x.status,date:dateOf(x.date),...(!isEmpty(x.note)?{note:required(x.note,'核查依据',160)}:{})}
   }
 }
 if(!isEmpty(raw.loss))s.loss=numeric(raw.loss,'订单分流',100)
 if(raw.curve!=null)s.curve=readCurve(raw.curve)
 if(raw.stress!=null)s.stress=readStress(raw.stress)
 if((s.lng==null)!==(s.lat==null))throw Error('经纬度需要同时填写，暂时不清楚可以都留空')
 for(const k of ['note','source','address'] as const)if(!isEmpty(raw[k]))s[k]=required(raw[k],{note:'备注',address:'地址',source:'来源'}[k],k==='source'?100:160)
 if(!isEmpty(raw.date))s.date=dateOf(raw.date)
 if(['walkSeconds','walkPath','walkSource','walkDate'].some(k=>!isEmpty(raw[k]))){
   s.walkSeconds=numeric(raw.walkSeconds,'绕行秒数',86400,0,0)
   s.walkPath=required(raw.walkPath,'步行起终点',120)
   s.walkSource=required(raw.walkSource,'步行来源')
   s.walkDate=dateOf(raw.walkDate)
 }
 for(const k of ['contact','phone','payment'] as const)if(!isEmpty(raw[k]))s[k]=required(raw[k],{contact:'联系人',phone:'联系方式',payment:'押付方式'}[k],64)
 return s
}
export function withOpeningChecks(p:Project,id:string,checks:Checks):Project{
 const site=p.shops.find(s=>s.id===id)
 if(!site)throw Error('未找到铺位 '+id)
 const updated=readShop({...site,checks})
 const changed=reviewState(p,site).failed.join()!==reviewState(p,updated).failed.join()
 return {...p,shops:p.shops.map(s=>s===site?updated:s),...(changed?{applied:undefined,summary:undefined}:{})}
}
export function recordQuote(quotes:Quote[],s:Shop):Quote[]{
 if(s.rent==null)return quotes
 const {id,rent,date,source,payment,validUntil,sourceUrl,availability}=s
 const last=[...quotes].reverse().find(q=>q.id===id)
 if(last&&last.rent===rent&&last.date===date&&last.source===source&&last.payment===payment&&last.validUntil===validUntil&&last.sourceUrl===sourceUrl&&last.availability===availability)return quotes
 return [...quotes,{id,rent,date,source,payment,validUntil,sourceUrl,availability}].slice(-5000)
}
export function editSite(p:Project,raw:Raw):Project{
 const site=readShop(raw)
 const prev=p.shops.find(s=>s.id===site.id)
 const draft=insertRow({...p,shops:p.shops.filter(x=>x!==prev)},'shops',site)
 if(prev)draft.shops=p.shops.map(x=>x===prev?site:x)
 draft.quotes=recordQuote(prev?recordQuote(p.quotes,prev):p.quotes,site)
 return draft
}
export function token(v:unknown){
 if(typeof v!=='string'||!/^[a-f0-9]{32}$/.test(v))throw Error('实勘或附件标识无效')
 return v
}
export function readAssessment(raw:Assessment):Assessment{
 const row:Assessment={photo:numeric(raw.photo,'照片序号',8,0,0),ai:raw.ai}
 if(typeof row.ai!=='boolean'||(!row.photo&&row.ai))throw Error('请核对照片来源')
 for(const k of Object.keys(inspectionFields) as (keyof typeof inspectionFields)[]){
   if(!isEmpty(raw[k]))row[k]=required(raw[k],inspectionFields[k],120)
 }
 if(Object.keys(row).length<3)throw Error('请至少填写一项核查结果')
 return row
}
function readVisit(x:Visit):Visit{
 if(!Array.isArray(x.photos)||x.photos.length>8||new Set(x.photos).size!==x.photos.length)throw Error('每次实勘最多 8 张不同的照片')
 const v:Visit={key:token(x.key),id:idOf(x.id),date:dateOf(x.date),time:required(x.time,'时间',5),
   source:required(x.source,'来源'),photos:x.photos.map(token)}
 if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v.time))throw Error('实勘时间无效')
 if(x.position){
   const {lng,lat,accuracy}=x.position
   v.position={lng:numeric(lng,'定位经度',180,-180,9),lat:numeric(lat,'定位纬度',90,-90,9),accuracy:numeric(accuracy,'精度',1e8,0,2)}
 }
 if(x.assessments!=null){
   if(!Array.isArray(x.assessments)||x.assessments.length>9)throw Error('单次实勘核查记录过多')
   v.assessments=x.assessments.map(readAssessment)
   if(new Set(v.assessments.map(row=>row.photo)).size!==v.assessments.length)throw Error('同一照片的核查记录重复')
 }
 if(x.note)v.note=required(x.note,'现场备注',160)
 if(x.waiting!=null)v.waiting=numeric(x.waiting,'排队时间',3600,0,0)
 return v
}
export function readSurvey(raw:Raw):Survey{
 const item:Survey={key:isEmpty(raw.key)?uniqueId():token(raw.key),id:idOf(raw.id),date:dateOf(raw.date),
    source:required(raw.source,'调查来源'),name:required(raw.name,'竞品名称')}
 if(!isEmpty(raw.branchId))item.branchId=required(raw.branchId,'分店标识',80)
 if(!isEmpty(raw.status)){
   const status=rivalStates.find(v=>v===raw.status)
   if(!status)throw Error('竞品经营状态请填营业中、暂停营业、已停业或待核实')
   item.status=status
 }
 for(const k of ['brand','period','hours','note','product','review'] as const)if(!isEmpty(raw[k]))item[k]=required(raw[k],'调查内容',160)
 for(const k of ['price','sales','queue','rating','distance'] as const){
   if(!isEmpty(raw[k]))item[k]=numeric(raw[k],{price:'价格',sales:'销量',queue:'排队人数',rating:'评分',distance:'距离'}[k],
    k==='rating'?5:1e8,0,k==='price'||k==='rating'?2:0)
 }
 if(item.sales!=null&&!item.period)throw Error('销量需填写统计时段，例如 12:00–13:00')
 return item
}
export function shopBudget(s:Shop):ShopBudget{
 const out:ShopBudget={availability:unavailable(s)?'unavailable':s.availability??'unknown'}
 for(const key of Object.keys({...costFields,...cashFields,...operatingFields}) as (keyof ShopBudget)[]){
   if(s[key]!=null)Object.assign(out,{[key]:s[key]})
 }
 return out
}
export function mean(records:Flow[]){
 return records.length?Math.round(records.reduce((n,x)=>n+x.people,0)/records.length*100)/100:null
}
export const weekend=(date:string)=>[0,6].includes(new Date(date+'T00:00:00Z').getUTCDay())
// Compare stores only on matching 15-minute starts, separately for weekdays and weekends.
export function compareFlow(records:Flow[],ids:string[],period='all',time=''){
 const groups=new Map(ids.map(id=>[id,new Map<string,Flow[]>()]))
 const asOf=today()
 const slots=new Set<string>()
 for(const f of records){
   const group=groups.get(f.id)
   if(!group||f.kind!=='shop'||f.date>asOf||time&&time!==f.time)continue
   const rest=weekend(f.date)
   if(period!=='all'&&rest!==(period==='weekend'))continue
   const key=(rest?'周末 ':'工作日 ')+f.time
   slots.add(key)
   const items=group.get(key)??[]
   items.push(f)
   group.set(key,items)
 }
 const all=[...slots].sort()
 const common=all.filter(key=>ids.every(id=>groups.get(id)!.has(key)))
 const rows=ids.map(id=>{
   const group=groups.get(id)!
   const samples=common.flatMap(key=>group.get(key)!)
   const value=common.length?Math.round(100*common.reduce((n,k)=>{
     const xs=group.get(k)!
     return n+xs.reduce((sum,x)=>sum+x.people,0)/xs.length
   },0)/common.length)/100:null
   return {id,value,count:samples.length,dates:[...new Set(samples.map(x=>x.date))].sort(),
     missing:all.filter(k=>!group.has(k)),observed:[...group.values()].reduce((n,g)=>n+g.length,0)}
 })
 return {common,rows}
}
export function metrics(p:Project):Measurement[]{
 const asOf=today()
 return p.shops.map(shop=>{
   const records=p.flow.filter(x=>x.kind==='shop'&&x.id===shop.id&&x.date<=asOf), average=mean(records)
   const audience=p.audience.find(x=>x.id===shop.id&&x.date<=asOf)
   const finance=shop.rent==null?null:shopFinance(shop.id,shop.rent,p.ops,shop)
   const plan=projectYear(shop,p.ops)
   const flags:Risk[]=[]
   function add(level:Severity,title:string,text:string){flags.push({level,title,text})}
   const {failed,pending}=reviewState(p,shop)
   if(failed.length)add('高风险','开店条件不符合',failed.map(k=>checkNames[k]).join('、')+'。该铺位已排除，请复核后更新。')
   if(pending.length)add('待核实','开店核查',pending.length+' 项待核实，包括'+pending.slice(0,3).map(k=>checkNames[k]).join('、')+'。')
   const warning=quoteWarning(shop,p.reviewDays)
   const alert=quoteAlert(p,shop,asOf)
   if(alert)add('高风险','招租资料有变化',alert+'。请先在「商铺招租」核实。')
   if(unavailable(shop))add('高风险','不可租',warning+'。暂停谈租，重新核实可租日期。')
   else if(shop.availability!=='available'||!shop.date||!shop.source)add('待核实','租赁状态','补齐在租确认、报价来源和核实日期。')
   if(!p.demo&&warning&&!unavailable(shop)&&shop.date)add('待核实','报价复核',warning)
   if(!finance)add('待核实','缺少月租','询问含税租金，并单列物业等固定支出。')
   else {
     if(finance.base<=0)add('高风险','经营结余不足','基准月结余 '+yuan(finance.base)+'。核对订单量与成本。')
     else if(plan.downside!=null&&plan.downside<0)add('需关注','订单下降风险','计入分流和已采用的压力条件，订单减少 20% 后月结余 '+yuan(plan.downside)+'。复核淡季订单。')
     if(canNegotiate(p,shop,alert)&&finance.rent>finance.maxRent)add('高风险','月租超出承受能力',finance.maxRent<0?'即使免租也无法保本，请调整经营假设。':'建议将月租谈至 '+yuan(finance.maxRent)+' 以内。')
     if(finance.rent>p.budget)add('高风险','月租超预算','单店月租超过项目预算 '+yuan(p.budget)+'。')
     if(finance.investment==null||finance.capital==null)add('待核实','开店资金','请补齐四项投入和押金，无费用请填 0。')
     if(finance.capital!=null&&p.goals.cash!=null&&finance.capital>p.goals.cash)add('高风险','资金不足','启动资金超出目标 '+yuan(finance.capital-p.goals.cash)+'，请调整投入。')
     if(Object.keys(cashFields).some(k=>shop[k as keyof typeof cashFields]!=null)){
       if(finance.fullCash==null)add('待核实','完整开店资金','请补齐备货、预付租金、推广和周转储备。')
       if(plan.gap)add('需关注','周转金不足','预计首年还需准备 '+yuan(plan.gap)+'。')
       if(plan.needed!=null&&p.goals.cash!=null&&plan.needed>p.goals.cash)add('需关注','完整资金超过目标','含首年缺口的备款超出目标 '+yuan(plan.needed-p.goals.cash)+'。')
     }
     if((shop.loss||shop.stress)&&plan.stable&&plan.stable.profit<=0&&finance.base>0)
       add('高风险','分流或压力后无法盈利','按已填写的分流与成本变化，稳定月结余 '+yuan(plan.stable.profit)+'。')
     if(finance.investment!=null&&finance.base>0){
       if(p.goals.months!=null&&cents(finance.investment)>cents(finance.base)*p.goals.months)add('需关注','回本慢于目标','预计 '+periodText(finance)+'，超过目标 '+p.goals.months+' 个月。')
       if(shop.lease!=null&&cents(finance.investment)>cents(finance.base)*shop.lease)add('高风险','租期短于回本期','租期 '+shop.lease+' 个月，建议先核实续租条件。')
     }
   }
   if(average==null)add('待核实','未采集门前客流','在目标时段连续计数 15 分钟。')
   else if(p.goals.minFlow!=null&&average<p.goals.minFlow)add('需关注','客流低于目标','平均 '+amount(average)+' 人次，低于目标 '+p.goals.minFlow+' 人次 / 15 分钟。建议补采。')
   if(shop.rivals==null)add('待核实','竞争情况','核对 500 米内的同业数量。')
   else if(p.goals.maxRivals!=null&&shop.rivals>p.goals.maxRivals)add('需关注','周边同业较多',shop.rivals+' 家超过上限 '+p.goals.maxRivals+' 家。实地对比价格与排队。')
   if(!audience)add('待核实','客群资料','补充匿名汇总的客群调查。')
   else if(audience.spend!=null&&audience.spend<(shop.price??p.ops.price))add('需关注','定价高于消费水平','调查均次消费为 '+yuan(audience.spend)+'，请复核定价。')
   if(!flags.length)add('正常','已录入指标未触发预警','签约前仍请核实租约、客流与报价。')
   flags.sort((a,b)=>severity.indexOf(a.level)-severity.indexOf(b.level))
   return {shop,failed,needed:plan.needed,finance,average,risks:flags,level:flags[0].level,audience}
 })
}

export function readLead(raw:Raw):Listing{
 const {id,name,address,area,rent,lease,payment,transfer,availability,sourceUrl,validUntil}=readShop(raw)
 return {id,name,address,area,rent,lease,payment,transfer,availability,sourceUrl,validUntil,source:required(raw.source,'公告来源'),
   date:dateOf(raw.date),city:required(raw.city,'城市',80),district:required(raw.district,'区域',100)}
}
export function readIndicators(v:unknown){
 if(isEmpty(v))return
 let list=v
 if(typeof v==='string'){
    try{list=JSON.parse(v)}catch{throw Error('自定义指标格式不正确，请使用模板')}
 }
 if(!Array.isArray(list)||list.length>20)throw Error('每条记录最多 20 个自定义指标')
 const names=new Set<string>()
 return list.map(x=>{
   const name=required(x?.name,'指标名称',32),unit=required(x?.unit,'指标单位',16)
   if(names.has(name))throw Error('指标名称重复')
   names.add(name)
   return {name,unit,value:numeric(x.value,name,1e12,-1e12,4)}
 })
}
export function readMarket(raw:Raw):Market{
 const row:Market={id:isEmpty(raw.id)?uniqueId().slice(0,20):idOf(raw.id),
   scope:required(raw.scope,'统计范围',100),date:dateOf(raw.date),source:required(raw.source,'来源')}
 for(const k of ['residents','workers','people'] as const)if(!isEmpty(raw[k]))row[k]=numeric(raw[k],csvColumns.markets[k],1e9,0,0)
 if(!isEmpty(raw.spend))row.spend=numeric(raw.spend,'均次消费',1e6)
 if(!isEmpty(raw.period))row.period=required(raw.period,'统计时段',80)
 if(row.people!=null&&!row.period)throw Error('请注明客流的统计时段')
 if(!isEmpty(raw.sourceUrl))row.sourceUrl=quoteFields({sourceUrl:raw.sourceUrl}).sourceUrl
 if(!isEmpty(raw.amenities))row.amenities=required(raw.amenities,'商业配套',300)
 if(!isEmpty(raw.verified)){
    if(!['已核实','待核实','true','false'].includes(String(raw.verified)))throw Error('核实状态请填已核实或待核实')
    row.verified=raw.verified===true||raw.verified==='true'||raw.verified==='已核实'
 }
 const extra=readIndicators(raw.extra)
 if(extra?.length)row.extra=extra
 if([raw.planName,raw.planKind,raw.planStage,raw.expectedOn].some(x=>!isEmpty(x))){
   row.planName=required(raw.planName,'规划事项',120)
   row.planKind=planKinds.find(x=>x===raw.planKind)
   row.planStage=planStages.find(x=>x===raw.planStage)
   if(!row.planKind||!row.planStage)throw Error('请填写规划类型和建设状态')
   if(row.date>today())throw Error('公告日期不能晚于今天，请将预计落地日期单独填写')
   if(!isEmpty(raw.expectedOn))row.expectedOn=dateOf(raw.expectedOn)
 }
 if(!hasMarketFacts(row)&&!row.planName)throw Error('请至少填写一项商圈指标或规划事项')
 return row
}
export function hasMarketMeasures(m:Market){
 return m.residents!=null||m.workers!=null||m.people!=null||m.spend!=null
}
export function hasMarketFacts(m:Market){
 return Boolean(m.amenities||m.extra?.length||hasMarketMeasures(m))
}
export function marketEvidence(p:Project,asOf=today()){
 const facts=p.markets.filter(m=>m.date<=asOf&&hasMarketFacts(m))
   .sort((a,b)=>Number(hasMarketMeasures(b))-Number(hasMarketMeasures(a))||b.date.localeCompare(a.date))
 return {facts,notices:planNotices(p,asOf)}
}
export const sameMarketRecord=(x:Market,y:Market)=>x.date===y.date&&x.source===y.source&&x.period===y.period&&x.planName===y.planName&&x.planKind===y.planKind
export const sameMarket=(x:Market,y:Market)=>x.id===y.id||x.scope===y.scope&&sameMarketRecord(x,y)
export const leadColumns={id:'编号',city:'城市',district:'区域',name:'铺位名称',address:'地址',rent:'月租',area:'面积',availability:'出租状态',source:'来源',date:'资料日期',sourceUrl:'原始链接',validUntil:'报价有效期',lease:'租期月数',payment:'押付方式',transfer:'转让费'}
export const leadTemplate=()=>'\uFEFF'+Papa.unparse([Object.values(leadColumns)])
export const csvColumns={
 markets:{id:'记录编号',scope:'范围',date:'日期',source:'来源',residents:'常住人口',workers:'办公人口',spend:'均次消费',people:'客流人次',period:'统计时段',amenities:'商业配套',verified:'核实状态',sourceUrl:'原始链接',extra:'自定义指标',planName:'规划事项',planKind:'规划类型',planStage:'建设状态',expectedOn:'预计落地日期'},
 shops:{id:'编号',name:'铺位名称',address:'地址',availability:'出租状态',payment:'押付方式',...shopNumbers,passers:'全天门前客流',delivery:'日均外卖单量',targetNet:'目标月结余',rentMonths:'谈租回本期限',source:'来源',date:'核实日期',validUntil:'报价有效期',sourceUrl:'原始链接',note:'备注',walkSeconds:'绕行秒数',walkPath:'步行起终点',walkSource:'步行来源',walkDate:'步行日期'},
 flow:{kind:'类型',id:'编号',date:'日期',time:'时段',people:'人次',source:'来源'},
 audience:{id:'编号',date:'日期',source:'来源',spend:'均次消费',...demographicLabels,sampleSize:'样本量',period:'统计时段'},
 surveys:{id:'编号',name:'竞品名称',date:'日期',source:'来源',brand:'品牌',distance:'距离米',rating:'评分',hours:'营业时间',price:'价格',queue:'排队人数',sales:'销量',period:'统计时段',note:'备注',key:'调查编号',product:'主推产品',review:'评价摘要',status:'经营状态',branchId:'分店标识'},
 actuals:{id:'编号',month:'月份',days:'营业天数',orders:'总订单',revenue:'营业额',cost:'总成本',profit:'实际利润'}
}
export type Section=keyof typeof csvColumns
export const sectionTitles={markets:'商圈',shops:'铺位',flow:'客流',audience:'客群',surveys:'竞品',actuals:'月报'}
export const flowKey=(x:Flow)=>[x.kind,x.id,x.date,x.time].join('/')
export function readFlow(raw:Raw):Flow{
 const kind=raw.kind==='shop'||raw.kind==='铺位'?'shop':raw.kind==='origin'||raw.kind==='起点'?'origin':null
 if(!kind)throw Error('类型请填铺位或起点')
 const time=required(raw.time,'时段',5)
 if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)||time>'23:45')throw Error('时段请填写开始时间，如 08:00，最晚 23:45')
 const id=idOf(raw.id)
 if(kind==='origin'&&!/^[MT]\d{1,3}$/.test(id))throw Error('起点请使用地图的编号，如 M1、T1')
 return {kind,id,date:dateOf(raw.date),time,people:numeric(raw.people,'人次',999999,0,0),source:required(raw.source,'来源')}
}
export function readAudience(raw:Raw):Audience{
 const result:Audience={id:idOf(raw.id),date:dateOf(raw.date),source:required(raw.source,'来源')}
 if(!isEmpty(raw.spend))result.spend=numeric(raw.spend,'均次消费',1e6)
 if(!isEmpty(raw.sampleSize))result.sampleSize=numeric(raw.sampleSize,'样本量',10000000,1,0)
 if(!isEmpty(raw.period))result.period=required(raw.period,'统计时段',100)
 for(const labels of [ages,groups]){
   if(labels.every(k=>isEmpty(raw[k])))continue
   let total=0
   for(const k of labels){
      const v=numeric(raw[k],demographicLabels[k]+'占比',100)
      result[k]=v
      total+=cents(v)
   }
   if(total!==10000)throw Error((labels===ages?'年龄':'身份')+'占比需合计 100%')
 }
 if(result.spend==null&&result.young==null&&result.office==null)throw Error('请至少提供一组占比或均次消费')
 return result
}
export function nextCode(p:Project){
 for(let i=1;;i++){
   const code='P'+String(i).padStart(2,'0')
   if(!p.shops.some(shop=>shop.id===code))return code
 }
}
const timeInMinutes=(t:string)=>+t.slice(0,2)*60+(+t.slice(3))
function insertDetails(p:Project,kind:'markets'|'shops'|'audience'|'actuals',raw:Raw):Project{
 if(kind==='markets'){
   const market=readMarket(raw)
   if(p.markets.length>=1000)throw Error('商圈记录不能超过 1000 条')
   if(p.markets.some(x=>sameMarket(x,market)))throw Error('商圈记录重复，请编辑已有记录')
   return {...p,markets:[...p.markets,market]}
 }
 const updated={...p,applied:undefined}
 if(kind==='shops'){
   const item=readShop(raw)
   if(p.shops.length>=20)throw Error('每个项目最多 20 个候选铺位')
   if(p.shops.some(x=>x.id===item.id||x.name===item.name&&x.address===item.address&&x.lng===item.lng&&x.lat===item.lat))
     throw Error('铺位编号或名称与位置重复，请在原记录中修改')
   return {...updated,shops:[...p.shops,item]}
 }
 const id=idOf(raw.id)
 if(!p.shops.some(x=>x.id===id))throw Error('未找到铺位 '+id)
 if(kind==='actuals'){
    const row=readActual(raw)
    if(p.actuals.length>=2400)throw Error('每个项目最多 2400 条月报')
    if(p.actuals.some(x=>x.id===id&&x.month===row.month))throw Error('同一铺位同月只能填写一次，已有月报请编辑')
    return {...p,actuals:[...p.actuals,row]}
 }
 const row=readAudience(raw)
 if(p.audience.some(x=>x.id===id))throw Error('该铺位已有画像，请编辑原记录')
 return {...updated,audience:[...p.audience,row]}
}

// Index survey identities and flow intervals once per import. Keep the source
// project intact if any row in the batch is invalid.
export function rowWriter(p:Project,kind:Section){
 if(kind==='surveys'){
   const surveys=[...p.surveys],keys=new Set(surveys.map(s=>s.key)),seen=new Set(surveys.map(surveyKey))
   const ids=new Set(p.shops.map(s=>s.id))
   const draft={...p,applied:undefined,surveys}
   return (raw:Raw)=>{
     const row=readSurvey(raw)
     if(!ids.has(row.id))throw Error('未找到铺位 '+row.id)
     if(surveys.length>=2000)throw Error('每个项目最多 2000 条竞品调查')
     const identity=surveyKey(row)
     if(keys.has(row.key)||seen.has(identity))throw Error('竞品调查重复，请修改原记录')
     keys.add(row.key);seen.add(identity);surveys.push(row)
     return draft
   }
 }
 if(kind!=='flow')return (raw:Raw)=>p=insertDetails(p,kind,raw)
 const draft={...p,applied:undefined,flow:[...p.flow]}
 const index=new Map<string,Set<number>>()
 function reserve(row:Flow){
   const key=[row.kind,row.id,row.date].join('/')
   const occupied=index.get(key)??new Set<number>()
   const start=timeInMinutes(row.time)
   for(let m=start-14;m<=start+14;m++)if(occupied.has(m))throw Error('同一地点的 15 分钟采样时段重复或重叠')
   occupied.add(start)
   index.set(key,occupied)
 }
 for(const row of draft.flow)reserve(row)
 return (raw:Raw)=>{
   const row=readFlow(raw)
   if(row.kind==='shop'&&!draft.shops.some(x=>x.id===row.id))throw Error('未找到铺位 '+row.id)
   if(draft.flow.length>=5000)throw Error('每个项目最多 5000 条客流记录')
   reserve(row)
   draft.flow.push(row)
   return draft
 }
}
export function insertRow(p:Project,kind:Section,raw:Raw){
 return rowWriter(p,kind)(raw)
}
export function parseImport(p:Project,kind:Section,text:string){
 const {data,errors}=Papa.parse<string[]>(text.replace(/^\uFEFF/,''),{skipEmptyLines:'greedy',delimiter:','})
 if(errors.length||data.length<2)throw Error('请使用 UTF-8 CSV 模板，至少填写一条数据')
 if(data.length>5001)throw Error('单次导入不能超过 5000 条记录')
 const schema=Object.entries(csvColumns[kind])
 const cols=data[0].map(name=>{
   const k=schema.find(([k,label])=>label===name.trim()||k===name.trim())
   if(!k)throw Error('无法识别列「'+name.slice(0,25)+'」，请使用模板')
   return k[0]
 })
 if(new Set(cols).size!==cols.length)throw Error('表头包含重复列')
 let next=p
 const append=rowWriter(p,kind)
 const issues:string[]=[]
 const asOf=today()
 for(let i=1;i<data.length;i++){
   try{
     if(data[i].length!==cols.length)throw Error('列数与表头不匹配')
     const row=Object.fromEntries(cols.map((k,j)=>[k,data[i][j].trim()]))
     if((kind==='flow'||kind==='audience')&&row.date>asOf)throw Error('采样日期晚于今天，请核对日期')
     next=append(row)
   }catch(e){issues.push('第 '+(i+1)+' 行 · '+(e as Error).message);if(issues.length===6)break}
 }
 if(issues.length)throw Error(issues.join('\n'))
 return next
}
export function csvFile(p:Project,kind:Section,empty=false){
 const keys=Object.keys(csvColumns[kind])
 const rows=empty?[]:p[kind].map(row=>keys.map(k=>{
   const v=(row as Raw)[k]
   if(k==='availability')return availabilityLabels[v as keyof typeof availabilityLabels]??'待核实'
   if(k==='kind')return v==='origin'?'起点':'铺位'
   if(k==='extra')return v?JSON.stringify(v):''
   if(k==='verified')return v==null?'':v?'已核实':'待核实'
   return v??''
 }))
 return '\uFEFF'+Papa.unparse([Object.values(csvColumns[kind]),...rows],{escapeFormulae:true})+'\r\n'
}

// Only average intervals measured at every sampled origin, with identical dates and start times.
export function flowWeights(records:Flow[],ids:string[],original:Record<string,number>={}){
 const map=new Map<string,Map<string,number>>()
 const asOf=today()
 for(const x of records){
   if(x.kind!=='origin'||x.date>asOf||!ids.includes(x.id))continue
   const key=x.date+' '+x.time
   if(!map.has(x.id))map.set(x.id,new Map())
   map.get(x.id)!.set(key,x.people)
 }
 const series=[...map.values()]
 const common=series.length<2?[]:[...series[0].keys()].filter(t=>series.every(row=>row.has(t)))
 const totals=Array.from(map,([id,row])=>({id,total:common.reduce((v,k)=>v+row.get(k)!,0)}))
 const avg=totals.reduce((n,x)=>n+x.total,0)/(totals.length||1)
 const weights={...original}
 if(avg>0)for(const x of totals)weights[x.id]=Math.round(x.total/avg*1e6)/1e6
 return {weights,common,used:avg>0?[...map.keys()]:[],missing:ids.filter(id=>!map.has(id)||avg===0)}
}
export const excludedReasons=(m:Measurement,rules:Rules)=>{
 const {finance:f,shop}=m
 const failed=m.failed.map(k=>checkNames[k]+'不符合')
 if(!f)return ['缺少月租',...failed]
 const w=investmentWindow(f,shopBudget(shop),rules)
 return [...failed,...w.reasons,...(!rules.availableOnly&&unavailable(shop)?['不可租']:[]),...(w.ceiling<cents(f.rent)?['超过回本期限或无法回本']:[]),
     ...(rules.profit&&rules.maxNeeded!=null?(m.needed==null?['建议备款所需费用未填全']:m.needed>rules.maxNeeded?['建议备款超上限']:[]):[]),
     ...(rules.maxCapital!=null&&w.cash>cents(rules.maxCapital)?['启动资金超上限']:[])]
}
export function adoptedBudget(shop:Shop,rules:Rules):ShopBudget{
 const own=shopBudget(shop)
 if(rules.profit&&shop.rent!=null&&!unavailable(shop)){
   own.projection={loss:shop.loss??0,curve:shop.curve??flatYear(),stress:shop.stress}
 }
 return own
}

export type MoneyPlan={ids:string[],rent:number,earnings:Earnings}
export function independentRanking(p:Project,rules:Rules){
 const plans:MoneyPlan[]=[]
 const rows=metrics(p).filter(m=>m.finance&&!excludedReasons(m,rules).length)
   .sort((a,b)=>a.shop.id<b.shop.id?-1:1).map(m=>({
    id:m.shop.id,rent:cents(m.shop.rent!),capital:cents((rules.fullCapital?m.finance!.fullCash:m.finance!.capital)??0),
    estimate:projectionFor(adoptedBudget(m.shop,rules),m.shop.rent!,p.ops)
   }))
 let checked=0,reviewed=0,within=0
 function visit(group:typeof rows,first:number,rent:number,cash:number){
    if(group.length>=p.count)return
    for(let j=first;j<rows.length;j++){
      const s=rows[j],cost=rent+s.rent,need=cash+s.capital
      if(cost>cents(p.budget)||rules.maxCapital!=null&&need>cents(rules.maxCapital))continue
      checked++
      const next=[...group,s],earnings=combine(next.map(x=>x.estimate))
      if(!earnings)continue
      reviewed++
      if(!withinCash(earnings,rules.maxNeeded))continue
      within++
      if(earnings.monthly>0)plans.push({ids:next.map(x=>x.id),rent:cost/100,earnings})
      visit(next,j+1,cost,need)
    }
 }
 visit([],0,0,0)
 plans.sort((a,b)=>earningOrder(a.earnings,b.earnings)||a.rent-b.rent||a.ids.length-b.ids.length)
 return {checked,plans:plans.slice(0,10),reason:checked?profitReason(p.count,checked,reviewed,within,plans.length):
  p.count?'没有满足租金、开店资金及筛选条件的组合。':'开店数量为 0，仅评估已有门店。'}
}
export function validateOps(raw:Raw):Operations{
 return Object.fromEntries(Object.entries(operatingFields).map(([k,title])=>[k,numeric(raw[k],title,...constraints[k])])) as Operations
}
export function targets(raw:Raw){
 const goals:Goals={}
 for(const [k,max] of [['cash',2e10],['months',1200],['minFlow',999999],['maxRivals',10000]] as const)
   if(!isEmpty(raw[k]))goals[k]=numeric(raw[k],'经营目标',max,k==='months'?1:0,k==='cash'?2:0)
 if(goals.months&&raw.strictPayback===true)goals.strictPayback=true
 return {budget:numeric(raw.budget,'月租预算'),limit:numeric(raw.limit,'绕行上限',3600,0,0),count:numeric(raw.count,'店铺数',4,0,0),goals}
}

function readPriorities(pri:Settings['priorities']){
 const priorities={coverage:numeric(pri?.coverage,'覆盖',100,0,0),amenities:numeric(pri?.amenities,'配套',100,0,0),competition:numeric(pri?.competition,'竞争',100,0,0)}
 if(!Object.values(priorities).some(Boolean))throw Error('权重不能全为零')
 return priorities
}
export function readProfile(p:CustomProfile):CustomProfile{
 const name=required(p.name,'业态名称',24),rival=required(p.rival,'竞品关键词',32)
 for(const text of [name,rival])if(!/^[\p{L}\p{N}·＆&（）() +_-]+$/u.test(text)||!/[\p{L}\p{N}]/u.test(text))throw Error('业态名称和竞品关键词请使用文字或数字，不能包含检索分隔符')
 if(!Object.hasOwn(originTitles,p.origin))throw Error('请核对出发点类型')
 function choices(list:string[],allowed:string[],title:string){
    if(!Array.isArray(list)||!list.length||list.length>2||list.some(x=>!allowed.includes(x))||new Set(list).size!==list.length)
       throw Error(title+'需选择 1 至 2 个不同的类别')
    return [...list]
 }
 return {name,rival,origin:p.origin,destinations:choices(p.destinations,destinationOptions,'目标目的地'),
   amenities:choices(p.amenities,amenityOptions,'周边配套'),priorities:readPriorities(p.priorities)}
}
// Copy only editable defaults, never a project's identity, locations, contacts or evidence.
export function industryTemplate(p:IndustryTemplate|Project):IndustryTemplate{
 if(!Object.hasOwn(profiles,p.industry)||!p.customProfile)throw Error('请选择自定义业态')
 return {industry:p.industry,customProfile:readProfile(p.customProfile),ops:validateOps(p.ops),...targets({...p,...p.goals}),
   reviewDays:numeric(p.reviewDays??30,'复核间隔',365,1,0)}
}
const forecastKeys=Object.keys(operatingFields) as (keyof Operations)[]
export function routeOnly(s:Settings):RouteInputs{
 const ids=(a:string[]=[])=>a.slice(0,80).map(idOf)
 const values=<T,>(o:Record<string,T>|undefined,fn:(x:T)=>T)=>Object.fromEntries(
   Object.entries(o??{}).slice(0,80).map(([k,v])=>[idOf(k),fn(v)]))
 const {budget,count,limit}=targets(s)
 const priorities=readPriorities(s.priorities)
 return {budget,count,limit,...validateOps(s),strategy:s.strategy==='profit'?'profit':s.strategy==='balanced'?'balanced':'coverage',priorities,
  closed:ids(s.closed),exclude:ids(s.exclude),observedSites:ids(s.observedSites),
  weights:values(s.weights,x=>numeric(x,'权重',1000,0,10)),
  rents:values(s.rents,x=>numeric(x,'月租')),waitSeconds:values(s.waitSeconds,x=>numeric(x,'等待',3600,0,0)),
  fieldNotes:values(s.fieldNotes,x=>x?String(x).slice(0,160):''),
  business:values(s.business,x=>adoptedBudget(readShop({...x,...x.projection,id:'T',name:'参数',rent:0}),{profit:!!x.projection})),
  limits:s.limits?readLimits(s.limits):undefined}
}
function readLimits(x:InvestmentLimits):InvestmentLimits{
 return {fullCapital:x.fullCapital===true,availableOnly:x.availableOnly===true,
   maxNeeded:x.maxNeeded==null?undefined:numeric(x.maxNeeded,'建议备款上限',1e15),
   maxCapital:x.maxCapital==null?undefined:numeric(x.maxCapital,'资金上限',2e10),
   maxPayback:x.maxPayback==null?undefined:numeric(x.maxPayback,'回本目标',1200,1,0)}
}
export const planSummary=(d:Data)=>{
 const active=currentPlan(d)
 return (active.ids.join(' + ')||'暂缓开店')+' · 新增 '+active.gain+' 条路线 · 月租 '+yuan(active.rent)
}
export function projectFor(d:Data):Project{
 const {network:n,settings:s}=d
 const demo=n.source==='demo'
 const p=newProject((demo?'合成示例 · ':'')+n.area+' · '+profileFor(n).name,n.city,n.area,n.industry)
 if(n.customProfile)p.customProfile=readProfile(n.customProfile)
 p.demo=demo
 p.ops=Object.fromEntries(forecastKeys.map(k=>[k,s[k]])) as Operations
 p.budget=s.budget;p.count=s.count;p.limit=s.limit
 p.summary=planSummary(d)
 // Live project records do not retain POI names, geometry, route matrices or provider evidence.
 if(demo){
   p.route=routeOnly(s)
   p.markets=[{id:'example',scope:'商圈中心 1 公里（合成）',date:'2026-10-18',source:'合成演练',period:'08:00–09:00',residents:28500,workers:36000,spend:26,people:1250}]
   p.goals={months:18,cash:310000,minFlow:70,maxRivals:4}
 }
 p.shops=n.candidates.map((c,i)=>{
   const fields=demo?{
     area:42+i*3,lease:36,rivals:d.result.context.sites[c.id]?.rivals??undefined,
     source:'合成演练',date:'2026-10-18',availability:i===3?'unavailable':i===5?'unknown':'available',
     renovation:48000+6000*i,equipment:30000,franchise:10000,transfer:20000,deposit:30000,
     stock:10000,prepaid:c.rent,reserve:20000,promotion:0,
     rent:s.rents[c.id]??c.rent,waiting:s.waitSeconds?.[c.id]
   }:{rent:s.rents[c.id],waiting:s.waitSeconds?.[c.id]}
   return readShop({id:c.id,name:demo?c.name:'待核铺位 '+c.id,...fields,...s.business?.[c.id]})
 })
 if(!demo)return p
 if(p.shops.length){
   const sample=p.shops.find(x=>x.id==='C')??p.shops[0]
   if(sample.rent!=null&&funding(sample).investment!=null){
     p.launches=freezeLaunch(p,sample.id,'2026-08').launches
     p.actuals=[0,1,2].map((i)=>{const orders=30*Math.round(p.ops.orders*(.76+.12*i))
        const revenue=Math.round(p.ops.price*orders),cost=Math.round(p.ops.variable*orders+p.ops.fixed+sample.rent!)
        return {id:sample.id,month:['2026-08','2026-09','2026-10'][i],orders,days:30,revenue,cost,profit:revenue-cost}
     })
   }
 }
 p.surveys=p.shops.map(({id},i)=>({key:uniqueId(),id,name:'同业样店 '+(i+1),date:'2026-10-18',
    source:'合成演练',distance:80+i*47,price:Math.round(p.ops.price*(.9+i*.04)*100)/100,queue:i%5,period:'08:00–08:15',sales:8+i}))
 p.audience=p.shops.map(({id},i)=>({id,source:'合成演练',date:'2026-10-18',
  spend:Math.round(p.ops.price*(0.85+0.08*(i%6))*100)/100,
  young:18+i,adult:55-i,middle:19,senior:8,office:58-i*2,resident:23+i*2,student:12,visitor:7}))
 for(const kind of ['shop','origin'] as const){
   const spots=kind==='shop'?p.shops:n.exits
   for(const [i,spot] of spots.entries())for(let j=0;j<7;j++){
     for(const [k,time] of ['08:00','12:00','18:00'].entries()){
       const people=Math.round((45+((i*29+19)%75))*(j>4?.72:1)*[1.24,.81,.96][k])+((j*17+i*9+k*4)%27)
       p.flow.push({kind,id:spot.id,date:'2026-10-'+(12+j),time,people,source:'合成演练'})
     }
   }
 }
 return p
}
export function encodeProject(p:Project){
 // Rebuild from the allowlist on both import and export.
 return JSON.stringify({schema:'shunlu.project.v2',project:checkedProject(p)},null,2)
}
export function decodeProject(text:string){
 let value
 try{value=JSON.parse(text)}catch{throw Error('项目文件不是有效的 JSON')}
 if(!['shunlu.project.v1','shunlu.project.v2'].includes(value?.schema)||!value?.project)throw Error('请导入顺路开店导出的项目 JSON 文件')
 return checkedProject(value.project)
}
function readSelection(v:Selection,area:string):Selection{
 if(!Array.isArray(v.areas)||!v.areas.length||v.areas.length>3)throw Error('请比较 1 至 3 个商圈')
 const areas=v.areas.map(row=>{
   const a:AreaSummary={name:required(row.name,'商圈名称',80),source:required(row.source,'商圈来源'),date:dateOf(row.date)}
   for(const k of ['count','people','residents','workers','stops','destinations','rivals'] as const){
     if(row[k]!=null)a[k]=numeric(row[k],'商圈计数',1e9,0,0)
   }
   if(row.rent!=null)a.rent=numeric(row.rent,'租金中位数')
   if(row.spend!=null)a.spend=numeric(row.spend,'均次消费',1e6)
   if(row.people!=null)a.period=required(row.period,'客流统计时段')
   if(row.verified!=null){
     if(typeof row.verified!=='boolean')throw Error('核实状态无效')
     a.verified=row.verified
   }
   if(row.leadSource)a.leadSource=required(row.leadSource,'报价来源')
   if(row.leadDate)a.leadDate=dateOf(row.leadDate)
   if(row.anchor)a.anchor=required(row.anchor,'高德参照点')
   if(row.mapDate)a.mapDate=dateOf(row.mapDate)
   return a
 })
 if(new Set(areas.map(x=>x.name)).size!==areas.length||!areas.some(x=>x.name===area))throw Error('商圈重复或与项目不匹配')
 return {group:token(v.group),areas,...readPreferences(v),...(v.comparedOn==null?{}:{comparedOn:dateOf(v.comparedOn)}),...(v.budget==null?{}:{budget:numeric(v.budget,'比较时月租预算')})}
}
export function checkedProject(v:Project):Project{
 if(!v||!Object.hasOwn(profiles,v.industry)||typeof v.demo!=='boolean'||!Array.isArray(v.shops)||!Array.isArray(v.flow)||!Array.isArray(v.audience))throw Error('项目字段或业态无效')
 let p=newProject(required(v.name,'项目名',120),required(v.city,'城市',80),required(v.area,'商圈',160),v.industry)
 p={...p,id:/^[a-f0-9]{32}$/.test(v.id)?v.id:p.id,updated:numeric(v.updated,'保存时间',8640000000000000,0,0),
   demo:v.demo,reviewDays:v.reviewDays==null?undefined:numeric(v.reviewDays,'复核间隔',365,1,0),ops:validateOps(v.ops),...targets({...v,...v.goals})}
 if(v.selection!=null)p.selection=readSelection(v.selection,p.area)
 if(v.customProfile!=null){
   if(v.demo)throw Error('自定义业态需使用实勘项目')
   p.customProfile=readProfile(v.customProfile)
 }
 if(v.markets!=null&&(!Array.isArray(v.markets)||v.markets.length>1000))throw Error('商圈记录格式或数量超限')
 for(const m of v.markets??[])p=insertRow(p,'markets',m)
 if(v.listings!=null){
   if(!Array.isArray(v.listings)||v.listings.length>1000)throw Error('招租线索不得超过 1000 条')
   p.listings=v.listings.map(x=>readLead(x))
   if(new Set(p.listings.map(x=>x.id)).size!==p.listings.length)throw Error('招租线索编号重复')
 }
 for(const section of ['shops','flow','audience'] as const){
   const append=rowWriter(p,section)
   for(const row of v[section])p=append(row)
 }
 for(const [k,max] of [['visits',2000],['quotes',5000],['surveys',2000],['launches',20],['actuals',2400]] as const){
   if(v[k]!=null&&(!Array.isArray(v[k])||v[k].length>max))throw Error('项目实勘记录格式或数量超限')
 }
 const keys=new Set<string>()
 const check=(id:string,key?:string)=>{
   if(!p.shops.some(s=>s.id===id))throw Error('无法关联铺位 '+id)
   if(key){if(keys.has(key))throw Error('重复实勘编号');keys.add(key)}
 }
 for(const x of v.visits??[]){const row=readVisit(x);check(row.id,row.key);p.visits.push(row)}
 for(const x of v.quotes??[]){
   const id=idOf(x.id);check(id)
   if(x.availability!=null&&!Object.hasOwn(availabilityLabels,x.availability))throw Error('报价出租状态无效')
   p.quotes.push({id,availability:x.availability,...quoteFields(x),rent:numeric(x.rent,'报价'),source:x.source?required(x.source,'报价来源'):undefined,
     payment:x.payment?required(x.payment,'押付方式',64):undefined,date:x.date?dateOf(x.date):undefined})
 }
 for(const x of v.surveys??[]){const row=readSurvey(x);check(row.id,row.key);p.surveys.push(row)}
 for(const x of v.launches??[]){const row=readLaunch(x);check(row.id)
    if(p.launches.some(y=>y.id===row.id))throw Error('开业预测重复')
    p.launches.push(row)
 }
 for(const x of v.actuals??[])p=insertRow(p,'actuals',x)
 if(v.summary)p.summary=required(v.summary,'方案摘要',400)
 if(p.demo&&v.route)p.route=routeOnly(v.route)
 if(p.demo&&v.routeBase){
   const {weights,excluded,blocked}=v.routeBase
   p.routeBase={excluded:excluded.slice(0,20).map(idOf),blocked:blocked?.slice(0,20).map(idOf).filter(id=>excluded.includes(id)),weights:weights?Object.fromEntries(Object.entries(weights).slice(0,80).map(([k,v])=>[idOf(k),numeric(v,'权重',1000,0,10)])):undefined}
 }
 if(v.applied)p.applied={at:dateOf(v.applied.at),rules:{...readLimits(v.applied.rules),profit:v.applied.rules.profit===true,weighted:v.applied.rules.weighted===true},ids:v.applied.ids.slice(0,20).map(idOf).filter(id=>p.shops.some(x=>x.id===id&&!reviewState(p,x).failed.length))}
 return p
}
export function linkShops(p:Project,d:Data){
 if(p.demo&&p.selection)return {}
 const n=d.network
 const links:Record<string,string>={}
 if(p.demo!==(n.source==='demo')||n.city!==p.city||n.area!==p.area||samplingKey(n)!==samplingKey(p))return links
 for(const shop of p.shops){
    const c=n.candidates.find(x=>p.demo?x.id===shop.id:shop.name===x.name&&shop.lng!=null&&shop.lat!=null&&
      shop.lng.toFixed(6)===x.lng.toFixed(6)&&shop.lat.toFixed(6)===x.lat.toFixed(6))
    if(c)links[shop.id]=c.id
 }
 return links
}
export const previousRankingNote='项目资料已变化。上次盈利排名沿用原假设，请重新核对后再决策。'
export function profitOutdated(p:Project,d:Data){
 if(d.settings.strategy!=='profit')return false
 if(!p.applied?.rules.profit)return true
 const links=linkShops(p,d)
 return p.shops.some(s=>{
    const id=links[s.id]
    return id&&d.settings.business?.[id]?.projection&&unavailable(s)
 })
}
// Keep the origin of exclusions separate. Correcting a check cannot undo an
// unrelated manual exclusion, a missing quote or a previously applied filter.
export function mapCheckUpdate(p:Project,s:Pick<Settings,'exclude'>,bindings:Record<string,string>){
 const blocked=new Set(p.routeBase?.blocked??[])
 const excluded=new Set(p.routeBase?.excluded??[])
 const list=new Set(s.exclude)
 let changed=false
 for(const shop of p.shops){
   const id=bindings[shop.id]
   if(!id)continue
   if(reviewState(p,shop).failed.length){
     if(!list.has(id)){
       list.add(id)
       if(!excluded.has(id))blocked.add(id)
       excluded.add(id)
       changed=true
     }
   }else if(blocked.delete(id)){
     if(!unavailable(shop)&&shop.rent!=null){list.delete(id);excluded.delete(id)}
     changed=true
   }
 }
 if(!changed)return null
 const routeBase:RouteBase={...p.routeBase,excluded:[...excluded],blocked:[...blocked]}
 return {exclude:[...list],routeBase}
}
export function routePreview(p:Project,d:Data,bindings:Record<string,string>,r:Rules){
 const s=d.settings
 const business:Record<string,ShopBudget>={}
 const rents={...s.rents},waitSeconds={...s.waitSeconds}
 // Project-generated exclusions are reversible. Keep unrelated manual exclusions.
 const manual=s.exclude.filter(key=>!p.routeBase?.excluded.includes(key))
 for(const shop of p.shops){
    const key=bindings[shop.id]
    if(!key)continue
    business[key]=adoptedBudget(shop,r)
    if(shop.rent!=null)rents[key]=shop.rent
    if(shop.waiting!=null)waitSeconds[key]=shop.waiting
 }
 const {maxCapital,maxPayback,availableOnly,fullCapital,maxNeeded}=r
 const eligible=p.shops.filter(x=>bindings[x.id]&&x.rent!=null&&!unavailable(x))
 const blocked=eligible.filter(x=>reviewState(p,x).failed.length).map(x=>bindings[x.id]).filter(id=>!manual.includes(id))
 const excluded=d.network.candidates.map(c=>c.id).filter(id=>!manual.includes(id)&&(blocked.includes(id)||!eligible.some(x=>bindings[x.id]===id)))
 const original=p.routeBase?.weights??s.weights
 const evidence=flowWeights(p.flow,d.network.exits.map(e=>e.id),original)
 const routeBase:RouteBase={excluded,blocked,weights:r.weighted&&evidence.used.length?original:undefined}
 const settings:Settings={...s,...p.ops,
  ...(p.customProfile&&JSON.stringify(p.customProfile.priorities)!==JSON.stringify(d.network.customProfile?.priorities)?{priorities:p.customProfile.priorities}:{}),
  budget:p.budget,count:p.count,limit:p.limit,business,rents,waitSeconds,
  strategy:r.profit?'profit':s.strategy==='profit'?'coverage':s.strategy,
  exclude:[...manual,...excluded],limits:{maxCapital,maxPayback,availableOnly,fullCapital,maxNeeded},weights:r.weighted?evidence.weights:original}
 return {settings,evidence,routeBase,manual}
}

export function financialAnswer(p:Project,q:string,links:Record<string,string>={}){
 const rows=metrics(p),v=q.trim().normalize('NFKC').toUpperCase()
 const contains=(key:string)=>new RegExp('(^|[^A-Z0-9_-])'+key.toUpperCase()+'(?=$|[^A-Z0-9_-])').test(v)
 const touched=rows.filter(m=>v.includes(m.shop.name.toUpperCase())||contains(m.shop.id)||(links[m.shop.id]&&contains(links[m.shop.id])))
 const tag=(m:Measurement)=>m.shop.id+(links[m.shop.id]&&links[m.shop.id]!==m.shop.id?'（地图 '+links[m.shop.id]+'）':'')
 const list=touched.length?touched:rows
 if(!list.length)return '请先录入铺位和月租，再进行比选。'
 if(/复盘|实际经营|预测差|实际利润|偏差|月报/.test(v))return list.map(m=>{
    const r=reviewFor(p,m.shop.id),last=r.rows.at(-1)
    return tag(m)+' · '+(!last?'未填写经营月报':last.actual.month+' 实际利润 '+yuan(last.actual.profit)+'，'+
      (last.diff==null?'缺少该月对应的开业预测':(last.diff<0?'低于':'高于或等于')+'预测 '+yuan(Math.abs(last.diff))+'，累计利润 '+yuan(r.total)+(r.missed?'，缺 '+r.missed+' 个月记录':'')))
 }).join('\n')
 if(/分流|订单减少|抢客/.test(v)){
   const custom=v.match(/(-?\d+(?:\.\d+)?)\s*%/)
   if(custom&&(+custom[1]<0||+custom[1]>100))return '分流比例请填写 0% 至 100%。'
   return list.map(m=>{
     const loss=custom?Number(custom[1]):m.shop.loss??0
     const f=projectYear({...m.shop,loss},p.ops)
     return tag(m)+' · 分流 '+loss+'% 后，预计月结余 '+yuan(f.stable?.profit)+'，'+(f.payback!=null?'回本约 '+f.payback+' 个月':f.stable&&f.stable.profit<=0?'无法回本':'待补齐投入与租金')
   }).join('\n')+'\n本次试算不更改项目。保存分流假设并确认后，可用于盈利优先排名。'
 }
 if(/准备多少|备款|开店成本|开业资金|现金流|完整资金|完整开店资金|资金缺口/.test(v))return list.map(m=>{
    const f=projectYear(m.shop,p.ops)
    return tag(m)+' · 基础启动资金 '+yuan(funding(m.shop).capital)+'，完整开店资金 '+yuan(funding(m.shop).fullCash)+'，首年另需 '+yuan(f.gap)+'，建议备款 '+yuan(f.needed)
 }).join('\n')
 if(/风险|留意|警告/.test(q))return list.map(x=>tag(x)+' · '+x.level+'，'+x.risks.slice(0,2).map(t=>t.title+'。'+t.text).join(' ')).join('\n')
 if(/商圈数据|人口|消费水平/.test(q)&&!p.markets.length)return '商圈数据尚未录入。请在铺位对比中添加现场记录或导入授权表格。'
 if(/商圈|人口|消费水平|规划事项|规划公告/.test(q)&&p.markets.length){
   const {facts,notices}=marketEvidence(p)
   const lines=facts.slice(0,6).map(m=>m.scope+' · '+m.date+' · '+m.source+'，'+[
     m.residents!=null&&'常住人口 '+amount(m.residents),m.workers!=null&&'办公人口 '+amount(m.workers),
     m.spend!=null&&'均次消费 '+yuan(m.spend),m.people!=null&&'客流 '+amount(m.people)+' 人次（'+m.period+'）',
     m.amenities&&'配套 '+m.amenities,...(m.extra??[]).map(x=>x.name+' '+amount(x.value)+' '+x.unit)
   ].filter(Boolean).join('，'))
   if(!lines.length)lines.push('暂无已到统计日期的商圈指标。')
   for(const {row,warning} of notices.slice(0,6)){
     lines.push('规划公告 · '+row.scope+' · '+row.date+' · '+row.source+'，'+row.planName+'（'+row.planStage+'）。'+warning)
   }
   return lines.join('\n')+'\n请核对统计范围，客流不能直接推算订单。'
 }
 if(/客流|人次/.test(q)){
   const period=q.includes('周末')?'weekend':q.includes('工作日')?'weekday':'all'
   const time=v.match(/(?:[01]\d|2[0-3]):[0-5]\d/)?.[0]
   const {common,rows}=compareFlow(p.flow,list.map(m=>m.shop.id),period,time)
   if(!common.length)return (list.length>1?'没有共同的 15 分钟采样时段，请按工作日和周末分别补采。':'暂无该时段门前采样。')+
     rows.filter(r=>r.missing.length).map(r=>'\n'+r.id+' 待补采 '+r.missing.slice(0,6).join('、')).join('')
   return (list.length>1?'共同时段':'采样时段')+' '+common.length+' 个，按各时段均值等权计算。\n'+
     rows.map((row,i)=>tag(list[i])+' · '+amount(row.value)+' 人次 / 15 分钟，'+row.count+' 次采样，'+row.dates.length+' 天').join('\n')+'\n只反映采样时段，不推算订单。'
 }
 if(/回本|投资|回报|对比|比较|资金|结余|保本|利润|ROI/.test(v)){
   return [...list].sort((a,b)=>(a.finance?.payback?.[1]??Infinity)-(b.finance?.payback?.[1]??Infinity)).map(m=>
    tag(m)+' '+m.shop.name+' · 基础启动资金 '+yuan(funding(m.shop).capital)+'，完整开店资金 '+yuan(funding(m.shop).fullCash)+'，'+(m.finance?'基准月结余 '+yuan(m.finance.base)+'，保本 '+(m.finance.breakEven==null?'不可达':m.finance.breakEven+' 单/日')+'，回本 '+periodText(m.finance)+'，静态年回报率 '+ratioText(m.finance.annualRoi?.[1])+'。':'请补充月租。')).join('\n')+'\n按基准假设试算，可退押金只占用资金。'
 }
 return '可问“哪家店回本快”“比较两家店”“有哪些风险”或输入“P01 每日订单改为 180”。'
}

const listingKeys=['id','name','address','area','rent','lease','payment','availability','source','date','validUntil','sourceUrl'] as const
export const listingTemplate=()=>'\uFEFF'+listingKeys.map(key=>csvColumns.shops[key]).join(',')+'\r\n'
export type ListingPreview={added:Shop[],updates:{previous:Shop,next:Shop}[]}
export function listingPreview(p:Project,text:string):ListingPreview{
 const fields=Papa.parse<string[]>(text.replace(/^\uFEFF/,''),{preview:1,delimiter:','}).data[0]??[]
 const keys:readonly string[]=listingKeys.flatMap(k=>[k,csvColumns.shops[k]])
 if(fields.some(k=>!keys.includes(k.trim())))throw Error('请使用招租模板，经营参数与联系人需另行填写')
 const incoming=parseImport({...p,shops:[]},'shops',text)
 const added:Shop[]=[],updates:ListingPreview['updates']=[]
 for(const s of incoming.shops){
   if(s.rent==null||!s.source||!s.date)throw Error(s.id+' 请填写月租、来源及核实日期')
   const prev=p.shops.find(x=>x.id===s.id)
   if(prev){
     if(prev.name!==s.name||prev.address&&s.address&&prev.address!==s.address)throw Error('编号 '+s.id+' 的铺位名称或地址不同，请核实后再导入')
     const next=readShop({...prev,...s,validUntil:s.validUntil,sourceUrl:s.sourceUrl})
     updates.push({previous:prev,next})
   }else{
     if(p.shops.some(x=>x.name===s.name&&(!s.address||!x.address||x.address===s.address)))throw Error(s.name+' 可能与已有铺位重复，请沿用原编号')
     added.push(s)
   }
 }
 if(p.shops.length+added.length>20)throw Error('导入后超过 20 处候选铺位')
 return {added,updates}
}
export function applyListings(p:Project,preview:ListingPreview,approve:string[]){
 const chosen=preview.updates.filter(x=>approve.includes(x.next.id)).map(x=>x.next)
 return [...preview.added,...chosen].reduce((next,s)=>editSite(next,s),p)
}
