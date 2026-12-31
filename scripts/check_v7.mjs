import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'
import {existsSync} from 'node:fs'
const load=async name=>{
 if(!existsSync('src/'+name+'.ts'))return {}
 const b=buildSync({entryPoints:['src/'+name+'.ts'],bundle:true,write:false,platform:'node',format:'esm'})
 return import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].contents).toString('base64'))
}
const P=await load('project'),O=await load('opening'),M=await load('fieldPack')
const shop={id:'C',name:'江畔铺',rent:29000,price:22,variable:8,orders:150,days:30,fixed:24000,renovation:60000,
 equipment:30000,franchise:10000,transfer:20000,deposit:30000,availability:'available'}
const p={...P.newProject('试算','杭州','钱江新城','coffee'),shops:[shop]}
const checks={exhaust:{status:'failed',date:'2026-12-01',note:'物业不允许增设烟道'}}
const rejected={...shop,checks}
test('daily conversion deducts delivery only once and uses the full day',()=>{
 assert.ok(O.openingNumbers)
 const input={...shop,passers:2000,delivery:27,targetNet:12000,rentMonths:12}
 const calc=O.openingNumbers(p,input)
 assert.equal(calc.breakEven,127)
 assert.equal(calc.walkIn,100)
 assert.equal(calc.conversion,5)
 assert.equal(calc.offer,27000)
 assert.equal(calc.reduce,2000)
 assert.equal(calc.paybackCap,29000)
 assert.equal(calc.maxRent,39000)
})
test('short counts, missing inputs, zero traffic and losses never imply a forecast',()=>{
 assert.ok(O.openingNumbers)
 const sample={...p,flow:[{kind:'shop',id:'C',people:70,time:'09:00',date:'2026-12-01',source:'现场'}]}
 const calc=x=>O.openingNumbers(sample,{...shop,...x})
 assert.equal(calc({delivery:0}).conversion,null)
 assert.equal(calc({passers:500}).conversion,null)
 assert.equal(calc({passers:0,delivery:0}).conversion,null)
 assert.equal(calc({passers:10,delivery:127}).conversion,0)
 assert.equal(calc({passers:10,delivery:0}).conversion,1270)
 assert.equal(calc({passers:1000,delivery:0,variable:23}).conversion,null)
 assert.equal(calc({targetNet:100000}).offer,null)
 assert.equal(calc({rentMonths:15,renovation:undefined}).offer,null)
 assert.equal(calc({rentMonths:13}).offer,29769.23)
})
test('failed licensing check blocks independent and map recommendations without changing lease status',()=>{
 const q={...p,shops:[rejected]}
 const m=P.metrics(q)[0]
 assert.match(P.excludedReasons(m,{}).join(),/排烟/)
 assert.equal(m.level,'高风险')
 assert.equal(P.independentRanking(q,{profit:true}).plans.length,0)
 const data={settings:{...p.ops,exclude:['B'],rents:{},weights:{},strategy:'coverage'},network:{candidates:[{id:'A'},{id:'B'}],exits:[]}}
 const r=P.routePreview(q,data,{C:'A'},{profit:true})
 assert.deepEqual(r.settings.exclude.sort(),['A','B'])
 assert.deepEqual(r.manual,['B'])
 assert.equal(rejected.availability,'available')
 const recovered=P.routePreview({...p,routeBase:r.routeBase},{...data,settings:r.settings},{C:'A'},{})
 assert.deepEqual(recovered.settings.exclude,['B'])
 assert.equal(P.independentRanking(p,{profit:true}).plans[0].ids[0],'C')
 assert.ok(P.metrics(p)[0].risks.some(r=>r.level==='待核实'&&r.title.includes('开店')))
})
test('V5/V6 import, field merge and contacts exclusion preserve new checks and desktop assumptions',()=>{
 const local={...p,shops:[{...shop,passers:2000,delivery:0,rentMonths:12,targetNet:12000,phone:'private'}]}
 const packed=M.sharedProject(local)
 assert.equal(packed.shops[0].passers,2000)
 assert.equal(packed.shops[0].phone,undefined)
 assert.deepEqual(P.decodeProject(P.encodeProject(packed)).shops,packed.shops)
 const old=P.decodeProject(JSON.stringify({schema:'shunlu.project.v1',project:p}))
 assert.equal(old.shops[0].passers,undefined)
 const incoming={...p,shops:[{...rejected,orders:30}]}
 const result=M.mergeField(local,incoming)
 assert.equal(result.project.shops[0].checks.exhaust.status,'failed')
 assert.equal(result.project.shops[0].orders,150)
 const next=M.mergeField(result.project,{...p,shops:[{...shop,checks:{exhaust:{date:'2026-12-02',status:'passed'}}}]})
 assert.equal(next.conflicts.length,1)
 assert.equal(next.project.shops[0].checks.exhaust.status,'failed')
 assert.throws(()=>P.readShop({...shop,checks:{power:{status:'whatever'}}}))
 assert.throws(()=>P.readShop({...shop,passers:-1}))
})

