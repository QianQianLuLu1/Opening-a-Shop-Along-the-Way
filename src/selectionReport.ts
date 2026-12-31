import {amount,yuan,type Project} from './project'
import {areaReason,areaSource,areaPriority,destinations} from './selectionAreas'
import {explainScore,scoreSites,scoreLabel,scoreText,scoreMethod,paybackText,verification,type SiteScore} from './scoreSites'
import {decisionText,scoreDecision} from './decisionSummary'
import {priorityNames,priorityRule} from './priority'
const safe=(s:string)=>s.replace(/[|<>\r\n\\\[\]*\x60]/g,' ')
const cell=(v?:number,unit='')=>v==null?'待核实':amount(v)+unit
export function selectionReport(p:Project,scores:SiteScore[]=scoreSites(p)){
 const lines:string[]=[]
 if(p.selection){
   const budget=p.selection.budget??p.budget
   const study=p.selection
   const criteria=[study.district&&'区县 '+safe(study.district),study.minArea!=null&&'面积不少于 '+amount(study.minArea)+' ㎡',
     study.maxArea!=null&&'面积不超过 '+amount(study.maxArea)+' ㎡',study.investment!=null&&'单店预估投入 '+yuan(study.investment),
     study.budgetOrigin&&(study.budgetOrigin==='guidance'?'按订单 80% 保本与已知回本条件建议月租':'用户指定月租预算')]
   if(criteria.some(Boolean))lines.push('选址条件 · '+criteria.filter(Boolean).join('，')+'。')
   lines.push('考察排序 · '+priorityNames[study.priority??'profit']+'。'+priorityRule(study.priority,'visit')+
    '这项偏好用于考察建议和多店自动组合的初始排序，不影响商圈对比、综合评分或路线推荐。')
   lines.push('## 商圈对比',(study.comparedOn?'首次比较 '+study.comparedOn+'。':'')+'比较时月租预算 '+yuan(budget)+'。以下为创建项目时的资料，后续请逐条复核。'+
     (p.demo?'本组全部为模拟资料。':'在租报价按近 30 天内的有效记录统计。'),
     safe(areaPriority(p.selection.areas)),'|商圈|预算内在租|月租中位数|商圈客流及统计时段|均次消费|','|---|---:|---:|---|---:|')
   for(const a of p.selection.areas){
     lines.push('|'+[safe(a.name),cell(a.count,' 处'),yuan(a.rent),cell(a.people,' 人次')+' '+safe(a.period??''),yuan(a.spend)].join('|')+'|')
   }
   for(const a of p.selection.areas){
     const {reason,risk}=areaReason(a,budget)
     const map=[a.rivals,a.destinations,a.stops].some(n=>n!=null)?
        '周边 800 米地点样本（每类最多 20 处） · '+destinations[p.industry]+' '+cell(a.destinations)+'，交通站点 '+cell(a.stops)+'，同业 '+cell(a.rivals)+'。':''
     lines.push('- '+safe(a.name)+' · '+safe(areaSource(a))+'。'+map+safe(reason)+'。'+safe(risk)+'。')
   }
   lines.push('地点样本仅反映周边配套。实际空铺、租金及分时客流需分别核实。')
 }
 if(p.goals.months)lines.push('目标回本期 '+p.goals.months+' 个月。'+(p.goals.strictPayback?'仅推荐回本达标的铺位，未入选原因保留供核对。':'超期会提示风险。'))
 if(!scores.length)return lines
 lines.push('## 铺位综合评分',scoreMethod+'盈利与回本、资金与月租两项各取两个指标的平均分。缺项仅列已评分值与对应满分，至少两处五项齐全才排名。单店评分不代替多店组合推荐。',
   '|铺位|状态|得分 / 已评满分|盈利与回本 30|资金与月租 20|门前客流 20|步行便利度 15|周边竞争 15|',
   '|---|---|---|---:|---:|---:|---:|---:|')
 for(const r of scores)lines.push('|'+[r.shop.id+' '+safe(r.shop.name),scoreLabel(r),scoreText(r),
   ...r.parts.map(x=>x.points==null?'未计分':amount(x.points))].join('|')+'|')
 lines.push('## 现场核实清单','先核对在租状态、报价日期和开店必要条件。客流按共同的工作日或周末时段比较，步行按共同起终点的绕行用时比较，竞争采用实填的 500 米同业数。',
   '稳定月结余和订单少 20% 的月结余均计入已填分流和已采用的压力条件。')
 for(const r of scores){
   const s=r.shop
   lines.push('- '+s.id+' '+safe(s.name)+' · '+safe(decisionText(scoreDecision(r),r.downside)),
     safe(explainScore(scores,r))+verification(r).map(safe).join('，')+'。')
   if(r.eligible)lines.push('稳定月结余 '+yuan(r.monthly)+'，回本期 '+paybackText(r)+'，建议备款 '+yuan(r.needed)+'。'+
     r.parts.slice(2).map(x=>x.title+' · '+safe(x.detail)).join('。')+'。')
 }
 return lines
}
