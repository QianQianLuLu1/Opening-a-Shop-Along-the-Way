// Independent acceptance fixtures for the project library, phone exchange and finance.
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {test} from 'node:test'
import {existsSync} from 'node:fs'
const load=async name=>{
  if(!existsSync('src/'+name+'.ts'))return {}
  const b=buildSync({entryPoints:['src/'+name+'.ts'],bundle:true,write:false,platform:'node',format:'esm'})
  return import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].contents).toString('base64'))
}
const P=await load('project'), M=await load('fieldPack'), F=await load('forecast'), R=await load('projectReport')
const site={id:'C',name:'西门铺位',rent:29000,source:'房东面谈',date:'2026-11-11',availability:'available',
  price:22,variable:8,orders:150,days:30,fixed:24000,renovation:60000,equipment:30000,franchise:10000,
  transfer:20000,deposit:30000,payment:'押一付三',contact:'接洽人',phone:'仅线下联系'}
const base={...P.newProject('实勘','杭州','江滨','coffee'),shops:[site]}
const flow={kind:'shop',id:'C',date:'2026-10-08',time:'08:00',people:0,source:'现场实测'}
const visit={key:'d'.repeat(32),id:'C',date:'2026-11-11',time:'08:00',source:'实勘',note:'门口有台阶',
  position:{lng:120.12,lat:30.1,accuracy:17},photos:[]}
const rival={key:'f'.repeat(32),id:'C',date:'2026-11-11',source:'现场观察',name:'街角咖啡',price:16,queue:0,sales:30,period:'午间',rating:4.5}
const project={...base,visits:[visit],surveys:[rival],flow:[flow]}
test('v1 can be reopened; v2 retains field data, discards unapproved fields and never invents sales',()=>{
  const data=JSON.parse(P.encodeProject({...project,apiKey:'secret',visits:[{...visit,mapToken:'secret'}]}))
  assert.equal(data.schema,'shunlu.project.v2')
  assert.equal(data.project.shops[0].payment,'押一付三')
  assert.deepEqual(data.project.visits,[visit])
  assert.equal(data.project.surveys[0].queue,0)
  assert.equal(JSON.stringify(data).includes('secret'),false)
  assert.equal(P.decodeProject(JSON.stringify({schema:'shunlu.project.v1',project:base})).shops[0].rent,29000)
  assert.throws(()=>P.checkedProject({...project,surveys:[{...rival,id:'X'}]}))
  assert.throws(()=>P.checkedProject({...project,surveys:[{...rival,rating:7}]}))
  assert.throws(()=>P.checkedProject({...project,visits:[{...visit,position:{lng:-550,lat:4,accuracy:3}}]}))
  assert.throws(()=>P.checkedProject({...project,visits:[{...visit,photos:['bad/url']}]}))
})
test('a new quote retains both amounts and later edits do not duplicate the same quote',()=>{
  assert.ok(P.editSite)
  const p=P.editSite(base,{...site,rent:26000,date:'2026-11-13'})
  const q=P.editSite(p,{...p.shops[0],note:'补录'})
  assert.deepEqual(q.quotes.map(x=>x.rent),[29000,26000])
  assert.equal(q.applied,undefined)
  assert.equal(q.shops[0].contact,site.contact)
  assert.ok(!('phone' in P.shopBudget(site)))
})
test('field merge is idempotent, confirms overlapping samples and cannot mix demo and field data',()=>{
  assert.ok(M.mergeField)
  const next={...project,shops:[{...site,rent:27000}],visits:[visit,{...visit,key:'1'.repeat(32)}],
    flow:[{...flow,time:'08:10',people:92},{...flow,time:'11:00',people:100}]}
  const incoming=M.mergeField(project,next)
  assert.equal(incoming.conflicts.length,2)
  assert.equal(incoming.project.shops[0].rent,29000)
  assert.deepEqual(incoming.project.flow.map(x=>x.people),[0,100])
  const accepted=M.mergeField(project,next,new Set(incoming.conflicts.map(x=>x.key))).project
  assert.equal(accepted.shops[0].rent,27000)
  assert.equal(accepted.shops[0].phone,site.phone)
  assert.deepEqual(accepted.flow.map(x=>x.people).sort((a,b)=>a-b),[92,100])
  assert.equal(accepted.visits.length,2)
  assert.equal(M.mergeField(accepted,next).added,0)
  assert.equal(M.mergeField(accepted,next).conflicts.length,0)
  assert.equal(project.flow[0].people,0)
  assert.throws(()=>M.mergeField(base,{...next,demo:true}))
  assert.throws(()=>M.mergeField(base,{...next,city:'宁波'}))
})
test('file round-trip retains authorized attachments, strips private contacts by default and rejects truncation',async()=>{
  assert.ok(M.packProject)
  const key='a'.repeat(32)
  const jpeg=new Blob([Uint8Array.from([255,216,255,224,1,2,3,255,217])],{type:'image/jpeg'})
  const p={...project,visits:[{...visit,photos:[key]}]}
  const file=await M.packProject(p,{photos:true},async()=>jpeg)
  const result=await M.unpackProject(file)
  assert.equal(result.project.shops[0].phone,undefined)
  assert.equal(result.project.shops[0].contact,undefined)
  assert.deepEqual(result.project.visits[0].photos,[key])
  assert.equal(result.photos.get(key).size,9)
  await assert.rejects(M.unpackProject(file.slice(0,file.size-1)))
  await assert.rejects(M.packProject(p,{photos:true},async()=>undefined))
  const plain=await M.unpackProject(await M.packProject(p,{contacts:true}))
  assert.equal(plain.project.shops[0].phone,site.phone)
  assert.deepEqual(plain.project.visits[0].photos,[])
  assert.equal(plain.photos.size,0)
})
test('competition observations round trip through CSV including zero and unknown',()=>{
  assert.ok(P.csvColumns.surveys)
  const file=P.csvFile({...project,surveys:[{...rival,sales:undefined}]},'surveys')
  const [x]=P.parseImport(base,'surveys',file).surveys
  assert.equal(x.queue,0)
  assert.equal(x.sales,undefined)
  assert.equal(x.price,16)
  assert.throws(()=>P.parseImport(base,'surveys','编号,竞品名称,日期,来源,销量\nC,咖啡店,2026-11-01,现场,35'))
})