const D=await load('sourceData')
const lead={id:'R1',name:'站前商铺',address:'街口',rent:29000,area:48,city:'杭州',district:'上城',date:'2026-11-10',source:'业主公告',sourceUrl:'https://example.org/leases/3'}
test('public population is attributed, city level only and separate from observed traffic',()=>{
 assert.ok(D.publicReferences)
 const hits=D.publicReferences('杭州市')
 const row=hits.find(x=>x.sourceUrl.includes('1808926'))
 assert.match(row.scope,/杭州/)
 assert.match(row.source,/GeoNames/)
 assert.ok(row.extra[0].value>0)
 assert.ok(!row.people&&!row.residents)
 assert.equal(D.publicReferences('杭州西门站').length,0)
 assert.equal(P.checkedProject({...p,markets:[row]}).markets[0].extra[0].value,row.extra[0].value)
})
test('unverified leads remain separate until selected, expired listings cannot enter a ranking',()=>{
 const q=P.checkedProject({...p,listings:[lead]})
 assert.equal(q.shops.length,1)
 assert.equal(q.listings?.length,1)
 assert.equal(q.listings[0].availability,'unknown')
 const promoted=D.addCandidate(q,q.listings[0])
 assert.equal(promoted.shops[1].sourceUrl,lead.sourceUrl)
 assert.equal(promoted.shops[1].availability,'unknown')
 assert.equal(promoted.shops[0].orders,150)
 assert.throws(()=>D.addCandidate(promoted,q.listings[0]))
 assert.throws(()=>D.addCandidate(q,{...lead,validUntil:'2020-01-01'}))
 assert.throws(()=>D.addCandidate(q,{...lead,city:'上海'}))
 assert.equal(D.findLeads(q.listings,{district:'上城',minArea:'49'}).length,0)
 assert.equal(D.findLeads(q.listings,{city:'杭州',maxRent:'29000',status:'unknown'}).length,1)
 assert.throws(()=>P.checkedProject({...p,listings:[{...lead,sourceUrl:'javascript:0'}]}))
})
test('authorized column mapping previews numeric indicators and atomic validation',()=>{
 assert.ok(D.importRows)
 const cfg={kind:'markets',mapping:{'地段':'scope','来源':'source','日期':'date','人数':'people','时段':'period','夜间':'@夜间活跃度'},extras:[{name:'夜间活跃度',unit:'%'}]}
 const data={'地段':'西门','来源':'自有','日期':'2026-12-01','人数':'0','时段':'10-11点','夜间':'58.5'}
 const x=D.importRows(p,[data],cfg)
 assert.equal(p.markets.length,0)
 assert.equal(x.markets[0].people,0)
 assert.deepEqual(x.markets[0].extra,[{name:'夜间活跃度',unit:'%',value:58.5}])
 assert.throws(()=>D.importRows(p,[data,data],cfg))
 assert.throws(()=>D.importRows(p,[{...data,人数:125,时段:''}],cfg))
 assert.throws(()=>D.importRows(p,[data],{...cfg,mapping:{...cfg.mapping,人数:'source'}}))
 assert.deepEqual(P.parseImport(p,'markets',P.csvFile(x,'markets')).markets,x.markets)
})
test('latest records per shop distinguish prices, reviews, products and unknowns',()=>{
 const rows=[{id:'C',name:'茶屋',date:'2026-12-01',source:'访谈',price:28,brand:'茶',product:'绿茶',review:'出杯快'},
 {id:'C',name:'茶屋',date:'2026-11-30',source:'访谈',price:38},{id:'C',name:'水铺',date:'2026-11-30',source:'现场',price:12,rating:4.5}]
 const q=P.checkedProject({...p,surveys:rows})
 assert.equal(q.surveys[0].product,'绿茶')
 const result=D.rivalAnalysis(q,'C')
 assert.equal(result.count,2)
 assert.equal(result.median,20)
 // A median across products cannot be compared to average order value.
 assert.equal(result.delta,undefined)
 assert.equal(result.rating,4.5)
 assert.equal(result.queue,null)
 assert.equal(result.latest[0].review,'出杯快')
})

