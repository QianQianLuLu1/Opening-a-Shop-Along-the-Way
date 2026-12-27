import {profiles} from './types'
import {funding} from './businessMath'
import {amount,availabilityLabels,costFields,demographicLabels,groups,ages,mean,metrics,periodText,ratioText,weekend,yuan,type Project} from './project'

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
export function projectReport(p:Project,append=false){
 const rows=metrics(p)
 const lines=[(append?'## 项目经营附录 · ':'# 选址经营决策书 · ')+safe(p.name),
    safe(p.city)+' · '+safe(p.area)+' · '+profiles[p.industry].name+' · '+(p.demo?'合成演示，金额与客流仅供试算。':'用户录入资料，签约前请核实。'),
    '月租预算 '+yuan(p.budget)+'，最多开 '+p.count+' 家。'+(p.summary?'上次路线测算 '+safe(p.summary)+'。':'尚未核对步行路线。'),
    '经营目标 · 回本期 '+(p.goals.months??'未设')+' 个月，资金上限 '+(p.goals.cash==null?'未设':yuan(p.goals.cash))+'，最低客流 '+(p.goals.minFlow??'未设')+' 人次 / 15 分钟，同业上限 '+(p.goals.maxRivals??'未设')+' 家。',
    '## 开店资金与静态回本',
    '按日订单假设的 80%、100%、120% 估算三档月结余。年回报率按 12 个月结余除以一次性投入。可退押金单列，不计入回本成本。',
    '|铺位|月租|一次投入|启动资金|保本单/日|基准月结余|基准回本|年回报率|','|---|---:|---:|---:|---:|---:|---:|---:|']
 for(const {shop:s,finance:f} of rows){
   lines.push('|'+[s.id+' '+safe(s.name),yuan(s.rent),yuan(funding(s).investment),yuan(funding(s).capital),f?f.breakEven??'无法保本':'待核',yuan(f?.base),periodText(f),ratioText(f?.annualRoi?.[1])].join('|')+'|')
 }
 if(p.applied){
   const {rules:r,at,ids}=p.applied
   lines.push('已采用筛选 · '+at+' · 单店通过 '+(ids.join('、')||'无')+'。组合另受店数与总预算限制。',
      [r.availableOnly?'仅确认在租':'不限出租状态',r.maxPayback==null?'不限回本期':'回本期不超过 '+r.maxPayback+' 个月',r.maxCapital==null?'不限启动资金':'启动资金合计不超过 '+yuan(r.maxCapital),r.weighted?'按起点共同时段客流加权':'未采用客流加权'].join('，')+'。')
 }
 const origins=p.flow.filter(x=>x.kind==='origin')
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
    if(f)lines.push('保守 / 基准 / 乐观月结余 '+[f.conservative,f.base,f.optimistic].map(yuan).join(' / ')+'。回本期 '+[0,1,2].map(i=>periodText(f,i)).join(' / ')+'。年回报率 '+[0,1,2].map(i=>ratioText(f.annualRoi?.[i])).join(' / ')+'。')
    const list=p.flow.filter(x=>x.kind==='shop'&&x.id===s.id)
    const dates=[...new Set(list.map(x=>x.date))].sort()
    if(list.length){
       lines.push('客流 · '+list.length+' 次采样，平均 '+amount(mean(list))+' 人次 / 15 分钟。工作日 '+amount(mean(list.filter(x=>!weekend(x.date))))+'，周末 '+amount(mean(list.filter(x=>weekend(x.date))))+'。来源 '+safe([...new Set(list.map(x=>x.source))].join('、'))+'。',
        '日均趋势（最近 14 个采样日） · '+dates.slice(-14).map(day=>day+' '+amount(mean(list.filter(x=>x.date===day)))).join('，'))
    }
    if(audience)lines.push('画像来源 '+safe(audience.source)+' · '+audience.date+' · 均次消费 '+yuan(audience.spend)+'。'+[...ages,...groups].filter(k=>audience[k]!=null).map(k=>demographicLabels[k]+ratioText(audience[k])).join('，'))
    if(s.note)lines.push('现场备注 · '+safe(s.note))
    for(const x of risks)lines.push('- '+x.level+' · '+x.title+'。'+x.text)
 }
 lines.push('## 签约前复核','- 核实招租、产权、转让费、物业费和押金返还条件。','- 在高峰和低峰重复观察门前客流、入口与排队。','- 以上为静态假设，未计开业爬坡、融资成本及税费变化。人次与样本路线均不能直接推算订单。')
 return lines.join('\n\n').replace(/\|\n\n\|/g,'|\n|')
}

// Printing the server's export text, not the viewport, keeps live geodata out of the PDF.
export function printText(text:string) {
  const frame = document.createElement('iframe')
  frame.title='打印选址决策书'
  frame.style.cssText='position:fixed;width:1px;height:1px;bottom:0;right:0;border:0;'
  document.body.appendChild(frame)
  const doc = frame.contentDocument!
  doc.title='顺路开店 · 扩店决策书'
  const style = doc.createElement('style')
  style.textContent='@page{size:A4;margin:15mm}body{font:11pt/1.65 "Microsoft YaHei",sans-serif;color:#20342d}h1,h2{color:#087f63;break-after:avoid}h1{font-size:22pt;border-bottom:2px solid;padding-bottom:6mm}h2{font-size:15pt;margin:6mm 0 2mm}p{margin:2mm 0;break-inside:avoid}ul{columns:2;padding-left:16pt;font-size:10pt;column-gap:10mm}li,tr{break-inside:avoid}table{border-collapse:collapse;font-size:10pt;text-align:right;width:100%;margin:3mm 0}th,td{padding:4pt;border-bottom:1px solid #c9d9d1}th:first-child,td:first-child{text-align:left}th{color:#087f63}thead{display:table-header-group}'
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
