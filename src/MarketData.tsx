import {useRef,useState} from 'react'
import {Download,FileUp,Plus} from 'lucide-react'
import {amount,applyListings,availabilityLabels,csvFile,listingPreview,listingTemplate,type ListingPreview,type Project,yuan} from './project'
import {openDialog,saveProject,say} from './projectStore'
import {download} from './projectReport'

export function MarketPanel({p}:{p:Project}){
 return <section className="v5-panel market-panel">
  <div className="v5-line"><h2>商圈数据 <small>{p.markets.length} 条</small></h2>
    <div className="v5-actions">
     <button className="v5-btn" onClick={()=>openDialog('import',undefined,'markets')}><FileUp size={16}/>导入商圈表</button>
     <button className="v5-btn" disabled={!p.markets.length} onClick={()=>download('商圈数据.csv',csvFile(p,'markets'))}><Download size={16}/>导出</button>
     <button className="v5-btn main" onClick={()=>openDialog('market')}><Plus size={16}/>添加商圈数据</button>
    </div>
  </div>
  <p>记录商圈内的居住、办公、消费和分时客流情况。请使用授权汇总资料，比较时先核对范围、日期与统计时段。</p>
  {p.markets.length===0?<p className="v5-note">暂未录入商圈数据。高德提供地点与步行路线，人口和消费水平需要单独核实。</p>:
    <div className="v5-scroll"><table><thead><tr>{['统计范围','日期与来源','常住人口','办公人口','均次消费','客流人次','统计时段','操作'].map(x=><th key={x}>{x}</th>)}</tr></thead>
      <tbody>{[...p.markets].sort((a,b)=>b.date.localeCompare(a.date)).map(row=><tr key={row.id}>
        <td>{row.scope}</td><td>{row.date}<br/>{row.source}</td><td>{amount(row.residents)}</td><td>{amount(row.workers)}</td>
        <td>{yuan(row.spend)}</td><td>{amount(row.people)}</td><td>{row.period??'—'}</td>
        <td><div className="v5-actions"><button className="v5-text" onClick={()=>openDialog('market',row.id)}>编辑</button>
        <button className="v5-text" onClick={()=>openDialog('remove',row.id,'markets')}>移除</button></div></td>
      </tr>)}</tbody></table></div>}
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
