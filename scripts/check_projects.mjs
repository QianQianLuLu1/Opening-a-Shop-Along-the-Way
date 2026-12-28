import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {buildSync} from 'esbuild'
const bundle=buildSync({entryPoints:['src/project.ts'],bundle:true,write:false,platform:'node',format:'esm'})
const mod=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const project=mod.newProject('江滨片区','杭州','江滨','coffee')
const a=mod.readShop({id:'P01',name:'北门店',rent:29000,availability:'available',source:'房东报价',date:'2026-11-10',renovation:60000,equipment:30000,franchise:10000,transfer:20000,deposit:30000})
const b=mod.readShop({id:'P02',name:'南门店'})
project.shops=[a,b]
const [first,next]=mod.metrics(project)
assert.equal(first.finance.payback[1],12)
assert.equal(next.finance,null)
assert.equal(next.risks.some(x=>x.level==='待核实'),true)
assert.throws(()=>mod.readShop({id:'P02',name:'坏数据',rent:-1}))
assert.throws(()=>mod.readShop({id:'P02',name:'坏数据',days:4.4}))
assert.throws(()=>mod.readShop({id:'P02',name:'坏数据',lng:11}))
assert.throws(()=>mod.readShop({id:'__proto__',name:'坏数据'}))
console.log('项目独立比铺与缺失数据通过')

assert.deepEqual(mod.missingCosts(b,{}),[])
assert.deepEqual(mod.missingCosts({...a,transfer:0,deposit:undefined},{maxPayback:12}),[])
assert.deepEqual(mod.missingCosts({...a,transfer:0,deposit:undefined},{maxCapital:0}),['可退押金'])
assert.deepEqual(mod.missingCosts(a,{fullCapital:true}),[])
assert.deepEqual(mod.missingCosts(a,{maxCapital:200000,fullCapital:true}),['首批进货','预付租金','开业推广','周转储备'])
assert.deepEqual(mod.missingCosts({...a,stock:0,promotion:0,reserve:0},{profit:true,maxNeeded:200000}),['预付租金'])
for(const availability of ['leased','unavailable','expired']){
 const trial=mod.trialRent({...a,availability},15000)
 assert.equal(trial.availability,availability)
 assert.equal(mod.unavailable(trial),true)
}
assert.equal(mod.trialRent({...a,validUntil:'2020-01-01'},10000).availability,'expired')
assert.equal(mod.trialRent(a,10000).availability,'unknown')
assert.deepEqual(mod.trialRent(a,a.rent),a)
console.log('按筛选条件补齐费用与试算租金时保留不可租状态通过')

const extra=mod.parseImport(project,'shops','编号,铺位名称,月租,出租状态\nP03,东店,12000,确认在租')
assert.equal(extra.shops.at(-1).id,'P03')
assert.equal(project.shops.length,2)
assert.throws(()=>mod.parseImport(project,'shops','编号,铺位名称\nP01,冲突'),/重复/)
assert.throws(()=>mod.parseImport(project,'shops','编号,铺位名称,月租\nP03,东店,-2'),/第 2 行/)
const flow=mod.parseImport(project,'flow','类型,编号,日期,时段,人次,来源\n铺位,P02,2026-10-11,08:00,0,现场\n起点,M1,2026-10-11,08:00,40,现场\n起点,M2,2026-10-11,08:00,20,现场\n起点,M1,2026-10-11,12:00,999,现场')
assert.equal(mod.metrics(flow)[1].average,0)
assert.deepEqual(mod.flowWeights(flow.flow,['M1','M2','M3'],{M3:2}).weights,{M1:1.333333,M2:0.666667,M3:2})
assert.throws(()=>mod.parseImport(project,'flow','类型,编号,日期,时段,人次,来源\n铺位,X,2026-10-11,08:00,0,现场'))
assert.throws(()=>mod.parseImport(project,'flow','类型,编号,日期,时段,人次,来源\n铺位,P01,2026-10-11,08:00,,现场'))
assert.throws(()=>mod.parseImport(project,'audience','编号,日期,来源,上班族,居民,学生,游客\nP01,2026-05-11,调查,30,40,40,0'))
assert.doesNotThrow(()=>mod.parseImport(project,'audience','编号,日期,来源,上班族,居民,学生,游客\nP01,2026-05-11,调查,30,40,30,0'))
console.log('导入、可比时段权重与画像校验通过')

const sample=mod.projectFor({network:{source:'demo',industry:'coffee',area:'钱江新城',city:'杭州',candidates:[{id:'C',name:'示例',rent:29000}],exits:[{id:'M1'}]},settings:{...project.ops,budget:60000,count:2,limit:180,priorities:{coverage:60,amenities:20,competition:20},strategy:'coverage',rents:{},closed:[],weights:{},exclude:[]},result:{context:{sites:{}},best:{ids:['C'],gain:8,rent:29000}}})
for(const input of [flow,sample]){
 const restored=mod.decodeProject(mod.encodeProject({...input,apiKey:'PRIVATE_TEST_KEY',network:{times:{}}}))
 assert.deepEqual(restored.shops,input.shops)
 assert.deepEqual(restored.flow,input.flow)
 assert.equal(restored.name,input.name)
 assert(!JSON.stringify(restored).includes('PRIVATE_TEST_KEY'))
 assert(!('network' in restored))
}
assert.throws(()=>mod.decodeProject('{"schema":9}'))
console.log('项目迁移与密钥隔离通过')

