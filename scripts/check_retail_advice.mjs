import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

const bundle=buildSync({entryPoints:['src/retailAdvice.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
const {retailAdvice,retailAdviceLines,priceTrial}=await import('data:text/javascript;base64,'+Buffer.from(bundle.contents).toString('base64'))
const now=new Date()
const date=offset=>new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()-offset)).toISOString().slice(0,10)
const rest=d=>[0,6].includes(new Date(d).getUTCDay())
const days=Array.from({length:14},(_,i)=>date(i))
const weekdays=days.filter(d=>!rest(d)),weekend=days.filter(rest)
const shop={id:'P01',name:'北门',rent:29000,availability:'available',contact:'private-contact'}
const project={industry:'coffee',ops:{price:22,variable:8,days:30,fixed:24000,orders:150},
  shops:[shop],audience:[],flow:[],surveys:[]}
const audience={id:shop.id,date:date(0),office:60,resident:20,student:10,visitor:10,spend:23,source:'private-source'}
const flow=(day,time,people)=>({kind:'shop',id:shop.id,date:day,time,people,source:'private-source'})
const survey=(name,offset,price,status='营业中')=>({id:shop.id,name,date:date(offset),price,status,source:'private-source',note:'private-note'})

test('local retail experiments respond to anonymous shares for each vertical, with custom and pharmacy safeguards',()=>{
 const p={...project,audience:[audience]}
 const suggestions=['coffee','tea','convenience','restaurant','fastfood','bakery','fruit','pharmacy'].map(industry=>
   retailAdvice({...p,industry},shop).assortment)
 assert.equal(new Set(suggestions).size,8)
 for(const suggestion of suggestions)assert.match(suggestion,/上班族占 60%/)
 assert.match(suggestions[0],/早餐咖啡/)
 assert.match(suggestions.at(-1),/药店取得许可/)
 assert.doesNotMatch(suggestions.at(-1),/试销|小批量测试/)
 const custom=retailAdvice({...p,customProfile:{name:'private-custom'}},shop)
 assert.match(custom.assortment,/自定义业态/)
 assert.doesNotMatch(custom.assortment,/咖啡|private-/)
 assert.match(retailAdvice({...p,audience:[{...audience,office:40,resident:40}]},shop).assortment,/并列/)
 assert.match(retailAdvice({...p,audience:[{...audience,date:date(-1)}]},shop).assortment,/补充/)
 assert.match(retailAdvice(p,{...shop,id:'P02'}).assortment,/补充/)
})

test('retail tips require comparable open branches and omit private survey details',()=>{
 const p={...project,audience:[audience],surveys:[
   survey('private-cafe',2,999),survey('private-cafe',1,999,'已停业'),survey('B',0,19),survey('C',0,21,'待核实'),
   survey('D',0,999,'暂停营业'),survey('E',-1,999),{...survey('F',0,999),id:'P02'}
 ]}
 const partial=retailAdvice(p,shop)
 assert.match(partial.pricing,/假设客单价 ¥22.*均次消费 ¥23.*至少要有两家/)
 assert.doesNotMatch(partial.pricing,/中位数/)
 p.surveys=[...p.surveys,survey('新店',0,21),{...survey('其他单品',0,999),product:'蛋糕'}]
   .map(r=>({product:'拿铁',period:'08:00-09:00',...r}))
 const advice=retailAdvice(p,shop)
 assert.match(advice.pricing,/假设客单价 ¥22.*均次消费 ¥23.*拿铁.*中位数 ¥20.*2 家营业中分店/)
 const lines=retailAdviceLines(p,shop)
 assert.ok(lines.includes(advice.pricing)&&lines.includes(advice.assortment))
 assert.doesNotMatch(lines.join(''),/private-|999/)
 assert.match(retailAdvice(project,shop).pricing,/记录同类产品/)
})

test('two separate dates per session are required, with weekends independent of weekdays',()=>{
 const [a,b]=weekdays,[c,d]=weekend
 const samples=[flow(a,'06:00',60),flow(b,'09:45',40),flow(a,'11:00',20),flow(b,'13:45',0),
   flow(c,'11:00',10),flow(d,'12:00',10),flow(c,'17:00',20),flow(d,'20:45',40),
   ...[a,b].flatMap(day=>['05:45','10:00','14:00','21:00'].map(t=>flow(day,t,999))),
   flow(date(-1),'17:15',999),flow(date(30),'17:15',999),
   {...flow(a,'17:15',999),id:'P02'},{...flow(b,'17:15',999),kind:'origin'}]
 const p={...project,flow:samples}
 const [work,off]=retailAdvice(p,shop).periods
 assert.match(work.suggestion,/早间试营业/)
 assert.match(work.summary,/早间 50 人次.*午间 10 人次.*晚间未采集/)
 assert.match(off.suggestion,/晚间试营业/)
 assert.match(off.summary,/晚间 30 人次/)
 const thin={...p,flow:[flow(a,'06:00',100),flow(a,'07:00',100),flow(a,'11:00',0),flow(b,'11:00',0)]}
 const sparse=retailAdvice(thin,shop).periods[0]
 assert.match(sparse.suggestion,/补足两天/)
 assert.match(sparse.summary,/1 天、2 次.*午间 0 人次/)
 const blocked=retailAdviceLines(p,{...shop,availability:'leased'}).join('')
 assert.match(blocked,/暂缓试营业/)
 assert.doesNotMatch(blocked,/优先在|小批量测试/)
})

test('the 30-day window includes today and day 29, with no fabricated winner for equal counts',()=>{
 const boundary=date(29),isWeekend=rest(boundary)
 const other=isWeekend?weekend[0]:weekdays[0]
 const samples=[boundary,other].flatMap(day=>[flow(day,'08:00',0),flow(day,'12:00',0)])
 const period=flow=>retailAdvice({...project,flow},shop).periods[Number(isWeekend)]
 assert.match(period(samples).suggestion,/零人次/)
 assert.match(period(samples.map(x=>({...x,people:10}))).suggestion,/并列/)
 assert.match(retailAdvice({...project,flow:[flow(date(0),'18:00',8)]},shop).periods[Number(rest(date(0)))].summary,/晚间 8 人次/)
})

test('temporary price trials use saved site overrides, distinguish missing and zero rent, and never mutate the project',()=>{
 const before=JSON.stringify(project)
 assert.deepEqual(priceTrial(project,shop,'20'),{price:20,contribution:12,breakEven:148,monthly:1000})
 assert.equal(priceTrial(project,shop,22).breakEven,127)
 assert.equal(priceTrial(project,shop,8).breakEven,null)
 assert.equal(priceTrial(project,{...shop,rent:undefined},20).monthly,null)
 assert.deepEqual(priceTrial(project,{...shop,rent:0,fixed:0,orders:1,days:31,variable:7.01},7.02),
   {price:7.02,contribution:.01,breakEven:0,monthly:.31})
 for(const bad of ['','-1','35.001','abc','1000001'])assert.throws(()=>priceTrial(project,shop,bad))
 assert.equal(JSON.stringify(project),before)
})