test('saved field mapping contains no secrets and template endpoints reject embedded credentials',()=>{
 const cfg={title:'接口',url:'https://data.example.org/leads',kind:'listings',path:'payload.rows',format:'json',areaParams:true,
   mapping:D.autoMap(['编号','城市','区县','名称','租金'],'listings'),extras:[],token:'never save'}
 const safe=D.profileCopy(cfg)
 assert.equal(safe.mapping['区县'],'district')
 assert.equal(safe.mapping['租金'],'rent')
 assert.equal(safe.token,undefined)
 assert.throws(()=>D.profileCopy({...cfg,url:'https://data.example.org/?key=abc'}))
})
test('unmapped import ignores secret columns and rejects repeated headers',async()=>{
 const T=await load('tables')
 assert.ok(T.tableRows)
 assert.throws(()=>T.tableRows([['租金','租金'],['123','321']]))
 const rows=T.tableRows([['编号','名称','租金','Token','来源','资料日期'],['P08','西门','4000','never save','实勘','2026-11-30']])
 const q=D.importRows(p,rows,{kind:'listings',mapping:D.autoMap(Object.keys(rows[0]),'listings'),extras:[]})
 assert.equal(q.listings[0].rent,4000)
 assert.equal(q.listings[0].id,'P08')
 assert.ok(!JSON.stringify(q).includes('never save'))
})

const B=await load('businessPlan')
test('owner plan and investor plan agree on local amounts and never include contacts or photos',()=>{
 assert.ok(B.businessPlan)
 const source={...p,shops:[{...shop,passers:2000,delivery:27,targetNet:12000,phone:'secret contact',contact:'secret name'}]}
 const owner=B.businessPlan(source,'C','owner')
 const investor=B.businessPlan(source,'C','partner')
 for(const t of [owner,investor]){
  assert.match(t,/127 单/)
  assert.match(t,/5%/)
  assert.match(t,/27,000/)
  assert.match(t,/10,000/)
  assert.match(t,/待核实/)
  assert.doesNotMatch(t,/secret|NaN|undefined/)
 }
 assert.match(owner,/招聘/)
 assert.match(owner,/营销/)
 assert.match(investor,/敏感性/)
 assert.match(investor,/-2,600/)
 assert.doesNotMatch(investor,/开业排期/)
 assert.notEqual(owner,investor)
})
test('brief forbids unsupported openings and AI receives categories without financial or personal text',()=>{
 assert.ok(B.planDigest)
 const project={...p,shops:[{...rejected,name:'secret',phone:'secret phone',address:'private',note:'omit me'}]}
 const plan=B.businessPlan(project,'C','partner')
 assert.match(plan,/暂缓签约/)
 assert.match(plan,/排烟/)
 const digest=B.planDigest(project,'C','owner')
 assert.equal(digest.checks,'failed')
 assert.doesNotMatch(JSON.stringify(digest),/secret|private|omit me|29000|杭州|物业/)
 const noData=B.businessPlan({...p,shops:[{id:'A',name:'Empty'}]},'A','owner')
 assert.match(noData,/缺少月租|补充月租/)
 assert.doesNotMatch(noData,/NaN|undefined|Infinity/)
})