const testRoute={
  settings:{...sample.route,weights:{M1:3,M2:1},exclude:['D']},
  network:{exits:[{id:'M1'},{id:'M2'}],candidates:['A','B','C','D'].map(id=>({id}))}
}
const bound={P01:'A',P02:'B'}
const initial=mod.routePreview(flow,testRoute,bound,{weighted:true})
assert.deepEqual(initial.settings.exclude.sort(),['B','C','D'])
assert.deepEqual(initial.settings.weights,{M1:1.333333,M2:.666667})
const changed={...flow,routeBase:initial.routeBase,shops:[a,{...b,rent:18000},{id:'P03',name:'新铺',rent:20000}]}
const revised=mod.routePreview(changed,{...testRoute,settings:initial.settings},{...bound,P03:'C'},{weighted:false})
assert.deepEqual(revised.settings.exclude,['D'])
assert.deepEqual(revised.settings.weights,{M1:3,M2:1})
const reset=mod.routePreview({...changed,flow:[]},{...testRoute,settings:initial.settings},bound,{weighted:true})
assert.deepEqual(reset.settings.weights,{M1:3,M2:1})
console.log('地图筛选仅使用关联且有报价的铺位，保留手工排除项，权重可还原')

const zero={...a,renovation:0,equipment:0,franchise:0,transfer:0,deposit:0}
const [free,loss,incomplete]=mod.metrics({...project,shops:[zero,{...zero,rent:39000},{...zero,deposit:undefined}]})
assert.equal(free.finance.capital,0)
assert.equal(free.finance.payback[1],0)
assert.equal(free.finance.annualRoi[1],null)
assert.equal(loss.finance.payback[1],null)
assert.ok(mod.excludedReasons(loss,{maxPayback:4}).length)
assert.ok(mod.excludedReasons(incomplete,{maxCapital:10000}).length)
assert.deepEqual(mod.excludedReasons(first,{maxPayback:12,maxCapital:150000}),[])
assert.ok(mod.excludedReasons(first,{maxPayback:12,maxCapital:149999.99}).length)
console.log('零投入、无回本、缺失押金及分币边界通过')

const dir = new URL('../docs/templates/',import.meta.url)
const writeTemplates=process.argv.includes('--write-templates')
if(writeTemplates)mkdirSync(dir,{recursive:true})
const leads=new URL('招租线索导入模板.csv',dir)
if(writeTemplates)writeFileSync(leads,mod.leadTemplate())
assert.equal(readFileSync(leads,'utf8').trimEnd(),mod.leadTemplate().trimEnd())
const listing=new URL('招租导入模板.csv',dir)
if(writeTemplates)writeFileSync(listing,mod.listingTemplate())
assert.equal(readFileSync(listing,'utf8').replace(/\r?\n/g,'\n'),mod.listingTemplate().replace(/\r?\n/g,'\n'))
for(const kind of Object.keys(mod.csvColumns)){
 const name=mod.sectionTitles[kind]+'导入模板.csv'
 const file=new URL(name,dir)
 const template=mod.csvFile(project,kind,true)
 if(writeTemplates)writeFileSync(file,template)
 assert.equal(readFileSync(file,'utf8').replace(/\r?\n/g,'\n'),template.replace(/\r?\n/g,'\n'),name)
 const ref=mod.newProject('重新导入','杭州','沿江','coffee')
 if(kind!=='shops')ref.shops=sample.shops
 const imported=mod.parseImport(ref,kind,mod.csvFile(sample,kind))
 assert.deepEqual(imported[kind],sample[kind])
}
assert.match(mod.financialAnswer(project,'A 店回本？',{P01:'A'}),/P01（地图 A）.*12 个月/)
assert.doesNotMatch(mod.financialAnswer(project,'A 店回本？',{P01:'A'}),/P02/)
console.log((Object.keys(mod.csvColumns).length+2)+' 个下载模板、往返导入与经营助手映射通过')

const header='类型,编号,日期,时段,人次,来源'
const bulk=[header]
for(let i=0;i<5000;i++){
 const date=new Date(Date.UTC(2026,0,1)+Math.floor(i/60)*86400000).toISOString().slice(0,10)
 const time=new Date((i%60+24)*900000).toISOString().slice(11,16)
 bulk.push(['铺位','P01',date,time,i%111,'人工'].join(','))
}
const observed=mod.parseImport(project,'flow',bulk.join('\n'))
assert.equal(observed.flow.length,5000)
assert.equal(project.flow.length,0)
assert.equal(mod.decodeProject(mod.encodeProject(observed)).flow.length,5000)
assert.throws(()=>mod.insertRow(observed,'flow',{...observed.flow[0],id:'P02'}),/5000/)
for(const time of ['07:46','07:59','08:00','08:14']){
 assert.throws(()=>mod.parseImport(flow,'flow',header+'\n铺位,P02,2026-10-11,'+time+',8,测试'),/重叠/)
}
for(const time of ['07:45','08:15']){
 assert.equal(mod.parseImport(flow,'flow',header+'\n铺位,P02,2026-10-11,'+time+',8,测试').flow.length,5)
}
assert.equal(flow.flow.length,4)
console.log('5000 条客流导入、备份恢复和 15 分钟重叠边界通过')

const restoredDemo=mod.decodeProject(mod.encodeProject({
 ...sample,
 route:{...sample.route,limits:{availableOnly:true,maxPayback:11,weighted:true}},
 applied:{rules:{weighted:true},at:'2026-10-11',ids:['C']}
}))
assert.equal(restoredDemo.applied.rules.weighted,true)
assert.equal(Object.hasOwn(restoredDemo.route.limits,'weighted'),false)
assert.equal(restoredDemo.route.limits.maxPayback,11)
console.log('项目保存的客流偏好和服务端限制字段隔离通过')
