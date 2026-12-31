import {useRef,useState} from 'react'
import {ReorderGroup,StateSwap} from './Feedback'
import {Download,FileUp,Plus} from 'lucide-react'
import {amount,applyListings,availabilityLabels,csvFile,listingPreview,listingTemplate,type ListingPreview,type Project,yuan} from './project'
import {openDialog,saveProject,say} from './projectStore'
import {download} from './projectReport'

import {publicReferences} from './sourceData'
import {sameMarket,insertRow,today} from './project'
import {standAlone} from './store'
import {useBound} from './projectStore'
import {type Data,distance} from './types'
import {planNotices,planNote} from './marketPlans'
import './marketPlans.css'

function PlanningNotices({p}:{p:Project}){
 const notices=planNotices(p,today())
 if(!notices.length)return <p className="market-plan-hint">有地铁、新住宅或商业项目的公告时，可在「添加商圈数据」中记录规划事项、建设状态和预计落地日期。</p>
 function entry({row,expected,warning,conflict}:typeof notices[number]){
   const tone=conflict?'care':row.planStage==='已取消'?'danger':row.planStage==='已延期'?'care':
     row.verified&&row.planStage==='已落地'?'clear':'unknown'
   return <article key={row.id}>
     <div className="market-plan-title">
       <span className={'v5-pill '+tone}>{row.planStage}</span>
       <strong>{row.planName}</strong>
       <small>{row.planKind} · {row.scope}</small>
     </div>
     <div className="market-plan-dates">公告 {row.date} · {expected}</div>
     <p className="market-plan-source">来源 {row.source} {row.sourceUrl&&<a href={row.sourceUrl} target="_blank" rel="noopener noreferrer">查看原文</a>} · {row.verified?'已核实':'待核实'}</p>
     <p className="market-plan-risk" data-risk={tone}>{warning}</p>
     <button className="v5-text" aria-label={'核对公告 '+row.planName+' '+row.source} onClick={()=>openDialog('market',row.id)}>核对公告</button>
   </article>
 }
 return <section className="market-plans" aria-label="规划事项">
   <h3>规划事项 <small>{notices.length} 条最新公告{p.demo?' · 模拟资料':''}</small></h3>
   <p>{planNote}</p>
   {notices.slice(0,3).map(entry)}
   {notices.length>3&&<details><summary>其余 {notices.length-3} 条公告</summary>{notices.slice(3).map(entry)}</details>}
 </section>
}

export function MarketPanel({p,d}:{p:Project,d:Data}){
 const ordered=[...p.markets].sort((a,b)=>b.date.localeCompare(a.date))
 const references=p.demo?[]:publicReferences(p.city)
 const links=useBound(p,d)
 const nearby=p.shops.flatMap(x=>{
   const center=d.network.candidates.find(c=>c.id===links[x.id])
   if(!center)return []
   const sample=d.network.amenities.filter(a=>distance(a,center)<=500)
   return sample.length?[{shop:x.name,list:sample.map(a=>a.name)}]:[]
 })
 return <section className="v5-panel market-panel">
  <div className="v5-line"><h2>商圈数据 <small>{p.markets.length} 条</small></h2>
    <div className="v5-actions">
     <button className="v5-btn" onClick={()=>openDialog('sources','markets')}>数据来源管理</button>
     <button className="v5-btn" onClick={()=>openDialog('import',undefined,'markets')}><FileUp size={16}/>导入商圈表</button>
     <button className="v5-btn" disabled={!p.markets.length} onClick={()=>download('商圈数据.csv',csvFile(p,'markets'))}><Download size={16}/>导出</button>
     <button className="v5-btn main" onClick={()=>openDialog('market')}><Plus size={16}/>添加商圈数据</button>
    </div>
  </div>
  <p>记录商圈内的居住、办公、消费和分时客流情况。请使用授权汇总资料，比较时先核对范围、日期与统计时段。</p>
  <PlanningNotices p={p}/>
  {!p.demo&&<div className="v7-reference">
    <div className="v7-sources-row">
      <b>{p.city} · 公开资料</b>
      {!standAlone&&<>
        {p.city.replace(/市$/,'')==='杭州'&&<a href="https://data.hangzhou.gov.cn/" target="_blank" rel="noopener noreferrer">杭州市数据开放平台 ↗</a>}
        <a href="https://www.stats.gov.cn/sj/tjgb/ndtjgb/" target="_blank" rel="noopener noreferrer">国家统计局公报 ↗</a>
      </>}
      <small>官方资料可摘录后添加。注明原文和日期，区分全市、街区和门前采样。</small>
    </div>
    {references.map(row=>{
      const added=p.markets.some(x=>sameMarket(row,x))
      return <div className="v5-line" key={row.id}>
        <div><b>{row.scope} · 参考人口 {amount(row.extra![0].value)} 人</b>
         <p>条目更新于 {row.date}，人口统计日期未注明。仅供城市背景参考，不能代表本商圈。</p>
         <small>来源 <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a> · 中国城市节选</small>
        </div>
        <button className="v5-btn" disabled={added} onClick={()=>{
           try{saveProject(insertRow(p,'markets',row));say('已作为城市参考记录保存')}catch(e){say((e as Error).message,'error')}
        }}><StateSwap stateKey={Number(added)}>{added?'已导入':'导入城市参考'}</StateSwap></button>
      </div>
    })}
    {!references.length&&<p>本地公开参考中暂无匹配城市，可通过上方入口补充资料。</p>}
  </div>}
  {nearby.length>0&&<details className="v5-fold"><summary>{p.demo?'合成演示':'高德本次查询'} · 各铺位 500 米配套样本</summary>
    {nearby.map(({shop,list},i)=><p key={i}>{shop} · {list.length} 处　{list.slice(0,10).join('、')}{list.length>10?'…':''}</p>)}
    <p>受查询范围和返回数量限制，仅用于核实，不计为人流量。</p></details>}
  {p.markets.length===0?<p className="v5-note">暂未录入商圈数据。高德提供地点与步行路线，人口和消费水平需要单独核实。</p>:
    <div className="v5-scroll"><table><thead><tr>{['统计范围','日期与来源','常住人口','办公人口','均次消费','客流人次','统计时段','商业配套、规划与自定义指标','操作'].map(x=><th key={x}>{x}</th>)}</tr></thead>
      <ReorderGroup as="tbody" order={ordered.map(row=>row.id)}>{ordered.map(row=><tr key={row.id} data-order-id={row.id}>
        <td>{row.scope}<br/><small>{row.verified?'已核实':'待核实'}</small></td><td>{row.date}<br/>{row.source} {row.sourceUrl&&<a href={row.sourceUrl} target="_blank" rel="noopener noreferrer">原文</a>}</td><td>{amount(row.residents)}</td><td>{amount(row.workers)}</td>
        <td>{yuan(row.spend)}</td><td>{amount(row.people)}</td><td>{row.period??'—'}</td>
        <td className="v7-indicators">
          {row.planName&&<div>{row.planName} · {row.planStage}</div>}
          {row.amenities}{row.extra?.map(k=><div key={k.name}>{k.name} {k.value.toLocaleString('zh-CN',{maximumFractionDigits:4})} {k.unit}</div>)}{!row.amenities&&!row.extra?.length&&!row.planName&&'—'}
        </td>
        <td><div className="v5-actions"><button className="v5-text" onClick={()=>openDialog('market',row.id)}>编辑</button>
        <button className="v5-text" onClick={()=>openDialog('remove',row.id,'markets')}>移除</button></div></td>
      </tr>)}</ReorderGroup></table></div>}
   <p className="v5-endnote">在「分时客流」记录铺位门前的 15 分钟实测，商圈汇总数据不会替代实测或自动换算成订单。</p>
 </section>
}

