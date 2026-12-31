import {useState} from 'react'
import {ArrowDownToLine} from 'lucide-react'
import {businessCaseFor,businessCaseMarkdown} from './businessCases'
import {amount,ratioText,yuan,type Project} from './project'
import {download} from './projectReport'
import './businessCases.css'

export default function BusinessCaseCard({p,id}:{p:Project,id:string}){
 const [preview,show]=useState(false)
 const card=businessCaseFor(p,id)
 const title=p.demo?'模拟经营案例':'匿名经营案例'
 if(!card)return <section className="v5-panel business-case" aria-label={title}>
   <h2>{title}</h2>
   <p>锁定本店的开业预测，并填写至少一个已结束经营月份的月报，即可查看案例。仅统计从开业当月到上月的记录。</p>
 </section>
 const content=preview?businessCaseMarkdown(card):null
 return <section className="v5-panel business-case" aria-label={title}>
   <div className="v5-line">
     <h2>{title} · {card.store}</h2>
     <span className="v5-muted">{card.demo?'合成演示，仅供练习，不提供案例下载':'用户自报，未经独立核实'}</span>
   </div>
   <p>{card.timing}。从开业当月算到上月，已收录 {card.months.length} 个月，缺 {card.missed} 个月。仅统计有月报的月份。</p>
   <dl>
     <div><dt>累计实际利润</dt><dd className={card.total<0?'v5-loss':''}>{yuan(card.total)}</dd></div>
     <div><dt>实际减预测</dt><dd className={card.diff<0?'v5-loss':''}>{yuan(card.diff)}</dd></div>
     <div><dt>回本进度</dt><dd>{card.progress==null?'零投入，无法计算':ratioText(card.progress)}</dd></div>
     <div><dt>累计订单</dt><dd>{amount(card.orders)} 单</dd></div>
     <div><dt>亏损月数</dt><dd>{card.losses} 个月</dd></div>
   </dl>
   <details className="v5-fold">
     <summary>按开业后月份查看</summary>
     <div className="v6-table"><table aria-label="匿名案例月度对照">
       <thead><tr><th>开业后月份</th><th>订单</th><th>预测利润</th><th>实际利润</th><th>实际减预测</th></tr></thead>
       <tbody>{card.months.map(row=><tr key={row.month}>
         <td>第 {row.month} 月</td><td>{amount(row.orders)}</td><td>{yuan(row.forecast)}</td>
         <td className={row.profit<0?'v5-loss':''}>{yuan(row.profit)}</td>
         <td className={row.diff<0?'v5-loss':''}>{yuan(row.diff)}</td>
       </tr>)}</tbody>
     </table></div>
   </details>
   {!card.demo&&<>
     <button type="button" className="v5-btn" aria-expanded={preview} onClick={()=>show(!preview)}>
       {preview?'收起案例预览':'预览脱敏案例'}
     </button>
     {content&&<div className="business-case-preview">
       <p>下方是文件全文。已去除店名、位置和实际日期，仍含经营金额与订单。请确认有权使用这些数据。下载只保存在本机。</p>
       <pre tabIndex={0} aria-label="案例文件全文">{content}</pre>
       <button type="button" className="v5-btn main" onClick={()=>download('匿名经营案例.md',content)}>
         <ArrowDownToLine size={16}/>下载案例 Markdown
       </button>
     </div>}
   </>}
 </section>
}