test('checking a shop never fabricates a quote, stale approval or irrelevant failure',()=>{
 const applied={at:'2026-12-01',rules:{profit:true},ids:['C']}
 const old={...p,applied,summary:'原方案'}
 const next=P.withOpeningChecks(old,'C',checks)
 assert.equal(next.quotes.length,0)
 assert.equal(next.applied,undefined)
 assert.equal(next.summary,undefined)
 assert.equal(P.checkedProject({...next,applied}).applied?.ids.includes('C')??false,false)
 assert.equal(P.metrics({...p,industry:'pharmacy',shops:[rejected]})[0].risks.some(x=>x.title==='开店条件不符合'),false)
 assert.equal(P.independentRanking({...p,industry:'pharmacy',shops:[rejected]},{profit:true}).plans.length,1)
 assert.throws(()=>P.withOpeningChecks(p,'XYZ',checks))
})
test('live checklist changes restore only automatically blocked points',()=>{
 const failed={...p,shops:[rejected]}
 const bindings={C:'A'}
 const denied=P.mapCheckUpdate(failed,{exclude:['B']},bindings)
 assert.deepEqual(denied.exclude,['B','A'])
 assert.equal(P.mapCheckUpdate({...failed,routeBase:denied.routeBase},denied,bindings),null)
 assert.deepEqual(P.mapCheckUpdate({...p,routeBase:denied.routeBase},denied,bindings).exclude,['B'])
 assert.equal(P.mapCheckUpdate(failed,{exclude:['A','B']},bindings),null)
 assert.equal(P.mapCheckUpdate(p,{exclude:['A','B']},bindings),null)
 const data={settings:{...p.ops,exclude:['B'],rents:{},weights:{},strategy:'coverage'},network:{candidates:[{id:'A'},{id:'B'}],exits:[]}}
 const preview=P.routePreview(failed,data,bindings,{profit:true})
 const next={...p,routeBase:preview.routeBase}
 assert.deepEqual(P.mapCheckUpdate(next,preview.settings,bindings).exclude,['B'])
})
test('import profiles retain intentional omissions and reject unsupported endpoints',async()=>{
 const template={kind:'shops',title:'模板',mapping:{'月租':'','名称':'name'},extras:[],format:'json',path:'',url:''}
 assert.deepEqual(D.profileCopy(template).mapping,template.mapping)
 assert.throws(()=>D.profileCopy({...template,url:'https://data.example.org:8888/api'}))
 const T=await load('tables')
 assert.throws(()=>T.tableRows([['名称'],['x'.repeat(4001)]]))
})
test('bulk sample import validates overlapping intervals without changing the original',()=>{
 const cfg={kind:'flow',mapping:{kind:'kind',id:'id',date:'date',time:'time',people:'people',source:'source'},extras:[]}
 const rows=Array.from({length:5000},(_,i)=>({kind:'shop',id:'C',date:new Date(Date.UTC(2026,0,1+Math.floor(i/96))).toISOString().slice(0,10),
   time:String(Math.floor(i/4)%24).padStart(2,'0')+':'+String(i%4*15).padStart(2,'0'),people:10,source:'手工'}))
 assert.equal(D.importRows(p,rows,cfg).flow.length,5000)
 assert.throws(()=>D.importRows(p,[rows[0],{...rows[1],time:'00:14'}],cfg),/重叠/)
 assert.equal(p.flow.length,0)
})

test('daily inputs survive shop CSV, and partial leads do not renew prior quotes',()=>{
 const current={...shop,passers:2500,delivery:17,targetNet:8000,rentMonths:14,date:'2026-09-01',source:'原房东报价',validUntil:'2026-10-01'}
 const q={...p,shops:[current]}
 const csv=P.csvFile(q,'shops')
 const restored=P.parseImport({...p,shops:[]},'shops',csv).shops[0]
 for(const k of ['passers','delivery','targetNet','rentMonths'])assert.equal(restored[k],current[k])
 const update={...lead,id:shop.id,name:shop.name,rent:undefined,availability:'available',source:'新线索'}
 const merged=D.updateCandidate(q,update).shops[0]
 assert.equal(merged.rent,current.rent)
 assert.equal(merged.date,current.date)
 assert.equal(merged.source,current.source)
 assert.equal(merged.validUntil,current.validUntil)
 assert.equal(P.unavailable(merged,'2026-11-15'),true)
 const revised=D.updateCandidate(q,{...update,rent:26000}).shops[0]
 assert.equal(revised.rent,26000)
 assert.equal(revised.validUntil,undefined)
 assert.equal(revised.source,update.source)
 assert.equal(revised.passers,2500)
 assert.throws(()=>D.updateCandidate(q,{...update,city:'成都'}))
})
test('JSON APIs accept numeric identifiers including zero without inventing codes',()=>{
 const row={编号:0,名称:'门店',月租:2000,来源:'公告',资料日期:'2026-12-01'}
 const cfg={kind:'listings',mapping:D.autoMap(Object.keys(row),'listings'),extras:[]}
 assert.equal(D.importRows(p,[row],cfg).listings[0].id,'0')
})
