import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const code=buildSync({
 stdin:{contents:['project','forecast','businessCases'].map(name=>"export * from './src/"+name+".ts'").join('\n'),resolveDir:process.cwd()},
 bundle:true,write:false,platform:'node',format:'esm'
}).outputFiles[0]
const {newProject,encodeProject,decodeProject,today,readLaunch,freezeLaunch,launchTiming,businessCaseFor,businessCaseMarkdown}=
 await import('data:text/javascript;base64,'+Buffer.from(code.contents).toString('base64'))

const id='Private_Shop',asOf='2026-04-01'
const shop={id,name:'private-name',address:'private-address',contact:'private-contact',phone:'private-phone',
 note:'private-note',rent:29000,renovation:60000,equipment:30000,franchise:10000,transfer:20000}
const base={...newProject('private-project','private-city','private-district','coffee'),shops:[shop]}
const locked=freezeLaunch(base,id,'2025-12')
const launch={...locked.launches[0],lockedOn:'2025-11-30'}
const actual=(month,profit,orders=100)=>({id,month,days:28,orders,revenue:50000,cost:50000-profit,profit})
const project={...locked,launches:[launch],actuals:[actual('2026-02',5000),actual('2025-12',-2000,50)]}

test('launch lock uses the local date, validates real dates, preserves older records and distinguishes retrospective locks',()=>{
 assert.equal(locked.launches[0].lockedOn,today())
 assert.equal(decodeProject(encodeProject(project)).launches[0].lockedOn,launch.lockedOn)
 const old=readLaunch({...launch,lockedOn:undefined})
 assert.ok(!Object.hasOwn(old,'lockedOn'))
 assert.match(launchTiming(old),/未知/)
 assert.match(launchTiming(launch),/开业月前/)
 assert.match(launchTiming({...launch,lockedOn:'2025-12-01'}),/无法确认/)
 assert.match(launchTiming({...launch,lockedOn:'2026-01-01'}),/补锁/)
 for(const lockedOn of ['2025-02-29','2026-1-1','',null,42])assert.throws(()=>readLaunch({...launch,lockedOn}))
})

test('only closed trading months count, including losses and gaps across the year boundary',()=>{
 const p={...project,actuals:[...project.actuals,actual('2025-11',123),actual('2026-04',456),
   actual('2027-01',789),{...actual('2025-12',987),id:'B'}]}
 const before=JSON.stringify(p)
 const card=businessCaseFor(p,id,asOf)
 assert.deepEqual(card.months,[
   {month:1,orders:50,forecast:10000,profit:-2000,diff:-12000},
   {month:3,orders:100,forecast:10000,profit:5000,diff:-5000}])
 assert.equal(card.missed,2)
 assert.equal(card.losses,1)
 assert.equal(card.orders,150)
 assert.equal(card.total,3000)
 assert.equal(card.diff,-17000)
 assert.equal(card.progress,2.5)
 assert.equal(JSON.stringify(p),before)
 const loss=businessCaseFor(p,id,'2026-01-01')
 assert.equal(loss.total,-2000)
 assert.equal(loss.progress,-1.67)
 assert.equal(loss.missed,0)
})

test('a launch, a matching current shop, and a closed month are all required without mixing projects',()=>{
 assert.equal(businessCaseFor(project,id,'2025-12-31'),null)
 assert.equal(businessCaseFor({...project,actuals:[actual('2025-11',100)]},id,asOf),null)
 assert.equal(businessCaseFor({...project,launches:[]},id,asOf),null)
 assert.equal(businessCaseFor({...project,shops:[]},id,asOf),null)
 assert.equal(businessCaseFor({...project,id:'unrelated',actuals:[]},id,asOf),null)
 assert.equal(businessCaseFor(project,'B',asOf),null)
 const other=businessCaseFor({...project,id:'unrelated',launches:[{...launch,investment:0}],actuals:[actual('2026-03',0,0)]},id,asOf)
 assert.equal(other.orders,0)
 assert.equal(other.total,0)
 assert.equal(other.progress,null)
 assert.match(businessCaseMarkdown(other),/零，无法计算/)
})

test('anonymous Markdown is a whitelist, with no project text, real dates or simulated downloads',()=>{
 const p={...project,customProfile:{name:'private-custom'},visits:[{photos:['private-photo']}],summary:'private-summary'}
 const card=businessCaseFor(p,id,asOf)
 const text=businessCaseMarkdown(card)
 assert.match(text,/自定义业态/)
 assert.match(text,/用户自报，未经独立核实/)
 assert.match(text,/第 1 月.*-2,000.*-12,000/)
 assert.match(text,/缺 2 个月/)
 assert.doesNotMatch(JSON.stringify(card)+text,/private|2025-|2026-|咖啡/i)
 assert.match(businessCaseMarkdown(businessCaseFor(project,id,asOf)),/咖啡店/)
 const demo=businessCaseFor({...project,demo:true},id,asOf)
 assert.equal(demo.demo,true)
 assert.equal(businessCaseMarkdown(demo),null)
 assert.equal(businessCaseMarkdown(null),null)
})
