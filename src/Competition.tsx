import {useState} from 'react'
import {PanelMotion,ChangeMark} from './Feedback'
import {FileUp,Plus,Download,PenLine,Trash2,X} from 'lucide-react'
import {amount,csvFile,insertRow,today,yuan,rivalStates,type Survey,type Project} from './project'
import {selectSite,useBound,openDialog,useProjects,saveProject,say} from './projectStore'
import {distance,showRivals,type Data,type Network,type Point} from './types'
import {download} from './projectReport'
import {rivalAnalysis} from './sourceData'
import {SurfaceDialog} from './MotionUI'
import {comparisonMetrics,competitorComparison,mapSurveyDraft,saveMapDraft} from './competitorComparison'
import {isMapSurvey} from './competitorIdentity'
import './competitorComparison.css'

export function SurveyFields({site,row,demo=false}:{site?:string,row?:Survey|Record<string,string>,demo?:boolean}){
 return <>
  {site&&<input type="hidden" name="id" value={site}/>}
  {row&&<input type="hidden" name="key" value={row.key}/>}
  <label>竞品名称<input name="name" aria-label="竞品名称" maxLength={100} required defaultValue={row?.name}/></label>
  <label>分店标识（选填）<input name="branchId" maxLength={80} defaultValue={row?.branchId} placeholder="项目内唯一，例如 早班咖啡-西门店"/></label>
  <p>同一家分店请沿用同一标识。留空时按名称合并，同名分店需分别填写。</p>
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
  <p>只填可核实或有授权的销量。比较同款时请填写相同规格、调查日期和完整时段，如 08:00–09:00。无销量填 0，未调查请留空。</p>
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
     if(row&&isMapSurvey(row)&&isMapSurvey({source:String(values.source).trim()}))
       throw Error('请先核实经营情况，填写新的调查来源和对应日期。')
     const next=insertRow({...p,surveys:p.surveys.filter(x=>x!==row)},'surveys',values)
     saveProject(next);selectSite(String(values.id));openDialog();say('竞品调查已保存')
   }catch(e){fail((e as Error).message)}
 }}>
   <label>关联铺位<select name="id" defaultValue={row?.id??selected}>{p.shops.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select></label>
   {row&&isMapSurvey(row)&&<p className="v5-note">这条记录来自{row.source}。核实后请更新来源和日期，并逐项检查评分、距离和营业时间，删除无法确认的值。</p>}
   <SurveyFields row={row} demo={p.demo}/>
   {error&&<p className="v5-warn" role="alert">{error}</p>}
   <div className="v5-cta"><button type="button" onClick={()=>openDialog()}>取消</button><button className="v5-btn main">保存竞品</button></div>
 </form>
}
function ComparableRivals({p,id}:{p:Project,id:string}){
 const [chosen,choose]=useState('')
 const {groups,omitted,insufficient}=competitorComparison(p,id)
 const group=groups.find(x=>x.key===chosen)??groups[0]
 const reason=[
   ['地图线索待核实',omitted.map],['日期晚于今天',omitted.future],['同名分店标识待补',omitted.ambiguous],
   ['停业或营业状态待核实',omitted.inactive],['缺少商品名',omitted.product],['时段缺失或格式不明',omitted.period],
   ['未记录价格和销量',omitted.missing],['同一分店的记录重复',omitted.duplicate]
 ].filter(([,n])=>n).map(([label,n])=>label+' '+n+' 条')
 if(insufficient)reason.push('样本不足 '+insufficient+' 组')
 return <section className="competitor-groups" aria-label="同款同时段对比">
   <h3>同款同时段对比</h3>
   {group?<><label>可比样本（{groups.length} 组）
     <select value={group.key} onChange={e=>choose(e.target.value)}>
       {groups.map(g=><option key={g.key} value={g.key}>{g.product} · {g.date} · {g.period} · {g.rows.length} 家</option>)}
     </select>
   </label>
   <p role="status"><strong>{comparisonMetrics(group)}</strong></p>
   <div className="v5-scroll"><table aria-label="可比竞品明细">
     <thead><tr>{['分店','经营状态','同款价格','时段销量','评分','评价摘要','来源'].map(label=><th key={label}>{label}</th>)}</tr></thead>
     <tbody>{group.rows.map(r=><tr key={r.key}>
       <td>{r.name}{r.branchId&&<small> · {r.branchId}</small>}</td><td>{r.status}</td>
       <td>{yuan(r.price)}</td><td>{r.sales==null?'待核实':amount(r.sales)+' 单'}</td>
       <td>{amount(r.rating)}</td><td>{r.review??'暂无评价摘要'}</td><td>{r.source}</td>
     </tr>)}</tbody>
   </table></div></>:<p><strong>暂无可比样本。</strong>请补充两家营业中分店在同一天、同一时段的同款价格或销量。</p>}
   <p>按商品名和规格、日期、完整时段（如 08:00–09:00）分组。每项至少两家才计算中位数，请另核对套餐、份量和促销条件。</p>
   {!!reason.length&&<p>未纳入对比的原因包括{reason.join('，')}。</p>}
 </section>
}

