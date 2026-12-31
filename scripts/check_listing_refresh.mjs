import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

async function load(name){
 const file=buildSync({entryPoints:['src/'+name+'.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
 return import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
}
const {newProject,readLead,today}=await load('project')
const {listingChanges}=await load('listingRefresh')
const now=today()
const day=n=>new Date(Date.parse(now)+n*86400000).toISOString().slice(0,10)
const lead=(id,patch={})=>readLead({city:'杭州',district:'武林',name:'沿街商铺 '+id,address:'一号楼 '+id,
 id,rent:12000,date:day(-1),source:'物业公告',area:56,availability:'available',...patch})
const project=(...listings)=>({...newProject('复核','杭州','武林','coffee'),listings})

test('listing preview keeps good rows, reports the input line and distinguishes a new expired notice from a closure',()=>{
 const p=project(...['A','B','C','D','E','F'].map(id=>lead(id)))
 const before=structuredClone(p)
 const rows=listingChanges(p,[
   lead('A',{rent:12000.01,date:now}),lead('B',{rent:0,date:now}),lead('C',{date:now}),
   lead('D',{availability:'leased',date:now}),lead('E'),
   {...lead('X'),rent:'待议'},lead('Y',{validUntil:day(-1)}),{...lead('Z'),date:'2025-02-31'}
 ])
 assert.deepEqual(rows.map(r=>r.kind),['increase','decrease','update','closed','duplicate','invalid','add','invalid'])
 assert.deepEqual(rows.map(r=>r.line),[1,2,3,4,5,6,7,8])
 assert.equal(rows[0].value.id,'A')
 assert.equal(rows[1].value.rent,0)
 assert.match(rows[6].detail,/已过期/)
 assert.equal(rows.some(r=>r.value?.id==='F'),false)
 for(const r of rows)assert.equal(!!r.value,!['duplicate','conflict','invalid'].includes(r.kind))
 assert.deepEqual(p,before)
})

test('unlabelled updates reuse a unique local identity, preserve optional details and are idempotent',()=>{
 const p=project(lead('L1',{payment:'押一付三',lease:36,transfer:1000}))
 const row={id:' ',name:'沿街商铺 L1',source:'物业公告',date:now,rent:9000,availability:'确认在租'}
 const fresh={...row,name:'新铺',city:'杭州市',address:'新路 23 号'}
 const changes=listingChanges(p,[row,fresh,{...lead('L2')},{...lead('A'),id:23}])
 assert.deepEqual(changes.map(r=>r.kind),['decrease','add','add','add'])
 assert.deepEqual(changes.map(r=>r.value.id),['L1','L3','L2','23'])
 const saved=changes.map(r=>readLead(r.value))
 assert.deepEqual(saved[0],{...p.listings[0],date:now,rent:9000})
 assert.deepEqual(listingChanges(project(...saved),[row,fresh]).map(r=>r.kind),['duplicate','duplicate'])
 const linked=lead('A',{validUntil:day(7),sourceUrl:'https://example.org/a'})
 const sparse={...linked,availability:'',sourceUrl:'',validUntil:''}
 assert.equal(listingChanges(project(linked),[sparse])[0].kind,'duplicate')
})

test('a foreign source, a reused identifier, an ambiguous match and stale or future records cannot replace a listing',()=>{
 const old=lead('A')
 const p=project(old)
 for(const patch of [{source:'其他平台'},{address:'另一处'},{district:'湖滨'},{name:'二号楼'},
   {city:'宁波'},{date:day(-2)},{date:day(1)},{date:now,rent:''},{id:'other'}]){
   const [r]=listingChanges(p,[{...old,...patch}])
   assert.ok(['invalid','conflict'].includes(r.kind))
   assert.equal(r.value,undefined)
 }
 const ambiguous=project(old,lead('B',{name:old.name}))
 assert.equal(listingChanges(ambiguous,[{...old,id:null,address:null}])[0].kind,'conflict')
 const stale=project(lead('A',{date:day(-70)}))
 assert.equal(listingChanges(stale,[lead('A',{date:day(-60)})])[0].kind,'conflict')
})

test('distinct prices or suppliers sharing an identifier block all writes, identical rows are offered just once',()=>{
 const l=lead('A')
 for(const patch of [{rent:14000},{source:'另一中介'},{date:now},{id:'B'},{id:'',rent:10000},{id:'',address:''}]){
   const changes=listingChanges(project(),[l,{...l,...patch}])
   assert.ok(changes.every(r=>r.kind==='conflict'&&!r.value))
 }
 const changes=listingChanges(project(),[{...l,id:null},{...l,id:''}])
 assert.deepEqual(changes.map(r=>r.kind),['add','duplicate'])
})

test('same-day field prices win unless a closure is reported, and missing rents cannot refresh a candidate quote',()=>{
 const old=lead('A'),open={...old,date:now,rent:11000}
 const closed={...open,rent:null,availability:'已出租'}
 const shop={...old,date:now,source:'门前实勘',rent:10900}
 const p={...project(old),shops:[shop]}
 assert.equal(listingChanges(p,[open])[0].kind,'conflict')
 assert.equal(listingChanges(p,[{...old,rent:10000}])[0].kind,'conflict')
 for(const batch of [[open,closed],[closed,open]]){
   const changes=listingChanges(p,batch)
   assert.equal(changes.find(r=>r.kind==='conflict').value,undefined)
   const value=changes.find(r=>r.kind==='closed').value
   assert.equal(value.rent,undefined)
   assert.equal(value.date,now)
   assert.equal(value.availability,'leased')
   assert.equal(listingChanges(project(value),[open])[0].kind,'conflict')
   assert.equal(listingChanges(project(value),[closed])[0].kind,'duplicate')
 }
 assert.equal(p.shops[0].rent,10900)
 assert.equal(p.listings[0].rent,12000)
})
