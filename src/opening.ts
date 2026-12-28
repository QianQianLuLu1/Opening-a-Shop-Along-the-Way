import type {Project,Shop} from './project'
import type {Industry} from './types'
import {cents,investmentWindow,shopFinance} from './businessMath'

export const checkNames={
 title:'产权与出租授权',use:'房屋用途',fire:'消防与疏散',license:'经营许可与办证',
 power:'供电容量',drain:'给排水',exhaust:'排烟与油烟处理',cold:'冷链与储藏',pharmacy:'药品经营条件'
}
export type CheckKey=keyof typeof checkNames
export const checkStates={pending:'待核实',passed:'已符合',failed:'不符合',exempt:'不适用'}
export type Checks=Partial<Record<CheckKey,{status:keyof typeof checkStates,date:string,note?:string}>>
export const checkHelp:Record<CheckKey,string>={
 title:'核对产权人、转租授权与租赁期限。',use:'向物业和属地部门确认该地址允许计划中的经营活动。',
 fire:'核对疏散通道、消防设施及装修报审要求。',license:'向属地主管部门核实办证条件和所需材料。',
 power:'把设备同时运行的功率与现有容量对照，问清增容费用。',drain:'检查进水、排污、隔油和防水条件。',
 exhaust:'确认烹饪方式、专用烟道与排放许可。无此要求时选不适用。',cold:'核实冷柜空间、温控、备用电源与储存要求。',
 pharmacy:'核对药品经营许可、人员资质与储存分区。'
}
export function requiredChecks(industry:Industry,custom=false):CheckKey[]{
 const base:CheckKey[]=['title','use','fire','license','power']
 if(custom)return Object.keys(checkNames) as CheckKey[]
 if(industry==='pharmacy')return [...base,'pharmacy','cold']
 if(industry==='convenience')return [...base,'cold','drain']
 if(industry==='fruit')return [...base,'drain','cold']
 return [...base,'drain','exhaust','cold']
}
export function reviewState(p:Project,s:Shop){
 const keys=requiredChecks(p.industry,!!p.customProfile)
 const failed=keys.filter(k=>s.checks?.[k]?.status==='failed')
 const pending=keys.filter(k=>!s.checks?.[k]||s.checks[k]?.status==='pending')
 return {keys,failed,pending}
}
export function openingNumbers(p:Project,s:Shop){
 const f=shopFinance(s.id,s.rent??0,p.ops,s)
 const breakEven=s.rent==null?null:f.breakEven
 const walkIn=breakEven==null||s.delivery==null?null:Math.max(0,breakEven-s.delivery)
 const conversion=walkIn==null||!s.passers?null:walkIn*100/s.passers
 const months=s.rentMonths??p.goals.months
 const paybackCap=months!=null&&f.investment!=null?investmentWindow(f,s,{maxPayback:months}).ceiling/100:null
 const incomeCap=(cents(f.maxRent)-cents(s.targetNet??0))/100
 const limit=Math.min(incomeCap,paybackCap??Infinity,p.budget)
 const incomplete=months!=null&&paybackCap==null
 const offer=incomplete||limit<0?null:limit
 const reduce=offer==null||s.rent==null?null:Math.max(0,cents(s.rent)-cents(offer))/100
 return {breakEven,walkIn,conversion,months,paybackCap,incomeCap,incomplete,maxRent:f.maxRent,offer,reduce}
}