type Nearby=Point&{meters:number}
function MapSamples({p,id,source,nearby}:{p:Project,id:string,source:Network['source'],nearby:Nearby[]}){
 const [chosen,choose]=useState<string>()
 const [error,fail]=useState('')
 const sample=nearby.find(x=>x.id===chosen)
 const draft=sample&&mapSurveyDraft(p,id,source,sample)
 const close=()=>{choose(undefined);fail('')}
 return <>
  <div className="v5-scroll"><table><thead><tr>{['地点','品牌','直线距离','评分','营业时间','调查'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
    {nearby.map(x=><tr key={x.id}>
      <td>{x.name}</td><td>{x.brand??'—'}</td><td>{x.meters} 米</td><td>{x.rating??'—'}</td><td>{x.hours??'—'}</td>
      <td><button type="button" className="v5-text" onClick={()=>choose(x.id)}>创建调查草稿</button></td>
    </tr>)}
  </tbody></table></div>
  <SurfaceDialog active={!!draft} onDismiss={close} className="v5-dialog" labelledBy="map-survey-title" scene={'map-survey/'+chosen}>
    {sample&&draft&&<>
      <div className="v5-cap"><h2 id="map-survey-title">核对地图调查草稿</h2>
        <button type="button" aria-label="关闭窗口" onClick={close}><X size={20}/></button></div>
      <form className="v5-dialog-body" key={sample.id} onSubmit={e=>{
        e.preventDefault()
        try{
          const form=new FormData(e.currentTarget)
          const next=saveMapDraft(p,id,source,sample,String(form.get('branchId')??''),form.has('confirmed'))
          saveProject(next);close();say('已保存待核实的地图线索')
        }catch(e){fail((e as Error).message)}
      }}>
        <p className="v5-note">{draft.source} · {draft.date}。{p.demo?'此记录仅用于合成演练。':''}仅保存为线索，核实前不计入竞品统计。</p>
        <div className="v5-kv"><span>关联铺位</span><b>{p.shops.find(s=>s.id===id)?.name}</b></div>
        <div className="v5-kv"><span>竞品名称</span><b>{draft.name}</b></div>
        <div className="v5-kv"><span>品牌</span><b>{draft.brand??'待核实'}</b></div>
        <div className="v5-kv"><span>直线距离</span><b>{draft.distance} 米</b></div>
        <div className="v5-kv"><span>地图评分</span><b>{draft.rating??'待核实'}</b></div>
        <div className="v5-kv"><span>营业时间</span><b>{draft.hours??'待核实'}</b></div>
        <label>分店标识（选填）<input name="branchId" maxLength={80} placeholder="同名分店需填不同的标识"/></label>
        <p>经营状态待核实，价格和销量留空。后续可在调查记录中编辑，补充核实来源和日期。</p>
        <label className="v5-check"><input name="confirmed" type="checkbox" required/>我已核对关联铺位和地图来源，有权保存以上资料</label>
        {error&&<p role="alert" className="v5-warn">{error}</p>}
        <div className="v5-cta"><button type="button" onClick={close}>取消</button>
          <button className="v5-btn main">确认保存待核实线索</button></div>
      </form>
    </>}
  </SurfaceDialog>
 </>
}

export function Competition({p,d}:{p:Project,d:Data}){
 const links=useBound(p,d)
 const site=useProjects(s=>s.selected)
 const current=p.shops.find(s=>s.id===site)??p.shops[0]
 const rows=p.surveys.filter(x=>x.id===current?.id).sort((a,b)=>b.date.localeCompare(a.date))
 if(!current)return <p className="v5-note">请先添加候选铺位，再记录周边竞品。</p>
 const compatible=p.demo===(d.network.source==='demo')&&!(p.demo&&p.selection)
 const centre=compatible&&d.network.candidates.find(s=>s.id===links[current.id])
 const nearby=centre?showRivals(d.network.competitors).map(x=>({...x,meters:distance(centre,x)})).filter(x=>x.meters<=500).sort((a,b)=>a.meters-b.meters):[]
 const stats=rivalAnalysis(p,current.id)
 const pending=rows.filter(isMapSurvey).length
 const uncertain=stats.trading.filter(r=>r.status!=='营业中').length
 return <section className="v5-panel">
   <div className="v5-line"><div><h2>周边竞品</h2><p>分开查看地图采样与自行调查，价格和销量按各自记录展示。</p></div>
    <div className="v5-actions">
      <select aria-label="查看竞品的铺位" value={current?.id} onChange={e=>selectSite(e.target.value)}>{p.shops.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select>
      <button className="v5-btn" onClick={()=>openDialog('import',undefined,'surveys')}><FileUp size={15}/>导入表格</button>
      <button className="v5-btn" onClick={()=>download('竞品记录.csv',csvFile(p,'surveys'))}><Download size={15}/>导出全部</button>
      <button className="v5-btn main" onClick={()=>openDialog('survey')}><Plus size={16}/>记录竞品</button>
    </div>
   </div>
   <PanelMotion scene={current.id}>
   <div className="v5-note">{p.demo?'模拟 · ':''}调查 <ChangeMark value={rows.length-pending}>{rows.length-pending}</ChangeMark> 条　地图线索待核实 {pending} 条</div>
   {!!rows.length&&<div className="v7-compare">
     <h3>竞品差异 · {stats.count} 家 / {stats.brands} 个已知品牌</h3>
     <p>按分店标识取最新调查，标识为空时按名称合并。{stats.closed} 家暂停营业或已停业，已从距离、评分和排队统计中移除。</p>
     {!!stats.future&&<p>{stats.future} 条调查日期晚于今天，请核对。统计中已略过这些记录。</p>}
     <div className="v8-distance">{stats.bands.map(({label,shops})=>
       <div key={label}><small>{label}</small><b><ChangeMark value={shops.length}>{shops.length} 家</ChangeMark></b><span>{shops.slice(0,3).map(x=>x.name).join('、')||'暂无调查'}</span></div>
     )}</div>
     <p>仅统计已填距离的调查记录，按区间上限归组。地图线索单独保留。</p>
     <div className="v7-compare-grid">
       <div>营业中<b>{stats.trading.length-uncertain} 家</b></div>
       <div>状态待核实<b>{uncertain} 家</b></div>
       <div>评分中位数<b>{amount(stats.rating)}</b><small>{stats.trading.filter(r=>r.rating!=null).length} 家有评分</small></div>
       <div>排队中位数<b>{stats.queue==null?'待补充':amount(stats.queue)+' 人'}</b><small>{stats.trading.filter(r=>r.queue!=null).length} 家有记录</small></div>
     </div>
     <ComparableRivals key={current.id} p={p} id={current.id}/>
   </div>}
   {!!rows.length?<div className="v5-scroll"><table><thead><tr>{['竞品与品牌','调查来源','距离 / 评分','营业时间','价格','主推产品与评价','排队','时段与销量','操作'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
     {rows.map(r=><tr key={r.key}>
       <td><b>{r.name}</b> {r.brand}{r.branchId&&<small> · {r.branchId}</small>}<br/><small>{r.status??'经营状态待核实'}　{r.note}</small></td>
       <td>{r.source} · {r.date}</td><td>{r.distance==null?'—':r.distance+' 米'} / {r.rating??'—'}</td><td>{r.hours??'待核'}</td>
       <td>{yuan(r.price)}</td><td className="v7-indicators">{r.product??'产品待核'}<br/><small>{r.review??'暂无评价摘要'}</small></td><td>{r.queue==null?'待核':r.queue+' 人'}</td><td>{r.period} {r.sales==null?'销量待核':amount(r.sales)+' 单'}</td>
       <td><button className="v5-text" onClick={()=>openDialog('survey',r.key)}><PenLine size={14}/>编辑</button>
       <button className="v5-icon" aria-label={'删除调查 '+r.name} onClick={()=>openDialog('remove',r.key,'surveys')}><Trash2 size={15}/></button></td>
     </tr>)}
   </tbody></table></div>:<p>还没有这处铺位的现场调查记录。</p>}
   {p.demo&&p.selection?<p className="v5-endnote">这里展示模拟调查记录，不含真实地图点位。签约前需重新核实周边 500 米内的同业。</p>:<>
   <h3 className="v6-subhead">{p.demo?'合成地图':centre?'高德地图':'地图待关联'} · 500 米范围</h3>
   {nearby.length?<MapSamples key={p.id+'/'+current.id} p={p} id={current.id} source={d.network.source} nearby={nearby}/>:<p>{centre?'暂无可展示的同业样本，不能据此认定没有竞品。':'关联地图后，可在此核对周边同业。'}</p>}
   <p className="v5-endnote">地图样本仅供核对，确认保存后列为待核实线索。现场实测、手工估算和合成示例请分别注明来源。</p>
   </>}
   </PanelMotion>
 </section>
}
