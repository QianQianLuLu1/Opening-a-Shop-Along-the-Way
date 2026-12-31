import {cents} from './businessMath'
import {reviewFor,type Launch} from './forecast'
import {amount,ratioText,today,yuan,type Project} from './project'
import {profiles} from './types'

export function launchTiming(launch:Launch){
 const month=launch.lockedOn?.slice(0,7)
 if(!month)return '锁定日期未知，无法核实预测时间'
 if(month<launch.start)return '开业月前已锁定预测'
 if(month===launch.start)return '开业当月锁定，无法确认是否早于开业日'
 return '开业月后补锁，仅供回顾'
}

// Only the selected project's records enter the calculation. Keep dates, ids,
// shop details and free text out of the case, including the preview state.
export function businessCaseFor(p:Project,id:string,asOf=today()){
 if(!p.shops.some(shop=>shop.id===id))return null
 const current=asOf.slice(0,7)
 const actuals=p.actuals.filter(row=>row.id===id&&row.month<current)
 const {launch,rows,total,progress}=reviewFor({...p,actuals},id)
 if(!launch)return null
 const months=rows.flatMap(({actual,forecast,index,diff})=>forecast&&diff!=null?[{
   month:index+1,orders:actual.orders,forecast:forecast.profit,profit:actual.profit,diff
 }]:[])
 if(!months.length)return null
 const elapsed=(Number(current.slice(0,4))-Number(launch.start.slice(0,4)))*12+
   Number(current.slice(5))-Number(launch.start.slice(5))
 return {
   demo:p.demo!==false,store:p.customProfile?'自定义业态':profiles[p.industry].store,
   timing:launchTiming(launch),months,missed:elapsed-months.length,
   losses:months.filter(row=>row.profit<0).length,
   orders:months.reduce((sum,row)=>sum+row.orders,0),total,progress,
   diff:months.reduce((sum,row)=>sum+cents(row.diff),0)/100
 }
}
export type BusinessCase=NonNullable<ReturnType<typeof businessCaseFor>>

export function businessCaseMarkdown(card:BusinessCase|null){
 if(!card||card.demo!==false)return null
 return [
   '# 匿名经营案例 · '+card.store,'',
   '用户自报，未经独立核实。'+card.timing+'。',
   '开业当月为第 1 月。截至上月，已收录 '+card.months.length+' 个月，缺 '+card.missed+' 个月。仅统计有月报的月份。','',
   '- 总订单 '+amount(card.orders)+' 单，亏损 '+card.losses+' 个月',
   '- 累计实际利润 '+yuan(card.total)+'，实际减预测 '+yuan(card.diff),
   '- 回本进度 '+(card.progress==null?'一次性投入为零，无法计算':ratioText(card.progress)),'',
   '| 开业后月份 | 订单 | 预测利润 | 实际利润 | 实际减预测 |',
   '| --- | ---: | ---: | ---: | ---: |',
   ...card.months.map(row=>'| 第 '+row.month+' 月 | '+amount(row.orders)+' | '+yuan(row.forecast)+' | '+yuan(row.profit)+' | '+yuan(row.diff)+' |'),''
 ].join('\n')
}
