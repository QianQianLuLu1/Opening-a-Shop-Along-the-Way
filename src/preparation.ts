import {checkNames,reviewState} from './opening'
import {dateOf,quoteAlert,quoteWarning,today,unavailable,type Project,type Shop} from './project'
import type {Industry} from './types'

export const preparationNames={
 contract:'核对租约',license:'办理证照',fitout:'装修验收',equipment:'设备采购',
 staff:'招聘培训',trial:'试营业',review:'首月复盘'
} as const
export type PreparationKey=keyof typeof preparationNames
export type PreparationProgress=Partial<Record<PreparationKey,{done:boolean,due?:string}>>
const keys=Object.keys(preparationNames) as PreparationKey[]

const equipment:Record<Industry|'custom',string>={
 coffee:'确认咖啡机功率、净水滤芯和制冰机排水，再核对安装报价。',
 tea:'核对制冰机产量、冷藏容量和封口机尺寸，试做一轮高峰订单。',
 convenience:'验收冷柜温度和货架间距，测试收银、扫码与盘点。',
 restaurant:'核对灶具功率和烟道条件，试运行排烟、隔油和清洗设备。',
 fastfood:'确认保温与冷藏设备容量，演练午高峰打包和出餐。',
 bakery:'核对烤箱供电、醒发设备及进场尺寸，试烤并记录耗时。',
 pharmacy:'按储存要求核对温湿度监测设备与冷藏设施，留存验收记录。',
 fruit:'测试冷柜、电子秤和标签机，核对到货验收与分拣工具。',
 custom:'列出关键设备的功率和进场尺寸，核对交付、安装与保修。'
}

function taskNotes(p:Project):Record<PreparationKey,string>{
 return {
  contract:'确认出租授权、租期、租金递增、押金退还和提前解约条款。',
  license:'向属地主管部门确认场地要求，办妥所需证照并核对有效期。',
  fitout:'施工前核对报审要求，交付时验收水电、消防和动线。',
  equipment:equipment[p.customProfile?'custom':p.industry],
  staff:p.industry==='pharmacy'&&!p.customProfile?'核对执业药师等岗位资质，排班并演练交接。':'确定岗位和班次，演练高峰接待、收银和交接。',
  trial:'确认具备营业条件后小范围试营，记录订单、等待时间和损耗。',
  review:'在「经营复盘」录入首月收支，对照预测核对订单和成本。'
 }
}

// An explicit undone row survives a round trip through a field pack. Deleting
// the row would make "undo completion" indistinguishable from an older project.
export function updatePreparation(p:Project,id:string,key:PreparationKey,change:{done:boolean}|{due:string}):Project{
 const shop=p.shops.find(x=>x.id===id)
 if(!shop)throw Error('未找到筹备铺位')
 const row={done:false,...shop.preparation?.[key]}
 if('done' in change)row.done=change.done
 else if(change.due)row.due=dateOf(change.due)
 else delete row.due
 const updated={...shop,preparation:{...shop.preparation,[key]:row}}
 return {...p,shops:p.shops.map(x=>x===shop?updated:x)}
}

export function preparationStatus(p:Project,s:Shop,asOf=today()){
 const notes=taskNotes(p)
 const rows=keys.map(key=>{
  const {done=false,due}=s.preparation?.[key]??{}
  const status=done?'已完成':!due?'待安排':due<asOf?'已逾期':due===asOf?'今天到期':'待完成'
  return {key,name:preparationNames[key],note:notes[key],done,due,status}
 })
 const open=rows.filter(r=>!r.done)
 const done=rows.length-open.length
 const overdue=open.filter(r=>r.status==='已逾期').length
 const dueToday=open.filter(r=>r.status==='今天到期').length
 const progress=['已完成 '+done+' / '+rows.length+' 项',overdue&&overdue+' 项逾期',dueToday&&dueToday+' 项今天到期'].filter(Boolean).join(' · ')
 const {failed,pending}=reviewState(p,s)
 const alert=quoteAlert(p,s,asOf)
 const blocked=failed.length>0||unavailable(s,asOf)||!!alert
 const urgent=open.filter(r=>r.due&&r.due<=asOf).sort((a,b)=>a.due!.localeCompare(b.due!))[0]
 const next=urgent??open[0]
 let action:string
 if(failed.length)action=failed.map(k=>checkNames[k]).join('、')+'不符合要求。暂停不可退支出，先复核整改条件。'
 else if(alert)action=alert+'。先核对出租状态和报价，再安排支出。'
 else if(blocked)action='铺位不可租或报价已失效。暂停不可退支出，先复核出租状态。'
 else if(pending.length)action='还有 '+pending.length+' 项开店条件待核实，先确认「'+checkNames[pending[0]]+'」。'
 else if(!s.preparation?.contract?.done&&(s.availability!=='available'||s.rent==null||!s.source||quoteWarning(s,p.reviewDays,asOf)))
   action='签约前先核实出租状态、月租、报价来源和日期。'
 else if(next)action='下一步先处理「'+next.name+'」'+(next.due?'，截止日为 '+next.due:'')+'。'
 else action='筹备清单已完成。后续按月记录实际经营情况。'
 return {rows,done,overdue,dueToday,progress,action,blocked}
}

export function preparationLines(p:Project,s:Shop,heading='## 开店筹备进度'):string[]{
 const {progress,action,rows}=preparationStatus(p,s)
 return [heading,progress+'。'+action,
   ...rows.map(r=>'- '+r.name+' · '+r.status+(r.due?' · 截止 '+r.due:''))]
}