const extended={...site,stock:10000,prepaid:29000,reserve:20000,promotion:0,loss:10}
const funded={...base,shops:[extended]}
test('full capital applies only when chosen and fails closed on unknown amounts',()=>{
 const [row]=P.metrics(funded)
 assert.equal(row.finance.fullCash,209000)
 assert.equal(row.finance.capital,150000)
 assert.deepEqual(P.excludedReasons(row,{maxCapital:150000}),[])
 assert.deepEqual(P.excludedReasons(row,{maxCapital:209000,fullCapital:true}),[])
 assert.ok(P.excludedReasons(row,{maxCapital:208999.99,fullCapital:true}).length)
 assert.ok(P.excludedReasons(P.metrics(base)[0],{maxCapital:209000,fullCapital:true}).length)
 assert.equal(P.metrics({...base,shops:[{...extended,promotion:10000}]})[0].finance.investment,130000)
 assert.ok(!('loss' in P.shopBudget(extended)))
})
test('cash uses inventory and rent prepayments once, reserve covers temporary losses',()=>{
 assert.ok(F.projectYear)
 const plan=F.projectYear(extended,base.ops)
 assert.equal(plan.months.length,12)
 assert.equal(plan.months[0].profit,3700)
 assert.equal(plan.months[0].net,42700)
 assert.equal(plan.months[1].net,3700)
 assert.equal(plan.months[0].orders,4050)
 assert.equal(plan.gap,0)
 const lower=F.projectYear({...extended,curve:[0,0,...Array(10).fill(100)]},base.ops)
 assert.equal(lower.months[0].net,-24000)
 assert.equal(lower.months[1].net,-53000)
 assert.equal(lower.gap,57000)
 assert.equal(lower.needed,266000)
 assert.equal(F.projectYear(site,base.ops).gap,null)
 assert.equal(F.projectYear({...extended,loss:100},base.ops).months[0].profit,-53000)
 assert.equal(P.metrics(funded)[0].finance.base,10000)
 assert.equal(P.metrics(funded)[0].finance.payback[1],12)
 assert.throws(()=>P.readShop({...extended,loss:101}))
 assert.throws(()=>P.readShop({...extended,curve:[12,20]}))
 assert.match(P.financialAnswer(base,'C 分流 10% 后还能赚钱吗'),/3,700/)
 assert.match(P.financialAnswer(funded,'开店需要准备多少钱'),/209,000/)
})
test('actual results compare to a frozen launch estimate, flag gaps, and round trip through CSV and backup',()=>{
 assert.ok(F.freezeLaunch)
 const first=F.freezeLaunch(funded,'C','2026-10')
 const recorded=P.insertRow(first,'actuals',{id:'C',month:'2026-10',orders:3000,revenue:66000,cost:68000,days:30})
 const changed=P.editSite(recorded,{...extended,orders:80})
 const rest=P.decodeProject(P.encodeProject(changed))
 const results=F.reviewFor(rest,'C')
 assert.equal(results.rows[0].forecast.profit,3700)
 assert.equal(results.rows[0].actual.profit,-2000)
 assert.equal(results.rows[0].diff,-5700)
 assert.equal(results.total,-2000)
 assert.throws(()=>F.freezeLaunch(rest,'C','2026-12'))
 assert.throws(()=>P.insertRow(rest,'actuals',{...rest.actuals[0]}))
 assert.throws(()=>P.insertRow(rest,'actuals',{...rest.actuals[0],month:'2026-13'}))
 const reloaded=P.parseImport(first,'actuals',P.csvFile(rest,'actuals'))
 assert.deepEqual(reloaded.actuals,rest.actuals)
 const applied=F.adoptMonth(rest,rest.actuals[0])
 assert.equal(applied.shops[0].orders,100)
 assert.equal(applied.shops[0].price,22)
 assert.equal(F.reviewFor(applied,'C').rows[0].forecast.profit,3700)
 assert.match(P.financialAnswer(rest,'C 实际经营和预测差多少'),/5,700/)
 const report=R.projectReport(rest)
 for(const match of [/5,700/,/经营复盘/,/分流/,/209,000/])assert.match(report,match)
 assert.doesNotMatch(report,/接洽人|仅线下联系/)
})

