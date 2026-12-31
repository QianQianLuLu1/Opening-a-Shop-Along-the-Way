import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const bundle=buildSync({
 stdin:{contents:['selectionDemo','recommendations','portfolio','selectionReport','scoreSites','project']
   .map(name=>"export * from './src/"+name+"'").join('\n'),resolveDir:process.cwd()},
 bundle:true,write:false,platform:'node',format:'esm'
}).outputFiles[0]
const {demoStudy,evaluateLeads,selectVisits,shortlist,portfolioPool,rankPlans,manualPlan,trialReport,
 selectionReport,scoreSites,encodeProject,decodeProject}=
 await import('data:text/javascript;base64,'+Buffer.from(bundle.contents).toString('base64'))

const study=demoStudy(),first=study[0]
const lead=evaluateLeads(study)[0]
const limits={count:1,budget:50000}
const site=portfolioPool(first,study,limits).find(s=>!s.problems.length)
function review(id,monthly,investment,downside,rent=10000){
 return {...lead,lead:{...lead.lead,id,rent},monthly,investment,downside,problems:[]}
}
function candidate(key,monthly,investment,downside){
 return {...site,key,physical:key,rent:10000,downside,
   estimate:{...site.estimate,monthly,investment,needed:investment+10000,gap:0}}
}
const visits=(rows,priority)=>selectVisits(rows,priority).map(r=>r.lead.id)
const keys=plan=>plan.sites.map(s=>s.key)

test('all eligible visits are ranked before the cutoff, with zero ahead of losses and unknowns last',()=>{
 const rows=[
   review('A',5000,null,null),review('B',4500,45000,-100),review('C',4000,40000,-25),
   review('D',3000,9000,0),review('E',2000,2000,300),
   {...review('closed',6000,1,1000),problems:['已出租']}
 ]
 assert.deepEqual(visits(rows),['A','B','C'])
 assert.deepEqual(visits(rows,'payback'),['E','D','B'])
 assert.deepEqual(visits(rows,'downside'),['E','D','C'])
 assert.deepEqual(visits(rows,'profit'),['A','B','C'])
 assert.deepEqual(visits([review('A',5000,5000,50),review('B',5000,5000,50,9500)],'payback'),['B','A'])
 assert.deepEqual(visits(rows.slice(0,2),'downside'),['B','A'])
 assert.deepEqual(visits(rows.slice(0,2),'payback'),['B','A'])
})

test('identical displayed durations keep the exact cent comparison even beyond safe cross products',()=>{
 // (n - 1) / n is shorter than n / (n + 1), with only one cent squared separating the products.
 const values=[['higher',100000000.01,100000000,100],['faster',100000000,99999999.99,100]]
 assert.deepEqual(visits(values.map(args=>review(...args)),'payback'),['faster','higher'])
 const result=rankPlans(values.map(args=>candidate(...args)),{...limits,priority:'payback'})
 assert.deepEqual(result.top.map(keys),[['faster'],['higher']])
 assert.deepEqual(result.top.map(p=>p.payback),[1,1])
})

test('automatic alternatives rerank the whole pool and preserve manual choices and per-shop warnings',()=>{
 const pool=Array.from({length:6},(_,i)=>candidate('s'+i,9000-i*1000,90000-i*1000,-100-i))
 pool.push(candidate('fast',2500,1000,null),candidate('steady',2000,20000,0))
 pool.push({...candidate('rejected',12000,500,5000),problems:['已出租']})
 const options={...limits,priority:'downside'}
 const chosen=['s0']
 const manual=manualPlan(pool,chosen,limits)
 assert.deepEqual(rankPlans(pool,limits).top.map(keys),[['s0'],['s1'],['s2'],['s3'],['s4']])
 assert.deepEqual(keys(rankPlans(pool,{...limits,priority:'payback'}).top[0]),['fast'])
 const ranked=rankPlans(pool,options)
 assert.equal(ranked.total,8)
 assert.deepEqual(ranked.top.map(keys),[['steady'],['s0'],['s1'],['s2'],['s3']])
 assert.deepEqual(manualPlan(pool,chosen,options),manual)
 assert.match(trialReport(first,options,manual),/低风险优先.*订单少 20%.*实际选择/)
})

test('all strategies match manual totals with strict aggregate payback, duplicate sites and cash caps',()=>{
 const pool=[candidate('A',10000,130000,-200),candidate('B',5000,10000,1200),
   candidate('C',4000,15000,2000),candidate('D',3500,8000,0),candidate('E',6000,145000,800)]
 pool[3].physical=pool[2].physical
 const conditions={count:2,budget:20000,cash:165000,months:10,strictPayback:true}
 const pairs=pool.flatMap((x,i)=>[[x.key],...pool.slice(i+1).map(y=>[x.key,y.key])])
 const allowed=pairs.map(k=>manualPlan(pool,k,conditions)).filter(p=>!p.problems.length)
 assert.ok(allowed.some(p=>keys(p).join()==='A,B'))
 assert.ok(!allowed.some(p=>['A','C,D','A,E'].includes(keys(p).join())))
 const compare={
   profit:(a,b)=>b.monthly-a.monthly,
   payback:(a,b)=>a.investment*b.monthly-b.investment*a.monthly,
   downside:(a,b)=>b.downside-a.downside
 }
 for(const [priority,order] of Object.entries(compare)){
   const expected=allowed.slice().sort((a,b)=>order(a,b)||compare.profit(a,b)||a.gap-b.gap||a.needed-b.needed||a.rent-b.rent)
   const result=rankPlans(pool,{...conditions,priority})
   assert.equal(result.total,allowed.length)
   assert.deepEqual(result.top,expected.slice(0,5))
 }
})

test('saved priority survives the project round trip, leaves site scoring alone and is identified in reports',()=>{
 const original=scoreSites(first).map(r=>[r.shop.id,r.rank,r.points])
 const project=decodeProject(encodeProject({...first,selection:{...first.selection,priority:'payback'}}))
 assert.equal(project.selection.priority,'payback')
 assert.deepEqual(scoreSites(project).map(r=>[r.shop.id,r.rank,r.points]),original)
 assert.deepEqual(shortlist([project]),shortlist([project],[],'payback'))
 assert.match(selectionReport(project).join('\n'),/考察排序 · 回本优先.*综合评分/)
 assert.match(selectionReport({...first,selection:{...first.selection,priority:undefined}}).join('\n'),/考察排序 · 盈利优先/)
})
