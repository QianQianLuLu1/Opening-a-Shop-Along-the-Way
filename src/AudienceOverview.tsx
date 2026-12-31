import {ages,amount,demographicLabels,groups,ratioText,today,yuan,type Audience,type Project} from './project'
import {cents} from './businessMath'
import {openDialog,selectSite,useProjects} from './projectStore'
import {standAlone} from './store'
import FeedBindings from './FeedBindings.tsx'
import './sampleEvidence.css'

function Distribution({a,keys,title}:{a:Audience,keys:typeof groups|typeof ages,title:string}){
 return <section>
   <h4>{title}</h4>
   {a[keys[0]]==null?<small>本次未提供</small>:keys.map(k=>
     <div className="survey-share" key={k}>
       <span>{demographicLabels[k]}</span>
       <i aria-hidden="true"><i style={{width:a[k]+'%'}}/></i>
       <span>{ratioText(a[k])}</span>
     </div>
   )}
 </section>
}

export default function AudienceOverview({p}:{p:Project}){
 const selected=useProjects(s=>s.selected)
 const site=p.shops.find(s=>s.id===selected)??p.shops[0]
 const current=p.audience.find(x=>x.id===site?.id)
 const a=current&&current.date<=today()?current:undefined
 const price=site?.price??p.ops.price
 const difference=a?.spend==null?null:(cents(price)-cents(a.spend))/100
 return <section className="audience-overview" aria-label="客群与消费">
   <FeedBindings p={p} kind="audience"/>
   <div className="v5-line">
     <h3>调查消费与定价{p.demo?' · 模拟':''}</h3>
     <div className="v5-actions">
       {site&&<select aria-label="查看铺位画像" value={site.id} onChange={e=>selectSite(e.target.value)}>
         {p.shops.map(s=><option key={s.id} value={s.id}>{s.id} · {s.name}</option>)}
       </select>}
       <button type="button" className="v5-btn" onClick={()=>openDialog('sources','audience')}>
         {standAlone?'核对客群表':'更新授权客群'}
       </button>
     </div>
   </div>
   {!site?<p>先添加铺位，再按铺位编号导入匿名调查数据。</p>:
    !a?<p>{current?'调查日期晚于今天，请核实日期后再比较。':'该铺位还没有调查。可填写顾客的年龄、身份占比或均次消费，仅需匿名汇总。'}</p>:
    <>
      <p aria-live="polite">{a.date} · {a.period??'统计时段待补充'} · {a.sampleSize==null?'样本量待补充':'样本量 '+amount(a.sampleSize)+' 份'} · 来源 {a.source}</p>
      <dl>
        <div><dt>调查均次消费</dt><dd>{yuan(a.spend)}</dd></div>
        <div><dt>预计客单价</dt><dd>{yuan(price)}</dd></div>
        <div><dt>客单价与调查值相比</dt><dd data-higher={difference!=null&&difference>0}>
          {difference==null?'待补充':difference===0?'持平':(difference>0?'高出 ':'低于 ')+yuan(Math.abs(difference))}
        </dd></div>
      </dl>
      <div className="survey-distributions">
        <Distribution a={a} keys={groups} title="身份占比"/>
        <Distribution a={a} keys={ages} title="年龄占比"/>
      </div>
      <p>{a.sampleSize==null||!a.period?'建议补齐调查时段和样本量，再核对定价。':''}均次消费仅反映受访样本。请确认消费品类、时段和计价单位一致，避免用调查值直接推算销量。</p>
    </>}
 </section>
}
