import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const code=buildSync({
 stdin:{contents:['project','refresh','sourceData','fieldPack','businessPlan','projectReport','selectionDemo','scoreSites','decisionSummary','preparation']
  .map(name=>"export * from './src/"+name+".ts'").join('\n'),resolveDir:process.cwd()},
 bundle:true,write:false,platform:'node',format:'esm'
}).outputFiles[0]
const {newProject,today,checkedProject,encodeProject,decodeProject,readLead,autoMap,previewRefresh,applyRefresh,
 demoStudy,unpackProject,packProject,mergeField,projectReport,businessPlan,planDigest,metrics,compareFlow,
 quoteAlert,scoreDecision,scoreSites,canNegotiate,preparationStatus,updateCandidate}=
 await import('data:text/javascript;base64,'+Buffer.from(code.contents).toString('base64'))
const date=today()
const quote={编号:'Q1',城市:'杭州市',区域:'拱墅',铺位名称:'测试北门',月租:10000,出租状态:'确认在租',资料日期:date,来源:'授权测试'}
const sample={编号:'P01',类型:'铺位',城市:'杭州',日期:date,时段:'08:00',人次:0,来源:'实地计数'}
const project={...newProject('核验','杭州','拱墅','coffee'),shops:[{id:'P01',name:'测试南门'}]}
function preview(p,kind,rows){
 return previewRefresh(p,rows,{kind,mapping:autoMap(Object.keys(rows[0]),kind),extras:[]})
}

test('selective update leaves rejected rows, manual candidates and the source project untouched',()=>{
 const initial=preview(project,'listings',[quote])
 const p=applyRefresh(project,initial,new Set([1]))
 const rows=[{...quote,月租:9500},{...quote,编号:'Q2',铺位名称:'西门'},{...quote,编号:'Q3',月租:-1}]
 const draft=preview(p,'listings',rows)
 assert.deepEqual(draft.changes.map(r=>r.kind),['decrease','add','invalid'])
 assert.throws(()=>applyRefresh(p,draft,new Set()),/勾选/)
 assert.throws(()=>applyRefresh(p,draft,new Set([1,3])),/不可写入/)
 assert.throws(()=>applyRefresh({...p},draft,new Set([1])),/重新预览/)
 const result=applyRefresh(p,draft,new Set([1]))
 assert.equal(result.listings.length,1)
 assert.equal(result.listings[0].rent,9500)
 assert.equal(p.listings[0].rent,10000)
 assert.deepEqual(result.shops,project.shops)
 assert.equal(preview(result,'listings',rows).changes[0].kind,'duplicate')
 assert.throws(()=>preview(p,'flow',Array(5001).fill(sample)),/5000/)
})

test('a full list can still update a quote and rejects oversized writes atomically',()=>{
 const listings=Array.from({length:1000},(_,i)=>readLead({id:'X'+i,name:'沿街铺'+i,city:'杭州',district:'拱墅',
   source:'物业',date,rent:15000,availability:'available'}))
 const p={...project,listings}
 const draft=preview(p,'listings',[quote,{...quote,编号:'X8',铺位名称:'沿街铺8',来源:'物业'}])
 assert.throws(()=>applyRefresh(p,draft,new Set([1,2])),/1000/)
 assert.equal(p.listings[8].rent,15000)
 assert.equal(applyRefresh(p,draft,new Set([2])).listings[8].rent,10000)
})

test('flow refresh checks city, rejects collisions and leaves historic future dates out of decisions',()=>{
 const rows=[sample,{...sample,城市:'宁波',时段:'09:00'},{...sample,时段:'12:00'},{...sample,时段:'12:10'}]
 const draft=preview(project,'flow',rows)
 assert.deepEqual(draft.changes.map(r=>r.kind),['add','invalid','conflict','conflict'])
 const p=applyRefresh(project,draft,new Set([1]))
 assert.equal(p.flow.length,1)
 assert.equal(project.flow.length,0)
 assert.equal(preview(p,'flow',[sample]).changes[0].kind,'duplicate')
 const future={...p.flow[0],date:'9999-01-01',people:99}
 const legacy=checkedProject({...p,flow:[future]})
 assert.equal(metrics(legacy)[0].average,null)
 assert.equal(compareFlow(legacy.flow,['P01']).rows[0].value,null)
})

