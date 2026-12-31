import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

async function load(name){
 const file=buildSync({entryPoints:['src/'+name+'.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
 return import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
}
const P=await load('project')
const {exitBasis,exitTrial,withExitPlan,exitLines}=await load('exitFinance')
const s={id:'P01',name:'北门',rent:100,renovation:400,equipment:600,transfer:0,franchise:0,promotion:0,
 deposit:200,stock:100,prepaid:300,reserve:50}
const p={...P.newProject('退租试算','杭州','湖滨','coffee'),shops:[s,{...s,id:'P02',name:'南门'}],
 ops:{orders:1,days:1,price:100,variable:50,fixed:170},applied:{rules:{profit:true},ids:['P01'],at:P.today()},summary:'已应用'}
const exit={month:1,depositRefund:150,prepaidRefund:100,stockResale:30,equipmentResale:300,penalty:120,clearance:30}
const zero={month:1,depositRefund:0,prepaidRefund:0,stockResale:0,equipmentResale:0,penalty:0,clearance:0}

test('exit accounts for reserves, stock and prepaid rent once, with fees paid before refunds',()=>{
 const basis=exitBasis(p,s,1)
 assert.equal(basis.stock,50)
 assert.equal(basis.prepaid,200)
 // Profit -220 plus 100 of prepaid rent and 50 of stock, starting with 50 in reserve.
 assert.deepEqual(exitTrial(p,s,exit),{plan:exit,fullCash:1650,balance:-20,recovered:580,fees:150,net:-1240,gap:170})
 const cents=exitTrial(p,s,{...exit,depositRefund:150.01,penalty:120.02})
 assert.equal(cents.gap,170.02)
 assert.equal(cents.net,-1240.01)
 assert.equal(exitTrial(p,{...s,reserve:250},exit).gap,0)
 assert.equal(exitTrial(p,{...s,reserve:250},exit).net,-1240)
})

test('cash gap includes the lowest prior month and excludes later losses',()=>{
 const shop={...s,renovation:0,equipment:0,deposit:0,stock:0,prepaid:0,reserve:0,rent:0,
   price:500,variable:0,fixed:100,curve:[0,100,...Array(10).fill(0)]}
 const second=exitTrial(p,shop,{...zero,month:2,penalty:50})
 assert.equal(second.net,250)
 assert.equal(second.gap,100)
 const last=exitTrial(p,shop,{...zero,month:12,penalty:50})
 assert.equal(last.gap,750)
 assert.equal(last.net,-750)
})

test('saved stress and diversion alter the monthly balance and unspent rent, with exact refund limits',()=>{
 const stressed={...s,loss:50,stress:{from:1,rentRise:25,unitRise:20,labor:10,tax:10}}
 const basis=exitBasis(p,stressed,1)
 assert.equal(basis.balance,-85)
 assert.equal(basis.stock,70)
 assert.equal(basis.prepaid,175)
 assert.doesNotThrow(()=>exitTrial(p,stressed,{...exit,prepaidRefund:175,depositRefund:200}))
 assert.throws(()=>exitTrial(p,stressed,{...exit,prepaidRefund:175.01}),/预付租金退回/)
 assert.throws(()=>withExitPlan(p,s.id,{...exit,depositRefund:200.01}),/押金退回/)
 assert.throws(()=>withExitPlan(p,s.id,{...exit,month:3}),/预付租金退回/)
})

test('a blank amount never becomes zero and incomplete opening costs never become a forecast',()=>{
 for(const key of Object.keys(P.exitFields)){
   assert.throws(()=>exitTrial(p,s,{...exit,[key]:''}))
   assert.throws(()=>exitTrial(p,s,{...exit,[key]:-1}))
 }
 for(const key of ['rent',...Object.keys(P.costFields),...Object.keys(P.cashFields)]){
   assert.throws(()=>exitTrial(p,{...s,[key]:undefined},zero),/请先补齐/)
 }
 for(const month of [0,1.5,13])assert.throws(()=>exitTrial(p,s,{...exit,month}),/退出月份/)
 assert.throws(()=>exitTrial(p,s,{...exit,penalty:0.001}),/另付违约金/)
 assert.throws(()=>exitTrial(p,s,{...exit,extra:1}),/退租试算格式/)
 assert.doesNotThrow(()=>exitTrial(p,s,zero))
})

test('saving and clearing affect one shop only, preserve ranking and round-trip through project backups',()=>{
 assert.deepEqual(exitLines(p,s),[])
 assert.throws(()=>withExitPlan(p,'missing',exit),/未找到铺位/)
 const next=withExitPlan(p,s.id,exit)
 assert.equal(s.exitPlan,undefined)
 assert.equal(next.shops[1],p.shops[1])
 assert.equal(next.applied,p.applied)
 assert.equal(next.quotes,p.quotes)
 assert.equal(next.summary,p.summary)
 const copy=P.decodeProject(P.encodeProject(next))
 assert.deepEqual(copy.shops[0].exitPlan,exit)
 assert.match(exitLines(copy,copy.shops[0]).join(' '),/累计净损益.*1,240.*额外备款.*170/)
 assert.deepEqual(exitLines(copy,copy.shops[1]),[])
 for(const change of [{rent:201},{deposit:149.99},{stock:undefined}]){
   const stale=exitLines(copy,{...copy.shops[0],...change}).join(' ')
   assert.match(stale,/重新核对/)
   assert.doesNotMatch(stale,/1,240|累计净损益/)
 }
 assert.deepEqual(withExitPlan(next,s.id),p)
})
