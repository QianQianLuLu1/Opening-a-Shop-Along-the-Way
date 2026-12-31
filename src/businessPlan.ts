import {amount,canNegotiate,availabilityLabels,excludedReasons,independentRanking,marketEvidence,metrics,periodText,quoteAlert,quoteWarning,ratioText,unavailable,yuan,type Project,type Shop} from './project'
import {funding} from './businessMath'
import {projectYear} from './earnings'
import {exitLines} from './exitFinance'
import {flowCoverageLine} from './flowReview'
import {checkNames,checkStates,openingNumbers,reviewState} from './opening'
import {profileFor,type Industry} from './types'
import {rivalAnalysis} from './sourceData'
import {competitorSummary} from './competitorComparison'
import {isMapSurvey} from './competitorIdentity'
import {selectionReport} from './selectionReport'
import {scoreSites,type SiteScore} from './scoreSites'
import {preparationLines} from './preparation.ts'
import {retailAdviceLines} from './retailAdvice.ts'

export type Edition='owner'|'partner'
export type Advice={focus:string,action:string}
export const editionNames={owner:'店主行动版',partner:'合伙人决策版'}
const safe=(s:string)=>s.replace(/[|<>\r\n\\\[\]*\x60]/g,' ')
const shopOf=(p:Project,id:string)=>{
 const shop=p.shops.find(s=>s.id===id)
 if(!shop)throw Error('请先选择铺位')
 return shop
}
export function planDigest(p:Project,id:string,edition:Edition){
 const s=shopOf(p,id)
 const {failed,pending}=reviewState(p,s)
 const {stable,gap,needed}=projectYear(s,p.ops)
 const {conversion}=openingNumbers(p,s)
 return {
  edition,industry:p.customProfile?'custom':p.industry,
  checks:failed.length?'failed':pending.length?'pending':'passed',
  profit:!stable?'unknown':stable.profit>0?'positive':'loss',
  traffic:conversion==null?'missing':conversion>100?'review':'sampled',
  lease:unavailable(s)?'unavailable':s.availability==='available'&&!quoteWarning(s,p.reviewDays)&&!quoteAlert(p,s)?'available':'unknown',
  funding:gap==null?'missing':gap>0||p.goals.cash!=null&&needed!=null&&needed>p.goals.cash?'gap':'ready',
  competition:p.surveys.some(r=>r.id===id&&!isMapSurvey(r))?'recorded':'missing'
 } as const
}
const guides:Record<Industry| 'custom',[string,string,string]>={
 coffee:['核对净水、咖啡机功率和制冰机排水，留出点单、制作与取杯动线','按早高峰分配收银、萃取和出杯岗位，计时演练集中取单','向周边办公人群试推早餐搭配，记录早高峰排队和复购'],
 tea:['检查制冰、冷藏、备料区与清洗池，分开取茶和外卖取货位置','分配备料、制作和出杯岗位，记录原料损耗','小批量试售主推茶饮，对比下午与周末的到店转化'],
 convenience:['检查冷柜、货架通道和监控覆盖，核对首批商品保质期','落实交接班、盘点和临期品管理流程','选择通勤补给与日常刚需商品，按时段核对动销和缺货'],
 restaurant:['核实烟道、隔油池、灶具及后厨分区，先完成物业和许可咨询','安排前厅、厨师与备餐岗位，模拟高峰翻台','用预约试餐检查菜品成本、出餐节奏和翻台率'],
 fastfood:['核实排烟与冷藏，分开点餐、出餐和骑手等候区域','分配预制、烹饪、打包和出餐岗位，演练午间集中订单','向周边办公人群试推午餐套餐，对比店内与外卖订单的实际贡献'],
 bakery:['确认烤箱供电、醒发区、冷藏和排风要求，核对设备进场尺寸','制定早班烘焙、陈列和晚间清点流程，逐批记录报损','试售早餐和下午茶组合，按批次核对售罄时间与损耗'],
 pharmacy:['先核实药品经营资质、储存分区、温控和配送条件','核对执业药师等岗位要求，建立处方审核、追溯和交接流程','完成许可后公布便民服务和营业时间，宣传内容须经合规核查'],
 fruit:['检查冷藏、称重、陈列和排水，预留收货分拣位置','制定采购、验收、分级陈列与损耗登记流程','按社区采购时段试售小份组合，对比折损后的实际毛利'],
 custom:['列出关键设备、用电和场地要求，取得物业及主管部门确认','拆分高峰岗位，明确培训和交接责任','小批量测试核心产品，记录转化率、复购和实际单均贡献']
}
export function marketLine(m:Project['markets'][number]){
 const values=[m.planName?'规划事项 '+safe(m.planName)+'（'+m.planKind+'，'+m.planStage+'，公告 '+m.date+
   (m.expectedOn?'，预计落地 '+m.expectedOn:'，预计日期待核实')+'，不计入评分）':'',
   m.residents!=null?'常住人口 '+amount(m.residents):'',m.workers!=null?'办公人口 '+amount(m.workers):'',
   m.spend!=null?'均次消费 '+yuan(m.spend):'',m.people!=null?'客流 '+amount(m.people)+' 人次（'+safe(m.period??'时段待核')+'）':'',
   m.amenities?'配套 '+safe(m.amenities):'',...(m.extra??[]).map(x=>safe(x.name)+' '+x.value.toLocaleString('zh-CN',{maximumFractionDigits:4})+' '+safe(x.unit))]
 return safe(m.scope)+' · '+m.date+' · '+safe(m.source)+' · '+(m.verified?'已核实':'待核实')+'　'+values.filter(Boolean).join('，')+(m.sourceUrl?'　'+safe(m.sourceUrl):'')
}
export function openingLines(p:Project,s:Shop){
 const n=openingNumbers(p,s)
 const lines:string[]=[]
 if(s.passers!=null||s.delivery!=null)lines.push('全天门前 '+amount(s.passers)+' 人次，日均外卖 '+amount(s.delivery)+' 单。保本还需到店 '+amount(n.walkIn)+' 单，所需成交率 '+(n.conversion==null?'待测算':n.conversion>0&&n.conversion<.01?'低于 0.01%':ratioText(n.conversion))+'。')
 else lines.push('补充完整营业日的门前人次和外卖单量后，核对保本所需成交率。')
 if(n.conversion!=null&&n.conversion>100)lines.push('所需订单超过经过人次，请复核采样和经营假设。')
 if((s.delivery??0)>(s.orders??p.ops.orders))lines.push('外卖单量高于预计总订单，需复核。')
 if(!canNegotiate(p,s))return [...lines,'暂缓谈租。请先复核出租状态和开店条件。']
 lines.push('按目标月结余 '+yuan(s.targetNet??0)+(n.months?'、回本期限 '+n.months+' 个月':'')+' 和项目预算测算，'+
  (n.incomplete?'一次性投入待补齐。':n.offer==null?'免租仍无法达到目标。':'建议月租上限 '+yuan(n.offer)+'。'+(n.reduce?'每月至少需降租 '+yuan(n.reduce)+'。':'')))
 return lines
}
export type RouteInfo={inPlan:boolean,summary:string}
export function businessPlan(p:Project,id:string,edition:Edition,advice?:Advice,route?:RouteInfo,scores?:SiteScore[]){
 const s=shopOf(p,id)
 const rows=metrics(p),m=rows.find(r=>r.shop.id===id)!,f=m.finance
 const year=projectYear(s,p.ops),money=funding(s)
 const industry=profileFor(p).name
 const [equipment,staff,market]=guides[p.customProfile?'custom':p.industry]
 const {keys,failed,pending}=reviewState(p,s)
 const evaluated=scores??scoreSites(p)
 const site=evaluated.find(r=>r.shop.id===s.id)
 const reasons=excludedReasons(m,p.applied?.rules??{maxCapital:p.goals.cash})
 if(site?.alert)reasons.push(site.alert)
 if(site)for(const reason of site.blocked)if(!reasons.includes(reason))reasons.push(reason)
 const lease=quoteWarning(s,p.reviewDays)
 const action=reasons.length?'暂缓签约，'+reasons.join('、')+'。':
    pending.length||site?.pending.length||site?.warnings.length||s.availability!=='available'||lease||m.level!=='正常'?'先核实风险与报价，再决定是否签约。':'可进入合同复核，签约前再次确认租赁条件。'
 const current=route?'当前地图方案为 '+safe(route.summary)+'。该铺位'+(route.inPlan?'入选':'未入选')+'。路线样本不代表实测人流。':'未引用地图推荐，以下按单店经营假设核算。'
 const lines=['# '+safe(p.name)+' · '+editionNames[edition],
    safe(p.city)+' · '+safe(p.area)+' · '+safe(industry)+'　'+(p.demo?'合成演示，不能作为投资依据':'项目资料与经营假设，金额单位为人民币元'),
    '## '+safe(id)+' '+safe(s.name)+' · '+availabilityLabels[s.availability??'unknown'],action,current,
    '报价 '+yuan(s.rent)+' / 月，来源 '+safe(s.source??'待核实')+'，日期 '+(s.date??'待补充')+'。'+(lease?lease+'。':''),
    '计划日均 '+amount(s.orders??p.ops.orders)+' 单，客单价 '+yuan(s.price??p.ops.price)+'，每单成本 '+yuan(s.variable??p.ops.variable)+'，月固定支出 '+yuan(s.fixed??p.ops.fixed)+'，每月营业 '+(s.days??p.ops.days)+' 天。',
    f?'基准月结余 '+yuan(f.base)+'，每日保本 '+(f.breakEven==null?'不可达':amount(f.breakEven)+' 单')+'，基准静态回本期 '+periodText(f)+'。':'请补充月租，再计算保本和回本期。',
    ...(f?['基准日订单达到 80%、100%、120% 时，月结余依次为 '+[f.conservative,f.base,f.optimistic].map(yuan).join('、')+'。']:[]),
    ...openingLines(p,s)]
 if(advice)lines.push('## AI 建议 · 仅供核对',safe(advice.focus),safe(advice.action))
 lines.push(...selectionReport(p,evaluated))
 lines.push('## 资金安排与现金流',
   '一次性投入 '+yuan(money.investment)+'，可退押金 '+yuan(s.deposit)+'，完整开店资金 '+yuan(money.fullCash)+'。首年额外资金缺口 '+yuan(year.gap)+'，建议备款 '+yuan(year.needed)+'。',
   '订单分流假设 '+amount(s.loss??0)+'%，计入已采用压力条件后，稳定月结余 '+yuan(year.stable?.profit)+'。')
 if(s.stress)lines.push('压力条件从第 '+s.stress.from+' 月起涨租 '+s.stress.rentRise+'%，月新增人工 '+yuan(s.stress.labor)+'，单均成本增加 '+s.stress.unitRise+'%，税费占营收 '+s.stress.tax+'%。')
 if(money.fullCash==null)lines.push('请补齐一次性费用、押金、首批进货、开业推广、预付租金与周转储备，未知项留空。')
 else if(year.months.length){
   const low=year.months.reduce((a,b)=>a.balance!<=b.balance!?a:b)
   lines.push('首年最低月末余额在第 '+low.month+' 月，为 '+yuan(low.balance)+'。'+(low.balance!<0?'请在此之前备足缺口。':'继续跟踪首年周转。'))
   lines.push('|月份|订单达成率|经营结余|净现金流|月末余额|','|---|---|---|---|---|')
   for(const a of year.months)lines.push('|'+[a.month,ratioText(a.pct),yuan(a.profit),yuan(a.net),yuan(a.balance)].join('|')+'|')
 }
 if(s.exitPlan)lines.push('## 提前退租试算',...exitLines(p,s))
 const rivals=rivalAnalysis(p,id)
 lines.push('## 商圈与竞品',safe(flowCoverageLine(p,id)),
    '门前 15 分钟采样均值 '+amount(m.average)+' 人次。仅比较同类日期与时段，不能据此推算全天订单。')
 const {facts,notices}=marketEvidence(p)
 for(const record of facts.slice(0,6))lines.push('- '+marketLine({...record,planName:undefined}))
 if(!facts.length)lines.push('暂无商圈汇总数据，请补充统计口径、范围和来源。')
 if(notices.length)lines.push('### 规划事项','仅供复核，不计入评分或客流。')
 for(const {row,expected,warning} of notices.slice(0,6)){
   lines.push('- '+safe(row.scope)+' · '+safe(row.planName)+'（'+row.planKind+'，'+row.planStage+'） · 公告 '+row.date+' · '+
     expected+' · '+safe(row.source)+'（'+(row.verified?'已核实':'待核实')+'）。'+warning+(row.sourceUrl?' 原文 '+safe(row.sourceUrl):''))
 }
 if(facts.length>6||notices.length>6)lines.push('商圈指标和规划公告各列最多六条，完整资料请查看商圈数据。')
 lines.push(rivals.count?'调查 '+rivals.count+' 家竞品，按分店标识取最新记录，未填标识时按名称归并。评分中位数 '+amount(rivals.rating)+'，排队中位数 '+amount(rivals.queue)+' 人。':'暂无竞品实勘，需核对附近同业的价格、营业时段和主推品。')
 if(rivals.count)lines.push(safe(competitorSummary(p,id)))
 if(rivals.closed)lines.push('暂停营业或已停业 '+rivals.closed+' 家，不计入价格、评分与排队中位数。')
 if(rivals.future)lines.push(rivals.future+' 条调查日期晚于今天，未纳入统计。')
 if(rivals.bands.some(b=>b.shops.length))lines.push('已记录距离的竞品样本 · '+rivals.bands.map(b=>b.label+' '+b.shops.length+' 家').join('，')+'。按区间上限归组，未确认的营业状态需另行核实。')
 for(const x of rivals.latest.slice(0,5))lines.push('- '+safe(x.name)+(x.branchId?' · '+safe(x.branchId):'')+' · '+(x.status??'状态待核实')+' · '+amount(x.distance)+' 米 · '+safe(x.product??'主推产品待核实')+' · '+yuan(x.price)+' · '+safe(x.review??'评价待补充')+'（'+safe(x.source)+'，'+x.date+'）')
 lines.push('## 试营业建议',...retailAdviceLines(p,s).map(safe))
 if(edition==='owner'){
   lines.push(...preparationLines(p,s))
   lines.push('## 开业排期 · 按实际审批与交付时间调整',
     '- 签约前　复查租约、物业费、转让费和押金返还条款。'+(failed.length?'先解决未通过的开店条件，期间暂停不可退支出。':'许可条件明确后再安排装修。'),
     '- 交付后 · 装修与采购　'+equipment+'。当前装修预算 '+yuan(s.renovation)+'，设备预算 '+yuan(s.equipment)+'，逐项核价。',
     '- 试营业前 · 招聘与培训　'+staff+'。记录人工排班成本并更新固定支出。',
     '- 满足开业要求后 · 营销试验　'+market+'。开业推广预算 '+yuan(s.promotion)+'，分开记录促销和自然到店订单。',
     '- 开业后 · 复盘　锁定预测，按月录入实际收支与订单，核对回本进度。')
 }else{
   lines.push('## 备选方案对照','|铺位|月租|基准月结余|静态回本期|核查|','|---|---|---|---|---|')
   for(const r of rows){
     const state=reviewState(p,r.shop)
     const status=state.failed.length||unavailable(r.shop)?'已排除':state.pending.length?'待核实':r.level
     lines.push('|'+[r.shop.id+' '+safe(r.shop.name),yuan(r.shop.rent),yuan(r.finance?.base),periodText(r.finance),status].join('|')+'|')
   }
   if(!route&&p.applied?.rules.profit){
     const rank=independentRanking(p,p.applied.rules)
     lines.push('## 盈利优先组合 · 已确认经营假设',rank.reason||'按分流后稳定月结余比较。')
     for(const x of rank.plans.slice(0,3))lines.push('- '+x.ids.join(' + ')+'　稳定月结余 '+yuan(x.earnings.monthly)+'　建议备款 '+yuan(x.earnings.needed))
   }
   lines.push('## 敏感性分析')
   if(year.downside!=null){
     lines.push('叠加分流和已采用的压力条件，订单达成率为 80% 时，月结余 '+yuan(year.downside)+'。'+(year.downside<0?'下行情景会亏损，需先明确可承受亏损期与补资方案。':'结合淡旺季实测核对经营假设。'))
   }else lines.push('补齐租金后对照订单上下波动时的经营结余。')
 }
 lines.push('## 风险与签约核查')
 for(const r of m.risks)lines.push('- '+r.title+' · '+safe(r.text))
 for(const key of keys){
   const row=s.checks?.[key]
   lines.push('- '+checkNames[key]+' · '+checkStates[row?.status??'pending']+(row?' · '+row.date+' '+safe(row.note??''):''))
 }
 lines.push('测算只使用已填成本和假设。核对税费、损耗、利息和当地许可要求后再做投资决定。')
 return lines.join('\n\n').replace(/\|\n\n\|/g,'|\n|')
}