export function ListingImport({p,read}:{p:Project,read:(f:File,limit:number)=>Promise<string>}){
 const [proposal,stage]=useState<ListingPreview>()
 const [allow,choose]=useState<string[]>([]),[error,fail]=useState('')
 const token=useRef(0)
 async function load(file?:File){
   const current=++token.current
   stage(undefined);choose([]);fail('')
   if(!file)return
   try{
     const data=await read(file,2)
     if(current===token.current)stage(listingPreview(p,data))
   }catch(e){if(current===token.current)fail((e as Error).message)}
 }
 function apply(){
   if(!proposal)return
   try{
     const updated=applyListings(p,proposal,allow)
     saveProject(updated);openDialog()
     say('新增 '+proposal.added.length+' 处，更新 '+allow.length+' 处。原报价可在实勘与报价中查看。')
   }catch(e){fail((e as Error).message)}
 }
 return <>
   <p>用授权表格更新租金和出租状态。填写编号、名称、月租、来源和核实日期。相同编号会逐项预览，保留原经营参数。</p>
   <button className="v5-text" onClick={()=>download('招租导入模板.csv',listingTemplate())}><Download size={16}/>下载招租模板</button>
   <label className="v5-upload"><FileUp size={24}/>选择招租表 <small>UTF-8 CSV · 最大 2 MB</small>
     <input type="file" aria-label="上传招租表" accept=".csv" onChange={e=>{void load(e.target.files?.[0]);e.target.value=''}}/></label>
   {proposal&&<>
     <h3>新增 {proposal.added.length} 处 · 可更新 {proposal.updates.length} 处</h3>
     {proposal.added.map(x=><p key={x.id}>{x.id} · {x.name}　{yuan(x.rent)}　{availabilityLabels[x.availability!]}　{x.date} · {x.source}</p>)}
     {!!proposal.updates.length&&<p>仅勾选要采用的记录。若新报价未注明有效期或链接，会清空对应的旧值。</p>}
     {proposal.updates.map(({previous:a,next:b})=><label key={b.id} className="v5-check">
       <input type="checkbox" aria-label={'采用 '+b.id+' 报价'} checked={allow.includes(b.id)}
          onChange={e=>choose(e.target.checked?[...allow,b.id]:allow.filter(id=>id!==b.id))}/>
       <span>{b.id} · {b.name}　{yuan(a.rent)} → {yuan(b.rent)}　{availabilityLabels[b.availability!]}
         <br/>{b.source} · {b.date}　{a.date&&b.date!<a.date?'早于现有报价，请复核':''}
         {b.validUntil?' 有效至 '+b.validUntil:''}
         <br/>{b.address}　{b.area==null?'':b.area+' ㎡'}　{b.payment}　{b.lease==null?'':b.lease+' 个月'} {b.sourceUrl}
       </span></label>)}
   </>}
   {error&&<p role="alert" className="v5-warn">{error}</p>}
   <div className="v5-cta"><button onClick={()=>openDialog()}>取消</button><button className="v5-btn main" onClick={apply} disabled={!proposal||!proposal.added.length&&!allow.length}>确认合并招租</button></div>
 </>
}
