import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

async function load(name){
 const file=buildSync({entryPoints:['src/'+name+'.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
 return import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
}
const {preparationNames,preparationStatus,preparationLines,updatePreparation}=await load('preparation')
const {newProject,readShop,encodeProject,decodeProject,today}=await load('project')
const {requiredChecks}=await load('opening')
const date=today()
const checks=Object.fromEntries(requiredChecks('coffee').map(k=>[k,{status:'passed',date}]))
const first={id:'A',name:'铺位甲',rent:15000,source:'物业',date,availability:'available',checks}
const original={...newProject('筹备测试','杭州','湖滨','coffee'),shops:[first,{id:'B',name:'铺位乙'}],
 applied:{rules:{availableOnly:true},ids:['A'],at:date},summary:'保留选址结论'}

test('a legacy shop starts empty, editing and undoing one task leave the other shop and selection intact',()=>{
 const legacy=decodeProject(encodeProject(original))
 assert.equal(legacy.shops[0].preparation,undefined)
 assert.equal(preparationStatus(legacy,legacy.shops[0]).done,0)
 const dated=updatePreparation(legacy,'A','license',{due:'2028-02-29'})
 const done=updatePreparation(dated,'A','license',{done:true})
 assert.equal(done.shops[0].checks,legacy.shops[0].checks)
 assert.equal(done.shops[1],legacy.shops[1])
 assert.equal(done.applied,legacy.applied)
 assert.equal(done.summary,legacy.summary)
 assert.equal(legacy.shops[0].preparation,undefined)
 assert.equal(dated.shops[0].preparation.license.done,false)
 assert.deepEqual(decodeProject(encodeProject(done)).shops[0].preparation,{license:{done:true,due:'2028-02-29'}})
 const undone=updatePreparation(done,'A','license',{done:false})
 assert.deepEqual(undone.shops[0].preparation.license,{done:false,due:'2028-02-29'})
 assert.deepEqual(updatePreparation(undone,'A','license',{due:''}).shops[0].preparation.license,{done:false})
 assert.throws(()=>updatePreparation(legacy,'C','license',{done:true}))
})

test('unfinished tasks flag local deadlines, while a failed check stays ahead of any task',()=>{
 const s={...first,date:'2028-03-01',preparation:{
   contract:{done:true,due:'2028-02-28'},trial:{done:false,due:'2028-03-01'},
   staff:{done:false,due:'2028-02-29'},equipment:{done:false,due:'2028-03-02'}
 }}
 const status=preparationStatus(original,s,'2028-03-01')
 assert.equal(status.done,1)
 assert.equal(status.overdue,1)
 assert.equal(status.dueToday,1)
 assert.match(status.action,/招聘培训/)
 const complete=Object.fromEntries(Object.keys(preparationNames).map(k=>[k,{done:true}]))
 const blocked={...s,preparation:complete,checks:{...checks,fire:{date,status:'failed'}}}
 assert.match(preparationStatus(original,blocked,date).action,/消防.*暂停不可退支出/)
 assert.match(preparationStatus(original,{...first,availability:'leased'}).action,/暂停不可退支出/)
 assert.match(preparationStatus(original,{...first,checks:{}}).action,/待核实/)
 assert.match(preparationStatus(original,{...first,preparation:complete}).action,/清单已完成/)
})

test('project import rejects malformed progress and recognizes a real leap date',()=>{
 assert.deepEqual(readShop({...first,preparation:{staff:{done:true,due:'2028-02-29'}}}).preparation.staff,
   {done:true,due:'2028-02-29'})
 for(const preparation of [[],{other:{done:true}},{staff:{done:1}},{staff:{due:date}},
   {staff:{done:false,due:'2027-02-29'}},{staff:{done:true,note:'unexpected'}}]){
   assert.throws(()=>readShop({...first,preparation}))
 }
})

test('field pack cancellation requires explicit conflict approval and keeps unrelated tasks',async()=>{
 const {mergeField}=await load('fieldPack')
 const saved=updatePreparation(original,'A','fitout',{done:true})
 const local=updatePreparation(saved,'A','staff',{due:'2028-01-01'})
 const remote=updatePreparation(saved,'A','fitout',{done:false})
 const preview=mergeField(local,remote)
 assert.equal(preview.project.shops[0].preparation.fitout.done,true)
 assert.deepEqual(preview.conflicts.map(x=>x.key),['prep/A/fitout'])
 const merged=mergeField(local,remote,new Set(['prep/A/fitout'])).project
 assert.deepEqual(merged.shops[0].preparation,{fitout:{done:false},staff:{done:false,due:'2028-01-01'}})
})

test('the owner report mirrors the checklist without sharing it with the model or partners',async()=>{
 const {businessPlan,planDigest}=await load('businessPlan')
 const project=updatePreparation(original,'A','equipment',{due:date})
 const s=project.shops[0]
 const report=businessPlan(project,s.id,'owner')
 assert.match(report,/设备采购 · 今天到期/)
 for(const line of preparationLines(project,s))assert.ok(report.includes(line))
 assert.doesNotMatch(businessPlan(project,s.id,'partner'),/开店筹备进度/)
 assert.deepEqual(planDigest(original,s.id,'owner'),planDigest(project,s.id,'owner'))
})
