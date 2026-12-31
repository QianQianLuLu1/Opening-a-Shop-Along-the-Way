import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const file=buildSync({entryPoints:['src/industryAdvice.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
const {compareIndustries,industryFocus}=await import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
const date='2026-12-30'
const run=(input={})=>compareIndustries({city:'杭州',count:1,projects:[],...input},date)
const get=(comparison,id='coffee')=>comparison.rows.find(row=>row.industry===id)
const offer=(id,patch={})=>({id,name:'沿街铺 '+id,address:'东路 '+id+' 号',city:'杭州市',district:'武林',date,
 source:'物业核实',availability:'available',rent:12000,...patch})
const project=(patch={})=>({city:'杭州',area:'武林',industry:'coffee',updated:1,demo:false,shops:[],...patch})

test('the suggested field check needs enough local offers and no known funding gap',()=>{
 const projects=[project({shops:[offer('A')]})]
 assert.match(industryFocus(run(),1).title,/先按预设/)
 assert.match(industryFocus(run({projects}),1).title,/咖啡店/)
 assert.match(industryFocus(run({projects,count:2}),2).title,/报价不足/)
 assert.match(industryFocus(run({projects,cash:1,investment:2}),1).title,/投入/)
 assert.match(industryFocus(run({projects,budget:900000}),1).title,/没有合适/)
})

test('without an entered rent, all eight industries show limits but no profit projection',()=>{
 const free=run({months:18,cash:300000})
 assert.equal(new Set(free.rows.map(x=>x.industry)).size,8)
 assert.ok(free.rows.every(x=>x.trial===null&&x.quotes===0))
 assert.equal(get(free).ceiling,26400)
 assert.equal(free.digest.rent,'unknown')
 assert.equal(free.digest.funding,'unknown')
 assert.ok(free.digest.candidates.every(x=>x.downside==='unknown'&&x.quotes==='missing'))
 assert.equal(get(run({months:18,investment:270000.01})).ceiling,23999.99)
 assert.equal(get(run({months:6,investment:300000})).ceiling,null)
})

test('shared rent, funding gap and the zero-rent case use exact cents; results sort by downside',()=>{
 const result=run({budget:58000,count:2,investment:150000.01,cash:300000})
 assert.equal(result.rent,29000)
 assert.equal(result.upfront,300000.02)
 assert.equal(result.shortfall,.02)
 assert.equal(result.digest.funding,'short')
 const {trial}=get(result)
 assert.equal(trial.breakEven,127)
 assert.equal(trial.base,10000)
 assert.equal(trial.conservative,-2600)
 assert.ok(result.rows.every((row,i,all)=>!i||row.trial.conservative<=all[i-1].trial.conservative))
 const zero=run({budget:0,cash:300000,investment:300000})
 assert.equal(get(zero).trial.base,39000)
 assert.equal(zero.digest.rent,'entered')
 assert.equal(zero.digest.funding,'partial')
 assert.equal(run({budget:26400}).digest.candidates.find(x=>x.industry==='coffee').downside,'even')
 assert.equal(run({budget:26400.01}).digest.candidates.find(x=>x.industry==='coffee').downside,'loss')
 const split=run({budget:23999.99,count:2,projects:[project({listings:[offer('A')]})]})
 assert.equal(split.rent,12000)
 assert.equal(get(split).affordable,0)
 for(const invalid of [{count:0},{count:5},{count:1.2},{budget:-1},{months:0},{investment:NaN},{cash:Infinity}]){
   assert.throws(()=>run(invalid))
 }
})

test('local evidence deduplicates physical shops, respects closures and never changes assumed orders',()=>{
 const sites=[
   offer('1'),offer('2',{address:'东路１号'}),offer('3',{city:'宁波'}),offer('4',{date:'2026-11-29'}),
   offer('5',{availability:'unknown'}),offer('6',{validUntil:'2026-12-29'}),offer('7',{rent:undefined}),
   offer('8',{date:'2026-12-29'}),offer('9',{address:'东路8 号',availability:'leased'}),
   offer('10',{date:'2026-12-31'}),offer('11',{availability:'expired'}),offer('12',{source:''}),
   offer('13',{date:'2026-11-30',rent:0})
 ]
 const projects=[
   project({listings:sites,shops:[offer('1',{rent:30000,orders:999}),offer('9',{address:'东路8号'}),offer('20')]}),
   project({demo:true,listings:[offer('A')]}),project({city:'宁波',listings:[offer('B')]}),
   project({customProfile:{},shops:[offer('C')]})
 ]
 const before=structuredClone(projects)
 const result=run({budget:20000,projects})
 assert.deepEqual(projects,before)
 assert.equal(get(result).quotes,3)
 assert.equal(get(result).affordable,2)
 assert.equal(get(result,'tea').quotes,2)
 assert.equal(get(result,'tea').affordable,2)
 assert.deepEqual(get(result).trial,get(run({budget:20000})).trial)
 assert.ok(run({city:'',projects}).rows.every(x=>x.quotes===0))
})

test('the model preview and request contain only the ordered categorical summary',()=>{
 const projects=[project({shops:[offer('private',{phone:'123456789',note:'现场记录'})]})]
 const result=run({projects,budget:29000,investment:270000,cash:300000})
 const {digest}=result
 assert.deepEqual(Object.keys(digest).sort(),['candidates','funding','rent'])
 assert.deepEqual(digest.candidates.map(x=>x.industry),result.rows.map(x=>x.industry))
 for(const c of digest.candidates){
   assert.deepEqual(Object.keys(c).sort(),['downside','industry','quotes'])
   assert.equal(c.quotes,c.industry==='coffee'?'available':'missing')
   assert.ok(['positive','even','loss'].includes(c.downside))
 }
 assert.doesNotMatch(JSON.stringify(digest),/[0-9]|杭州|东路|物业|private|现场/)
})
