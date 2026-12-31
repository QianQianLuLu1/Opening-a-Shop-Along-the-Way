import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'

async function load(name){
 const file=buildSync({entryPoints:['src/'+name+'.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
 return import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
}
const {today,weekend,newProject,rowWriter}=await load('project')
const {flowChanges,flowCoverage,flowCoverageLine}=await load('flowReview')
const date=today()
const ago=n=>new Date(Date.parse(date)-n*86400000).toISOString().slice(0,10)
const project={...newProject('采样','杭州','上城','coffee'),shops:[{id:'P01',name:'南门'},{id:'M1',name:'北门'}]}
const sample={kind:'shop',id:'P01',date,time:'08:00',people:0,source:'现场实测'}
const at=(time,attrs={})=>({...sample,time,...attrs})

test('preview preserves zero, validates dates and links, and never aliases an origin to a shop',()=>{
 const changes=flowChanges(project,[
   {...sample,kind:'铺位',people:'0'},{...sample,id:'P02'},at('23:46'),
   {...sample,date:ago(-1)},{...sample,people:''},{...sample,source:''},
   {...sample,kind:'起点',id:'M1'},{...sample,id:'M1'},{...sample,kind:'起点',id:'Z8'}
 ])
 assert.deepEqual(changes.map(x=>x.line),[1,2,3,4,5,6,7,8,9])
 assert.deepEqual(changes.map(x=>x.kind),['add','invalid','invalid','invalid','invalid','invalid','add','add','invalid'])
 assert.deepEqual(changes[0].value,sample)
 assert.match(changes[6].detail,/请核实起点编号/)
 assert.equal(changes[6].value.kind,'origin')
 assert.equal(changes[7].value.kind,'shop')
 for(const x of changes)assert.equal(Object.hasOwn(x,'value'),x.kind==='add')
 const append=rowWriter(project,'flow')
 let updated=project
 for(const {value} of changes)if(value)updated=append(value)
 assert.equal(project.flow.length,0)
 assert.equal(updated.flow.length,3)
 assert.ok(flowChanges(updated,updated.flow).every(x=>x.kind==='duplicate'&&!x.value))
})

test('a saved observation is preserved on duplicate, changed source, changed count and overlap',()=>{
 const p={...project,flow:[sample]}
 const changes=flowChanges(p,[sample,{...sample,source:'物业'},{...sample,people:1},at('07:46'),at('08:15')])
 assert.deepEqual(changes.map(x=>x.kind),['duplicate','conflict','conflict','conflict','add'])
 assert.deepEqual(changes.filter(x=>x.value).map(x=>x.line),[5])
 assert.deepEqual(p.flow,[sample])
})

test('batch conflicts block every competing row regardless of order, but identical copies only add once',()=>{
 const batch=[sample,sample,{...sample,source:'管理处'},at('11:59'),at('12:04'),at('12:18')]
 for(const rows of [batch,[...batch].reverse()]){
   assert.ok(flowChanges(project,rows).every(x=>x.kind==='conflict'&&!x.value))
 }
 const clean=flowChanges(project,[sample,sample,at('08:15'),at('08:14',{date:ago(1)})])
 assert.deepEqual(clean.map(x=>x.kind),['add','duplicate','add','add'])
 assert.ok(!clean[1].value)
})

test('coverage counts calendar days, separates weekends, and keeps out-of-window and origin data out',()=>{
 const dates=Array.from({length:7},(_,i)=>ago(i))
 const work=dates.find(x=>!weekend(x)),rest=dates.find(weekend)
 const p={...project,flow:[
   at('06:00',{date:work}),at('06:15',{date:work,people:2}),at('10:00',{date:work,people:999}),
   at('08:00',{date:rest}),at('13:45',{date:rest,people:12}),at('17:00',{date:ago(29),people:7}),
   at('08:00',{date:ago(30),people:999}),at('08:00',{date:ago(-1),source:'未来'}),
   at('09:00',{id:'M1',kind:'origin'}),at('09:15',{id:'M1'})
 ]}
 const result=flowCoverage(p,'P01')
 assert.equal(result.days,3)
 assert.equal(result.count,6)
 assert.equal(result.latest.date,date)
 assert.equal(result.groups[0].cells[0].average,1)
 assert.equal(result.groups[0].cells[1].average,null)
 assert.equal(result.groups[1].cells[0].average,0)
 assert.equal(result.groups[1].cells[1].average,12)
 assert.equal(flowCoverage(p,'M1').count,1)
 assert.match(flowCoverageLine(p,'P01'),/工作日 1 \/ 未采集 .*周末 0 \/ 12/)
 assert.doesNotMatch(flowCoverageLine(p,'P01'),/未来/)
 assert.match(flowCoverageLine(project,'P01'),/均待补采/)
 const old=flowCoverageLine({...project,flow:[at('07:00',{date:ago(30),source:'历史记录'})]},'P01')
 assert.match(old,/0 天、0 次.*历史记录/)
})
