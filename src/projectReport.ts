import {profileFor} from './types'
import {projectYear,reviewFor} from './forecast'
import {funding} from './businessMath'
import {marketLine,openingLines} from './businessPlan'
import {competitorSummary} from './competitorComparison'
import {selectionReport} from './selectionReport'
import {flowCoverageLine} from './flowReview'
import {preparationLines} from './preparation.ts'
import {exitLines} from './exitFinance'
import type {SiteScore} from './scoreSites'
import {checkNames,checkStates,type CheckKey} from './opening'
import {compareFlow,assessmentText,independentRanking,amount,availabilityLabels,costFields,demographicLabels,groups,ages,mean,metrics,periodText,ratioText,today,weekend,yuan,type Project} from './project'

export function download(file:string,content:string){
 const ext=file.split('.').at(-1)
 const mime=ext==='json'?'application/json':ext==='csv'?'text/csv':'text/markdown'
 const url=URL.createObjectURL(new Blob([content],{type:mime+';charset=utf-8'}))
 const a=document.createElement('a')
 a.href=url;a.download=file.replace(/[\\/:*?"<>|]/g,'-')
 document.body.append(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
const safe=(v:string)=>v.replace(/[|<>\r\n\\\[\]*\x60]/g,' ')
export function projectReport(p:Project,append=false,scores?:SiteScore[]){
 const rows=metrics(p)
 const asOf=today()
 const lines=[(append?'## 项目经营附录 · ':'# 选址经营决策书 · ')+safe(p.name),
    safe(p.city)+' · '+safe(p.area)+' · '+safe(profileFor(p).name)+' · '+(p.demo?'合成演示，金额与客流仅供试算。':'用户录入资料，签约前请核实。'),
    ...(p.customProfile?['自定义业态 · '+profileFor(p).from+' → '+profileFor(p).to+'，竞品关键词 '+safe(p.customProfile.rival)+'，周边配套 '+p.customProfile.amenities.join('、')+'。默认权重为覆盖 '+p.customProfile.priorities.coverage+'、配套 '+p.customProfile.priorities.amenities+'、竞争 '+p.customProfile.priorities.competition+'。']:[]),
    '月租预算 '+yuan(p.budget)+'，最多开 '+p.count+' 家。'+(p.summary?'上次路线测算 '+safe(p.summary)+'。':'尚未核对步行路线。'),
    '经营目标 · 回本期 '+(p.goals.months??'未设')+' 个月，资金上限 '+(p.goals.cash==null?'未设':yuan(p.goals.cash))+'，最低客流 '+(p.goals.minFlow??'未设')+' 人次 / 15 分钟，同业上限 '+(p.goals.maxRivals??'未设')+' 家。',
    ...selectionReport(p,scores),
    '## 开店资金与静态回本',
    '按日订单假设的 80%、100%、120% 估算三档月结余。年回报率按 12 个月结余除以一次性投入。可退押金单列，不计入回本成本。',
    '|铺位|月租|一次投入|启动资金|保本单/日|基准月结余|基准回本|年回报率|','|---|---:|---:|---:|---:|---:|---:|---:|']
 for(const {shop:s,finance:f} of rows){
   lines.push('|'+[s.id+' '+safe(s.name),yuan(s.rent),yuan(funding(s).investment),yuan(funding(s).capital),f?f.breakEven??'无法保本':'待核',yuan(f?.base),periodText(f),ratioText(f?.annualRoi?.[1])].join('|')+'|')
 }
 if(p.markets.length){
    lines.push('## 商圈数据','各项按记录中的统计范围解读，不直接折算为订单。')
    for(const m of p.markets)lines.push('- '+marketLine(m))
 }
 if(!append&&p.applied?.rules.profit){
   const {plans,reason}=independentRanking(p,p.applied.rules)
   lines.push('## 盈利优先 · 独立比铺',reason||'未核实真实路线，按分流后稳定月结余排序。')
   for(const {ids,earnings:e} of plans.slice(0,3))lines.push('- '+ids.join(' + ')+'　预计月营收 '+yuan(e.revenue)+'，月结余 '+yuan(e.monthly)+'，首年缺口 '+yuan(e.gap)+'，建议备款 '+yuan(e.needed)+'，静态回本（月） '+amount(e.payback))
 }
 if(p.applied){
   const {rules:r,at,ids}=p.applied
   lines.push('已采用筛选 · '+at+' · 单店通过 '+(ids.join('、')||'无')+'。组合另受店数与总预算限制。',
      [r.availableOnly?'仅确认在租':'排除不可租、已出租及失效的铺位',...(r.profit&&r.maxNeeded!=null?['建议备款合计不超过 '+yuan(r.maxNeeded)]:[]),r.maxPayback==null?'不限回本期':'回本期不超过 '+r.maxPayback+' 个月',r.maxCapital==null?'不限启动资金':(r.fullCapital?'完整开店资金':'基础启动资金')+'合计不超过 '+yuan(r.maxCapital),r.weighted?'按起点共同时段客流加权':'未采用客流加权'].join('，')+'。')
 }
 if(p.shops.length>=2&&p.flow.some(x=>x.kind==='shop')){
   const fair=compareFlow(p.flow,p.shops.map(x=>x.id))
   lines.push('## 门前客流 · 共同时段对比',fair.common.length?'按工作日、周末分别匹配 15 分钟起始时段，各时段均值等权计算。共同采样 '+fair.common.length+' 个时段。':'没有共同时段，请先补采。未记录的时段不按零人次计算。')
   for(const row of fair.rows)lines.push('- '+row.id+' · '+(row.value==null?'待补采':amount(row.value)+' 人次 / 15 分钟')+
     '，可比 '+row.count+' / '+row.observed+' 次，'+row.dates.length+' 天。'+(row.missing.length?'待补采 '+row.missing.slice(0,8).join('、')+(row.missing.length>8?' 等 '+row.missing.length+' 个时段':'')+'。':''))
 }
 const origins=p.flow.filter(x=>x.kind==='origin'&&x.date<=asOf)
 if(origins.length)lines.push('## 起点采样','共 '+origins.length+' 条起点记录，仅同日同时段的可比记录用于加权。未采集的时段不计为零。',
    ...[...new Set(origins.map(x=>x.id))].sort().map(id=>{
      const list=origins.filter(x=>x.id===id)
      return '- '+id+' · '+list.length+' 次，平均 '+amount(mean(list))+' 人次 / 15 分钟。来源 '+safe([...new Set(list.map(x=>x.source))].join('、'))+'。'
    }))

 for(const {shop:s,finance:f,risks,audience} of rows){
    lines.push('## '+s.id+' '+safe(s.name)+' · '+availabilityLabels[s.availability??'unknown'],
     (s.address?'地址 '+safe(s.address)+' · ':'')+'500 米内同业 '+(s.rivals==null?'待核实':s.rivals+' 家')+' · 等待 '+(s.waiting==null?'待核实':s.waiting+' 秒')+'。',
     '报价来源 '+safe(s.source??'待核实')+' · '+(s.date??'日期待补充')+' · 建筑面积 '+amount(s.area)+' ㎡ · 租期 '+amount(s.lease)+' 个月。',
     Object.entries(costFields).map(([k,label])=>label+' '+yuan(s[k as keyof typeof costFields])).join('，')+'。',
     '预计每日 '+(s.orders??p.ops.orders)+' 单，客单价 '+yuan(s.price??p.ops.price)+'，单均变动成本 '+yuan(s.variable??p.ops.variable)+'，其他月固定支出 '+yuan(s.fixed??p.ops.fixed)+'，营业 '+(s.days??p.ops.days)+' 天。')
    if(s.validUntil||s.sourceUrl)lines.push('报价有效期 '+(s.validUntil??'未注明')+'，原始链接 '+safe(s.sourceUrl??'未提供')+'。')
    lines.push(...openingLines(p,s))
    for(const k of Object.keys(s.checks??{}) as CheckKey[]){
      const row=s.checks![k]!
      lines.push('- '+checkNames[k]+' · '+checkStates[row.status]+' · '+row.date+' '+safe(row.note??''))
    }
    const history=p.quotes.filter(x=>x.id===s.id)
    if(history.length)lines.push('### 报价历史',...history.map(q=>'- '+(q.date??'日期待核')+' · '+safe(q.source??'来源待核')+' · '+yuan(q.rent)+' '+(q.availability?availabilityLabels[q.availability]:'')+
       (q.payment?' · '+safe(q.payment):'')+(q.validUntil?' · 有效至 '+q.validUntil:'')+(q.sourceUrl?' · '+safe(q.sourceUrl):'')))
    if(f)lines.push('保守 / 基准 / 乐观月结余 '+[f.conservative,f.base,f.optimistic].map(yuan).join(' / ')+'。回本期 '+[0,1,2].map(i=>periodText(f,i)).join(' / ')+'。年回报率 '+[0,1,2].map(i=>ratioText(f.annualRoi?.[i])).join(' / ')+'。')
    lines.push(safe(flowCoverageLine(p,s.id)))
    const list=p.flow.filter(x=>x.kind==='shop'&&x.id===s.id&&x.date<=asOf)
    const dates=[...new Set(list.map(x=>x.date))].sort()
    if(list.length){
       lines.push('客流 · '+list.length+' 次采样，平均 '+amount(mean(list))+' 人次 / 15 分钟。工作日 '+amount(mean(list.filter(x=>!weekend(x.date))))+'，周末 '+amount(mean(list.filter(x=>weekend(x.date))))+'。来源 '+safe([...new Set(list.map(x=>x.source))].join('、'))+'。',
        '日均趋势（最近 14 个采样日） · '+dates.slice(-14).map(day=>day+' '+amount(mean(list.filter(x=>x.date===day)))).join('，'))
    }
    if(audience)lines.push('画像来源 '+safe(audience.source)+' · '+audience.date+' · '+safe(audience.period??'时段未注明')+' · 样本量 '+amount(audience.sampleSize)+' · 均次消费 '+yuan(audience.spend)+'。'+[...ages,...groups].filter(k=>audience[k]!=null).map(k=>demographicLabels[k]+ratioText(audience[k])).join('，'))
    const year=projectYear(s,p.ops),review=reviewFor(p,s.id)
    lines.push('资金细项 · 首批进货 '+yuan(s.stock)+'，预付租金 '+yuan(s.prepaid)+'，开业推广 '+yuan(s.promotion)+'，周转储备 '+yuan(s.reserve)+'。',
       '完整开店资金 '+yuan(funding(s).fullCash)+'，首年额外缺口 '+yuan(year.gap)+'，建议备款 '+yuan(year.needed)+'。',
       '自定分流 '+(s.loss??0)+'%，稳定月结余 '+yuan(year.stable?.profit)+'。')
    if(s.stress)lines.push('已采用压力假设 · 第 '+s.stress.from+' 月涨租 '+s.stress.rentRise+'%，月新增人工 '+yuan(s.stress.labor)+'，单均成本涨幅 '+s.stress.unitRise+'%，税费占营收 '+s.stress.tax+'%。')
    if(year.needed!=null)lines.push('前 12 个月订单达成率（%） '+year.input.curve.join(' / ')+'。','每月净现金流（元） '+year.months.map(m=>amount(m.net)).join(' / ')+'。')
    if(s.exitPlan)lines.push('### 提前退租试算',...exitLines(p,s))
    if(s.preparation)lines.push(...preparationLines(p,s,'### 开店筹备'))
    if(review.launch||review.rows.length){
       lines.push('### 经营复盘','开业预测 '+(review.launch?.start??'未保存')+'，开业后累计利润 '+(review.launch?yuan(review.total):'待核')+'，回本进度 '+ratioText(review.progress)+'。'+(review.missed?'缺 '+review.missed+' 个月，累计值只包含已录入记录。':''))
       for(const {actual:a,forecast:pred,diff} of review.rows)lines.push('- '+a.month+'　'+a.orders+' 单，营业额 '+yuan(a.revenue)+'，总成本 '+yuan(a.cost)+'，实际利润 '+yuan(a.profit)+'，预测 '+yuan(pred?.profit)+'，差额 '+yuan(diff)+'。')
    }
    lines.push('押付方式 '+safe(s.payment??'待核')+'，到店实勘 '+p.visits.filter(v=>v.id===s.id).length+' 次。')
    for(const v of p.visits.filter(v=>v.id===s.id))for(const row of v.assessments??[]){
       lines.push('- '+v.date+' '+v.time+' '+safe(v.source)+' · '+safe(assessmentText(row)))
    }
    if(p.surveys.some(a=>a.id===s.id))lines.push(safe(competitorSummary(p,s.id)))
    for(const x of p.surveys.filter(a=>a.id===s.id))lines.push('- 竞品 '+safe(x.name)+(x.branchId?' · '+safe(x.branchId):'')+' · '+(x.status??'状态待核实')+' · '+amount(x.distance)+' 米 · '+x.date+' '+safe(x.source)+' '+safe(x.product??'')+' '+safe(x.review??'')+'，价格 '+yuan(x.price)+'，排队 '+amount(x.queue)+' 人，'+(x.sales==null?'销量待核':safe(x.period!)+' '+x.sales+' 单')+'。')
    if(s.note)lines.push('现场备注 · '+safe(s.note))
    for(const x of risks)lines.push('- '+x.level+' · '+x.title+'。'+x.text)
 }
 lines.push('## 签约前复核','- 核实招租、产权、转让费、物业费和押金返还条件。','- 在高峰和低峰重复观察门前客流、入口与排队。','- 静态回本采用稳定单量。现金流另计自定达成率、分流和预付抵扣，未计融资，税费仅按填写的比例估算。人次与样本路线均不能直接推算订单。')
 return lines.join('\n\n').replace(/\|\n\n\|/g,'|\n|')
}

// Printing the server's export text, not the viewport, keeps live geodata out of the PDF.
export function printText(text:string) {
  const frame = document.createElement('iframe')
  frame.title='打印选址决策书'
  frame.style.cssText='position:fixed;width:1px;height:1px;bottom:0;right:0;border:0;'
  document.body.appendChild(frame)
  const doc = frame.contentDocument!
  doc.title=text.split('\n')[0].replace(/^#+\s*/, '')||'顺路开店 · 决策报告'
  const style = doc.createElement('style')
  style.textContent='@page{size:A4;margin:15mm}body{font:11pt/1.65 "Microsoft YaHei",sans-serif;color:#20342d;overflow-wrap:anywhere}h1,h2{color:#087f63;break-after:avoid}h1{font-size:22pt;border-bottom:2px solid;padding-bottom:6mm}h2{font-size:15pt;margin:6mm 0 2mm}p{margin:2mm 0;break-inside:avoid}ul{columns:2;padding-left:16pt;font-size:10pt;column-gap:10mm}li,tr{break-inside:avoid}table{border-collapse:collapse;font-size:10pt;text-align:right;width:100%;margin:3mm 0}th,td{padding:4pt;border-bottom:1px solid #c9d9d1}th:first-child,td:first-child{text-align:left}th{color:#087f63}thead{display:table-header-group}'
  doc.head.appendChild(style)
  let table: HTMLTableElement|null=null, list: HTMLUListElement|null=null
  for (const line of text.split('\n')) {
    if (line.startsWith('|')) {
      const cells = line.slice(1,-1).split('|').map(c=>c.trim())
      if (cells.every(c=>/^:?-+:?$/.test(c))) continue
      const heading = !table
      if (!table) table=doc.body.appendChild(doc.createElement('table'))
      const row = heading ? table.createTHead().insertRow() : (table.tBodies[0] || table.createTBody()).insertRow()
      for (const cell of cells) row.appendChild(doc.createElement(heading?'th':'td')).textContent=cell
      continue
    }
    table=null
    if (line.startsWith('- ')) {
      if (!list) list=doc.body.appendChild(doc.createElement('ul'))
      list.appendChild(doc.createElement('li')).textContent=line.slice(2)
      continue
    }
    list=null
    if (!line) continue
    const el=doc.createElement(line.startsWith('## ')?'h2':line.startsWith('# ')?'h1':'p')
    el.textContent=line.replace(/^#+ /,'')
    if (el.textContent==='单店经营门槛' && text.includes('## 情境变化')) el.style.breakBefore='page'
    doc.body.appendChild(el)
  }
  const view=frame.contentWindow!
  view.onafterprint=()=>setTimeout(()=>frame.remove(),100)
  setTimeout(()=>frame.remove(),180000)
  view.focus()
  view.print()
}
