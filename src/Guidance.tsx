import {useState} from 'react'
import {segment} from './motion'
import {ArrowRight,Check,ClipboardList,X} from 'lucide-react'
import {amount,compareFlow,missingCosts,today,unavailable,yuan,type Goals,type Measurement,type Project} from './project'
import {openDialog,selectSite,useProjects} from './projectStore'

export function Steps({step}:{step:number}){
 return <ol className="guide-path" aria-label="选址步骤">{['商圈业态','资金目标','录入铺位','核对结果'].map((name,i)=>
  <li key={name} aria-current={i===step?'step':undefined} className={i<=step?'reached':''}>
    <span>{i<step?<Check size={14}/>:i+1}</span>{name}</li>)}</ol>
}

export function NextStep({rows,goals}:{rows:Measurement[],goals:Goals}){
 const id=useProjects(x=>x.selected)
 const row=rows.find(m=>m.shop.id===id)??rows[0]
 const missing=rows.filter(m=>!m.finance)
 const limits={maxCapital:goals.cash,maxPayback:goals.months}
 const pending=rows.filter(m=>m.finance&&!unavailable(m.shop)&&missingCosts(m.shop,limits).length)
 const target=pending.find(m=>m===row)??pending[0]
 return <section className="guide-steps v5-panel">
   <div className="v5-line"><Steps step={row?.finance?3:2}/><button className="v5-text" onClick={()=>useProjects.setState({guiding:undefined})}>收起引导 <X size={14}/></button></div>
   {!row?<p>添加第一处铺位或导入表格。只填名称和月租，就能用项目的经营假设试算。</p>:<>
     {row.finance&&<p><b>{row.shop.id} · {row.shop.name}</b>　按当前假设，{row.finance.breakEven==null?'无法保本':'每天 '+amount(row.finance.breakEven)+' 单保本'}，基准月结余 <strong>{yuan(row.finance.base)}</strong>。{row.finance.capital!=null&&<>基础启动资金 {yuan(row.finance.capital)}。</>}请核对预计订单与成本。</p>}
     {target&&<div className="v5-line guide-costs">
       <span>{target.shop.id} 按当前目标筛选还缺{missingCosts(target.shop,limits).join('、')}。没有这项费用请填 0。</span>
       <button className="v5-text" onClick={()=>openDialog('shop',target.shop.id)}>补齐 {target.shop.id} 开店费用 <ArrowRight size={15}/></button>
     </div>}
     <div className="v5-line"><span>{rows.length} 处候选 · {missing.length?'还有 '+missing.length+' 处缺少月租':'已录入全部月租'}</span>
       <div className="v5-actions">
        {missing.length>0&&<button className="v5-text" onClick={()=>openDialog('shop',missing[0].shop.id)}>补充 {missing[0].shop.id} 月租</button>}
        <button className="v5-btn" onClick={()=>openDialog('rules')}>修改经营假设</button>
        <button className="v5-btn main" disabled={missing.length===rows.length} onClick={()=>openDialog('preview','profit')}>核对盈利推荐 <ArrowRight size={16}/></button>
       </div>
     </div>
   </>}
 </section>
}

export function ComparableTraffic({p,ids}:{p:Project,ids:string[]}){
 const [day,pickDay]=useState('all'),[time,pickTime]=useState('')
 const asOf=today()
 const times=[...new Set(p.flow.filter(f=>f.kind==='shop'&&ids.includes(f.id)&&f.date<=asOf).map(f=>f.time))].sort()
 const chosen=times.includes(time)?time:''
 const {rows,common}=compareFlow(p.flow,ids,day,chosen)
 if(ids.length<2)return null
 const peak=Math.max(1,...rows.map(x=>x.value??0))
 const tasks=rows.filter(x=>x.missing.length)
 return <section className="fair-traffic" aria-label="同时间段客流对比">
   <div className="v5-line"><h3>同时间段客流对比</h3><div className="v5-actions">
    <select value={day} aria-label="对比日期类型" onChange={e=>pickDay(e.target.value)}>
      <option value="all">全部日期</option><option value="weekday">工作日</option><option value="weekend">周末</option>
    </select>
    <select value={chosen} aria-label="对比时段" onChange={e=>pickTime(e.target.value)}>
      <option value="">全部时段</option>{times.map(t=><option key={t}>{t}</option>)}
    </select>
   </div></div>
   <p>{common.length?'共同采样 '+common.length+' 个时段。工作日与周末分开计算，各时段均值等权平均。':'尚无共同采样时段。请补采相同日期类型、相同起始时间的 15 分钟记录。'}</p>
   {rows.map(row=><div className="traffic-line" key={row.id}>
     <span>{row.id} · {p.shops.find(x=>x.id===row.id)?.name}</span>
     <div><i style={segment((row.value??0)/peak)}/></div>
     <b>{row.value==null?'待补采':amount(row.value)+' 人次'}</b>
     <small>可比 {row.count} / {row.observed} 次 · {row.dates.length} 天</small>
   </div>)}
   {common.length>0&&<details><summary>查看采样日期与共同时间</summary><p>{common.join('、')}</p>
     {rows.map(x=><p key={x.id}>{x.id} · {x.dates.join('、')}</p>)}</details>}
   {tasks.length>0&&<div className="traffic-tasks"><b><ClipboardList size={16}/>待补采 · 手机实勘按同一项目的记录列出缺失时段</b>
     {tasks.map(x=><div className="v5-line" key={x.id}><span>{x.id}　{x.missing.slice(0,6).join('、')}{x.missing.length>6?' 等 '+x.missing.length+' 个时段':''}</span>
       <button className="v5-text" onClick={()=>{selectSite(x.id);openDialog('flow','sample/'+x.missing[0].slice(-5))}}>补录 {x.id} 客流</button></div>)}
   </div>}
 </section>
}
