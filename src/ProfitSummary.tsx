import {type Plan} from './types'
import {amount,yuan,type MoneyPlan} from './project'

export function ProfitSummary({plans,reason,checked,map=false}:{plans:(MoneyPlan|Plan)[],reason:string,checked:number,map?:boolean}){
 const first=plans[0],e=first?.earnings
 return <section className="earning-summary" aria-label="盈利推荐">
   <header><h2>盈利优先 · {first?.ids.join(' + ')||'暂缓开店'}</h2><small>{map?'含路线样本':'独立比铺 · 路线未核实'} · 比较 {checked} 组</small></header>
   {!e?<p role="status">{reason}</p>:<>
     <dl>{[['分流后月结余',yuan(e.monthly)],['预计月营收',yuan(e.revenue)],['合计月租',yuan(first.rent)],
       ['静态回本期',e.payback==null?'待补充':amount(e.payback)+' 个月'],['首年资金缺口',yuan(e.gap)],['建议备款',yuan(e.needed)]].map(([k,v])=>
       <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
     {plans.length>1&&<details><summary>对比备选组合</summary>
       <div className="v5-scroll"><table><thead><tr><th>组合</th><th>月结余</th><th>建议备款</th><th>回本（月）</th></tr></thead>
       <tbody>{plans.map(x=><tr key={x.ids.join('/')}><td>{x.ids.join(' + ')}</td><td>{yuan(x.earnings?.monthly)}</td><td>{yuan(x.earnings?.needed)}</td><td>{amount(x.earnings?.payback)}</td></tr>)}</tbody></table></div>
     </details>}
     <p>按已确认的订单、分流和成本假设估算。各店资金缺口分别计算后相加，回本期按合计一次性投入除以稳定月结余计算。</p>
   </>}
 </section>
}
