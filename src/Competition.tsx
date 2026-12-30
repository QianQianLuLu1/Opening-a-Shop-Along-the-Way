import {useState} from 'react'
import {FileUp,Plus,Download,PenLine,Trash2} from 'lucide-react'
import {amount,csvFile,insertRow,today,yuan,rivalStates,type Survey,type Project} from './project'
import {selectSite,useBound,openDialog,useProjects,saveProject,say} from './projectStore'
import {distance,type Data} from './types'
import {download} from './projectReport'
import {rivalAnalysis} from './sourceData'

export function SurveyFields({site,row,demo=false}:{site?:string,row?:Survey|Record<string,string>,demo?:boolean}){
 return <>
  {site&&<input type="hidden" name="id" value={site}/>}
  {row&&<input type="hidden" name="key" value={row.key}/>}
  <label>竞品名称<input name="name" aria-label="竞品名称" maxLength={100} required defaultValue={row?.name}/></label>
  <div className="v5-grid">
    <label>品牌<input name="brand" maxLength={100} defaultValue={row?.brand}/></label>
    <label>经营状态<select name="status" defaultValue={row?.status??''}><option value="">未记录</option>{rivalStates.map(s=><option key={s}>{s}</option>)}</select></label>
    <label>距离（米）<input name="distance" type="number" min={0} step={1} defaultValue={row?.distance}/></label>
    <label>评分（0–5）<input name="rating" type="number" min={0} max={5} step={.01} defaultValue={row?.rating}/></label>
    <label>营业时间<input name="hours" maxLength={120} defaultValue={row?.hours} placeholder="例如 08:00–20:00"/></label>
    <label>价格（元）<input aria-label="价格" name="price" type="number" min={0} step={.01} defaultValue={row?.price}/></label>
    <label>排队人数<input name="queue" type="number" min={0} step={1} defaultValue={row?.queue}/></label>
    <label>销量（单）<input name="sales" type="number" min={0} step={1} defaultValue={row?.sales}/></label>
    <label>统计时段<input name="period" maxLength={100} defaultValue={row?.period} placeholder="如 8:00–9:00"/></label>
    <label>调查日期<input name="date" type="date" required defaultValue={row?.date??today()}/></label>
    <label>调查来源<input name="source" maxLength={100} required defaultValue={row?.source??(demo?'合成演练':'现场观察')}/></label>
  </div>
  <label>主推产品<input name="product" maxLength={160} defaultValue={row?.product} placeholder="如冰美式、早餐套餐"/></label>
  <label>评价摘要<input name="review" maxLength={160} defaultValue={row?.review} placeholder="只填有来源的评价，避免收集个人信息"/></label>
  <label>调查备注<input name="note" maxLength={160} defaultValue={row?.note} placeholder="主推单品、评价摘要、促销等"/></label>
  <p>只填写可核实或有授权的销量，并注明统计时段。缺少数据请留空。</p>
 </>
}
export function SurveyDialog({p,id}:{p:Project,id?:string}){
 const row=p.surveys.find(x=>x.key===id)
 const selected=useProjects(s=>s.selected)
 const [error,fail]=useState('')
 return <form onSubmit={e=>{
   e.preventDefault()
   try{
     const values=Object.fromEntries(new FormData(e.currentTarget))
     const next=insertRow({...p,surveys:p.surveys.filter(x=>x!==row)},'surveys',values)
     saveProject(next);selectSite(String(values.id));openDialog();say('竞品调查已保存')
   }catch(e){fail((e as Error).message)}
 }}>
   <label>关联铺位<select name="id" defaultValue={row?.id??selected}>{p.shops.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select></label>
   <SurveyFields row={row} demo={p.demo}/>
   {error&&<p className="v5-warn" role="alert">{error}</p>}
   <div className="v5-cta"><button type="button" onClick={()=>openDialog()}>取消</button><button className="v5-btn main">保存竞品</button></div>
 </form>
}
export function Competition({p,d}:{p:Project,d:Data}){
 const links=useBound(p,d)
 const site=useProjects(s=>s.selected)
 const current=p.shops.find(s=>s.id===site)??p.shops[0]
 const rows=p.surveys.filter(x=>x.id===current?.id).sort((a,b)=>b.date.localeCompare(a.date))
 const centre=d.network.candidates.find(s=>s.id===links[current?.id])
 const nearby=centre?d.network.competitors.map(x=>({...x,meters:distance(centre,x)})).filter(x=>x.meters<=500).sort((a,b)=>a.meters-b.meters):[]
 const stats=rivalAnalysis(p,current.id)
 const prices=stats.trading.flatMap(x=>x.price??[])
 const queues=stats.trading.flatMap(x=>x.queue??[])
 return <section className="v5-panel">
   <div className="v5-line"><div><h2>周边竞品</h2><p>分开查看地图采样与自行调查，价格和销量按各自记录展示。</p></div>
    <div className="v5-actions">
      <select aria-label="查看竞品的铺位" value={current?.id} onChange={e=>selectSite(e.target.value)}>{p.shops.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select>
      <button className="v5-btn" onClick={()=>openDialog('import',undefined,'surveys')}><FileUp size={15}/>导入表格</button>
      <button className="v5-btn" onClick={()=>download('竞品记录.csv',csvFile(p,'surveys'))}><Download size={15}/>导出全部</button>
      <button className="v5-btn main" onClick={()=>openDialog('survey')}><Plus size={16}/>记录竞品</button>
    </div>
   </div>
   <div className="v5-note">调查 {rows.length} 条　价格区间 {prices.length?yuan(Math.min(...prices))+' – '+yuan(Math.max(...prices)):'待调查'}　最长排队 {queues.length?Math.max(...queues)+' 人':'待调查'}</div>
   {!!rows.length&&<div className="v7-compare">
     <h3>竞品差异 · {stats.count} 家 / {stats.brands} 个已知品牌</h3>
     <p>按竞品名称取最近一次记录。{stats.closed} 家暂停营业或已停业，已从价格、评分和排队统计中移除。缺失值不计入中位数。</p>
     {!!stats.future&&<p>{stats.future} 条调查日期晚于今天，请核对。统计中已略过这些记录。</p>}
     <div className="v8-distance">{stats.bands.map(({label,shops})=>
       <div key={label}><small>{label}</small><b>{shops.length} 家</b><span>{shops.slice(0,3).map(x=>x.name).join('、')||'暂无调查'}</span></div>
     )}</div>
     <p>仅统计已填距离的调查记录，按区间上限归组。未标明经营状态的门店仍需复核。</p>
     <div className="v7-compare-grid">
       <div>竞品价格中位数<b>{yuan(stats.median)}</b><small>{stats.priced} 家有报价</small></div>
       <div>本店假设客单价<b>{yuan(current.price??p.ops.price)}</b><small>{stats.delta==null?'价格待核实':stats.delta===0?'与中位数相同':(stats.delta>0?'高出 ':'低于 ')+yuan(Math.abs(stats.delta))}</small></div>
       <div>评分中位数<b>{amount(stats.rating)}</b></div><div>排队中位数<b>{stats.queue==null?'待补充':amount(stats.queue)+' 人'}</b></div>
     </div>
     <p>{stats.delta==null?'补充同类单品的现场价格后再判断定价。':stats.delta>0?'核对同价位产品的份量、出餐速度和服务，判断顾客是否愿为差异付费。':'核对促销后的单均贡献和对方的营业时段，评估低价策略能否持续。'}</p>
   </div>}
   {!!rows.length?<div className="v5-scroll"><table><thead><tr>{['竞品与品牌','调查来源','距离 / 评分','营业时间','价格','主推产品与评价','排队','时段与销量','操作'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
     {rows.map(r=><tr key={r.key}>
       <td><b>{r.name}</b> {r.brand}<br/><small>{r.status??'经营状态待核实'}　{r.note}</small></td>
       <td>{r.source} · {r.date}</td><td>{r.distance==null?'—':r.distance+' 米'} / {r.rating??'—'}</td><td>{r.hours??'待核'}</td>
       <td>{yuan(r.price)}</td><td className="v7-indicators">{r.product??'产品待核'}<br/><small>{r.review??'暂无评价摘要'}</small></td><td>{r.queue==null?'待核':r.queue+' 人'}</td><td>{r.period} {r.sales==null?'销量待核':amount(r.sales)+' 单'}</td>
       <td><button className="v5-text" onClick={()=>openDialog('survey',r.key)}><PenLine size={14}/>编辑</button>
       <button className="v5-icon" aria-label={'删除调查 '+r.name} onClick={()=>openDialog('remove',r.key,'surveys')}><Trash2 size={15}/></button></td>
     </tr>)}
   </tbody></table></div>:<p>还没有这处铺位的现场调查记录。</p>}
   {p.demo&&p.selection?<p className="v5-endnote">这里展示模拟调查记录，不含真实地图点位。签约前需重新核实周边 500 米内的同业。</p>:<>
   <h3 className="v6-subhead">{p.demo?'合成地图':centre?'高德地图':'地图待关联'} · 500 米范围</h3>
   {nearby.length?<div className="v5-scroll"><table><thead><tr>{['地点','品牌','直线距离','评分','营业时间'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
     {nearby.map(x=><tr key={x.id}><td>{x.name}</td><td>{x.brand??'—'}</td><td>{x.meters} 米</td><td>{x.rating??'—'}</td><td>{x.hours??'—'}</td></tr>)}
   </tbody></table></div>:<p>{centre?'暂无可展示的同业样本，不能据此认定没有竞品。':'关联地图后，可在此核对周边同业。'}</p>}
   <p className="v5-endnote">地图样本仅供核对，不自动转为调查记录。现场实测、手工估算和合成示例请分别注明来源。</p>
   </>}
 </section>
}
