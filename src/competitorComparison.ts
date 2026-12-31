import {amount,insertRow,today,yuan,type Project,type Survey} from './project'
import {comparisonPeriod,competitorKey,isMapSurvey,latestCompetitors,mapSurveySource} from './competitorIdentity'
import {normal} from './listingIdentity'
import type {Network,Point} from './types'

type MapSample=Pick<Point,'name'|'brand'|'hours'|'rating'>&{meters:number}

// Allow only a reviewed, minimal subset into the project. Never copy a POI
// identifier, its coordinates, address or any presumed trading or sales data.
export function mapSurveyDraft(p:Project,id:string,source:Network['source'],sample:MapSample):Omit<Survey,'key'>{
 if(p.demo!==(source==='demo')||p.demo&&p.selection)throw Error('地图来源与当前项目不一致，请重新关联地图。')
 if(!p.shops.some(s=>s.id===id)||!Number.isInteger(sample.meters)||sample.meters<0||sample.meters>500)
   throw Error('请重新核对当前铺位和 500 米内的地图样本。')
 return {id,name:sample.name,source:mapSurveySource(p.demo),status:'待核实',date:today(),
   distance:sample.meters,brand:sample.brand,hours:sample.hours,rating:sample.rating}
}

export function saveMapDraft(p:Project,id:string,source:Network['source'],sample:MapSample,branchId:string,confirmed:boolean){
 if(!confirmed)throw Error('请确认地图来源、关联铺位及资料的使用权限。')
 const draft=mapSurveyDraft(p,id,source,sample)
 const {surveys}=insertRow(p,'surveys',{...draft,branchId})
 // Pending leads cannot alter an existing candidate ranking.
 return {...p,surveys}
}

function metric(rows:Survey[],key:'price'|'sales'){
 const values=rows.flatMap(r=>r[key]??[]).sort((a,b)=>a-b)
 const count=values.length,i=Math.floor(count/2)
 const median=count<2?null:count%2?values[i]:(values[i-1]+values[i])/2
 return {count,median}
}

// Keep distinct products and observation intervals. The latest record is only
// used to rule out closed or uncertain branches, not to discard their history.
export function competitorComparison(p:Project,id:string,asOf=today()){
 const rows=p.surveys.filter(r=>r.id===id)
 const latest=latestCompetitors(rows,asOf)
 const active=new Set(latest.filter(r=>r.status==='营业中').map(competitorKey))
 const identifiedNames=new Set(rows.filter(r=>r.branchId&&r.date<=asOf&&!isMapSurvey(r)).map(r=>normal(r.name)))
 const omitted={map:0,future:0,ambiguous:0,inactive:0,product:0,period:0,missing:0,duplicate:0}
 const pools=new Map<string,{key:string,product:string,date:string,period:string,branches:Map<string,Survey|null>}>()
 for(const row of rows){
   if(isMapSurvey(row)){omitted.map++;continue}
   if(row.date>asOf){omitted.future++;continue}
   if(!row.branchId&&identifiedNames.has(normal(row.name))){omitted.ambiguous++;continue}
   const branch=competitorKey(row)
   if(row.status!=='营业中'||!active.has(branch)){omitted.inactive++;continue}
   if(!row.product){omitted.product++;continue}
   const period=comparisonPeriod(row.period)
   if(!period){omitted.period++;continue}
   if(row.price==null&&row.sales==null){omitted.missing++;continue}
   const key=JSON.stringify([row.date,period,normal(row.product)])
   let pool=pools.get(key)
   if(!pool){
     pool={key,product:row.product,date:row.date,period,branches:new Map()}
     pools.set(key,pool)
   }
   if(pool.branches.has(branch)){
     // Legacy backups can contain the same observation under two time formats.
     omitted.duplicate+=pool.branches.get(branch)?2:1
     pool.branches.set(branch,null)
   }else pool.branches.set(branch,row)
 }
 const groups=[...pools.values()].flatMap(({branches,...group})=>{
   const rows=[...branches.values()].filter((x):x is Survey=>!!x)
   const price=metric(rows,'price'),sales=metric(rows,'sales')
   if(price.count<2&&sales.count<2)return []
   return [{...group,rows,price,sales}]
 }).sort((a,b)=>b.date.localeCompare(a.date)||b.period.localeCompare(a.period)||a.product.localeCompare(b.product,'zh-CN'))
 return {groups,omitted,insufficient:pools.size-groups.length}
}

export function comparisonMetrics(group:ReturnType<typeof competitorComparison>['groups'][number]){
 const {price,sales}=group
 return '价格中位数 '+(price.median==null?'样本不足':yuan(price.median))+'（'+price.count+' 家），'+
   '销量中位数 '+(sales.median==null?'样本不足':amount(sales.median)+' 单')+'（'+sales.count+' 家）'
}

export function competitorSummary(p:Project,id:string){
 const {groups,omitted}=competitorComparison(p,id)
 const first=groups[0]
 const prefix=(p.demo?'模拟 · ':'')+'同款同时段对比'
 const pending=omitted.map?'另有 '+omitted.map+' 条地图线索待核实，未计入统计。':''
 if(!first)return prefix+'暂无可比样本。请核实至少两家营业中的分店在同日、同一时段的同款价格或销量。'+pending
 return prefix+'共 '+groups.length+' 组。最近一组为 '+first.date+' '+first.period+' 的'+first.product+'，'+comparisonMetrics(first)+'。'+pending
}
