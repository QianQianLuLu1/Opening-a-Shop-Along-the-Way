import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'

const bundle=buildSync({stdin:{contents:`
 export {today,newProject,readAudience,parseImport,csvFile} from './src/project'
 export {autoMap} from './src/sourceData'
 export {previewRefresh,applyRefresh} from './src/refresh'
 export {flowTrend} from './src/flowReview'
`,resolveDir:process.cwd()},platform:'node',format:'esm',bundle:true,write:false})
const {today,newProject,readAudience,parseImport,csvFile,autoMap,previewRefresh,applyRefresh,flowTrend}=
 await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const date=today()
const ago=n=>new Date(Date.parse(date)-n*86400000).toISOString().slice(0,10)
const p={...newProject('样本','杭州市','湖滨商圈','coffee'),shops:[{id:'P01',name:'北门'},{id:'P02',name:'东门'}]}
const profile={id:'P01',date,source:'匿名问卷',spend:0,sampleSize:25,period:'工作日午间',office:30,resident:30,student:20,visitor:20}
const map=(rows,kind='audience')=>({kind,mapping:autoMap([...new Set(rows.flatMap(row=>Object.keys(row)))],kind),extras:[]})

test('anonymous survey fields round-trip and older records remain valid',()=>{
 const legacy={id:'P02',date,source:'商场汇总',spend:12}
 assert.deepEqual(readAudience(legacy),legacy)
 assert.deepEqual(readAudience({...profile,sampleSize:'25'}),profile)
 for(const bad of [0,-1,1.5,10000001])assert.throws(()=>readAudience({...profile,sampleSize:bad}),/样本量/)
 assert.equal(readAudience({...profile,sampleSize:10000000}).sampleSize,10000000)
 assert.throws(()=>readAudience({...profile,period:'长'.repeat(101)}),/时段/)
 assert.throws(()=>readAudience({...profile,student:21}),/100%/)
 const csv=csvFile({...p,audience:[legacy,profile]},'audience')
 assert.deepEqual(parseImport(p,'audience',csv).audience,[legacy,profile])
})

test('refresh needs explicit selection, preserves other sites, and never mixes surveys',()=>{
 const prior={...profile,date:ago(3),spend:28}
 const project={...p,audience:[prior]}
 const rows=[{编号:'P01',日期:date,来源:'新问卷',均次消费:0,样本量:15,统计时段:'午间'},
   {编号:'P02',日期:date,来源:'店主调查',均次消费:18}]
 const draft=previewRefresh(project,rows,map(rows))
 assert.deepEqual(draft.changes.map(x=>x.kind),['update','add'])
 assert.match(draft.changes[0].detail,/均次消费 ¥28 → ¥0/)
 assert.match(draft.changes[0].detail,/上班族 30% → 未提供/)
 assert.deepEqual(applyRefresh(project,draft,new Set([2])).audience[0],prior)
 const next=applyRefresh(project,draft,new Set([1]))
 assert.deepEqual(next.audience,[{id:'P01',source:'新问卷',date,spend:0,sampleSize:15,period:'午间'}])
 assert.deepEqual(project.audience,[prior])
 assert.throws(()=>applyRefresh(project,draft,new Set()),/请勾选/)
 assert.throws(()=>applyRefresh({...project},draft,new Set([1])),/重新预览/)
 assert.throws(()=>applyRefresh(project,draft,new Set([1,3])),/不可写入/)
 const again=previewRefresh(next,rows,map(rows))
 assert.equal(again.changes[0].kind,'duplicate')
 assert.throws(()=>applyRefresh(next,again,new Set([1])),/不可写入/)
})

test('foreign, stale, future and ambiguous surveys cannot overwrite a profile',()=>{
 const project={...p,audience:[profile]}
 const rows=[profile,{...profile,spend:3},{...profile,date:ago(1)},{...profile,date:ago(-1)},
   {...profile,id:'unknown'},{...profile,city:'苏州'},{...profile,area:'武林'},{...profile,sampleSize:0}]
 const changes=previewRefresh(project,rows,map(rows)).changes
 assert.deepEqual(changes.map(x=>x.kind),['duplicate','conflict','conflict','invalid','invalid','invalid','invalid','invalid'])
 assert.ok(changes.every(row=>!row.value))
 const duplicate=[profile,profile]
 assert.deepEqual(previewRefresh(p,duplicate,map(duplicate)).changes.map(x=>x.kind),['add','duplicate'])
 const batch=[...duplicate,{...profile,source:'另一批'}]
 for(const candidates of [batch,batch.toReversed()]){
   assert.ok(previewRefresh(p,candidates,map(candidates)).changes.every(x=>x.kind==='conflict'&&!x.value))
 }
})

test('API rows and old templates enforce locality, including skipped geography columns',()=>{
 const cfg=map([profile])
 const local={...profile,城市:'杭州',商圈:'湖滨'}
 assert.throws(()=>previewRefresh(p,[profile],cfg,true),/城市/)
 assert.throws(()=>previewRefresh(p,[{...profile,城市:'杭州'}],cfg,true),/商圈/)
 const changes=previewRefresh(p,[local,{...local,区域:'武林'},{...local,城市名称:'宁波'},{...local,商圈:''}],cfg,true).changes
 assert.deepEqual(changes.map(x=>x.kind),['add','invalid','invalid','invalid'])
 assert.deepEqual(changes[0].value,profile)
 const flow={kind:'shop',id:'P01',time:'07:00',date,people:0,source:'实测'}
 const entries=previewRefresh(p,[{...flow,商圈:'湖滨'},{...flow,district:'武林'}],map([flow],'flow')).changes
 assert.deepEqual(entries.map(x=>x.kind),['add','invalid'])
})

test('fortnightly traffic compares only matched starts, with equal weight and true zeros',()=>{
 const sample=(days,time,people,patch={})=>days.map(day=>({
   kind:'shop',id:'P01',source:'实测',time,people,date:'2026-07-'+String(day).padStart(2,'0'),...patch
 }))
 const rows=[
   ...sample([6,7,8],'08:00',100),...sample([6,7],'08:15',0),
   ...sample([20,21],'08:00',0),...sample([20],'08:15',40),...sample([21],'08:15',60),
   ...sample([6,7],'12:00',1),...sample([20],'12:00',3),...sample([21],'12:15',4),
   ...sample([21],'12:00',500,{id:'P02'}),...sample([21],'12:00',500,{kind:'origin'}),
   ...sample([27],'12:00',500),...sample([11,12],'18:00',0),...sample([25,26],'18:00',2)
 ]
 const result=flowTrend({...p,flow:rows},'P01','2026-07-26')
 assert.deepEqual([result.start,result.previousEnd,result.recent,result.end],['2026-06-29','2026-07-12','2026-07-13','2026-07-26'])
 const [work,weekend]=result.groups
 assert.deepEqual(work.cells[0].common,['08:00','08:15'])
 assert.deepEqual([work.cells[0].before,work.cells[0].after,work.cells[0].delta],[50,25,-25])
 assert.equal(work.cells[1].delta,null)
 assert.equal(weekend.cells[0].delta,null)
 assert.equal(weekend.cells[2].before,0)
 assert.equal(weekend.cells[2].delta,2)
})
