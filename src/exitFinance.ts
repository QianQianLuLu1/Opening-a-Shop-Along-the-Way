import {cents,funding} from './businessMath'
import {projectYear} from './earnings'
import {cashFields,costFields,numeric,readExitPlan,yuan,type ExitPlan,type Project,type Shop} from './project'

const inputs={rent:'月租',...costFields,...cashFields}

// Show the month's actual refund ceilings before the user enters a scenario.
export function exitBasis(p:Project,s:Shop,month:number){
 const end=numeric(month,'退出月份',12,1,0)
 const missing=(Object.keys(inputs) as (keyof typeof inputs)[]).filter(key=>s[key]==null).map(key=>inputs[key])
 const {fullCash}=funding(s)
 const rows=projectYear(s,p.ops).months.slice(0,end)
 const last=rows.at(-1)
 return {month:end,missing,fullCash,deposit:s.deposit,prepaid:last?.prepaidRemaining,stock:last?.stockRemaining,
   balance:last?.balance,balances:rows.map(row=>row.balance)}
}

export function checkRefunds(basis:ReturnType<typeof exitBasis>,plan:Partial<ExitPlan>){
 const {deposit,prepaid,month}=basis
 if(plan.depositRefund!=null&&deposit!=null&&cents(plan.depositRefund)>cents(deposit))
   throw Error('押金退回不能超过原押金 '+yuan(deposit)+'。')
 if(plan.prepaidRefund!=null&&prepaid!=null&&cents(plan.prepaidRefund)>cents(prepaid))
   throw Error('预付租金退回不能超过第 '+month+' 月末未抵扣的租金 '+yuan(prepaid)+'。')
}

export function exitTrial(p:Project,s:Shop,raw:unknown){
 const plan=readExitPlan(raw)
 const basis=exitBasis(p,s,plan.month)
 const {fullCash,balance,prepaid,deposit,missing,balances}=basis
 if(missing.length||balance==null||fullCash==null||prepaid==null||deposit==null)
   throw Error('请先补齐单店参数中的'+missing.join('、')+'。没有的费用请填 0。')
 checkRefunds(basis,plan)

 // Monthly balances already include the reserve and credits for prepaid rent
 // and initial stock. Settlement costs are due before any money is recovered.
 const recovered=cents(plan.depositRefund)+cents(plan.prepaidRefund)+cents(plan.stockResale)+cents(plan.equipmentResale)
 const fees=cents(plan.penalty)+cents(plan.clearance)
 const beforeRecovery=cents(balance)-fees
 const net=beforeRecovery+recovered-cents(fullCash)
 const monthly=balances.map(x=>x==null?NaN:cents(x))
 if(![...monthly,beforeRecovery,beforeRecovery+recovered,net].every(Number.isSafeInteger))
   throw Error('现金流金额超出精确计算范围，请核对经营参数。')
 const gap=Math.max(0,-Math.min(beforeRecovery,...monthly))
 return {plan,fullCash,balance,recovered:recovered/100,fees:fees/100,net:net/100,gap:gap/100}
}

// An exit scenario is informational and must not reset quote history, the
// applied ranking, or any of the other shops' assumptions.
export function withExitPlan(p:Project,id:string,plan?:ExitPlan):Project{
 const original=p.shops.find(shop=>shop.id===id)
 if(!original)throw Error('未找到铺位 '+id)
 const updated={...original}
 if(plan===undefined)delete updated.exitPlan
 else updated.exitPlan=exitTrial(p,original,plan).plan
 return {...p,shops:p.shops.map(shop=>shop===original?updated:shop)}
}

export function exitLines(p:Project,s:Shop):string[]{
 if(!s.exitPlan)return []
 try{
   const {plan,fullCash,balance,recovered,fees,net,gap}=exitTrial(p,s,s.exitPlan)
   return [
     '按当前经营假设在第 '+plan.month+' 月末退租，累计净损益 '+yuan(net)+'，完整开店资金之外需额外备款 '+yuan(gap)+'。',
     '押金退回 '+yuan(plan.depositRefund)+'，预付租金退回 '+yuan(plan.prepaidRefund)+'，余货回收 '+yuan(plan.stockResale)+'，设备转卖 '+yuan(plan.equipmentResale)+'。',
     '另付违约金 '+yuan(plan.penalty)+'，清场费 '+yuan(plan.clearance)+'。先付费后回款，额外备款按退出前各月及付费后的最大现金缺口计算。',
     '累计净损益按月末余额 '+yuan(balance)+' 加回收合计 '+yuan(recovered)+'，减另付合计 '+yuan(fees)+' 和完整开店资金 '+yuan(fullCash)+' 计算。租金、押金或合同条件变动后请重新核对。'
   ]
 }catch(e){
   return ['已保存的退租假设需重新核对，暂不计算损益。'+(e as Error).message]
 }
}
