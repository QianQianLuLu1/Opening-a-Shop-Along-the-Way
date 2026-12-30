import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

async function load(name){
 const file=buildSync({entryPoints:['src/'+name+'.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
 return import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
}
const P=await load('project')
const {demoStudy,exampleCriteria}=await load('selectionDemo')
const {scoreSites,verification}=await load('scoreSites')
const today=P.today()
const study=demoStudy()
const first=study[0]

test('rent guidance depends on orders, actual upfront costs and shared store count, never on an arbitrary default',async()=>{
 const {rentAdvice}=await load('businessMath')
 const ops=first.ops
 assert.equal(rentAdvice(ops,1,18).budget,26400)
 assert.equal(rentAdvice(ops,2,18).budget,52800)
 assert.equal(rentAdvice(ops,1,18,270000.01).budget,23999.99)
 assert.equal(rentAdvice({...ops,orders:0},1).budget,null)
 assert.equal(rentAdvice(ops,1,6,300000).budget,null)
})

test('a one-cent miss is over target, unknown payback stays pending and closed shops have no bargaining advice',()=>{
 const p={...first,goals:{months:18},shops:first.shops.map((s,i)=>i===0?{...s,renovation:327960.01}:i===1?{...s,transfer:undefined}:s)}
 const rows=scoreSites(p)
 const get=(rows,id)=>rows.find(x=>x.shop.id===id)
 assert.equal(get(rows,'P01').payback,18)
 assert.equal(get(rows,'P01').onTime,false)
 assert.ok(get(rows,'P01').warnings.some(x=>x.includes('回本')))
 assert.ok(!verification(get(rows,'P04')).some(x=>x.includes('下调')))
 const filtered=scoreSites({...p,goals:{months:18,strictPayback:true}})
 assert.equal(get(filtered,'P01').eligible,false)
 assert.equal(get(filtered,'P02').onTime,null)
 assert.ok(get(filtered,'P02').pending.length)
 assert.ok(get(filtered,'P03').eligible)
 assert.equal(P.decodeProject(P.encodeProject({...p,goals:{months:18,strictPayback:true}})).goals.strictPayback,true)
})

test('closed stores have no proposed rent cut in either edition of the plan',async()=>{
 const {businessPlan}=await load('businessPlan')
 for(const edition of ['owner','partner']){
  assert.doesNotMatch(businessPlan(first,'P04',edition),/需降租|争取月租至少下调/)
 }
})

test('a same-day field quote beats the old listing, while a closure beats either, and original comparison is retained',async()=>{
 const {localAreas,latestAreas}=await load('selectionAreas')
 const s={...first.shops[0],date:today,rent:31500},l={...first.listings[0],date:today}
 const p={...first,demo:false,listings:[l],shops:[s]}
 const updated=localAreas(exampleCriteria,[p],[p.area])[0]
 assert.equal(updated.summary.rent,31500)
 assert.equal(updated.summary.count,0)
 assert.equal(latestAreas(p,[p])[0].rent,31500)
 assert.equal(latestAreas(p,[p]).find(a=>a.name===study[1].area).missing,true)
 assert.equal(p.selection.areas[0].rent,24500)
 assert.equal(localAreas(exampleCriteria,[{...p,listings:[{...l,availability:'leased'}]}],[p.area])[0].summary.rent,undefined)
})

test('study retains confirmed criteria, transfer fees, changed operations and counts only offers within the area range',async()=>{
 const {localAreas,createStudy}=await load('selectionAreas')
 const c={...exampleCriteria,district:'上城区',minArea:35,maxArea:80,budgetOrigin:'guidance',investment:120000,ops:{...first.ops,orders:130},strictPayback:true}
 const origin={...first,demo:false,shops:[],listings:first.listings.map((l,i)=>({...l,area:[45,86,undefined,50][i],transfer:16000,date:today}))}
 const options=localAreas(c,[origin],[first.area])
 const p=P.decodeProject(P.encodeProject(createStudy(c,options)[0]))
 assert.equal(p.selection.areas[0].count,1)
 assert.equal(p.selection.minArea,35)
 assert.equal(p.selection.district,'上城区')
 assert.equal(p.selection.budgetOrigin,'guidance')
 assert.equal(p.selection.investment,120000)
 assert.equal(p.goals.strictPayback,true)
 assert.equal(p.ops.orders,130)
 assert.equal(p.listings[0].transfer,16000)
 assert.throws(()=>P.checkedProject({...p,selection:{...p.selection,maxArea:5}}))
})

test('an announcement becomes an editable, unverified lead with a dated annual rate and no contact details',async()=>{
 const {parseNotice}=await load('listingNotice')
 const row=parseNotice('标题：云谷沿街商铺出租\n地址：西溪路12号一楼；出租面积：55.8㎡，年租金 24万元，转让费2.6万，押一付三，租期3年。发布日期：2026年12月5日，报名截止2026-12-31，联系电话：13900001111，https://example.org/detail/33?token=private')
 assert.equal(row.fields.rent,20000)
 assert.equal(row.fields.lease,36)
 assert.equal(row.fields.area,55.8)
 assert.equal(row.fields.transfer,26000)
 assert.equal(row.fields.date,'2026-12-05')
 assert.equal(row.fields.validUntil,'2026-12-31')
 assert.equal(row.fields.address,'西溪路12号一楼')
 assert.equal(row.fields.payment,'押一付三')
 assert.equal(row.fields.availability,'unknown')
 assert.ok(row.notes.some(x=>x.includes('年租')))
 assert.doesNotMatch(JSON.stringify(row),/13900001111|token/)
 assert.equal(parseNotice('商铺出租 月租 18,500 元，50平米').fields.rent,18500)
 assert.equal(parseNotice('租金每月1.2万元，免转让费').fields.transfer,0)
 for(const bad of ['月租3元/平方米/天','租金待议','月租1万到2万','月租1万，另一间月租8000元','月租 15 元/㎡','底价12万，竞价中']){
    assert.equal(parseNotice(bad).fields.rent,undefined,bad)
 }
 assert.equal(parseNotice('已出租，租金每月1万元').fields.availability,'leased')
})

test('user-selected sources are isolated, partial failures keep good results, and tokens never reach projects',async()=>{
 const {queryFeeds}=await load('selectionFeeds')
 const profile={title:'本地授权',kind:'listings',mapping:{店面:'name'},extras:[],format:'json',path:'items',areaParams:true,url:'https://data.example.org/quotes'}
 const request={profile,token:'temp-secret'}
 const row={店面:'南门',城市:'杭州',区域:'世纪城',月租:16000,资料日期:today,来源:'物业'}
 const got=await queryFeeds({...exampleCriteria,district:'上城区'},[request,{...request,profile:{...profile,title:'离线',url:'https://off.example.org/'}}],async body=>{
   if(body.url.includes('off'))throw Error('private upstream message')
   assert.equal(body.city,'杭州')
   assert.equal(body.district,'上城区')
   assert.equal(body.token,'temp-secret')
   return {rows:[row],columns:Object.keys(row)}
 },new AbortController().signal)
 assert.equal(got.projects[0].listings[0].name,'南门')
 assert.equal(got.warnings.length,1)
 assert.doesNotMatch(JSON.stringify(got),/temp-secret|private upstream/)
 const mismatch=await queryFeeds(exampleCriteria,[request],async()=>({rows:[{...row,城市:'温州'}],columns:Object.keys(row)}),new AbortController().signal)
 assert.equal(mismatch.projects.length,0)
 const aborted=new AbortController()
 aborted.abort()
 await assert.rejects(()=>queryFeeds(exampleCriteria,[request],async()=>({}),aborted.signal),{name:'AbortError'})
})

test('a district outside the original directory gets honest survey stops, online walking anchors remain ephemeral',async()=>{
 const {localAreas,discoverAreas,createStudy}=await load('selectionAreas')
 const c={...exampleCriteria,city:'江门',district:'蓬江区'}
 assert.ok(localAreas({...c,district:''},[],[]).length)
 const areas=localAreas(c,[],[])
 assert.deepEqual(areas.map(x=>x.summary.name),['蓬江区'])
 assert.equal(areas[0].summary.count,undefined)
 const {options}=await discoverAreas(c,[],[],async q=>{
   if(!q.center)return {items:[{district:'新会区',name:'不匹配',lng:112,lat:22},{district:'蓬江区',name:'商务楼',businessArea:'江边',lng:113,lat:22}]}
   return {items:[{district:'蓬江区',name:q.types?'公交总站':'创业园区',lng:q.types?113:113.001,lat:22}]}
 })
 assert.deepEqual(options.map(o=>o.summary.name),['江边'])
 assert.equal(options[0].walk.from.name,'公交总站')
 assert.equal(options[0].summary.people,undefined)
 assert.doesNotMatch(P.encodeProject(createStudy(c,options)[0]),/公交总站|创业园区/)
})

test('shortlist explains real quotes, calculates scenarios and never invents a payback or recommends an unavailable shop',async()=>{
 const {shortlist}=await load('recommendations')
 const {localAreas,createStudy}=await load('selectionAreas')
 const q={...first,demo:false,shops:[],listings:first.listings.map(l=>({...l,date:today}))}
 const studies=c=>createStudy(c,localAreas(c,[q],[q.area]))
 const noCosts=shortlist(studies(exampleCriteria))
 assert.equal(noCosts.length,3)
 assert.equal(noCosts[0].lead.rent,21500)
 assert.equal(noCosts[0].payback,null)
 assert.equal(noCosts[0].monthly,17500)
 assert.equal(noCosts[0].breakEven,109)
 assert.ok(!noCosts.some(x=>x.lead.availability==='leased'))
 assert.deepEqual(shortlist(studies({...exampleCriteria,strictPayback:true})),[])
 const best=shortlist(studies({...exampleCriteria,strictPayback:true,investment:300000}))
 assert.equal(best.length,1)
 assert.equal(best[0].payback,17.14)
 assert.equal(shortlist(study)[0].lead.name,'江畔办公楼北门')
 assert.equal(shortlist(study)[0].monthly,21220)
})

test('manual portfolio keeps both P01 shops, totals cash and profit and computes a single weighted payback',async()=>{
 const {portfolioPool,manualPlan}=await load('portfolio')
 const limits={budget:50000,count:2,cash:300000,months:18}
 const projects=[...study,...demoStudy(),{...study[1],id:'elsewhere',city:'宁波'}, {...study[2],id:'other',demo:false}]
 const rows=portfolioPool(first,projects,limits)
 assert.equal(rows.length,12)
 const keys=study.slice(0,2).map(p=>p.id+':P01')
 const plan=manualPlan(rows,keys,limits)
 assert.equal(plan.rent,44300)
 assert.equal(plan.needed,358600)
 assert.equal(plan.monthly,36640)
 assert.equal(plan.investment,204000)
 assert.equal(plan.payback,5.57)
 assert.equal(plan.shortfall,58600)
 assert.match(plan.problems.join(),/资金/)
 assert.match(plan.overlap,/未评估/)
 assert.equal(plan.sites.length,2)
 assert.equal(first.budget,30000)
 assert.equal(first.count,1)
 assert.throws(()=>manualPlan(rows,[...keys,keys[0]],limits))
 assert.throws(()=>manualPlan(rows,['elsewhere:P01'],limits))
})

test('automatic alternatives agree with manual trials, keep valid subsets and cap the 60-candidate search',async()=>{
 const {portfolioPool,manualPlan,rankPlans}=await load('portfolio')
 const limits={budget:55000,count:2,cash:385000,months:6,strictPayback:true}
 const pool=portfolioPool(first,study,limits)
 const expected=pool.flatMap((x,i)=>[[x.key],...pool.slice(i+1).map(y=>[x.key,y.key])]).map(keys=>manualPlan(pool,keys,limits))
    .filter(x=>!x.problems.length).sort((a,b)=>b.monthly-a.monthly||a.gap-b.gap||a.needed-b.needed||a.rent-b.rent)
 const plans=rankPlans(pool,limits)
 assert.ok(plans.total>0)
 assert.equal(plans.total,expected.length)
 assert.deepEqual(plans.top,expected.slice(0,5))
 assert.ok(plans.top.every(p=>p.onTime && p.rent<=limits.budget&&p.needed<=limits.cash))
 const zero={...limits,months:1}
 assert.deepEqual(rankPlans(pool,zero).top,[])
 const mixed=study.map((m,i)=>({...m,shops:[{...m.shops[0],address:'和平路 1 号',walkPath:'东站 到 学校',...(i===2?{deposit:undefined}:{})}]}))
 const choice=portfolioPool(mixed[0],mixed,limits)
 const dup=manualPlan(choice,choice.slice(0,2).map(s=>s.key),limits)
 assert.match(dup.problems.join(),/同一铺位/)
 assert.match(dup.overlap,/共同实走路线/)
 assert.ok(rankPlans(choice,limits).top.every(x=>x.sites.length===1&&x.needed!=null))
 const closed={...first,listings:first.listings.map(l=>({...l,availability:'leased',date:today}))}
 assert.equal(rankPlans(portfolioPool(closed,[closed],limits),limits).total,0)
 const many=study.map((p,j)=>({...p,shops:Array.from({length:20},(_,i)=>({...p.shops[0],id:'X'+i,name:'新铺'+j+'-'+i}))}))
 const large={budget:200000,count:4}
 const all=rankPlans(portfolioPool(many[0],many,large),large)
 assert.equal(all.total,523685)
 assert.equal(all.top.length,5)
 assert.ok(all.top.every(x=>x.sites.length===4))
})

test('portfolio report distinguishes impossible trials and in-scope areas without exporting contacts or raw routes',async()=>{
 const {portfolioPool,manualPlan,trialReport}=await load('portfolio')
 const trial={budget:49000,count:2,cash:300000,months:18}
 const p={...first,shops:first.shops.map(s=>({...s,phone:'13900000001',contact:'中介甲',note:'隐私',walkPath:'私有线路'}))}
 const pool=portfolioPool(p,study,trial)
 const plan=manualPlan(pool,[p.id+':P01',study[1].id+':P01'],trial)
 const report=trialReport(p,trial,plan)
 for(const value of ['58,600','36,640','204,000','5.57','未评估','武林广场','钱江新城','模拟','49,000','未通过'])assert.ok(report.includes(value),value)
 assert.doesNotMatch(report,/13900000001|中介甲|隐私|私有线路/)
 const table=report.split('\n\n').find(block=>block.startsWith('|商圈|'))
 assert.equal(table?.split('\n').length,4,'表格只列两处铺位，合计与说明应在表格外')
 assert.match(report,/\|\n\n总月租 ¥44,300，建议备款 ¥358,600，开店资金缺口 ¥58,600。\n\n一次性投入/)
})

test('current comparison explains count, price, order and budget changes and retains the first snapshot',async()=>{
 const {areaDelta,comparisonReport,areaEvidence}=await load('areaReview')
 const {latestAreas}=await load('selectionAreas')
 const p={...first,budget:24000,shops:first.shops.map((s,i)=>i?s:{...s,rent:28900,date:today,phone:'00123',note:'不外发'})}
 const before=JSON.stringify(p.selection.areas)
 const current=latestAreas(p,study.slice(0,2))
 const delta=areaDelta(p.selection.areas,current,p.area)
 assert.match(delta,/3 处 → 1 处/)
 assert.match(delta,/24,500 → ¥28,900/)
 assert.match(delta,/第 1 位 → 第 2 位/)
 assert.match(areaDelta(p.selection.areas,current,study[2].area),/缺少/)
 const report=comparisonReport(p,current)
 for(const label of ['首次','最新','30,000','24,000','28,900','缺少','工作日','15 分钟','模拟'])assert.ok(report.includes(label),label)
 assert.doesNotMatch(report,/00123|不外发/)
 const stats=areaEvidence(p)
 assert.equal(stats.flow[0].bins[0].count,8)
 assert.equal(stats.flow[1].bins[2].count,4)
 assert.equal(stats.audience[0].title,'上班族')
 assert.equal(stats.audience[0].value,65)
 const blank=areaEvidence({...p,flow:[],audience:[],surveys:[]})
 assert.equal(blank.flow[0].bins[0].value,null)
 assert.equal(blank.audience.length,0)
 assert.equal(blank.rivals,null)
 assert.equal(JSON.stringify(p.selection.areas),before)
})

test('an explicit upfront estimate remains labelled after adding a lead and cannot conceal a larger known minimum',async()=>{
 const {addCandidate}=await load('sourceData')
 const {selectionReport}=await load('selectionReport')
 const {shortlist}=await load('recommendations')
 const l={...first.listings[0],transfer:12000,date:today}
 const p={...first,demo:false,selection:{...first.selection,investment:180000},shops:[],listings:[l],goals:{cash:200000,months:18,strictPayback:true}}
 const s=addCandidate(p,l)
 const r=scoreSites(s)[0]
 assert.ok(r.eligible)
 assert.equal(r.payback,12.41)
 assert.ok(r.warnings.some(x=>x.includes('预估投入')))
 assert.match(selectionReport(s).join(''),/预估投入/)
 assert.equal(shortlist([p])[0].payback,r.payback)
 const costly={...s,shops:[{...s.shops[0],deposit:30000}]}
 assert.ok(scoreSites(costly)[0].blocked.some(x=>x.includes('资金上限')))
 assert.equal(shortlist([costly]).length,0)
 const conflict={...s,shops:[{...s.shops[0],renovation:179000}]}
 assert.ok(scoreSites(conflict)[0].blocked.some(x=>x.includes('投入')))
 assert.equal(shortlist([conflict]).length,0)
 const actual={...s,shops:[first.shops[0]]}
 assert.equal(scoreSites(actual)[0].payback,4.81)
 assert.equal(actual.shops[0].transfer,20000)
})

test('soft payback goals do not silently become signing exclusions, strict goals include pressure and unavailable status',async()=>{
 const {businessPlan}=await load('businessPlan')
 const p={...first,goals:{months:3}}
 const soft=businessPlan(p,'P01','owner')
 assert.doesNotMatch(soft,/超过回本期限或无法回本/)
 assert.match(soft,/回本慢于 3 个月/)
 const shop={...first.shops[0],loss:20}
 const hard=businessPlan({...p,goals:{months:6,strictPayback:true},shops:[shop]},'P01','partner')
 assert.match(hard,/暂缓签约.*回本慢于 6 个月/)
 assert.match(hard,/80%.*100%.*120%/)
})

test('repeated addresses cannot occupy multiple visit slots or override a newer closure',async()=>{
 const {shortlist}=await load('recommendations')
 const {localAreas,createStudy}=await load('selectionAreas')
 const p={...first,demo:false,shops:[]}
 const address='江湾路 18 号 102 室'
 const a={...first.listings[0],address,date:today}
 const b={...first.listings[1],address:'江湾路18号102室',rent:22000,date:today}
 const c={...first.listings[2],address:'江湾路18号103室',date:today}
 const rows=listings=>localAreas(exampleCriteria,[{...p,listings}],[])
 assert.equal(rows([a,b,c])[0].summary.count,2)
 assert.equal(rows([a,{...b,availability:'leased'},c])[0].summary.count,1)
 const other={...b,district:study[1].area}
 assert.equal(shortlist(createStudy(exampleCriteria,rows([a,other,c]))).length,2)
 const closed=shortlist(createStudy(exampleCriteria,rows([a,{...other,availability:'leased'},c])))
 assert.deepEqual(closed.map(x=>x.lead.id),[c.id])
})
