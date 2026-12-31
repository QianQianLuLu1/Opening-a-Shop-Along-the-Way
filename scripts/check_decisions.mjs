import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const bundle=buildSync({
 stdin:{contents:['selectionDemo','recommendations','decisionSummary','scoreSites','portfolio','selectionReport']
   .map(name=>"export * from './src/"+name+"'").join('\n'),resolveDir:process.cwd()},
 bundle:true,write:false,platform:'node',format:'esm'
}).outputFiles[0]
const {demoStudy,evaluateLeads,visitSummary,visitDecision,scoreSites,scoreDecision,selectionReport,
  portfolioPool,manualPlan,trialDecision,trialReport,downsideText,decisionText}=
 await import('data:text/javascript;base64,'+Buffer.from(bundle.contents).toString('base64'))

const study=demoStudy(),p=study[0]
const stress=labor=>({from:1,labor,unitRise:0,tax:0,rentRise:0})
const changeFirst=fields=>({...p,shops:p.shops.map((s,i)=>i?s:{...s,...fields})})
const firstRow=project=>scoreSites(project).find(r=>r.shop.id==='P01')
const firstLead=project=>evaluateLeads([project]).find(r=>r.lead.id==='P01')
const pair=(project,cash=400000)=>{
 const limits={budget:55000,count:2,cash,months:18}
 const pool=portfolioPool(project,study,limits)
 const plan=manualPlan(pool,[project.id+':P01',study[1].id+':P01'],limits)
 return {limits,plan}
}

test('visit and score explain the same loss after diversion and adopted pressure without changing the baseline scenarios',()=>{
 const project=changeFirst({loss:10,stress:stress(2000)})
 const lead=firstLead(project),score=firstRow(project)
 assert.equal(lead.scenarios[0],7276)
 assert.equal(lead.downside,-301.6)
 assert.equal(score.downside,lead.downside)
 assert.equal(score.monthly,12248)
 assert.ok(score.eligible)
 assert.equal(lead.problems.length,0)
 assert.match(lead.risk.join(),/订单下降/)
 assert.match(downsideText(score.downside),/亏损 ¥301\.6/)
 assert.ok(visitSummary(lead).includes(decisionText(visitDecision(lead),lead.downside)))
 assert.ok(selectionReport(project).join('\n').includes(decisionText(scoreDecision(score),score.downside)))
})

test('break-even, missing rent, closed quotes and incomplete comparisons have distinct decisions',()=>{
 const even=changeFirst({stress:stress(7276)})
 assert.equal(firstLead(even).downside,0)
 assert.match(downsideText(firstRow(even).downside),/保本/)
 const missing=changeFirst({rent:undefined})
 assert.equal(firstRow(missing).downside,null)
 assert.equal(pair(missing).plan.downside,null)
 assert.match(downsideText(null),/待核实/)
 assert.doesNotMatch(downsideText(null),/¥0|亏损|保本/)
 const closed=scoreSites(p).find(r=>r.shop.id==='P04')
 assert.equal(scoreDecision(closed).tone,'stop')
 assert.match(scoreDecision(closed).reason,/已出租/)
 assert.equal(scoreDecision(firstRow({...p,flow:[]})).title,'待补客流')
 assert.equal(firstRow(p).points,85)
})

test('a short lease is actionable, while an expired quote takes priority over the earnings estimate',()=>{
 const short=changeFirst({lease:2})
 assert.match(scoreDecision(firstRow(short)).action,/续租/)
 const expired=changeFirst({validUntil:'2020-01-01'})
 assert.equal(scoreDecision(firstRow(expired)).tone,'stop')
 assert.match(scoreDecision(firstRow(expired)).reason,/到期/)
})

test('portfolio preserves the shared cap, exposes a losing shop in a positive total, and exports matching amounts',()=>{
 const {plan,limits}=pair(p,300000)
 assert.equal(plan.downside,10852)
 assert.equal(plan.shortfall,58600)
 assert.equal(trialDecision(plan).tone,'stop')
 const report=trialReport(p,limits,plan)
 assert.ok(report.includes(decisionText(trialDecision(plan),plan.downside)))
 assert.ok(report.includes('¥7,276')&&report.includes('¥3,576'))
 const mixed=pair(changeFirst({loss:10,stress:stress(2000.01)})).plan
 assert.equal(mixed.downside,3274.39)
 assert.equal(mixed.problems.length,0)
 assert.equal(trialDecision(mixed).title,'留意单店风险')
})