const exitPlan={month:6,depositRefund:12345.67,prepaidRefund:0,stockResale:0,equipmentResale:6000,penalty:1000,clearance:300}
const preparation={equipment:{done:true,due:'2026-12-12'},trial:{done:false}}
const base=demoStudy()[0]
const change=patch=>({...base,shops:base.shops.map((s,i)=>i?s:{...s,...patch})})
const site=change({preparation,exitPlan})
test('a same-day withdrawal warns immediately without reranking or overwriting the candidate',()=>{
 const s=base.shops[0],original=base.listings[0]
 const stopped={...original,availability:'leased',rent:undefined}
 const p={...base,listings:[stopped,...base.listings.slice(1)]}
 const r=scoreSites(p).find(x=>x.shop.id===s.id)
 assert.equal(r.rank,1)
 assert.equal(r.points,85)
 assert.equal(r.shop.rent,24500)
 assert.match(scoreDecision(r).reason,/已出租/)
 assert.equal(scoreDecision(r).tone,'stop')
 assert.equal(canNegotiate(p,s),false)
 assert.ok(metrics(p)[0].risks.some(x=>x.title==='招租资料有变化'))
 assert.equal(preparationStatus(p,s).blocked,true)
 assert.match(businessPlan(p,s.id,'owner'),/先复核招租变化/)
 assert.equal(planDigest(p,s.id,'partner').lease,'unknown')
 const updated=updateCandidate(p,stopped)
 assert.equal(updated.shops[0].availability,'leased')
 assert.equal(updated.shops[0].rent,24500)
 assert.equal(quoteAlert(updated,updated.shops[0]),'')
 assert.equal(p.shops[0].availability,'available')
 for(const l of [{...stopped,city:'广州'},{...stopped,date:'2000-01-01'},{...stopped,date:'9999-01-01'},
     {...stopped,name:'其他商铺'},{...stopped,district:'其他区域',id:'B'},{...original,rent:5000}]){
   assert.equal(quoteAlert({...base,listings:[l]},s),'')
 }
 const older={...s,date:'2000-01-01'}
 assert.match(quoteAlert({...base,listings:[{...original,rent:17000}]},older),/17,000/)
})

test('an unscoped feed requires city evidence, even with a saved mapping that skipped the city',()=>{
 for(const [kind,row] of [['flow',sample],['listings',quote]]){
   const mapping=autoMap(Object.keys(row),kind)
   const {城市:city,...values}=row
   const cfg={kind,mapping:{...mapping,城市:''},extras:[]}
   const result=previewRefresh(project,[row,{...row,城市:'南京'},values],cfg,true)
   assert.deepEqual(result.changes.map(x=>x.kind),['add','invalid','invalid'])
   assert.match(result.changes[2].detail,/未返回城市/)
   assert.throws(()=>previewRefresh(project,[values],{...cfg,mapping:autoMap(Object.keys(values),kind)},true),/映射城市/)
   const custom={...autoMap(Object.keys(values),kind),所在城市:'city'}
   assert.equal(previewRefresh(project,[{...values,所在城市:'广州'}],{...cfg,mapping:custom},true).changes[0].kind,'invalid')
 }
})

test('projects include saved progress and settlement assumptions in backups and owner exports only as intended',async()=>{
 const restored=(await unpackProject(await packProject(site))).project
 for(const p of [checkedProject(site),decodeProject(encodeProject(site)),restored,mergeField(site,base).project]){
   assert.deepEqual(p.shops[0].preparation,preparation)
   assert.deepEqual(p.shops[0].exitPlan,exitPlan)
   assert.equal(p.shops[1].exitPlan,undefined)
   assert.equal(p.shops[1].preparation,undefined)
 }
 for(const report of [projectReport(restored),businessPlan(restored,'P01','owner')]){
   assert.match(report,/设备采购 · 已完成 · 截止 2026-12-12/)
   assert.match(report,/押金退回 ¥12,345\.67/)
   assert.match(report,/累计净损益/)
   assert.match(report,/近 30 天门前采样/)
 }
 assert.deepEqual(planDigest(site,'P01','owner'),planDigest(base,'P01','owner'))
 assert.doesNotMatch(encodeProject(site),/monitor\/|AreaSnapshot/)
})

test('field merge needs per-task and whole-scenario confirmation and rejects invalid nested data',()=>{
 const remote=change({preparation:{equipment:{done:false}},exitPlan:{...exitPlan,month:4,penalty:345}})
 const review=mergeField(site,remote)
 assert.deepEqual(review.conflicts.map(r=>r.key).sort(),['exit/P01','prep/P01/equipment'])
 assert.deepEqual(review.project.shops[0].exitPlan,exitPlan)
 assert.deepEqual(review.project.shops[0].preparation,preparation)
 const accepted=mergeField(site,remote,new Set(review.conflicts.map(x=>x.key))).project.shops[0]
 assert.deepEqual(accepted.exitPlan,remote.shops[0].exitPlan)
 assert.deepEqual(accepted.preparation,{equipment:{done:false},trial:{done:false}})
 for(const patch of [{preparation:{license:{done:1}}},{preparation:{other:{done:true}}},
   {preparation:{contract:{done:true,due:'2026-02-30'}}},{exitPlan:{...exitPlan,month:13}},
   {exitPlan:{...exitPlan,clearance:-1}},{exitPlan:{...exitPlan,secret:'invalid'}}]){
   assert.throws(()=>checkedProject(change(patch)))
 }
})
