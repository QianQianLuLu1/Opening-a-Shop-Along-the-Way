import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'

const code=buildSync({
 stdin:{resolveDir:process.cwd(),contents:['project','sourceData','forecast','fieldPack','selectionAreas',
   'selectionDemo','industryAdvice','businessCases','competitorComparison','businessPlan','projectReport','marketPlans']
   .map(name=>"export * from './src/"+name+".ts'").join('\n')},
 bundle:true,write:false,platform:'node',format:'esm'
}).outputFiles[0]
const {newProject,today,autoMap,importRows,parseImport,csvFile,encodeProject,decodeProject,sharedProject,
 packProject,unpackProject,mergeField,freezeLaunch,localAreas,createStudy,latestAreas,demoStudy,
 compareIndustries,businessCaseFor,businessCaseMarkdown,competitorComparison,projectReport,
 financialAnswer,businessPlan,planNotices}=
 await import('data:text/javascript;base64,'+Buffer.from(code.contents).toString('base64'))

const criteria={city:'杭州',industry:'coffee',count:1,budget:24000,priority:'downside'}
const area='湖滨',id='P01',date='2024-05-01'
function mapped(p,kind,rows){
 const columns=[...new Set(rows.flatMap(row=>Object.keys(row)))]
 return importRows(p,rows,{kind,mapping:autoMap(columns,kind),extras:[]})
}
function fixture(){
 let p=newProject('筹备记录',criteria.city,area,criteria.industry)
 p=mapped(p,'shops',[{编号:id,铺位名称:'湖滨东门',月租:18000,核实日期:today(),出租状态:'确认在租',
   来源:'物业确认',装修费:50000,设备费:30000,加盟费:0,转让费:0}])
 p=mapped(p,'markets',[
   {记录编号:'M1',范围:area,日期:date,来源:'商街人工计数',客流人次:8347,统计时段:'工作日整日',均次消费:23},
   {记录编号:'M2',范围:area,日期:'2024-05-02',来源:'区级公告',规划事项:'南区商业中心',规划类型:'商业综合体',
    建设状态:'建设中',预计落地日期:'2028-06-01',原始链接:'https://example.org/notice'}
 ])
 p=mapped(p,'audience',[{编号:id,日期:date,来源:'匿名回收',样本量:79,统计时段:'周末午间',均次消费:24}])
 p=mapped(p,'surveys',['东区分店','西区分店'].map((branch,i)=>({
   编号:id,日期:date,来源:'现场调查',竞品名称:'街角咖啡',分店标识:branch,经营状态:'营业中',
   主推产品:'美式',统计时段:'08:00-09:00',价格:16+i*4,销量:i*14
 })))
 const [study]=createStudy(criteria,localAreas(criteria,[p],[area]))
 p=freezeLaunch({...p,count:study.count,budget:study.budget,selection:study.selection},id,'2024-06')
 return mapped(p,'actuals',[{编号:id,月份:'2024-06',营业天数:28,总订单:3200,营业额:64000,总成本:66000}])
}

test('mapped records survive CSV, shared JSON and field packages without losing their analytical meaning',async()=>{
 const p=fixture()
 let imported={...p,markets:[],audience:[],surveys:[],actuals:[]}
 for(const kind of ['markets','audience','surveys','actuals']){
   imported=parseImport(imported,kind,csvFile(p,kind))
   assert.deepEqual(imported[kind],p[kind])
 }
 const personal={...imported,shops:imported.shops.map(s=>({...s,contact:'private-contact',phone:'private-phone'}))}
 const json=encodeProject(sharedProject(personal))
 const pack=await unpackProject(await packProject(personal))
 for(const copy of [decodeProject(json),pack.project]){
   assert.deepEqual(copy.selection,p.selection)
   assert.equal(copy.selection.priority,'downside')
   assert.deepEqual(copy.markets,p.markets)
   assert.equal(copy.launches[0].lockedOn,p.launches[0].lockedOn)
   assert.equal(competitorComparison(copy,id).groups[0].sales.median,7)
   const report=projectReport(copy)
   assert.match(report,/周末午间.*样本量 79/)
   assert.match(report,/南区商业中心.*2028-06-01/)
   assert.match(report,/价格中位数 ¥18/)
   assert.doesNotMatch(JSON.stringify(copy),/private-contact|private-phone/)
   const card=businessCaseFor(copy,id)
   assert.equal(card.total,-2000)
   assert.doesNotMatch(businessCaseMarkdown(card),/湖滨|东区分店|南区商业中心|匿名回收/)
 }
})

test('field updates to a legacy project require approval and leave local forecasts and priorities alone',()=>{
 const p=fixture()
 const old=JSON.parse(encodeProject(p))
 old.schema='shunlu.project.v1'
 const base=old.project
 delete base.selection.priority
 delete base.launches[0].lockedOn
 delete base.audience[0].period
 delete base.audience[0].sampleSize
 base.markets.pop()
 base.surveys.pop()
 delete base.surveys[0].branchId
 const legacy=decodeProject(JSON.stringify(old))
 const review=mergeField(legacy,p)
 const approvals=new Set(review.conflicts.map(x=>x.key))
 assert.deepEqual(approvals,new Set(['audience/'+id,'survey/'+p.surveys[0].key]))
 assert.equal(review.project.audience[0].sampleSize,undefined)
 assert.equal(review.project.surveys[0].branchId,undefined)
 const merged=mergeField(legacy,p,approvals).project
 assert.deepEqual(merged.audience,p.audience)
 assert.deepEqual(merged.surveys,p.surveys)
 assert.deepEqual(merged.markets,p.markets)
 assert.equal(merged.launches[0].lockedOn,undefined)
 assert.match(projectReport(merged),/考察排序 · 盈利优先/)
 assert.equal(mergeField(merged,p).added,0)
})

test('same-city sample records stay out of field studies, advisor quotes and field merges after transfer',async()=>{
 const real=fixture()
 const demo=demoStudy().find(p=>p.area===area)
 const sample=(await unpackProject(await packProject(demo))).project
 const projects=[sample,real]
 const [option]=localAreas(criteria,projects,[area])
 assert.deepEqual(option.listings.map(l=>l.name),['湖滨东门'])
 assert.deepEqual(option.markets.map(m=>m.id).sort(),['M1','M2'])
 const result=compareIndustries({...criteria,projects})
 assert.equal(result.rows.find(r=>r.industry==='coffee').quotes,1)
 assert.throws(()=>mergeField(real,sample),/合成演示/)
 assert.throws(()=>mergeField(sample,real),/合成演示/)
})

test('newer announcements do not displace an older measurement in studies, reports or local answers',()=>{
 const p=fixture()
 const notices=Array.from({length:7},(_,i)=>({...p.markets[1],id:'N'+i,planName:'湖滨新城'+i}))
 notices.push({...notices[0],id:'N7',planKind:'住宅小区'})
 const expanded={...p,markets:[...p.markets,...notices]}
 const [study]=createStudy(criteria,localAreas(criteria,[expanded],[area]))
 assert.equal(planNotices(study,today()).length,9)
 for(const summary of [study.selection.areas[0],latestAreas(study,[study])[0]]){
   assert.equal(summary.people,8347)
   assert.equal(summary.source,'商街人工计数')
   assert.equal(summary.date,date)
 }
 // Omit the comparison snapshot so only the current market records can supply the measurement.
 const standalone={...expanded,selection:undefined}
 for(const text of [businessPlan(standalone,id,'owner'),financialAnswer(standalone,'商圈数据')]){
   assert.match(text,/商街人工计数/)
   assert.match(text,/8,347/)
 }
})
