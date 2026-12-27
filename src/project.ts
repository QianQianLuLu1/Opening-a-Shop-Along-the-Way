/** Private, user-supplied records. Never serialize the app store, raw map or credentials. */
import Papa from 'papaparse'
import {profiles, type Industry, type Settings, type Data, type ShopBudget, type InvestmentLimits, type Finance, currentPlan} from './types'
import {cents, funding, shopFinance, investmentWindow, type Operations} from './businessMath'

export type Shop=ShopBudget & {
 id:string,name:string,address?:string,area?:number,rent?:number,lease?:number,lng?:number,lat?:number,
 source?:string,date?:string,note?:string,rivals?:number,waiting?:number
}
export type Flow={kind:'shop'|'origin',id:string,date:string,time:string,people:number,source:string}
export const ages=['young','adult','middle','senior'] as const
export const groups=['office','resident','student','visitor'] as const
export const demographicLabels={young:'24 岁及以下',adult:'25–39 岁',middle:'40–59 岁',senior:'60 岁及以上',office:'上班族',resident:'居民',student:'学生',visitor:'游客'}
export type Audience={id:string,spend?:number,date:string,source:string}&Partial<Record<(typeof ages)[number]|(typeof groups)[number],number>>
export type Goals={months?:number,cash?:number,minFlow?:number,maxRivals?:number}
export type Rules=InvestmentLimits&{weighted?:boolean}
export type Filters={rules:Rules,ids:string[],at:string}
type RouteBase={weights?:Record<string,number>,excluded:string[]}
export type Project={
 id:string,name:string,city:string,area:string,industry:Industry,demo:boolean,updated:number,ops:Operations,
 budget:number,count:number,limit:number,goals:Goals,shops:Shop[],flow:Flow[],audience:Audience[],
 applied?:Filters,summary?:string,route?:RouteInputs,routeBase?:RouteBase
}
export type RouteInputs=Pick<Settings,'budget'|'limit'|'count'|'strategy'|'priorities'|'closed'|'exclude'|'weights'|'rents'|'waitSeconds'|'observedSites'|'fieldNotes'|'business'|'limits'|keyof Operations>
export type Severity='高风险'|'需关注'|'待核实'|'正常'
export type Risk={level:Severity,title:string,text:string}
export type Measurement={shop:Shop,finance:Finance|null,average:number|null,risks:Risk[],audience?:Audience,level:Severity}
export const severity:Severity[]=['高风险','需关注','待核实','正常']
export const amount=(x?:number|null)=>x==null?'待补充':x.toLocaleString('zh-CN',{maximumFractionDigits:2})
export const yuan=(x?:number|null)=>x==null?'待补充':'¥'+amount(x)
export const ratioText=(x?:number|null)=>x==null?'—':amount(x)+'%'
export const availabilityLabels={available:'确认在租',unknown:'待核实',unavailable:'不可租'}
export const periodText=(f:Finance|null,k=1)=>!f||f.investment==null?'待补充':f.payback?.[k]==null?'无法回本':amount(f.payback[k])+' 个月'
export const uniqueId=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('')
export const today=()=>{const d=new Date();return new Date(d.valueOf()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}
export function newProject(name:string,city:string,area:string,industry:Industry):Project{
 return {id:uniqueId(),name,city,area,industry,demo:false,updated:Date.now(),ops:{...profiles[industry].finance,days:30},
   budget:60000,count:2,limit:180,goals:{},shops:[],flow:[],audience:[]}
}
type Raw=Record<string,unknown>
const isEmpty=(x:unknown)=>x==null||typeof x==='string'&&!x.trim()
const required=(v:unknown,label:string,max=100)=>{
 if(typeof v!=='string'||!v.trim()||v.trim().length>max||/[\u0000-\u001f]/.test(v))throw Error(label+'须填写 1 至 '+max+' 个有效字符')
 return v.trim()
}
function idOf(v:unknown){
 const key=required(v,'编号',24)
 if(!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(key)||Object.hasOwn(Object.prototype,key))throw Error('编号请用字母、数字、短横线或下划线，并以字母或数字开头')
 return key
}
function numeric(v:unknown,label:string,max=1e9,min=0,digits=2){
 const raw=String(v).trim()
 if(isEmpty(v)||!['number','string'].includes(typeof v)||!(/^-?\d+(\.\d+)?$/.test(raw))||!Number.isFinite(+raw)||
    +raw<min||+raw>max||(raw.split('.')[1]?.length??0)>digits)
   throw Error(label+'应为 '+min+' 至 '+max+(digits?' 的数值，最多 '+digits+' 位小数':' 的整数'))
 return +raw
}
function dateOf(v:unknown){
 const date=required(v,'日期',10)
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
   throw Error('日期请按年-月-日填写，如 2026-10-08')
 return date
}
export const operatingFields={price:'客单价',variable:'单均变动成本',fixed:'月固定支出（不含租金）',days:'月营业天数',orders:'预计日订单'}
export const costFields={renovation:'装修费',equipment:'设备费',franchise:'加盟费',transfer:'转让费',deposit:'可退押金'}
const shopNumbers={rent:'月租',area:'面积',lease:'租期月数',lng:'高德经度',lat:'高德纬度',waiting:'等待秒数',rivals:'500 米同业数',...costFields,...operatingFields}
const constraints:Record<string,[number,number,number]>={
 fixed:[1e9,0,2],days:[31,1,0],orders:[1e6,0,0],price:[1e6,0,2],variable:[1e6,0,2],area:[1e6,0.01,2],
 lease:[1200,1,0],rivals:[10000,0,0],waiting:[3600,0,0],lng:[180,-180,9],lat:[90,-90,9]
}
export function readShop(raw:Raw):Shop{
 const id=idOf(raw.id),name=required(raw.name,'铺位名称',100)
 const s:Shop={id,name,availability:'unknown'}
 if(!isEmpty(raw.availability)){
   const choice=(Object.keys(availabilityLabels) as (keyof typeof availabilityLabels)[]).find(k=>k===raw.availability||availabilityLabels[k]===raw.availability)
   if(!choice)throw Error('出租状态请填写确认在租、待核实或不可租')
   s.availability=choice
 }
 for(const [key,label] of Object.entries(shopNumbers)){
   if(!isEmpty(raw[key]))Object.assign(s,{[key]:numeric(raw[key],label,...(constraints[key]??[1e9,0,2] as const))})
 }
 if((s.lng==null)!==(s.lat==null))throw Error('经纬度需要同时填写，暂时不清楚可以都留空')
 for(const k of ['note','source','address'] as const)if(!isEmpty(raw[k]))s[k]=required(raw[k],{note:'备注',address:'地址',source:'来源'}[k],k==='source'?100:160)
 if(!isEmpty(raw.date))s.date=dateOf(raw.date)
 return s
}
export function shopBudget(s:Shop):ShopBudget{
 const out:ShopBudget={availability:s.availability??'unknown'}
 for(const key of Object.keys({...costFields,...operatingFields}) as (keyof ShopBudget)[]){
   if(s[key]!=null)Object.assign(out,{[key]:s[key]})
 }
 return out
}
export function mean(records:Flow[]){
 return records.length?Math.round(records.reduce((n,x)=>n+x.people,0)/records.length*100)/100:null
}
export const weekend=(date:string)=>[0,6].includes(new Date(date+'T00:00:00Z').getUTCDay())
export function metrics(p:Project):Measurement[]{
 return p.shops.map(shop=>{
   const records=p.flow.filter(x=>x.kind==='shop'&&x.id===shop.id), average=mean(records)
   const audience=p.audience.find(x=>x.id===shop.id)
   const finance=shop.rent==null?null:shopFinance(shop.id,shop.rent,p.ops,shop)
   const flags:Risk[]=[]
   function add(level:Severity,title:string,text:string){flags.push({level,title,text})}
   if(shop.availability==='unavailable')add('高风险','不可租','已记录为不可租。暂停谈租或核实新空置日期。')
   else if(shop.availability!=='available'||!shop.date||!shop.source)add('待核实','租赁状态','补齐在租确认、报价来源和核实日期。')
   if(!finance)add('待核实','缺少月租','询问含税租金，并单列物业等固定支出。')
   else {
     if(finance.base<=0)add('高风险','经营结余不足','基准月结余 '+yuan(finance.base)+'。核对订单量与成本。')
     else if(finance.conservative<0)add('需关注','订单下降风险','日订单减少 20% 后月结余 '+yuan(finance.conservative)+'。复核淡季订单。')
     if(finance.rent>finance.maxRent)add('高风险','月租超出承受能力',finance.maxRent<0?'即使免租也无法保本，请调整经营假设。':'建议将月租谈至 '+yuan(finance.maxRent)+' 以内。')
     if(finance.rent>p.budget)add('高风险','月租超预算','单店月租超过项目预算 '+yuan(p.budget)+'。')
     if(finance.investment==null||finance.capital==null)add('待核实','开店资金','请补齐四项投入和押金，无费用请填 0。')
     if(finance.capital!=null&&p.goals.cash!=null&&finance.capital>p.goals.cash)add('高风险','资金不足','启动资金超出目标 '+yuan(finance.capital-p.goals.cash)+'，请调整投入。')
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
   return {shop,finance,average,risks:flags,level:flags[0].level,audience}
 })
}

export const csvColumns={
 shops:{id:'编号',name:'铺位名称',address:'地址',availability:'出租状态',...shopNumbers,source:'来源',date:'核实日期',note:'备注'},
 flow:{kind:'类型',id:'编号',date:'日期',time:'时段',people:'人次',source:'来源'},
 audience:{id:'编号',date:'日期',source:'来源',spend:'均次消费',...demographicLabels}
}
export type Section=keyof typeof csvColumns
export const sectionTitles={shops:'铺位',flow:'客流',audience:'客群'}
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
function insertDetails(p:Project,kind:'shops'|'audience',raw:Raw):Project{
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
 const row=readAudience(raw)
 if(p.audience.some(x=>x.id===id))throw Error('该铺位已有画像，请编辑原记录')
 return {...updated,audience:[...p.audience,row]}
}

// Build the interval index once per import, keeping the original project untouched on error.
function rowWriter(p:Project,kind:Section){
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
 for(let i=1;i<data.length;i++){
   try{
     if(data[i].length!==cols.length)throw Error('列数与表头不匹配')
     const row=Object.fromEntries(cols.map((k,j)=>[k,data[i][j].trim()]))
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
   return v??''
 }))
 return '\uFEFF'+Papa.unparse([Object.values(csvColumns[kind]),...rows],{escapeFormulae:true})+'\r\n'
}

// Only average intervals measured at every sampled origin, with identical dates and start times.
export function flowWeights(records:Flow[],ids:string[],original:Record<string,number>={}){
 const map=new Map<string,Map<string,number>>()
 for(const x of records){
   if(x.kind!=='origin'||!ids.includes(x.id))continue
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
 if(!f)return ['缺少月租']
 const w=investmentWindow(f,shop,rules)
 return [...w.reasons,...(w.ceiling<cents(f.rent)?['超过回本期限或无法回本']:[]),
     ...(rules.maxCapital!=null&&w.cash>cents(rules.maxCapital)?['启动资金超上限']:[])]
}
export function validateOps(raw:Raw):Operations{
 return Object.fromEntries(Object.entries(operatingFields).map(([k,title])=>[k,numeric(raw[k],title,...constraints[k])])) as Operations
}
export function targets(raw:Raw){
 const goals:Goals={}
 for(const [k,max] of [['cash',2e10],['months',1200],['minFlow',999999],['maxRivals',10000]] as const)
   if(!isEmpty(raw[k]))goals[k]=numeric(raw[k],'经营目标',max,k==='months'?1:0,k==='cash'?2:0)
 return {budget:numeric(raw.budget,'月租预算'),limit:numeric(raw.limit,'绕行上限',3600,0,0),count:numeric(raw.count,'店铺数',4,0,0),goals}
}

const forecastKeys=Object.keys(operatingFields) as (keyof Operations)[]
export function routeOnly(s:Settings):RouteInputs{
 const ids=(a:string[]=[])=>a.slice(0,80).map(idOf)
 const values=<T,>(o:Record<string,T>|undefined,fn:(x:T)=>T)=>Object.fromEntries(
   Object.entries(o??{}).slice(0,80).map(([k,v])=>[idOf(k),fn(v)]))
 const {budget,count,limit}=targets(s)
 const pri=s.priorities
 const priorities={coverage:numeric(pri.coverage,'覆盖',100,0,0),amenities:numeric(pri.amenities,'配套',100,0,0),competition:numeric(pri.competition,'竞争',100,0,0)}
 if(!Object.values(priorities).some(Boolean))throw Error('权重不能全为零')
 return {budget,count,limit,...validateOps(s),strategy:s.strategy==='balanced'?'balanced':'coverage',priorities,
  closed:ids(s.closed),exclude:ids(s.exclude),observedSites:ids(s.observedSites),
  weights:values(s.weights,x=>numeric(x,'权重',1000,0,10)),
  rents:values(s.rents,x=>numeric(x,'月租')),waitSeconds:values(s.waitSeconds,x=>numeric(x,'等待',3600,0,0)),
  fieldNotes:values(s.fieldNotes,x=>x?String(x).slice(0,160):''),
  business:values(s.business,x=>shopBudget(readShop({...x,id:'T',name:'参数'}))),
  limits:s.limits?readLimits(s.limits):undefined}
}
function readLimits(x:InvestmentLimits):InvestmentLimits{
 return {availableOnly:x.availableOnly===true,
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
 const p=newProject((demo?'合成示例 · ':'')+n.area+' · '+profiles[n.industry].name,n.city,n.area,n.industry)
 p.demo=demo
 p.ops=Object.fromEntries(forecastKeys.map(k=>[k,s[k]])) as Operations
 p.budget=s.budget;p.count=s.count;p.limit=s.limit
 p.summary=planSummary(d)
 // Live project records do not retain POI names, geometry, route matrices or provider evidence.
 if(demo){
   p.route=routeOnly(s)
   p.goals={months:18,cash:310000,minFlow:70,maxRivals:4}
 }
 p.shops=n.candidates.map((c,i)=>{
   const fields=demo?{
     area:42+i*3,lease:36,rivals:d.result.context.sites[c.id]?.rivals??undefined,
     source:'合成演练',date:'2026-10-18',availability:i===3?'unavailable':i===5?'unknown':'available',
     renovation:48000+6000*i,equipment:30000,franchise:10000,transfer:20000,deposit:30000,
     rent:s.rents[c.id]??c.rent,waiting:s.waitSeconds?.[c.id]
   }:{rent:s.rents[c.id],waiting:s.waitSeconds?.[c.id]}
   return readShop({id:c.id,name:demo?c.name:'待核铺位 '+c.id,...fields,...s.business?.[c.id]})
 })
 if(!demo)return p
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
 const {id,name,city,area,industry,demo,updated,ops,budget,count,limit,goals,shops,flow,audience,applied,summary,route,routeBase}=p
 // Rebuild from the allowlist on both import and export.
 const project={id,name,city,area,industry,demo,updated,ops,budget,count,limit,goals,shops,flow,audience,applied,summary,route,routeBase}
 return JSON.stringify({schema:'shunlu.project.v1',project:checkedProject(project)},null,2)
}
export function decodeProject(text:string){
 let value
 try{value=JSON.parse(text)}catch{throw Error('项目文件不是有效的 JSON')}
 if(value?.schema!=='shunlu.project.v1'||!value?.project)throw Error('请导入顺路开店 V5 项目 JSON 文件')
 return checkedProject(value.project)
}
export function checkedProject(v:Project):Project{
 if(!v||!Object.hasOwn(profiles,v.industry)||typeof v.demo!=='boolean'||!Array.isArray(v.shops)||!Array.isArray(v.flow)||!Array.isArray(v.audience))throw Error('项目字段或业态无效')
 let p=newProject(required(v.name,'项目名',120),required(v.city,'城市',80),required(v.area,'商圈',160),v.industry)
 p={...p,id:/^[a-f0-9]{32}$/.test(v.id)?v.id:p.id,updated:numeric(v.updated,'保存时间',8640000000000000,0,0),
   demo:v.demo,ops:validateOps(v.ops),...targets({...v,...v.goals})}
 for(const section of ['shops','flow','audience'] as const){
   const append=rowWriter(p,section)
   for(const row of v[section])p=append(row)
 }
 if(v.summary)p.summary=required(v.summary,'方案摘要',400)
 if(p.demo&&v.route)p.route=routeOnly(v.route)
 if(p.demo&&v.routeBase){
   const {weights,excluded}=v.routeBase
   p.routeBase={excluded:excluded.slice(0,20).map(idOf),weights:weights?Object.fromEntries(Object.entries(weights).slice(0,80).map(([k,v])=>[idOf(k),numeric(v,'权重',1000,0,10)])):undefined}
 }
 if(v.applied)p.applied={at:dateOf(v.applied.at),rules:{...readLimits(v.applied.rules),weighted:v.applied.rules.weighted===true},ids:v.applied.ids.slice(0,20).map(idOf).filter(id=>p.shops.some(x=>x.id===id))}
 return p
}
export function linkShops(p:Project,d:Data){
 const n=d.network
 const links:Record<string,string>={}
 if(p.demo!==(n.source==='demo')||n.city!==p.city||n.area!==p.area||n.industry!==p.industry)return links
 for(const shop of p.shops){
    const c=n.candidates.find(x=>p.demo?x.id===shop.id:shop.name===x.name&&shop.lng!=null&&shop.lat!=null&&
      shop.lng.toFixed(6)===x.lng.toFixed(6)&&shop.lat.toFixed(6)===x.lat.toFixed(6))
    if(c)links[shop.id]=c.id
 }
 return links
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
    business[key]=shopBudget(shop)
    if(shop.rent!=null)rents[key]=shop.rent
    if(shop.waiting!=null)waitSeconds[key]=shop.waiting
 }
 const {maxCapital,maxPayback,availableOnly}=r
 const excluded=d.network.candidates.map(c=>c.id).filter(id=>!manual.includes(id)&&!(business[id]&&p.shops.some(shop=>bindings[shop.id]===id&&shop.rent!=null)))
 const original=p.routeBase?.weights??s.weights
 const evidence=flowWeights(p.flow,d.network.exits.map(e=>e.id),original)
 const routeBase:RouteBase={excluded,weights:r.weighted&&evidence.used.length?original:undefined}
 const settings:Settings={...s,...p.ops,budget:p.budget,count:p.count,limit:p.limit,business,rents,waitSeconds,
  exclude:[...manual,...excluded],limits:{maxCapital,maxPayback,availableOnly},weights:r.weighted?evidence.weights:original}
 return {settings,evidence,routeBase,manual}
}

export function financialAnswer(p:Project,q:string,links:Record<string,string>={}){
 const rows=metrics(p),v=q.trim().normalize('NFKC').toUpperCase()
 const contains=(key:string)=>new RegExp('(^|[^A-Z0-9_-])'+key.toUpperCase()+'(?=$|[^A-Z0-9_-])').test(v)
 const touched=rows.filter(m=>v.includes(m.shop.name.toUpperCase())||contains(m.shop.id)||(links[m.shop.id]&&contains(links[m.shop.id])))
 const tag=(m:Measurement)=>m.shop.id+(links[m.shop.id]&&links[m.shop.id]!==m.shop.id?'（地图 '+links[m.shop.id]+'）':'')
 const list=touched.length?touched:rows
 if(!list.length)return '请先录入铺位和月租，再进行比选。'
 if(/风险|留意|警告/.test(q))return list.map(x=>tag(x)+' · '+x.level+'，'+x.risks.slice(0,2).map(t=>t.title+'。'+t.text).join(' ')).join('\n')
 if(/客流|人次/.test(q))return list.map(m=>tag(m)+' · '+(m.average==null?'暂无门前采样':amount(m.average)+' 人次 / 15 分钟')).join('\n')+'\n只反映采样时段，不推算订单。'
 if(/回本|投资|回报|对比|比较|资金|结余|保本|利润|ROI/.test(v)){
   return [...list].sort((a,b)=>(a.finance?.payback?.[1]??Infinity)-(b.finance?.payback?.[1]??Infinity)).map(m=>
    tag(m)+' '+m.shop.name+' · 启动资金 '+yuan(funding(m.shop).capital)+'，'+(m.finance?'基准月结余 '+yuan(m.finance.base)+'，保本 '+(m.finance.breakEven==null?'不可达':m.finance.breakEven+' 单/日')+'，回本 '+periodText(m.finance)+'，静态年回报率 '+ratioText(m.finance.annualRoi?.[1])+'。':'请补充月租。')).join('\n')+'\n按基准假设试算，可退押金只占用资金。'
 }
 return '可问“哪家店回本快”“比较两家店”“有哪些风险”或输入“P01 每日订单改为 180”。'
}
