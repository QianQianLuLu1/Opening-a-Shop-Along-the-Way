import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const file=buildSync({entryPoints:['src/feedBindings.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
const {assertFeed,bindFeed,confirmedFeed,feedKinds,feedStatus,feedTime,queriedFeed,readFeedBindings,sameTemplate}=
 await import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
const source={kind:'listings',title:'物业公告',url:'https://example.org/v1/listings',format:'json',path:'items',
 areaParams:true,mapping:{名称:'name',价格:'rent'},extras:[]}
const stamp=new Date(2026,11,30,23,35).getTime()

test('only explicitly saved HTTPS feed types are supported and credentials and contents never enter metadata',()=>{
 const map={}
 for(const kind of feedKinds){
   const profile={...source,kind,mapping:{},token:'fake-secret',rows:[{name:'private shop'}]}
   const binding=bindFeed(profile)
   assert.equal(binding.days,30)
   assert.equal(binding.profile.kind,kind)
   map[kind]={...binding,token:'fake-secret',profile}
 }
 const restored=readFeedBindings(map)
 assert.deepEqual(Object.keys(restored),['listings','flow','audience'])
 assert.doesNotMatch(JSON.stringify(restored),/fake-secret|private shop|token|rows/)
 for(const url of ['','http://example.org','https://abc@example.org','https://example.org/?token=1']){
   assert.throws(()=>bindFeed({...source,url}))
 }
 assert.throws(()=>bindFeed({...source,kind:'markets',mapping:{}}))
 for(const days of [0,366,1.2,NaN,'30'])assert.throws(()=>bindFeed(source,days))
 assert.equal(bindFeed(source,365).days,365)
})

test('due dates start from the last successful query on the local calendar, independent of confirmations',()=>{
 const bound=bindFeed(source,1)
 assert.equal(feedStatus(bound,[source]).due,true)
 const query=queriedFeed(bound,stamp)
 assert.equal(feedTime(query.queriedAt),'2026-12-30 23:35')
 assert.equal(query.confirmedAt,undefined)
 assert.equal(feedStatus(query,[source],'2026-12-30').due,false)
 assert.equal(feedStatus(query,[source],'2026-12-31').due,true)
 assert.equal(feedStatus(query,[source],'2026-12-29').due,true)
 const write=confirmedFeed(query,stamp,stamp+3600000)
 assert.equal(feedStatus(write,[source],'2026-12-31').nextDate,'2026-12-31')
 const changed=bindFeed(source,2,write)
 assert.equal(changed.confirmedAt,stamp+3600000)
 assert.equal(feedStatus(changed,[source],'2026-12-31').nextDate,'2027-01-01')
 const again=queriedFeed(changed,stamp+86400000)
 assert.equal(again.confirmedAt,write.confirmedAt)
 assert.deepEqual(readFeedBindings({listings:again}),{listings:again})
 assert.throws(()=>confirmedFeed(again,stamp,stamp+86400001))
 assert.throws(()=>queriedFeed(write,stamp-1))
 assert.throws(()=>confirmedFeed(query,stamp,stamp-1))
})

test('changed, duplicate or removed templates cannot redirect a query or carry earlier timestamps',()=>{
 const bound=queriedFeed(bindFeed(source),stamp)
 const reordered={...source,mapping:{价格:'rent',名称:'name'}}
 assert.ok(sameTemplate(source,reordered))
 assert.equal(feedStatus(bound,[reordered]).profile,reordered)
 assert.equal(feedStatus(bound,[]).profile,undefined)
 assert.equal(feedStatus(bound,[source,source]).profile,undefined)
 for(const patch of [{url:'https://else.example.org/'},{format:'csv'},{path:'other'},{areaParams:false},
   {mapping:{价格:'rent',名称:''}},{title:'新模板'},{kind:'flow',mapping:{}}]){
   const current={...source,...patch}
   const status=feedStatus(bound,[current],'2026-12-30')
   assert.equal(status.profile,undefined)
   assert.equal(status.due,true)
   assert.equal(bindFeed(current,7,bound).queriedAt,undefined)
 }
})

test('stale previews and malformed local bindings never replace existing metadata',()=>{
 const prior=bindFeed(source)
 assert.deepEqual(readFeedBindings(undefined),{})
 assert.doesNotThrow(()=>assertFeed(readFeedBindings({listings:prior}).listings,prior))
 assert.throws(()=>assertFeed(queriedFeed(prior,stamp),prior))
 assert.throws(()=>assertFeed(undefined,prior))
 assert.throws(()=>assertFeed(prior,undefined))
 for(const value of [null,[],{markets:prior},{flow:prior},{listings:{...prior,days:0}},
   {listings:{...prior,queriedAt:Infinity}},{listings:{...prior,confirmedAt:stamp}}]){
   assert.throws(()=>readFeedBindings(value))
 }
})
