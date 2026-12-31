import {amount,canNegotiate,demographicLabels,groups,numeric,ratioText,today,yuan,type Audience,type Project,type Shop} from './project'
import {flowCoverage} from './flowReview'
import {cents,shopFinance} from './businessMath'
import {competitorComparison} from './competitorComparison'
import {profiles,type Industry} from './types'

// These are small experiments to validate, never inferred sales or preferences.
type Group=typeof groups[number]
const offers:Record<Industry|'custom',Record<Group,string>>={
 coffee:{office:'早餐咖啡配面包，试用预点自取',resident:'周末双人咖啡配点心',student:'小杯低咖啡因饮品配点心',visitor:'便携冷饮配本地风味甜点'},
 tea:{office:'午后团购茶饮，分批取单',resident:'双杯家庭分享装',student:'小杯低糖饮品',visitor:'本地特色茶饮外带杯'},
 convenience:{office:'早餐饭团配饮品',resident:'小包装日用品和家庭补货装',student:'文具和课间零食',visitor:'饮用水和旅行装日用品'},
 restaurant:{office:'工作日限时午餐',resident:'家庭分享菜和小份菜',student:'双人拼餐',visitor:'本地特色拼盘'},
 fastfood:{office:'预订自取午餐盒',resident:'晚餐双人套餐',student:'小份主食配时蔬',visitor:'便携本地小吃组合'},
 bakery:{office:'早餐面包配牛奶',resident:'家庭装吐司',student:'单份面包和小点心',visitor:'便携伴手礼小盒'},
 pharmacy:{office:'下班时段的药师咨询服务',resident:'社区便民服务指引',student:'药师咨询安排公示',visitor:'清晰的到店服务指引'},
 fruit:{office:'办公室小份果切',resident:'家庭时令水果组合',student:'单人份应季水果',visitor:'便携整果小份装'},
 custom:{office:'快速自取的主力产品',resident:'适合日常补购的基础款',student:'小规格体验款',visitor:'方便携带的特色款'}
}

function assortment(p:Project,a?:Audience){
 const industry=p.customProfile?'custom':p.industry
 const name=industry==='custom'?'自定义业态':profiles[industry].store
 if(!a||groups.some(k=>a[k]==null))return name+'还缺匿名客群占比。请在「客群画像」补充上班族、居民、学生和游客的比例。'
 const share=Math.max(...groups.map(k=>a[k]!))
 const leaders=groups.filter(k=>a[k]===share)
 const evidence=a.date+' 调查中，'+leaders.map(k=>demographicLabels[k]).join('、')
 if(leaders.length!==1)return evidence+'并列最高，各占 '+ratioText(share)+'。请分时段补访，再确定主推方向。'
 const trial=offers[industry][leaders[0]]
 return evidence+'占 '+ratioText(share)+'。'+(industry==='pharmacy'?
   '药店取得许可且人员符合要求后，可核实'+trial+'的需求。':
   name+'可小批量测试'+trial+'，记录成交单数和单均贡献。')
}

function timing(group:ReturnType<typeof flowCoverage>['groups'][number],blocked:boolean){
 const bins=group.cells.map(({label:name,days,count,average:value})=>({name,days,count,value}))
 const ready=bins.filter(x=>x.days>=2).sort((a,b)=>b.value!-a.value!)
 const suggestion=ready.length<2?'请选两个时段各补足两天，每次连续观察 15 分钟。':
   ready[0].value===0?'可比时段均为零人次，换个时间复测。':
   ready[0].value===ready[1].value?'多个时段并列最高，补采后再定。':
   blocked?'可先在'+ready[0].name+'复测门前客流。':'优先在'+ready[0].name+'试营业，记录成交与排队。'
 const summary=bins.map(x=>x.name+(x.count?' '+amount(x.value)+' 人次（'+x.days+' 天、'+x.count+' 次）':'未采集')).join('，')
 return {label:group.label,suggestion,summary}
}

// One temporary price trial, using the same base assumptions as the single-site panel.
export function priceTrial(p:Project,s:Shop,proposed:string|number){
 const price=numeric(proposed,'试算客单价',1e6)
 const contribution=(cents(price)-cents(s.variable??p.ops.variable))/100
 const f=s.rent==null?null:shopFinance(s.id,s.rent,p.ops,{...s,price})
 return {price,contribution,breakEven:f?.breakEven??null,monthly:f?.base??null}
}

export function retailAdvice(p:Project,s:Shop){
 const asOf=today()
 const coverage=flowCoverage(p,s.id)
 const a=p.audience.find(x=>x.id===s.id&&x.date<=asOf)
 const sample=competitorComparison(p,s.id,asOf).groups.find(group=>group.price.median!=null)
 const price=s.price??p.ops.price
 const pricing='假设客单价 '+yuan(price)+'，'+(a?.spend!=null?'客群均次消费 '+yuan(a.spend)+'（'+a.date+'）':'请补充客群均次消费')+'。'+
   (sample?sample.date+' '+sample.period+' 的同款「'+sample.product+'」价格中位数 '+yuan(sample.price.median)+'（'+sample.price.count+
     ' 家营业中分店）。请核实规格和促销条件，单品价格不能直接代表顾客每次消费的金额。':
   '请在「竞品调查」记录同类产品的报价和规格。至少要有两家营业中分店在同日、同一时段的同款报价才能比较。')
 const blocked=!canNegotiate(p,s)
 return {
   notice:(p.demo?'模拟资料，仅供练习。':'')+(blocked?'请先处理出租状态或开店核查中未通过的项目，暂缓试营业。':'取得经营许可并核实租赁条件后，再安排试营业。'),
   assortment:blocked?'确认铺位可租且符合开店条件后，再安排选品和备货。':assortment(p,a),pricing,price,
   periods:coverage.groups.map(group=>timing(group,blocked)),
   method:'近 30 天门前采样按开始时间分组，早间 06–10 时、午间 11–14 时、晚间 17–21 时。比较至少有两天记录的时段，取每 15 分钟平均人次，不推算全天订单。'
 }
}

export function retailAdviceLines(p:Project,s:Shop):string[]{
 const r=retailAdvice(p,s)
 return [r.notice,r.assortment,r.pricing,...r.periods.map(x=>x.label+' · '+x.suggestion+x.summary+'。'),r.method]
}