test('stress uses rent start month, labor, unit increases and sales tax exactly once, including frozen months',()=>{
 const stress={rentRise:10,from:2,labor:1000,unitRise:25,tax:5}
 const s={...extended,loss:0,stress}
 const year=F.projectYear(s,base.ops)
 // 99,000 revenue - 45,000 inputs - 25,000 overhead - 29,000 rent - 4,950 tax
 assert.equal(year.months[0].profit,-4950)
 assert.equal(year.months[1].profit,-7850)
 assert.equal(year.stable.profit,-7850)
 assert.equal(year.gap,32300)
 const saved=F.freezeLaunch({...base,shops:[s]},'C','2026-10')
 const data=P.decodeProject(P.encodeProject(saved))
 assert.deepEqual(data.shops[0].stress,stress)
 assert.throws(()=>P.readShop({...s,stress:{...stress,from:0}}))
 const withActual=P.insertRow({...data,shops:[site]},'actuals',{id:'C',month:'2026-11',orders:0,days:0,cost:0,revenue:0})
 assert.equal(F.reviewFor(withActual,'C').rows[0].forecast.profit,-7850)
})

test('independent ranking enforces confirmation, store count and combined cash constraints without claiming route counts',()=>{
 const shops=[extended,{...extended,id:'H',name:'二店',rent:23000,loss:0},{...extended,id:'K',name:'不可租',rent:0,availability:'unavailable'}]
 const p={...base,shops}
 assert.equal(P.independentRanking(p,{}).plans.length,0)
 const top=P.independentRanking(p,{profit:true}).plans[0]
 assert.deepEqual(top.ids,['C','H'])
 assert.equal(top.earnings.monthly,19700)
 assert.equal(top.earnings.needed,418000)
 assert.deepEqual(P.independentRanking(p,{profit:true,maxNeeded:417999.99}).plans[0].ids,['H'])
 assert.equal(P.independentRanking({...p,count:0},{profit:true}).plans.length,0)
 const applied={rules:{profit:true,maxNeeded:300000},ids:['C','H'],at:'2026-12-27'}
 const saved=P.decodeProject(P.encodeProject({...p,applied}))
 assert.equal(saved.applied.rules.maxNeeded,300000)
 assert.equal(saved.applied.rules.profit,true)
})

