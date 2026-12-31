import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const file=buildSync({stdin:{resolveDir:process.cwd(),contents:[
  'export * from "./src/competitorIdentity"',
  'export * from "./src/competitorComparison"',
  'export {monitorSnapshot} from "./src/areaMonitor.ts"',
  'export {rivalAnalysis} from "./src/sourceData"',
  'export {newProject,insertRow,readSurvey,csvFile,parseImport,checkedProject} from "./src/project"'
 ].join('\n')},bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
const {comparisonPeriod,competitorKey,surveyKey,competitorComparison,competitorSummary,
  mapSurveyDraft,saveMapDraft,monitorSnapshot,rivalAnalysis,newProject,insertRow,readSurvey,
  csvFile,parseImport,checkedProject}=await import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))

const p={...newProject('核对竞品','杭州','湖滨','coffee'),shops:[{id:'P01',name:'北门'},{id:'P02',name:'南门'}]}
const first={id:'P01',name:'星河咖啡',branchId:'North',status:'营业中',date:'2023-01-01',source:'现场',
  price:18,rating:4.5,review:'出杯快',sales:0,period:'8:00 – 9:00',product:'美式 中杯'}
const second={...first,branchId:'South',price:22,sales:12,product:'美式中杯',period:'08:00-09:00'}
const comparison=(...rows)=>competitorComparison({...p,surveys:rows},'P01','2023-02-01')

test('branch identity distinguishes same-name sites, normalizes intervals and preserves legacy names',()=>{
 assert.notEqual(competitorKey(first),competitorKey(second))
 assert.equal(competitorKey(first),competitorKey({name:'新店名',branchId:' ＮＯＲＴＨ '}))
 assert.equal(competitorKey({name:'江 边'}),competitorKey({name:'江边'}))
 assert.notEqual(competitorKey({name:'North'}),competitorKey(first))
 assert.equal(comparisonPeriod('８：００ 至 ９：００'),'08:00-09:00')
 assert.equal(comparisonPeriod('23:30~24:00'),'23:30-24:00')
 for(const period of ['清晨','08:60-09:00','8:00-8:00','22:00-03:00','08:00-24:01','08:00'])assert.equal(comparisonPeriod(period),undefined)
 assert.equal(surveyKey(first),surveyKey({...second,branchId:'NORTH'}))
 assert.notEqual(surveyKey(first),surveyKey({...first,product:'拿铁'}))
 assert.notEqual(surveyKey(first),surveyKey({...first,id:'P02'}))
})

test('same product and time require two operating branches for each metric, including zero sales',()=>{
 const {groups,insufficient}=comparison(first,second,{...second,price:90,product:'拿铁'},
   {...second,price:90,date:'2023-01-02'},{...second,price:90,period:'09:00-10:00'},
   {...first,id:'P02',branchId:'Other',price:90})
 assert.equal(groups.length,1)
 assert.equal(insufficient,3)
 assert.deepEqual(groups[0].price,{count:2,median:20})
 assert.deepEqual(groups[0].sales,{count:2,median:6})
 assert.equal(groups[0].rows[0].review,'出杯快')
 assert.deepEqual(comparison(first,{...second,sales:undefined}).groups[0].sales,{count:1,median:null})
 assert.deepEqual(comparison(first,{...second,price:undefined}).groups[0].price,{count:1,median:null})
 assert.equal(comparison({...first,price:undefined},{...second,sales:undefined}).groups.length,0)
 const report=competitorSummary({...p,surveys:[first,second]},'P01')
 assert.match(report,/2023-01-01 08:00-09:00.*价格中位数 ¥20（2 家）.*销量中位数 6 单（2 家）/)
 assert.doesNotMatch(report,/出杯快|客单价/)
 assert.match(competitorSummary(p,'P01'),/暂无可比样本/)
})

test('uncertain, duplicate, future and closed observations remain outside comparisons',()=>{
 for(const status of ['暂停营业','已停业','待核实',undefined]){
   assert.equal(comparison(first,second,{...first,date:'2023-01-02',status}).groups.length,0)
 }
 const {omitted,groups}=comparison(first,second,{...first,branchId:'north',period:'08:00-09:00'},
   {...first,branchId:undefined},{...first,branchId:'B',period:'早间'},{...first,branchId:'C',product:undefined},
   {...first,branchId:'D',date:'2023-02-02'},{...first,branchId:'E',price:undefined,sales:undefined})
 assert.equal(groups.length,0)
 assert.deepEqual(omitted,{map:0,future:1,ambiguous:1,inactive:0,product:1,period:1,missing:1,duplicate:2})
})

test('branch IDs survive CSV and backup validation, area counts merge sightings across candidate sites',()=>{
 const withFirst=insertRow(p,'surveys',first)
 const both=insertRow(withFirst,'surveys',second)
 assert.throws(()=>insertRow(both,'surveys',{...first,branchId:' NORTH ',period:'08:00-09:00'}),/重复/)
 assert.throws(()=>readSurvey({...first,branchId:'X'.repeat(81)}),/分店标识/)
 assert.equal(readSurvey({...first,branchId:'X'.repeat(80)}).branchId.length,80)
 assert.equal(checkedProject(both).surveys[0].branchId,'North')
 assert.deepEqual(parseImport(p,'surveys',csvFile(both,'surveys')).surveys,both.surveys)
 assert.equal(rivalAnalysis(both,'P01').count,2)
 const all=insertRow(both,'surveys',{...first,id:'P02',name:'星河咖啡更名'})
 assert.equal(monitorSnapshot(all).rivals,2)
 const conflict=insertRow(all,'surveys',{...first,product:'拿铁',status:'已停业'})
 assert.equal(monitorSnapshot(conflict).unknownRivals,1)
 assert.equal(rivalAnalysis(conflict,'P01').latest.find(x=>x.branchId==='North').status,'待核实')
})

test('map drafts require review, stay separate from measurements, and retain no raw POI data',()=>{
 const sample={name:'地图门店',meters:500,rating:4.2,brand:'新星',hours:'08:00-12:00',poiId:'secret',lng:120,lat:30,sales:123,price:90}
 const draft=mapSurveyDraft(p,'P01','live',sample)
 assert.equal(draft.status,'待核实')
 assert.match(draft.source,/高德地图采样/)
 assert.equal(p.surveys.length,0)
 assert.doesNotMatch(JSON.stringify(draft),/secret|lng|lat|sales|price/)
 assert.throws(()=>saveMapDraft(p,'P01','live',sample,'',false),/确认/)
 assert.throws(()=>mapSurveyDraft(p,'P01','demo',sample),/地图来源/)
 assert.throws(()=>mapSurveyDraft({...p,demo:true},'P01','live',sample),/地图来源/)
 assert.throws(()=>mapSurveyDraft({...p,demo:true,selection:{}},'P01','demo',sample),/地图来源/)
 assert.throws(()=>mapSurveyDraft(p,'P01','live',{...sample,meters:501}),/500/)
 assert.match(mapSurveyDraft({...p,demo:true},'P01','demo',sample).source,/合成地图/)
 const live=insertRow(p,'surveys',first)
 const saved=saveMapDraft(live,'P01','live',sample,'North',true)
 assert.equal(saved.surveys.length,2)
 assert.equal(saved.shops,live.shops)
 assert.deepEqual(rivalAnalysis(saved,'P01'),rivalAnalysis(live,'P01'))
 assert.deepEqual(monitorSnapshot(saved),monitorSnapshot(live))
 assert.match(competitorSummary(saved,'P01'),/1 条地图线索待核实/)
})
