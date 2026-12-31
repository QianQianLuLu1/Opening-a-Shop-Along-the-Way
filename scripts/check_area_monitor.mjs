import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const file=buildSync({entryPoints:['src/areaMonitor.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
const {monitorSnapshot,reviewStatus,recordReview,readReviews}=await import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
const asOf='2026-12-30'
const lead={id:'P01',city:'杭州市',district:'湖滨商圈',name:'东门',address:'A 101',rent:12000,
 availability:'available',source:'物业',area:40,date:'2026-12-29'}
const p={demo:false,city:'杭州',area:'湖滨',shops:[],listings:[lead],surveys:[],budget:13000}
const snapshot=(patch={})=>monitorSnapshot({...p,...patch},asOf)

test('the review is local to this area and uses field evidence, status and the total rent budget',()=>{
 const shops=[{...lead,rent:14000,source:'实勘',phone:'secret',note:'private note'}]
 const listings=[lead,{...lead,city:'宁波',address:'B'},{...lead,district:'武林广场',address:'C'},
   {...lead,date:'2026-12-31',availability:'leased'},{...lead,address:'D',rent:14000.01}]
 const now=snapshot({shops,listings,customProfile:{name:'自定义'}})
 assert.equal(now.available,2)
 assert.equal(now.affordable,0)
 assert.equal(now.median,14000.01)
 assert.equal(now.quoteDate,lead.date)
 assert.doesNotMatch(JSON.stringify(now),/secret|private note|A 101|物业|东门|实勘/)
 const closed=snapshot({shops,listings:[{...lead,availability:'leased',rent:undefined}]})
 assert.equal(closed.available,0)
 assert.equal(closed.affordable,null)
 assert.equal(closed.median,null)
 assert.equal(shops[0].rent,14000)
})

test('30-day inclusion, expired offers, missing areas and no evidence are distinct',()=>{
 const selection={group:'group',minArea:35,maxArea:50}
 const listings=[{...lead,date:'2026-11-30',rent:13000},{...lead,address:'B',date:'2026-11-29'},
   {...lead,address:'C',validUntil:'2026-12-29'},{...lead,address:'D',area:undefined},
   {...lead,address:'E',area:51},{...lead,address:'F',rent:20000,validUntil:asOf}]
 const s=snapshot({selection,listings,reviewDays:60})
 assert.equal(s.available,2)
 assert.equal(s.affordable,1)
 assert.equal(s.median,16500)
 assert.equal(s.expired,2)
 assert.equal(s.unverified,1)
 const short=snapshot({selection,listings,reviewDays:7})
 assert.equal(short.reviewable,1)
 assert.equal(short.median,s.median)
 const empty=snapshot({listings:[]})
 assert.equal(empty.median,null)
 assert.equal(empty.affordable,null)
 assert.equal(empty.rivals,null)
 assert.equal(snapshot({listings:[{...lead,date:'2026-12-31'}]}).quoteDate,null)
})

test('competitor samples deduplicate by name and exclude future, closed and uncertain observations',()=>{
 const row={id:'P01',date:'2026-12-24',status:'营业中',name:'清 风店'}
 const surveys=[row,{...row,id:'P02',name:'清风店'},{...row,name:'西店'},
   {...row,name:'西店',date:'2026-12-25',status:'已停业'},
   {...row,name:'北店',status:'待核实'},{...row,name:'其他店',date:'2026-12-31'}]
 const s=snapshot({surveys})
 assert.equal(s.rivals,1)
 assert.equal(s.unknownRivals,1)
 assert.equal(s.surveyDate,'2026-12-25')
 assert.equal(snapshot({surveys:[{...row,status:'已停业'}]}).rivals,0)
 assert.equal(snapshot({surveys:[row,{...row,status:'暂停营业'}]}).rivals,null)
 assert.doesNotMatch(JSON.stringify(s),/清风店|清 风店|西店/)
})

test('the review deadline, criteria changes and same-day confirmations survive reloads',()=>{
 const now=snapshot()
 const first=recordReview([],now)
 assert.equal(recordReview(first,snapshot()),first)
 assert.equal(reviewStatus(now,undefined).due,false)
 const old={...now,date:'2026-12-23',quoteDate:'2026-12-22'}
 assert.equal(reviewStatus(now,old,7).due,true)
 assert.equal(reviewStatus(now,old,8).due,false)
 assert.equal(reviewStatus(now,old,8).nextDate,'2026-12-31')
 const reduced=snapshot({budget:10000})
 assert.equal(reviewStatus(reduced,now).criteriaChanged,true)
 assert.equal(reviewStatus(reduced,now).duplicate,false)
 const updated=recordReview(first,reduced)
 assert.deepEqual(readReviews(structuredClone(updated),false),[reduced,now])
 assert.deepEqual(recordReview(updated,now),[now,reduced])
 assert.equal(reviewStatus({...now,median:15000},now).changed,true)
 assert.throws(()=>recordReview(updated,old))
})

test('history is capped, rejects unreadable records and never mixes demonstration and real records',()=>{
 let history=[]
 for(let i=1;i<=30;i++){
   const date='2026-12-'+String(i).padStart(2,'0')
   history=recordReview(history,{...snapshot(),date,quoteDate:date})
 }
 assert.equal(history.length,24)
 assert.equal(history[0].date,asOf)
 assert.equal(history.at(-1).date,'2026-12-07')
 assert.deepEqual(readReviews(undefined,false),[])
 assert.throws(()=>readReviews(history,true))
 assert.throws(()=>recordReview(history,snapshot({demo:true})))
 assert.throws(()=>readReviews([{date:'invalid'}],false))
 assert.throws(()=>readReviews([{...snapshot(),rivals:NaN}],false))
 assert.throws(()=>readReviews([...history].reverse(),false))
})