test('comparable door traffic uses equally weighted shared time slots and keeps zeros and missing separate',()=>{
 const rows=[['C','2026-12-14','08:00',0],['C','2026-12-15','08:00',20],['C','2026-12-14','18:00',90],
  ['H','2026-12-15','08:00',28],['H','2026-12-16','18:00',12],['H','2026-12-19','08:00',800]]
 const f=rows.map(([id,date,time,people])=>({...flow,id,date,time,people}))
 const result=P.compareFlow(f,['C','H'])
 assert.equal(result.common.length,2)
 assert.equal(result.rows[0].value,50)
 assert.equal(result.rows[0].dates.length,2)
 assert.equal(result.rows[1].value,20)
 const compared={...base,shops:[site,{...site,name:'东门',id:'H'}],flow:f}
 assert.match(P.financialAnswer(compared,'比较客流'),/共同时段[\s\S]*H · 20 人次/)
 assert.match(R.projectReport(compared),/共同时段[\s\S]*周末 08:00/)
 assert.match(P.financialAnswer(compared,'周末客流'),/没有共同/)
 const weekend=P.compareFlow(f,['C','H'],'weekend')
 assert.equal(weekend.rows[1].value,null)
 assert.deepEqual(weekend.rows[0].missing,['周末 08:00'])
 assert.equal(P.compareFlow(f,['C','H'],'weekday','08:00').rows[0].value,10)
})

test('market figures preserve scope, source, period and unknown values on input and round trip',()=>{
 const p=P.parseImport(base,'markets','范围,日期,来源,常住人口,办公人口,均次消费,客流人次,统计时段\n一公里,2026-11-10,授权资料,0,,45,210,午间')
 assert.equal(p.markets[0].residents,0)
 assert.equal(p.markets[0].workers,undefined)
 assert.equal(p.markets[0].people,210)
 assert.throws(()=>P.parseImport(base,'markets','范围,日期,来源,客流人次\n一公里,2026-11-10,授权资料,210'))
 assert.deepEqual(P.decodeProject(P.encodeProject(p)).markets,p.markets)
 assert.match(R.projectReport(p),/一公里/)
 assert.equal(P.parseImport(base,'markets',P.csvFile(p,'markets')).markets[0].source,'授权资料')
 assert.throws(()=>P.parseImport(p,'markets',P.csvFile(p,'markets')))
})

test('listing previews preserve financial data, keep old quotes, and exclude unavailable or expired offers',()=>{
 const txt='编号,铺位名称,月租,来源,核实日期,出租状态,报价有效期,原始链接\nC,西门铺位,25000,物业,2026-11-15,已出租,2026-11-30,https://example.org/C'
 const preview=P.listingPreview(base,txt)
 assert.equal(base.shops[0].rent,29000)
 assert.equal(preview.updates.length,1)
 assert.equal(P.applyListings(base,preview,[]).shops[0].rent,29000)
 const changed=P.applyListings(base,preview,['C'])
 assert.equal(changed.shops[0].renovation,60000)
 assert.equal(changed.shops[0].rent,25000)
 assert.deepEqual(changed.quotes.map(x=>x.rent),[29000,25000])
 assert.equal(P.independentRanking(changed,{profit:true}).plans.length,0)
 const saved=P.decodeProject(P.encodeProject(changed))
 assert.equal(saved.shops[0].sourceUrl,'https://example.org/C')
 assert.equal(saved.quotes[1].validUntil,'2026-11-30')
 assert.equal(saved.quotes[1].availability,'leased')
 assert.match(R.projectReport(saved),/报价历史[\s\S]*https:\/\/example.org\/C/)
 const late=P.editSite(saved,{...saved.shops[0],date:'2026-12-05',availability:'expired'})
 assert.deepEqual(late.quotes.map(q=>q.availability),['available','leased','expired'])
 assert.ok(P.excludedReasons(P.metrics(late)[0],{}).length)
 const data={network:{exits:[],candidates:[{id:'A'}]},settings:{exclude:[],weights:{}}}
 assert.deepEqual(P.routePreview(late,data,{C:'A'},{}).settings.exclude,['A'])
 assert.ok(P.excludedReasons(P.metrics(base)[0],{profit:true,maxNeeded:500000}).some(x=>x.includes('备款')))
 assert.match(P.quoteWarning({...site,validUntil:'2026-11-15'},30,'2026-11-16'),/到期/)
 assert.match(P.quoteWarning(site,10,'2026-11-22'),/复核/)
 assert.equal(P.quoteWarning(site,30,'2026-11-22'),'')
 assert.throws(()=>P.listingPreview(base,txt.replace('https://example.org/C','javascript:alert(1)')))
 assert.throws(()=>P.listingPreview(base,txt.replace('西门铺位','不同地点')))
})

