import {yuan} from './project'
import type {LeadReview} from './recommendations'
import type {SiteScore} from './scoreSites'
import type {TrialPlan} from './portfolio'

// These summaries explain existing results. They never qualify, exclude or rank a shop.
export type DecisionSummary={title:string,reason:string,action:string,tone:'normal'|'watch'|'stop'}
function note(title:string,reason:string,action:string,tone:DecisionSummary['tone']='watch'):DecisionSummary{
 return {title,reason,action,tone}
}

export function downsideText(value:number|null){
 const result=value==null?'月结余待核实':value<0?'每月亏损 '+yuan(-value):value===0?'刚好保本':'每月剩 '+yuan(value)
 return '订单少 20% 时，'+result
}
export function decisionText(d:DecisionSummary,downside:number|null){
 return d.title+' · '+d.reason+'。'+downsideText(downside)+'。'+d.action+'。'
}

function financialRisk(r:Pick<SiteScore,'downside'|'shortLease'|'onTime'|'estimated'|'needed'|'payback'>){
 if(r.downside!=null&&r.downside<=0)return note('先核实销量',r.downside<0?'淡季可能亏损':'淡季没有盈余','核对淡季订单，再谈月租')
 if(r.shortLease)return note('先核实租期','预计回本晚于租约到期','确认续租条件和租金涨幅')
 if(r.onTime===false)return note('回本慢于目标','当前结余不足以按期回本','核实租金和一次性投入后再算')
 if(r.estimated)return note('先核实投入','回本期使用预估投入','补齐装修、设备和转让费等明细')
 if(r.payback==null)return note('先核实投入','回本期还不能确定','补齐装修、设备和转让费等明细')
 if(r.needed==null)return note('先核实资金','尚未算全开店备款','补齐押金、备货、预付和周转储备')
}
export function visitDecision(r:LeadReview){
 if(r.problems.length)return note('暂缓考察',r.problems[0],'核实问题后再比较','stop')
 return financialRisk(r)??note('值得实勘',r.reason,'现场核实客流、租约和经营许可','normal')
}
export function scoreDecision(r:SiteScore){
 if(r.alert)return note('先复核招租变化',r.alert,'下方仍按原报价试算，请在「商铺招租」核对后再决定','stop')
 if(r.blocked.length)return note('暂缓考虑',r.blocked[0],r.negotiable?'复核未通过的条件或另选铺位':'先查看其他候选铺位','stop')
 if(r.pending.length)return note('暂不排名',r.pending[0],'核实资料后重新比较')
 const risk=financialRisk(r)
 if(risk)return risk
 if(r.rank==null){
   if(r.flow==null)return note('待补客流','缺少可比的门前客流','在同类日期的相同时间段各数 15 分钟')
   if(!r.walk)return note('待核路线','缺少共同步行路线','从同一起点经各店走到同一目的地')
   if(r.shop.rivals==null)return note('待查同业','缺少同业数量','实地清点 500 米内同业门店')
   return note('暂不排名','可比样本不足','补充另一处资料齐全的候选铺位')
 }
 return note(r.rank===1?'优先实勘':'对比备选','同商圈综合第 '+r.rank+' 名',
   r.warnings.length?r.warnings[0]+'，先逐项核对':'对照租约和不同时段的客流再决定','normal')
}
export function trialDecision(plan:TrialPlan){
 if(plan.shortfall)return note('资金不足','还差 '+yuan(plan.shortfall),plan.sites.length>1?'减少一家店或换低投入铺位再试':'换低投入铺位后再试','stop')
 if(plan.problems.length)return note('暂缓这组方案',plan.problems[0],'核实未通过项或更换候选铺位','stop')
 if(plan.downside!=null&&plan.downside<=0)return note('先核实销量',plan.downside<0?'淡季可能亏损':'淡季没有盈余','逐店复核淡季单量和固定开支')
 const weak=plan.sites.filter(s=>s.downside!=null&&s.downside<=0)
 if(weak.length)return note('留意单店风险',weak[0].name+(weak.length>1?'等 '+weak.length+' 家店':'')+'在淡季可能没有盈余','逐店核实订单和成本')
 if(plan.onTime===false)return note('组合回本慢于目标','合计结余不足以按期回本','比较投入更低的方案')
 if(plan.shortfall==null)return note('先核实资金','尚未设置可用资金上限','填写总可用资金，检查是否有缺口')
 return note('可继续考察','总月租和备款均在预算内',plan.sites.length>1?'核对各店顾客重叠情况，再调整分流比例':'现场核实客流、租约和经营许可','normal')
}
