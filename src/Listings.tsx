import {useState} from 'react'
import {ExternalLink,FileUp,Plus,Search,Trash2} from 'lucide-react'
import {amount,availabilityLabels,quoteWarning,readLead,today,unavailable,yuan,type Listing,type Project} from './project'
import {openDialog,saveProject,say,selectSite} from './projectStore'
import {addCandidate,updateCandidate,effectiveStatus,findLeads,leadColumns} from './sourceData'
import {standAlone} from './store'

export function LeadEditor({p,lead}:{p:Project,lead?:Listing}){
 const [error,fail]=useState('')
 const all=p.listings??[]
 let index=1
 while(all.some(x=>x.id==='L'+index)||p.shops.some(x=>x.id==='L'+index))index++
 const initial:Partial<Listing>=lead??{id:'L'+index,city:p.city,district:p.area,date:today(),availability:'unknown'}
 return <form className="v7-shell" onSubmit={e=>{
    e.preventDefault()
    try{
      const row=readLead(Object.fromEntries(new FormData(e.currentTarget)))
      if(!lead&&all.length>=1000)throw Error('招租线索不能超过 1000 条')
      if(all.some(x=>x!==lead&&x.id===row.id))throw Error('线索编号重复，请调整编号')
      if(!lead&&p.shops.some(x=>x.id===row.id))throw Error('编号已被候选铺位使用，请更换')
      saveProject({...p,listings:lead?all.map(x=>x===lead?row:x):[...all,row]})
      openDialog();say('已保存线索，可在招租列表中加入候选')
    }catch(e){fail((e as Error).message)}
 }}>
  <p>可从招租公告摘录。仅在确认后选择“确认在租”，年租金请先换算为月租。未公开的价格留空。</p>
  <div className="v5-grid">
    {(Object.keys(leadColumns) as (keyof Listing)[]).map(k=>{
      const label=leadColumns[k]
      const type=['rent','area','lease'].includes(k)?'number':['date','validUntil'].includes(k)?'date':'text'
      return <label key={k}>{label}{k==='availability'?
       <select name={k} aria-label={label} defaultValue={initial.availability}>{Object.entries(availabilityLabels).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select>:
       <input type={type} name={k} aria-label={label} readOnly={!!lead&&k==='id'} defaultValue={initial[k]??''}
        required={['id','name','city','district','source','date'].includes(k)} step={type==='number'?(k==='lease'?1:0.01):undefined} min={type==='number'?0:undefined}/>}</label>
    })}
  </div>
  {error&&<p role="alert" className="v5-warn">{error}</p>}
  <div className="v5-cta"><button type="button" onClick={()=>openDialog()}>取消</button><button className="v5-btn main">保存线索</button></div>
 </form>
}
export default function Listings({p}:{p:Project}){
 const [q,filter]=useState<Record<string,string>>({})
 const [limit,setLimit]=useState(20)
 const all=p.listings??[]
 const rows=findLeads(all,q)
 const hangzhou=p.city.replace(/市$/,'')==='杭州'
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
    <h2><Search size={18}/>商铺招租 <small>{rows.length} / {all.length} 条</small></h2>
    <div className="v5-actions">
     <button className="v5-btn" onClick={()=>openDialog('sources','listings')}><FileUp size={15}/>表格与接口导入</button>
     <button className="v5-btn main" onClick={()=>openDialog('lead')}><Plus size={15}/>录入招租线索</button>
    </div>
  </div>
  <p>筛选已收集的线索。公告仅供核实，地图上的店铺也可能正在营业。加入候选后才会参与经营测算。</p>
  {!standAlone&&<div className="v7-sources-row">
   <b>查找公开公告</b>
   {hangzhou&&<><a href="https://ggzy.hzctc.hangzhou.gov.cn/" target="_blank" rel="noopener noreferrer">杭州公共资源交易平台 <ExternalLink size={13}/></a>
     <a href="https://www.hzaee.com/" target="_blank" rel="noopener noreferrer">杭州产权交易所 <ExternalLink size={13}/></a></>}
   <a href="https://www.ggzy.gov.cn/" target="_blank" rel="noopener noreferrer">全国公共资源交易平台 <ExternalLink size={13}/></a>
   <small>在官方平台搜索“{p.area} 商铺出租”，核对起租价、用途、面积和截止日后录入。</small>
  </div>}
  <div className="v7-filter">
    {Object.entries({city:'城市',district:'区域或名称',minArea:'最小面积 ㎡',maxArea:'最大面积 ㎡',minRent:'最低月租',maxRent:'最高月租'}).map(([k,t])=>
      <label key={k}>{t}<input type={k==='city'||k==='district'?'text':'number'} min={0} value={q[k]??''} onChange={e=>set(k,e.target.value)} placeholder="不限"/></label>)}
    <label>出租状态<select value={q.status??''} onChange={e=>set('status',e.target.value)}><option value="">全部</option>{Object.entries(availabilityLabels).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select></label>
    <button className="v5-text" onClick={()=>filter({})}>清空筛选</button>
  </div>
  {!rows.length&&<p className="v5-note">{all.length?'没有符合条件的记录。':'尚未收集招租线索。可录入公告、导入自己的表格，或在网站上查询已授权的数据接口。'}</p>}
  {rows.slice(0,limit).map(x=>{
   const matched=p.shops.find(y=>y.id===x.id)
   const reason=quoteWarning(x,p.reviewDays)
   return <div className="v7-lead" key={x.id}>
     <div><b>{x.name}</b>　{availabilityLabels[effectiveStatus(x)]}
       <p>{x.city} · {x.district}　{x.address}　{x.area==null?'面积待核':amount(x.area)+' ㎡'}</p>
       <p>{x.source} · {x.date}　{x.validUntil&&'有效至 '+x.validUntil} {x.sourceUrl&&<a href={x.sourceUrl} target="_blank" rel="noopener noreferrer">查看原文</a>}</p>
       {reason&&<small className="v5-loss">{reason}</small>}</div>
     <strong>{yuan(x.rent)}{x.rent!=null&&' / 月'}</strong>
     <div className="v5-actions">
       <button className="v5-text" onClick={()=>openDialog('lead',x.id)}>编辑</button>
       <button className="v5-btn" onClick={()=>add(x)} disabled={!matched&&(unavailable(x)||p.shops.length>=20)}>{matched?'更新候选报价':'加入候选'}</button>
       <button className="v5-icon" aria-label={'移除线索 '+x.name} onClick={()=>{
          if(window.confirm('移除“'+x.name+'”的招租线索？已加入的候选铺位保留。'))saveProject({...p,listings:all.filter(v=>v!==x)})
       }}><Trash2 size={16}/></button>
     </div>
   </div>
  })}
  {rows.length>limit&&<button className="v5-btn" onClick={()=>setLimit(limit+20)}>查看更多</button>}
 </section>
}