test('market overlap is reviewed during field exchange, financial assumptions remain on desktop',()=>{
 const changed=P.insertRow(base,'markets',{scope:'地铁口',source:'实勘',workers:5,date:'2026-10-09'})
 const draft=P.insertRow(base,'markets',{scope:'地铁口',source:'实勘',workers:15,date:'2026-10-09'})
 const merge=M.mergeField(changed,draft)
 assert.equal(merge.conflicts.length,1)
 assert.equal(merge.project.markets[0].workers,5)
 assert.equal(M.mergeField(changed,draft,new Set([merge.conflicts[0].key])).project.markets[0].workers,15)
})

test('reviewed storefront notes travel as text without the image and cannot affect scores',async()=>{
 const row={photo:1,ai:true,sign:'从西面看不见招牌',access:'两级台阶'}
 const v={...visit,photos:['a'.repeat(32)],assessments:[row]}
 const p={...project,visits:[v]}
 const plain=await M.unpackProject(await M.packProject(p,{}))
 assert.deepEqual(plain.project.visits[0].assessments,[row])
 assert.deepEqual(plain.project.visits[0].photos,[])
 assert.match(R.projectReport(plain.project),/从西面看不见招牌/)
 assert.deepEqual(P.metrics(p),P.metrics(project))
 for(const assessments of [[row,row],[{photo:1,ai:true}],[{...row,photo:9}],[{...row,sign:'a'.repeat(121)}]]){
   assert.throws(()=>P.checkedProject({...project,visits:[{...v,assessments}]}))
 }
})

test('custom business templates carry only assumptions, goals and sampling rules, and separate map bindings',async()=>{
 const customProfile={name:'宠物护理',origin:'bus',rival:'宠物店',destinations:['住宅小区','商业街'],amenities:['诊所'],
   priorities:{coverage:55,amenities:30,competition:15}}
 const p={...project,goals:{cash:440000,months:12},count:3,limit:90,budget:55000,reviewDays:15,customProfile,ops:{...project.ops,price:65,orders:50}}
 const restored=P.decodeProject(P.encodeProject(p))
 assert.deepEqual(restored.customProfile,customProfile)
 const template=P.industryTemplate(restored)
 assert.ok(!('shops' in template)&&!('visits' in template)&&!('name' in template)&&!('city' in template))
 const draft=P.newProject('新选区','杭州','新街','coffee',template)
 assert.deepEqual(draft.ops,p.ops)
 assert.deepEqual(draft.goals,p.goals)
 assert.deepEqual(draft.customProfile,customProfile)
 assert.equal(draft.count,3)
 assert.equal(draft.shops.length,0)
 assert.equal(draft.reviewDays,15)
 draft.customProfile.rival='宠物美容'
 assert.equal(template.customProfile.rival,'宠物店')
 assert.match(R.projectReport(p),/宠物护理/)
 assert.match(R.projectReport(p),/宠物店/)
 assert.throws(()=>M.mergeField(p,project))
 for(const invalid of [{name:' '},{rival:'宠物|猫'},{origin:'other'},{destinations:[]},{amenities:['诊所','诊所']},
   {destinations:['不存在']},{priorities:{coverage:0,competition:0,amenities:0}}]){
   assert.throws(()=>P.checkedProject({...p,customProfile:{...customProfile,...invalid}}))
 }
 const x={...p,shops:[{...site,lat:30,lng:120}]}
 const data={network:{...x,source:'live',candidates:[{...x.shops[0],id:'A'}]}}
 assert.deepEqual(P.linkShops(x,data),{C:'A'})
 data.network.customProfile=draft.customProfile
 assert.deepEqual(P.linkShops(x,data),{})
})
