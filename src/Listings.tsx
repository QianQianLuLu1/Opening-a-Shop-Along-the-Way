import {useState} from 'react'
import {ChangeMark,ReorderGroup,StateSwap} from './Feedback'
import {FileUp,Plus,Search,Trash2} from 'lucide-react'
import {amount,availabilityLabels,readLead,today,unavailable,yuan,type Listing,type Project} from './project'
import {openDialog,saveProject,say,selectSite,useProjects} from './projectStore'
import {addCandidate,updateCandidate,effectiveStatus,findLeads,leadColumns} from './sourceData'
import {standAlone} from './store'
import {parseNotice,leadWarnings} from './listingNotice'
import {OfficialSources} from './OfficialSources'
import {sameCity} from './selectionAreas'
import FeedBindings from './FeedBindings.tsx'

export function LeadEditor({p,lead,stage,paste=false}:{p:Project,lead?:Listing,paste?:boolean,stage?:{accept:(next:Project)=>void,cancel:()=>void}}){
 const [notice,setNotice]=useState('')
 const [parsedText,remember]=useState('')
 const [parsed,preview]=useState<ReturnType<typeof parseNotice>>()
 const [revision,rerender]=useState(0)
 const [error,fail]=useState('')
 const all=p.listings??[]
 let index=1
 while(all.some(x=>x.id==='L'+index)||p.shops.some(x=>x.id==='L'+index))index++
 const initial:Partial<Listing>=lead??{id:'L'+index,city:p.city,district:p.area,date:today(),availability:'unknown',...parsed?.fields}
 return <form className="v7-shell" onSubmit={e=>{
    e.preventDefault()
    try{
      if(notice.trim()&&notice!==parsedText)throw Error('公告原文已更改，请先提取公告字段，或清空原文后手动录入。')
      const row=readLead(Object.fromEntries(new FormData(e.currentTarget)))
      if(!lead&&all.length>=1000)throw Error('招租线索不能超过 1000 条')
      if(all.some(x=>x!==lead&&x.id===row.id))throw Error('线索编号重复，请调整编号')
      if(!lead&&p.shops.some(x=>x.id===row.id))throw Error('编号已被候选铺位使用，请更换')
      const updated={...p,listings:lead?all.map(x=>x===lead?row:x):[...all,row]}
      if(stage){
        if(!sameCity(row.city,p.city))throw Error('请仅导入'+p.city+'的招租资料')
        stage.accept(updated)
        return
      }
      saveProject(updated)
      openDialog();say('已保存线索，可在招租列表中加入候选')
    }catch(e){fail((e as Error).message)}
 }}>
  {!lead&&<details className="v9-notice" open={paste||!!stage}>
    <summary>粘贴招租公告</summary>
    <label>公告原文<textarea placeholder="如 标题：沿街商铺出租，面积 55 平米，年租金 24 万元，租期 3 年" maxLength={12000} rows={4}
       value={notice} onChange={e=>setNotice(e.target.value)}/></label>
    <div className="v5-actions"><button type="button" className="v5-btn" onClick={()=>{
      try{preview(parseNotice(notice));remember(notice);rerender(v=>v+1);fail('')}catch(e){fail((e as Error).message)}
    }}>提取公告字段</button><small>仅在本机提取，原文不保存。解析会替换下方草稿，请先去掉个人信息。</small></div>
    {parsed&&<p role="status">已填入可识别字段，逐项核对后保存。{parsed.notes.join('')}</p>}
  </details>}
  <p>确认仍可租后再选“确认在租”。金额按元填写，未公开的价格留空。</p>
  <div className="v5-grid" key={revision}>
    {(Object.keys(leadColumns) as (keyof Listing)[]).map(k=>{
      const label=leadColumns[k]
      const type=['rent','area','lease','transfer'].includes(k)?'number':['date','validUntil'].includes(k)?'date':'text'
      return <label key={k}>{label}{k==='availability'?
       <select name={k} aria-label={label} defaultValue={initial.availability}>{Object.entries(availabilityLabels).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select>:
       <input type={type} name={k} aria-label={label} readOnly={!!lead&&k==='id'} defaultValue={initial[k]??''}
        required={['id','name','city','district','source','date'].includes(k)} step={type==='number'?(k==='lease'?1:0.01):undefined} min={type==='number'?0:undefined}/>}</label>
    })}
  </div>
  {error&&<p role="alert" className="v5-warn">{error}</p>}
  <div className="v5-cta"><button type="button" onClick={()=>stage?stage.cancel():openDialog()}>取消</button><button className="v5-btn main">{stage?'用于本次比较':'保存线索'}</button></div>
 </form>
}
export default function Listings({p}:{p:Project}){
 const [q,filter]=useState<Record<string,string>>({})
 const [limit,setLimit]=useState(20)
 const all=p.listings??[]
 const rows=findLeads(all,q),visible=rows.slice(0,limit)
 function add(x:Listing){
   try{
     const candidate=p.shops.find(s=>s.id===x.id)
     if(candidate){
       const revised=updateCandidate(p,x)
       const shop=revised.shops.find(s=>s.id===x.id)!
       const note=x.rent==null?'本条未报价，保留原租金、来源和日期。':'原报价保留在历史记录。'
       if(!window.confirm(x.name+' · 确认用线索更新候选？\n'+yuan(candidate.rent)+' → '+yuan(shop.rent)+' · '+availabilityLabels[shop.availability??'unknown']+'\n'+note))return
       saveProject(revised)
     }else saveProject(addCandidate(p,x))
     selectSite(x.id);say(candidate?'已更新候选报价，请重新预览推荐':'已加入候选，在铺位资料中继续核对')
   }catch(e){say((e as Error).message,'error')}
 }
 function set(key:string,value:string){filter({...q,[key]:value});setLimit(20)}
 return <section className="v5-panel v7-shell v7-leads">
  <div className="v5-line">
    <h2><Search size={18}/>商铺招租 <small><ChangeMark value={rows.length}>{rows.length}</ChangeMark> / {all.length} 条</small></h2>
    <div className="v5-actions">
     <button className="v5-btn" onClick={()=>openDialog('sources','listings')}><FileUp size={15}/>表格与接口导入</button>
     <button className="v5-btn" onClick={()=>openDialog('lead',':notice')}>粘贴招租公告</button>
     <button className="v5-btn main" onClick={()=>openDialog('lead')}><Plus size={15}/>录入招租线索</button>
    </div>
  </div>
  <p>筛选已收集的线索。通过表格{standAlone?'':'或授权接口'}刷新报价时，可先核对涨租、降租和停租记录。候选铺位需另行确认更新。</p>
  <FeedBindings p={p} kind="listings"/>
  {p.selection&&<div className="v8-lead-actions v5-actions">
    <button className="v5-btn" disabled={p.shops.length>=20} onClick={()=>{useProjects.setState({propertyTab:'scores'});openDialog('shop')}}>直接添加候选铺位</button>
    {p.shops.length>0&&<button className="v5-text" onClick={()=>useProjects.setState({propertyTab:'scores'})}>查看 {p.shops.length} 处候选评分</button>}
  </div>}
  <OfficialSources city={p.city} area={p.area} offline={standAlone}/>
  <div className="v7-filter">
    {Object.entries({city:'城市',district:'区域或名称',minArea:'最小面积 ㎡',maxArea:'最大面积 ㎡',minRent:'最低月租',maxRent:'最高月租'}).map(([k,t])=>
      <label key={k}>{t}<input type={k==='city'||k==='district'?'text':'number'} min={0} value={q[k]??''} onChange={e=>set(k,e.target.value)} placeholder="不限"/></label>)}
    <label>出租状态<select value={q.status??''} onChange={e=>set('status',e.target.value)}><option value="">全部</option>{Object.entries(availabilityLabels).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select></label>
    <button className="v5-text" onClick={()=>filter({})}>清空筛选</button>
  </div>
  {!rows.length&&<p className="v5-note">{all.length?'没有符合条件的记录。':'尚未收集招租线索。可录入公告、导入自己的表格，或在网站上查询已授权的数据接口。'}</p>}
  <ReorderGroup order={visible.map(x=>x.id)}>{visible.map(x=>{
   const matched=p.shops.find(y=>y.id===x.id)
   const reason=leadWarnings(x,all,p.reviewDays).join('。 ')
   return <div className="v7-lead" key={x.id} data-order-id={x.id}>
     <div><b>{x.name}</b>　{availabilityLabels[effectiveStatus(x)]}
       <p>{x.city} · {x.district}　{x.address}　{x.area==null?'面积待核':amount(x.area)+' ㎡'}</p>
       <p>{x.source} · {x.date}　{x.validUntil&&'有效至 '+x.validUntil} {x.sourceUrl&&<a href={x.sourceUrl} target="_blank" rel="noopener noreferrer">查看原文</a>}</p>
       {reason&&<small className="v5-loss">{reason}</small>}</div>
     <strong>{yuan(x.rent)}{x.rent!=null&&' / 月'}</strong>
     <div className="v5-actions">
       <button className="v5-text" onClick={()=>openDialog('lead',x.id)}>编辑</button>
       <button className="v5-btn" onClick={()=>add(x)} disabled={!matched&&(unavailable(x)||p.shops.length>=20)}><StateSwap stateKey={Number(!!matched)}>{matched?'更新候选报价':'加入候选'}</StateSwap></button>
       <button className="v5-icon" aria-label={'移除线索 '+x.name} onClick={()=>{
          if(window.confirm('移除“'+x.name+'”的招租线索？已加入的候选铺位保留。'))saveProject({...p,listings:all.filter(v=>v!==x)})
       }}><Trash2 size={16}/></button>
     </div>
   </div>
  })}
  </ReorderGroup>
  {rows.length>limit&&<button className="v5-btn" onClick={()=>setLimit(limit+20)}>查看更多</button>}
 </section>
}
