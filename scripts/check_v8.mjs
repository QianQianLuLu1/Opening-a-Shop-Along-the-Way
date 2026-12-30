import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildSync} from 'esbuild'

async function load(module) {
 const file=buildSync({entryPoints:['src/'+module+'.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
 return import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
}
const examples=JSON.parse(readFileSync(new URL('./selection_examples.json',import.meta.url),'utf8'))
test('browser recognises the same site selection requests as the API', async()=>{
 const {parseBrief}=await load('selectionIntent')
 for (const [text,expected] of examples) assert.deepEqual(parseBrief(text),expected,text)
})

const P=await load('project')
const current=P.today()
const origin={id:'A',name:'街角',availability:'available',source:'业主',date:current,waiting:0,
 rent:15000,orders:160,price:22,days:30,fixed:24000,variable:8,renovation:48000,equipment:30000,
 franchise:10000,transfer:20000,deposit:30000,stock:10000,prepaid:15000,reserve:20000,promotion:0,
 walkSeconds:90,walkPath:'北站到写字楼',walkSource:'实走',walkDate:current,rivals:4}
const study={group:'c'.repeat(32),areas:[{name:'湖滨',date:current,source:'物业',count:1,rent:15000},{name:'城西',date:current,source:'现场'}]}
const base={...P.newProject('比铺','杭州','湖滨','coffee'),shops:[origin],selection:study}
test('city comparison, field walks and dated competitor status survive backups without copying raw results',()=>{
 const p={...base,selection:{...study,prompt:'私有输入'},surveys:[{key:'a'.repeat(32),id:'A',name:'面包房',status:'已停业',source:'现场',date:current}]}
 const text=P.encodeProject(p)
 assert.ok(!text.includes('私有输入'))
 const saved=P.decodeProject(text)
 assert.deepEqual(saved.selection,study)
 assert.equal(saved.shops[0].walkSeconds,90)
 assert.equal(saved.surveys[0].status,'已停业')
 assert.throws(()=>P.checkedProject({...base,selection:{...study,areas:[...study.areas,study.areas[1]]}}))
 assert.throws(()=>P.readShop({...origin,walkPath:''}))
 assert.throws(()=>P.readSurvey({...p.surveys[0],status:'不明分类'}))
})

const flow=(id,people,time='08:00')=>({id,kind:'shop',date:current,time,source:'现场',people})
const b={...origin,id:'B',name:'西门',rent:18000,deposit:36000,walkSeconds:120,rivals:5}
const board={...base,shops:[origin,b],flow:[flow('A',80),flow('B',0)]}

test('rank a verified pair on five weighted criteria, preserve observed zero and put ties on the same rank',async()=>{
 const {scoreSites}=await load('scoreSites')
 const result=scoreSites(board)
 assert.deepEqual(result.map(x=>[x.shop.id,x.points,x.max,x.rank]),[['A',100,100,1],['B',50,100,2]])
 assert.deepEqual(result[0].parts.map(x=>x.points),[30,20,20,15,15])
 assert.equal(result[1].flow,0)
 const tie=scoreSites({...board,shops:[origin,{...origin,id:'B',name:'并排'}],flow:[flow('A',20),flow('B',20)]})
 assert.deepEqual(tie.map(x=>x.rank),[1,1])
})

test('explain only ranked comparisons with the biggest positive and negative differences',async()=>{
 const {scoreSites,explainScore}=await load('scoreSites')
 const rows=scoreSites({...board,shops:[{...origin,rivals:10},b]})
 assert.equal(explainScore(rows,rows[0]),'与西门相比，盈利与回本高 15 分，周边竞争低 7.5 分。')
 assert.equal(explainScore(rows,rows[1]),'与街角相比，周边竞争高 7.5 分，盈利与回本低 15 分。')
 const ties=scoreSites({...board,shops:[origin,{...origin,id:'B',name:'并排'}],flow:[flow('A',20),flow('B',20)]})
 assert.ok(explainScore(ties,ties[0]).includes('五项得分相同'))
 const missing=scoreSites({...board,flow:[]})
 assert.equal(explainScore(missing,missing[0]),'')
 const {selectionReport}=await load('selectionReport')
 assert.ok(selectionReport(board,rows).join('\n').includes(explainScore(rows,rows[0])))
})

test('partial records never masquerade as full scores and losing eligibility removes a candidate from the cohort',async()=>{
 const {scoreSites}=await load('scoreSites')
 const score=(data)=>scoreSites({...board,...data})
 assert.deepEqual(score({flow:[flow('A',80),flow('B',33,'10:00')]}).map(x=>[x.max,x.rank]),[[80,null],[80,null]])
 const changed={...b,walkPath:'南门到医院',rivals:undefined}
 assert.equal(score({shops:[origin,changed]})[0].max,70)
 const unlisted={...b,availability:'unknown'}
 assert.ok(score({shops:[origin,unlisted]}).every(x=>!x.rank))
 for(const patch of [{validUntil:'2000-01-01'},{rent:80000},{availability:'leased'},{checks:{fire:{status:'failed'}}},{orders:0}]){
   const out=score({shops:[origin,{...b,...patch}]})
   assert.equal(out[0].rank,null)
   assert.ok(out[1].blocked.length)
   assert.equal(out[1].max,0)
 }
 const noCash={...origin,stock:undefined}
 assert.ok(score({goals:{cash:1000},shops:[noCash,b]}).every(x=>x.blocked.length))
 const zeroRent=score({shops:[{...origin,rent:0,waiting:0,walkSeconds:0,rivals:0},b]})
 assert.equal(zeroRent[0].points,100)
})
test('live walking uses only shared paths within this exact project area, never the demo or a missing leg',async()=>{
 const {scoreSites}=await load('scoreSites')
 const pair=board.shops.map(x=>({...x,walkSeconds:undefined,walkPath:undefined}))
 const map={network:{city:'杭州',area:'湖滨',source:'live',industry:'coffee'},settings:{waitSeconds:{}},
   result:{routes:[{walkVia:{C:18,D:null}},{walkVia:{C:23,D:12}}]}}
 const rankings=()=>scoreSites({...board,shops:pair},map,{A:'C',B:'D'})
 assert.equal(rankings().find(x=>x.shop.id==='A').walk.seconds,23)
 map.network.area='城西'
 assert.ok(rankings().every(x=>x.max===85&&x.rank===null))
})

test('manual exclusions apply only in the current network and omitted waits are not measured zero',async()=>{
 const {scoreSites}=await load('scoreSites')
 const map={network:{city:'杭州',area:'湖滨',source:'live',industry:'coffee'},settings:{exclude:['C']},result:{routes:[]}}
 const result=scoreSites(board,map,{A:'C',B:'D'})
 assert.ok(result.find(x=>x.shop.id==='A').blocked.some(x=>x.includes('手动排除')))
 assert.ok(result.every(x=>!x.rank))
 map.network.area='其他'
 assert.equal(scoreSites(board,map,{A:'C',B:'D'})[0].rank,1)
 const walks=scoreSites({...board,shops:[{...origin,waiting:undefined},{...b,waiting:60}]})
 assert.equal(walks[1].walk.seconds,120)
 assert.ok(walks.every(x=>x.parts[3].detail.includes('未计等待')))
 const pending=scoreSites({...board,shops:[origin,{...b,date:'2020-01-01'}]})
 assert.ok(pending.some(x=>x.pending.length))
 assert.ok(pending.every(x=>!x.rank))
})

const criteria={city:'杭州',industry:'coffee',count:1,budget:30000,cash:300000,months:18}
test('shortlist up to three same-city areas without inflating listings or merging a stale or sold quote',async()=>{
 const {localAreas,createStudy}=await load('selectionAreas')
 const lead={id:'X',city:'杭州市',name:'商业街商铺',district:'西溪',date:current,source:'物业',availability:'available',rent:20000}
 const data={...base,selection:undefined,shops:[],listings:[lead,{...lead,source:'网站',id:'Y'},{...lead,id:'Z',district:'武林',rent:16000},
   {...lead,id:'V',district:'武林',availability:'leased'},{...lead,id:'W',city:'绍兴',district:'越城'},
   {...lead,id:'U',district:'江南',validUntil:'2000-01-01'}]}
 const options=localAreas(criteria,[data],[])
 assert.equal(options.length,3)
 assert.equal(options[0].summary.name,'西溪')
 assert.equal(options[0].summary.count,1)
 assert.equal(options[0].listings.length,1)
 assert.equal(options.find(x=>x.summary.name==='武林')?.summary.count,0)
 assert.ok(!options.some(x=>x.summary.name==='越城'))
 const picked=localAreas(criteria,[data],['江南','钱塘'])
 assert.deepEqual(picked.map(x=>x.summary.name),['江南','钱塘'])
 const pair=createStudy(criteria,picked)
 assert.equal(pair[0].selection.group,pair[1].selection.group)
 assert.equal(pair[1].listings.length,0)
 assert.equal(pair[0].listings.length,1)
 assert.deepEqual(pair[0].goals,{cash:300000,months:18})
 assert.ok(pair.every(p=>!p.demo&&!p.shops.length))
 assert.equal(localAreas(criteria,[{...data,demo:true}],['西溪'])[0].listings.length,0)
})

test('online context uses the industry and city, keeps partial results on failure and never invents vacancies',async()=>{
 const {discoverAreas}=await load('selectionAreas')
 const calls=[]
 const search=async params=>{
   calls.push(params)
   assert.equal(params.city,'杭州')
   if(!params.center)return {items:[{name:'甲广场',businessArea:'甲商圈',lng:120,lat:30},{name:'甲广场二期',businessArea:'甲商圈',lng:120,lat:30},{name:'乙中心',lng:121,lat:30}]}
   if(calls.length===4)throw Error('已超出额度')
   return {items:[{},{}]}
 }
 const out=await discoverAreas(criteria,[],[],search)
 assert.equal(out.options.length,2)
 assert.ok(out.warning.includes('已超出额度'))
 assert.equal(out.options[0].summary.stops,2)
 assert.equal(out.options[0].summary.destinations,2)
 assert.equal(out.options[0].summary.rivals,undefined)
 assert.equal(out.options[0].summary.people,undefined)
 assert.ok(out.options.every(x=>!x.listings.length&&!x.summary.rent))
 assert.equal(calls.length,4)
 assert.equal(calls[3].keywords,'咖啡')
 const fallback=await discoverAreas(criteria,[],['钱塘'],async()=>{throw Error('网络中断')})
 assert.equal(fallback.options[0].summary.name,'钱塘')
})

test('Hangzhou practice is isolated and has three distinct districts with complete scores, surveys and actionable checks',async()=>{
 const {demoStudy}=await load('selectionDemo')
 const {scoreSites}=await load('scoreSites')
 const districts=demoStudy()
 assert.equal(districts.length,3)
 assert.equal(new Set(districts.map(x=>x.area)).size,3)
 for(const p of districts){
   assert.equal(p.demo,true)
   assert.equal(p.selection.group,districts[0].selection.group)
   assert.ok(p.surveys.some(x=>x.sales&&x.period))
   assert.ok(p.audience.length&&p.flow.length)
   assert.deepEqual(P.decodeProject(P.encodeProject(p)),p)
   const scores=scoreSites(p)
   assert.equal(scores[0].rank,1)
   assert.ok(scores.some(x=>x.rank>1))
   assert.ok(scores.some(x=>x.blocked.length||x.pending.length))
   assert.equal(p.selection.areas.find(x=>x.name===p.area).count,p.shops.filter(x=>x.availability==='available'&&x.rent<=p.budget).length)
 }
})

test('reports share score and evidence snapshots without transferring contacts or turning missing contributions into zero',async()=>{
 const {businessPlan}=await load('businessPlan')
 const {projectReport}=await load('projectReport')
 const p={...board,selection:{...study,budget:28000},shops:board.shops.map(x=>({...x,contact:'不应导出',phone:'18888880000'}))}
 for(const md of [businessPlan(p,'B','owner'),businessPlan(p,'A','partner'),projectReport(p),projectReport(p,true)]){
   for(const s of ['商圈对比','城西','铺位综合评分','100 / 100','50 / 100','步行便利度','实走','28,000','现场核实清单'])assert.ok(md.includes(s),s)
   assert.doesNotMatch(md,/不应导出|18888880000|NaN|undefined/)
 }
 const partial=projectReport({...p,flow:[]})
 assert.ok(partial.includes('80 / 80'))
 assert.ok(!partial.includes('第 1 名'))
})

test('same-city evidence with repeated IDs and a later unavailable quote is not double counted',async()=>{
 const {localAreas,createStudy}=await load('selectionAreas')
 const recent={id:'Z1',scope:'杭州市 · 湖滨',date:current,source:'物业',workers:700}
 const prior={...recent,date:'2023-04-04',workers:500}
 const todayLead={id:'A',city:'杭州市',name:'街角',district:'湖滨商圈',date:current,source:'物业',availability:'available',rent:18000}
 const future={...recent,date:'2099-12-28',workers:1000,id:'Future'}
 const result=localAreas(criteria,[{...base,shops:[],markets:[prior],listings:[todayLead]},
    {...base,shops:[{...origin,availability:'leased'}],markets:[recent,future]}],['湖滨'])
 assert.equal(result.length,1)
 assert.equal(result[0].summary.count,0)
 assert.equal(result[0].summary.workers,700)
 assert.equal(result[0].markets.length,3)
 assert.equal(createStudy(criteria,result)[0].markets.length,3)
})
test('closed competitors retain evidence without skewing the trading sample',async()=>{
 const {rivalAnalysis}=await load('sourceData')
 const observation={id:'A',name:'北店',price:22,rating:4,queue:10,date:current,distance:100}
 const surveys=[observation,{...observation,name:'西店',date:'2000-01-01'}, {...observation,name:'西店',price:55,queue:99,status:'已停业'},
   {...observation,name:'南店',price:8,status:'暂停营业'}, {...observation,date:'2099-04-20',price:400}]
 const result=rivalAnalysis({...board,surveys},'A')
 assert.deepEqual([result.count,result.closed,result.median,result.queue],[3,2,22,10])
 assert.deepEqual(result.bands.map(b=>b.shops.length),[1,0,0])
 assert.equal(result.future,1)
})
test('district comparisons clearly distinguish confirmed quotes from unverified place references',async()=>{
 const {areaPriority,localAreas}=await load('selectionAreas')
 const places=localAreas(criteria,[],[]).map(x=>x.summary)
 assert.equal(places.length,3)
 assert.ok(areaPriority(places).includes('先核实'))
 assert.ok(areaPriority([{...places[0],count:2},places[1]]).includes('钱江新城'))
 assert.ok(areaPriority([{...places[0],count:2},{...places[1],count:2}]).includes('相同'))
})
