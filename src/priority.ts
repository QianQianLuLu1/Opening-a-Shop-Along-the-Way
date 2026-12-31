import type {Priority} from './project'

export const priorityNames:Record<Priority,string>={profit:'盈利优先',payback:'回本优先',downside:'低风险优先'}
export type PriorityScope='visit'|'trial'

export function priorityRule(priority:Priority='profit',scope:PriorityScope){
 const trial=scope==='trial'
 const tie=trial?'同额依次优先周转缺口、备款和月租较低的组合。':'同额优先低租金。'
 if(priority==='profit')return '按稳定月结余从高到低排列，'+tie
 const rule=priority==='payback'?
  (trial?'按组合总投入除以稳定月结余合计，':'按一次性投入除以稳定月结余，')+'优先回本快的'+(trial?'组合':'铺位')+'，排序前不舍入。':
  '优先选择订单少 20% 后'+(trial?'合计':'')+'月结余更高的'+(trial?'组合':'铺位')+'。'
 return rule+'缺少数据的排在后面，同值优先稳定月结余较高的'+(trial?'组合':'铺位')+'。'
}

// Arguments are in integer cents. Only use the rounded month count for display.
type Metrics={monthly:number|null,investment:number|null,downside:number|null}
function comparePayback(a:Metrics,b:Metrics){
 const missingA=a.investment==null||a.monthly==null||a.monthly<=0
 const missingB=b.investment==null||b.monthly==null||b.monthly<=0
 if(missingA||missingB)return Number(missingA)-Number(missingB)
 const left=a.investment!*b.monthly!,right=b.investment!*a.monthly!
 if(Number.isSafeInteger(left)&&Number.isSafeInteger(right))return left-right
 const delta=BigInt(a.investment!)*BigInt(b.monthly!)-BigInt(b.investment!)*BigInt(a.monthly!)
 return delta<0n?-1:delta>0n?1:0
}
function descending(a:number|null,b:number|null){
 return a==null||b==null?Number(a==null)-Number(b==null):b-a
}
export function comparePriority(priority:Priority,a:Metrics,b:Metrics){
 const diff=priority==='payback'?comparePayback(a,b):priority==='downside'?descending(a.downside,b.downside):0
 return diff||descending(a.monthly,b.monthly)
}
