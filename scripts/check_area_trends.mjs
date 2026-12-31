import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'

const file=buildSync({
 stdin:{resolveDir:process.cwd(),contents:[
   "export {trendRows,trendSeries} from './src/areaMonitor.ts'",
   "export {planNotices} from './src/marketPlans.ts'",
   "export {comparisonReport} from './src/areaReview.ts'",
   "export {refreshSummary} from './src/selectionAreas.ts'",
   "export {newProject,readMarket} from './src/project.ts'"
 ].join('\n')},
 bundle:true,write:false,platform:'node',format:'esm'
}).outputFiles[0]
const {trendRows,trendSeries,planNotices,comparisonReport,refreshSummary,newProject,readMarket}=
 await import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))

const snapshot=(n,props={})=>({
 date:'2025-03-'+String(n).padStart(2,'0'),budget:18000,minArea:35,maxArea:70,demo:false,
 median:12100,affordable:2,available:4,rivals:3,...props
})
test('compare only saved days in the current scope, keeping the last confirmation for each day',()=>{
 const now=snapshot(30,{median:99999})
 const history=[snapshot(31),snapshot(29,{demo:true}),snapshot(28,{budget:17999}),snapshot(27,{minArea:36}),
   snapshot(26,{maxArea:null}),snapshot(25,{median:13500}),snapshot(25),snapshot(18)]
 const original=structuredClone(history)
 assert.deepEqual(trendRows(history,now),[snapshot(18),snapshot(25,{median:13500})])
 assert.deepEqual(trendRows([snapshot(25),snapshot(25,{rivals:1})],now),[snapshot(25)])
 assert.deepEqual(trendRows([],now),[])
 assert.deepEqual(history,original)
 const days=trendRows(Array.from({length:30},(_,i)=>snapshot(30-i)),now)
 assert.equal(days.length,24)
 assert.equal(days[0].date,'2025-03-07')
 assert.equal(days.at(-1).date,now.date)
})

test('gaps interrupt the line, zero samples remain visible and absent observations have no points',()=>{
 const rows=[snapshot(1,{rivals:0}),snapshot(2,{rivals:null,available:0,affordable:null,median:null}),
   snapshot(3,{rivals:2,affordable:0}),snapshot(4,{rivals:4})]
 const rivals=trendSeries(rows,'rivals')
 assert.equal(rivals.peak,4)
 assert.deepEqual(rivals.runs,[[{index:0,value:0}],[{index:2,value:2},{index:3,value:4}]])
 assert.equal(trendSeries(rows,'available').runs[0][1].value,0)
 assert.equal(trendSeries(rows,'affordable').runs[1][0].value,0)
 assert.equal(trendSeries(rows,'median').runs.length,2)
 assert.deepEqual(trendSeries([rows[1]],'median').runs,[])
})

const announcement={id:'A1',scope:'杭州市 · 湖滨商圈',source:'建设公报',date:'2024-01-09',planKind:'轨道交通',
 planName:'西路站',planStage:'建设中',expectedOn:'2025-09-01',sourceUrl:'https://example.org/news',verified:true}
test('latest announcements respect area, release date and conflicting revisions',()=>{
 const delayed={...announcement,id:'A2',date:'2024-02-10',scope:'湖滨',planStage:'已延期',expectedOn:'2026-02-01'}
 const cancelled={...delayed,id:'A3',source:'调整公报',planStage:'已取消'}
 const other={...announcement,id:'A4',scope:'武林广场'}
 const future={...announcement,id:'A5',date:'2025-10-10',planStage:'已落地'}
 const list=markets=>planNotices({city:'杭州',markets},'2025-10-01')
 const updates=list([announcement,delayed,other,future])
 assert.deepEqual(updates.map(x=>x.row.id),['A2','A4'])
 assert.match(updates[0].warning,/延期/)
 assert.match(updates[1].warning,/日期已过/)
 assert.match(list([announcement,cancelled])[0].expected,/原预计/)
 const conflict=list([delayed,cancelled,announcement])
 assert.equal(conflict.length,2)
 assert.ok(conflict.every(x=>x.conflict&&x.warning.includes('同日公告')))
})

test('the comparison report cites local announcements without replacing actual demand or mixing projects',()=>{
 const plan=readMarket(announcement)
 const markets=[readMarket({scope:'湖滨',id:'M1',date:'2023-10-02',source:'抽样',period:'08:00–09:00',people:80})]
 const summary={name:'湖滨',source:'本机资料',date:'2023-01-01'}
 const criteria={city:'杭州',budget:18000,count:1,industry:'coffee'}
 const update=markets=>refreshSummary({summary,markets,listings:[]},criteria).summary
 const actual=update(markets)
 assert.deepEqual(update([...markets,plan]),actual)
 assert.equal(update([plan]).people,undefined)
 const areas=[actual,{...summary,name:'武林广场'}]
 const p={...newProject('试算','杭州','湖滨','coffee'),selection:{group:'plan',areas},markets:[plan]}
 const foreign={...p,area:'武林广场',city:'宁波',markets:[{...plan,planName:'异地公告'}]}
 const report=comparisonReport(p,areas,[p,foreign])
 for(const text of ['西路站','轨道交通','建设中','公告 2024-01-09','预计落地 2025-09-01','建设公报','已核实','不计入评分','https://example.org/news']){
   assert.ok(report.includes(text),text)
 }
 assert.doesNotMatch(report,/异地公告/)
})
