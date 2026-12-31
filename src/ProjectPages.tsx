import {useMemo,useState,lazy,Suspense} from 'react'
import {ChangeMark,PanelMotion,ReorderGroup,Segments,Spinner} from './Feedback'
import {segment} from './motion'
import {ArrowRight,ArrowUpDown,ChartNoAxesCombined,CheckCircle2,ChevronRight,Download,FileUp,MapPinned,PenLine,Plus,Printer,SlidersHorizontal,Sparkles,Store,Trash2,Undo2,ArrowUpRight} from 'lucide-react'
import {type Data,profileFor} from './types'
import {standAlone,useApp} from './store'
import {ages,amount,availabilityLabels,costFields,csvFile,demographicLabels,flowKey,groups,mean,metrics,periodText,ratioText,severity,weekend,yuan,type Project,type Flow,type Measurement,type Severity} from './project'
import {Competition} from './Competition'
import {Evidence,fieldUrl} from './Exchange'
import {Smartphone,FileArchive} from 'lucide-react'
import {funding} from './businessMath'
import {projectYear,reviewFor} from './forecast'
const SyncStatus=lazy(()=>import('./SyncStatus'))
import {connectProject,resumeMap,go,openDialog,selectSite,undoPreview,useBound,useDemo,useProjects} from './projectStore'
import {download,printText,projectReport} from './projectReport'
import {marketLine} from './businessPlan'
import {competitorSummary} from './competitorComparison'

import {MarketPanel} from './MarketData'
import AreaMonitor from './AreaMonitor.tsx'
import RetailAdvice from './RetailAdvice.tsx'
import FlowCoverage from './FlowCoverage'
import AudienceOverview from './AudienceOverview'
import FeedBindings from './FeedBindings.tsx'
import {SavedAreas} from './AreaGrid'
import ScoreBoard from './ScoreBoard'
import {explainScore,scoreSites,scoreLabel,scoreText,verification,type SiteScore} from './scoreSites'
const Planner=lazy(()=>import('./Planner'))
const Listings=lazy(()=>import('./Listings'))
import {OpeningChecks,OpeningTool} from './OpeningTools'
import {assessmentText,quoteWarning,today} from './project'
import {downsideText} from './decisionSummary'
import {exitLines} from './exitFinance'
import {NextStep,ComparableTraffic} from './Guidance'
import {ProfitSummary} from './ProfitSummary'
import {profitOutdated,previousRankingNote,independentRanking} from './project'
const StressPlan=lazy(()=>import('./Operations').then(m=>({default:m.StressPlan})))
const CashPlan=lazy(()=>import('./Operations').then(m=>({default:m.CashPlan})))
const Review=lazy(()=>import('./Operations').then(m=>({default:m.Review})))
const ExitTrial=lazy(()=>import('./ExitTrial'))
const signs=['danger','care','unknown','clear'] as const
function Status({label}:{label:Severity}){
 return <span className={'v5-pill '+signs[severity.indexOf(label)]}><i/>{label}</span>
}
function Empty({p}:{p:Project}){
 return <section className="v5-empty">
    <Store size={36}/><h2>添加第一处候选铺位</h2>
    <p>先记下铺位名称和租金，后续可补录客流、投资费用和租赁条件。</p>
    <div className="v5-actions"><button className="v5-btn main" onClick={()=>openDialog('shop')}><Plus size={17}/>添加铺位</button>
    <button className="v5-btn" onClick={()=>openDialog('listing')}>导入招租</button>
     <button className="v5-btn" onClick={()=>openDialog('import',undefined,'shops')}><FileUp size={16}/>导入表格</button></div></section>
}
function Choose({p,id}:{p:Project,id:string}){
 return <select aria-label="分析铺位" value={id} onChange={e=>selectSite(e.target.value)}>
   {p.shops.map(x=><option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}</select>
}
function Summary({items}:{items:{name:string,value:string,sub:string,color?:string}[]}){
 return <section className="v5-metrics">{items.map(({name,value,sub,color})=><div key={name}>
    <span>{name}</span><strong style={{color}}><ChangeMark value={value}>{value}</ChangeMark></strong><small>{sub}</small></div>)}</section>
}
function Portfolio({p,rows}:{p:Project,rows:Measurement[]}){
 const [sort,setSort]=useState<'id'|'rent'|'payback'|'base'|'risk'>('id')
 const [filter,show]=useState(false)
 const [only,choose]=useState(false)
 const [selected,pick]=useState<string[]>([])
 const kept=only&&p.applied?p.applied.ids:null
 const group=rows.filter(x=>selected.includes(x.shop.id))
 const visible=rows.filter(x=>(!filter||selected.includes(x.shop.id))&&(!kept||kept.includes(x.shop.id)))
 const val=(m:Measurement)=>sort==='rent'?m.shop.rent:sort==='payback'?m.finance?.payback?.[1]:
     sort==='base'?m.finance?-m.finance.base:null:sort==='risk'?severity.indexOf(m.level):0
 visible.sort((a,b)=>(val(a)??Infinity)-(val(b)??Infinity)||a.shop.id.localeCompare(b.shop.id,'zh-CN',{numeric:true}))
 const priced=rows.flatMap(m=>m.shop.rent??[])
 const passing=rows.filter(m=>m.finance&&m.finance.base>0)
 const known=rows.filter(m=>m.finance?.payback?.[1]!=null).sort((a,b)=>a.finance!.payback![1]!-b.finance!.payback![1]!)
 const fastest=known[0]
 const sum=(fn:(x:Measurement)=>number|undefined|null)=>{
   const parts=group.map(fn)
   return parts.some(x=>x==null)?null:parts.reduce<number>((v,x)=>v+Math.round(x!*100),0)/100
 }
 const full=p.applied?.rules.fullCapital
 const capitalName=full?'完整开店资金':'启动资金'
 const cash=(m:Measurement)=>funding(m.shop)[full?'fullCash':'capital']
 const ceiling=p.applied?p.applied.rules.maxCapital:p.goals.cash
 const total=sum(m=>m.shop.rent),capital=sum(cash),profit=sum(m=>m.finance?.base)
 const tooMany=group.length>p.count||total!=null&&total>p.budget||capital!=null&&ceiling!=null&&capital>ceiling
 const col=(key:typeof sort,text:string)=><th aria-sort={sort===key?key==='base'?'descending':'ascending':'none'}><button className={sort===key?'v5-text':''} onClick={()=>setSort(key)}>{text}<ArrowUpDown size={13}/></button></th>
 const exp=rows.filter(x=>x.level==='高风险').length
 return <>
   <Summary items={[
     {name:'候选铺位',value:p.shops.length+' 处',sub:rows.filter(m=>m.shop.availability==='available').length+' 处确认在租'},
     {name:'已报价月租',value:priced.length?yuan(Math.min(...priced))+(Math.max(...priced)>Math.min(...priced)?' – '+amount(Math.max(...priced)):''):'待补充',sub:priced.length+' 处有报价'},
     {name:'最短静态回本期',value:periodText(fastest?.finance??null),sub:fastest?fastest.shop.id+' · '+fastest.shop.name:passing.length+' 处基准结余为正',color:'var(--fern)'},
     {name:'高风险铺位',value:exp+' 处',sub:rows.filter(x=>x.risks.some(r=>r.level==='待核实')).length+' 处仍需核实资料',color:exp?'#a3452a':undefined}
   ]}/>
   <section className="v5-panel">
     <div className="v5-line">
       <div><h2>铺位清单 <small>{visible.length} / {rows.length}</small></h2><p>勾选多处可核算合计资金，点击铺位查看经营详情。</p></div>
       <div className="v5-actions">
         {p.applied&&<button className="v5-btn" aria-pressed={!!kept} onClick={()=>choose(!only)}>仅看通过 ({p.applied.ids.length})</button>}
         <button className="v5-btn" onClick={()=>openDialog('listing')}>导入招租</button>
     <button className="v5-btn" onClick={()=>openDialog('import',undefined,'shops')}><FileUp size={15}/>导入表格</button>
         <button className="v5-btn" onClick={()=>download('铺位清单.csv',csvFile(p,'shops'))}><Download size={15}/>导出</button>
         <button className="v5-btn main" onClick={()=>openDialog('shop')} disabled={p.shops.length>=20}><Plus size={16}/>添加铺位</button>
       </div>
     </div>
     {!!group.length&&<div className={tooMany?'v5-note exceeds':'v5-note'}>
        <b>已选 {group.length} 处</b><span>月租 {yuan(total)}</span><span>{capitalName} {yuan(capital)}</span><span>基准月结余 {yuan(profit)}</span>{tooMany&&<b>超过项目限制</b>}
        <button onClick={()=>show(!filter)}>{filter?'显示全部':'只看已选'}</button><button onClick={()=>{pick([]);show(false)}}>清空勾选</button></div>}
     {group.length>1&&<ComparableTraffic p={p} ids={group.map(x=>x.shop.id)}/>}
     <label className="v5-sort-small">排序<select value={sort} onChange={e=>setSort(e.target.value as typeof sort)}>
       <option value="id">按铺位编号</option><option value="rent">月租从低到高</option><option value="payback">回本从快到慢</option>
       <option value="base">月结余从高到低</option><option value="risk">风险从高到低</option>
     </select></label>
     <div className="v5-scroll"><table className="v5-ledger">
      <thead><tr>{col('id','铺位')}<th>出租状态</th>{col('rent','月租')}<th>{capitalName}</th><th>全部采样均值 / 15 分钟</th>{col('base','月结余')}{col('payback','回本期')}{col('risk','风险')}<th>操作</th></tr></thead>
      <ReorderGroup as="tbody" order={visible.map(m=>m.shop.id)}>{visible.map(m=>{
       const {shop:s,finance:f}=m
       const current=selected.includes(s.id)
       return <tr key={s.id} data-order-id={s.id} className={current?'chosen':''}><td><div className="v5-title-cell">
         <input type="checkbox" aria-label={'对比 '+s.id} checked={current} onChange={e=>{
           const v=e.target.checked?[...selected,s.id]:selected.filter(x=>x!==s.id);pick(v);if(!v.length)show(false)
         }}/>
         <button onClick={()=>{selectSite(s.id);go('analysis')}}><b>{s.id}</b><span>{s.name}<small>{s.area?amount(s.area)+' ㎡':'面积待核'}{s.lease?' · '+s.lease+' 个月':''}</small></span></button></div></td>
         <td data-label="出租状态">{availabilityLabels[s.availability??'unknown']}{!p.demo&&quoteWarning(s,p.reviewDays)&&<small className="lease-note">{quoteWarning(s,p.reviewDays)}</small>}</td><td data-label="月租">{yuan(s.rent)}</td><td data-label={capitalName}>{yuan(cash(m))}</td>
         <td data-label="人次 / 15 分钟">{m.average==null?'未采集':amount(m.average)}</td><td data-label="月结余" className={f&&f.base<0?'v5-loss':''}>{yuan(f?.base)}</td>
         <td data-label="回本期">{periodText(f)}</td><td><Status label={m.level}/></td>
         <td><button className="v5-text" aria-label={'编辑 '+s.id} onClick={()=>openDialog('shop',s.id)}><PenLine size={15}/>编辑</button>
          <button className="v5-icon" title="移除铺位" aria-label={'移除 '+s.id} onClick={()=>openDialog('remove',s.id,'shops')}><Trash2 size={15}/></button></td>
       </tr>
      })}</ReorderGroup></table></div>
     {!visible.length&&<p className="v5-note">没有符合当前筛选的铺位，请调整条件。</p>}
     <p className="v5-endnote">回本期按基准单量计算。{full?'完整开店资金含可退押金、首批进货、预付租金和周转储备。' : '启动资金含可退押金。'}月结余已扣除租金。分流假设请到「经营分析 → 现金流与分流」试算。</p>
   </section>
 </>
}
function Records({p,section}:{p:Project,section:'flow'|'audience'}){
 const [limit,expand]=useState(15)
 const flow=section==='flow'
 const asOf=today()
 const measured=flow?p.flow.filter(x=>x.date<=asOf):[]
 const rows=flow?[...p.flow].sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time)):p.audience
 const shown=rows.slice(0,limit)
 return <section className="v5-panel">
   <div className="v5-line"><div><h2>{flow?'分时客流':'客群调查'} <small>{rows.length} 条</small></h2>
    <p>{flow?'铺位记录用于门前客流对比，起点记录可用于路线加权。':'按铺位保存最新一份匿名调查，支持覆盖更新。'}</p></div>
    <div className="v5-actions">
     {flow&&<button className="v5-btn" onClick={()=>openDialog('sources','flow')}>{standAlone?'核对客流表':'更新授权客流'}</button>}
     <button className="v5-btn" onClick={()=>openDialog('import',undefined,section)}><FileUp size={15}/>导入表格</button>
     <button className="v5-btn" onClick={()=>download((flow?'客流':'客群')+'记录.csv',csvFile(p,section))}><Download size={15}/>导出</button>
     <button className="v5-btn main" onClick={()=>openDialog(section)}><Plus size={16}/>{flow?'记录客流':'填写画像'}</button>
   </div></div>
   {flow?<FlowCoverage p={p}/>:<AudienceOverview p={p}/>}
   {flow&&<ComparableTraffic p={p} ids={p.shops.map(x=>x.id)}/>}
   {flow&&measured.length<p.flow.length&&<p className="v5-warn">有 {p.flow.length-measured.length} 条记录晚于今天，未计入客流统计，请核对日期。</p>}
   {flow&&<HeatGrid records={measured}/>}
   {!!rows.length?<div className="v5-scroll"><table><thead><tr>{(flow?['位置','日期','时段','人次 / 15 分钟','来源','操作']:['铺位','日期','均次消费','主要身份','年龄段','来源','操作']).map(k=><th key={k}>{k}</th>)}</tr></thead><ReorderGroup as="tbody" order={shown.map(x=>'kind'in x?flowKey(x):x.id)}>
    {shown.map(x=>{
     const id='kind'in x?flowKey(x):x.id
     const loc='kind'in x&&x.kind==='origin'?'路线起点':p.shops.find(s=>s.id===x.id)?.name
     return <tr key={id} data-order-id={id}><td>{x.id} · {loc}</td><td>{x.date}
      {!('kind'in x)&&<small>{x.period??'时段未注明'} · {x.sampleSize==null?'样本量未填':amount(x.sampleSize)+' 份'}</small>}</td>
      {'kind'in x?<><td>{x.time}</td><td>{amount(x.people)}</td></>:<><td>{yuan(x.spend)}</td>{[groups,ages].map((list,i)=><td key={i}>{list.map(k=>x[k]!=null?demographicLabels[k]+' '+x[k]+'%':'').filter(Boolean).join(' / ')||'待补充'}</td>)}</>}
      <td>{x.source}</td><td><button className="v5-text" onClick={()=>openDialog(section,id)}>编辑</button><button className="v5-icon" aria-label={'移除 '+id} onClick={()=>openDialog('remove',id,section)}><Trash2 size={15}/></button></td></tr>
    })}</ReorderGroup></table></div>:<p className="v5-note">还没有{flow?'采样':'画像'}记录。可以手工填写，或下载模板批量导入。</p>}
   {rows.length>limit&&<button className="v5-btn" onClick={()=>expand(limit+25)}>查看更多记录</button>}
 </section>
}
function HeatGrid({records}:{records:Flow[]}){
 const [chosen,choose]=useState<'shop'|'origin'>()
 const kind=chosen??(!records.length||records.some(x=>x.kind==='shop')?'shop':'origin')
 const [period,filter]=useState('all')
 const list=records.filter(x=>x.kind===kind&&(period==='all'||weekend(x.date)===(period==='weekend')))
 const allTimes=[...new Set(list.map(x=>x.time))].sort()
 const [start,move]=useState(0)
 const offset=start>=allTimes.length?0:start
 const times=allTimes.slice(offset,offset+24)
 const cells=new Map<string,Map<string,number[]>>()
 for(const x of list){
   if(!cells.has(x.id))cells.set(x.id,new Map())
   const row=cells.get(x.id)!
   if(!row.has(x.time))row.set(x.time,[0,0])
   const value=row.get(x.time)!
   value[0]+=x.people;value[1]++
 }
 const means=[...cells].map(([id,row])=>({id,values:times.map(time=>{const x=row.get(time);return x?Math.round(x[0]/x[1]*100)/100:null})}))
 const peak=Math.max(1,...[...cells.values()].flatMap(row=>[...row.values()].map(([v,n])=>v/n)))
 return <div className="v5-heat">
   <div className="v5-line"><h3>实测时段热力 <small>格内为平均人次 / 15 分钟</small></h3>
     <div className="v5-actions"><select aria-label="采样类型" value={kind} onChange={e=>{choose(e.target.value as typeof kind);move(0)}}><option value="shop">铺位门前</option><option value="origin">路线起点</option></select>
     <select aria-label="日期筛选" value={period} onChange={e=>{filter(e.target.value);move(0)}}><option value="all">全部日期</option><option value="weekday">工作日</option><option value="weekend">周末</option></select></div>
   </div>
   {allTimes.length>24&&<div className="v5-actions"><button className="v5-btn" disabled={!offset} onClick={()=>move(offset-24)}>上一组</button>
    <small>时段 {offset+1}–{offset+times.length} / {allTimes.length}</small><button className="v5-btn" disabled={offset+24>=allTimes.length} onClick={()=>move(offset+24)}>下一组</button></div>}
   <PanelMotion scene={kind+period+offset} order={offset}>
   {list.length?<div className="v5-scroll"><table><thead><tr><th>编号</th>{times.map(t=><th key={t}>{t}</th>)}</tr></thead>
    <tbody>{means.map(x=><tr key={x.id}><th>{x.id}</th>{x.values.map((v,i)=><td key={times[i]} style={{background:v==null?'#f1f3f2':'rgba(0,117,89,'+(.06+v/peak*.91)+')',color:(v??0)/peak>.61?'white':'#15473c'}}>{v??'—'}</td>)}</tr>)}</tbody>
   </table></div>:<p>此范围暂无采样。</p>}
   </PanelMotion>
   <small>颜色越深，人次越多。横线表示未采集，0 表示现场未观察到行人。</small>
 </div>
}
function Trend({records}:{records:Flow[]}){
 const [slot,setSlot]=useState('')
 const periods=[...new Set(records.map(r=>r.time))].sort()
 const obs=slot?records.filter(x=>x.time===slot):records
 const days=[...new Set(obs.map(r=>r.date))].sort().slice(-14)
 const counts=days.map(day=>mean(obs.filter(x=>x.date===day))!)
 const top=Math.max(...counts,1)
 const points=counts.map((v,i)=>[15+(counts.length>1?570*i/(counts.length-1):285),135-v/top*108])
 const path=points.map(([x,y],i)=>(i?'L':'M')+x+' '+y).join(' ')
 const [cursor,pick]=useState('')
 const hovered=days.indexOf(cursor)
 const index=hovered<0?days.length-1:hovered
 return <section className="v5-panel v5-trend">
   <div className="v5-line"><h2>门前客流趋势</h2><select aria-label="客流时段" value={slot} onChange={e=>setSlot(e.target.value)}><option value="">全部采样时段</option>{periods.map(t=><option key={t}>{t}</option>)}</select></div>
   {obs.length?<><div className="v5-trend-label"><b><ChangeMark value={days[index]}>{days[index]}　{amount(counts[index])} 人次</ChangeMark></b><small>日均每 15 分钟 · 最近 {days.length} 个采样日</small></div>
    <svg viewBox="0 0 600 146" tabIndex={0} role="slider" aria-label="查看每日客流" aria-valuemin={1} aria-valuemax={days.length}
      aria-valuenow={index+1} aria-valuetext={days[index]+' · '+amount(counts[index])+' 人次'}
      onKeyDown={e=>{
        const move:Record<string,number>={ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,Home:0,End:days.length-1}
        if(!Object.hasOwn(move,e.key))return
        e.preventDefault()
        pick(days[Math.min(days.length-1,Math.max(0,move[e.key]))])
      }}
      onPointerLeave={e=>{if(e.pointerType==='mouse'&&!e.currentTarget.matches(':focus-visible'))pick('')}}>
      <defs><linearGradient id="v5fill" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#10a57c" stopOpacity=".22"/><stop offset="1" stopColor="#10a57c" stopOpacity=".01"/></linearGradient></defs>
      {[27,63,99,135].map(y=><path key={y} d={'M15 '+y+'H585'} stroke="#dce8e4" strokeDasharray="4 4"/>)}
      <g key={slot} className="trend-lines">
       {points.length>1&&<path d={path+' L585 135H15Z'} fill="url(#v5fill)"/>}
       <path d={path} fill="none" stroke="#058163" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
      </g>
      <path className="trend-guide" d="M0 10V135" stroke="#0a8569" strokeDasharray="3 4" strokeOpacity=".45"
        style={{transform:'translateX('+points[index][0]+'px)'}}/>
      {points.map(([x,y],i)=><g key={days[i]}><circle cx={x} cy={y} r={index===i?7:4} fill="#008061" stroke="white" strokeWidth="2"/>
       <rect x={i?(points[i-1][0]+x)/2:0} y="0"
         width={days.length===1?600:i===0||i===days.length-1?15+285/(days.length-1):570/(days.length-1)}
         height="145" fill="transparent" onPointerEnter={()=>pick(days[i])} onClick={()=>pick(days[i])}><title>{days[i]} · {counts[i]} 人次</title></rect></g>)}
    </svg>
    <div className="v5-range"><span>{days[0]}</span>{days.length>1&&<span>{days.at(-1)}</span>}</div>
    <div className="v5-substats">{['工作日','周末'].map((v,i)=>{
      const items=obs.filter(x=>weekend(x.date)===!!i)
      return <div key={v}>{v}均值 <b>{items.length?amount(mean(items))+' 人次':'未采集'}</b><small>{items.length} 次采样</small></div>
    })}</div>
   </>:<p className="v5-note">暂无门前客流记录。补充多天同时段样本后可进行对照。</p>}
   <button className="v5-text" onClick={()=>openDialog('flow')}><Plus size={15}/>记录客流</button>
 </section>
}
function Portrait({m}:{m:Measurement}){
 const a=m.audience
 return <section className="v5-panel">
    <div className="v5-line"><h2>客群画像</h2><button className="v5-text" onClick={()=>openDialog('audience',m.shop.id)}><PenLine size={14}/>{a?'编辑画像':'填写画像'}</button></div>
    {a?<><p>{a.source} · {a.date} · {a.period??'时段未注明'} · {a.sampleSize==null?'样本量未填':amount(a.sampleSize)+' 份'}　均次消费 {yuan(a.spend)}</p>
     {[groups,ages].map((keys,i)=>a[keys[0]]!=null&&<section key={i} className="v5-bars">
       <h3>{i?'年龄构成':'主要身份'}</h3><div className="v5-stack">{keys.map((k,j)=>
         <i key={k} style={{...segment((a[k]??0)/100,keys.slice(0,j).reduce((sum,key)=>sum+(a[key]??0),0)/100),background:'var(--chart'+j+')'}}/>)}</div>
       <div className="v5-barkeys">{keys.map((k,j)=><span key={k}><i style={{background:'var(--chart'+j+')'}}/>{demographicLabels[k]} <b>{ratioText(a[k])}</b></span>)}</div>
     </section>)}
    </>:<p className="v5-note">还没有匿名调查数据。请填写年龄、身份或消费水平，避免录入个人信息。</p>}
 </section>
}
function Financials({m,p}:{m:Measurement,p:Project}){
 const {shop:s,finance:f,risks}=m
 const asOf=today()
 const sampling=p.flow.filter(x=>x.kind==='shop'&&x.id===s.id&&x.date<=asOf)
 const year=projectYear(s,p.ops)
 const money=funding(s)
 const values=f?[f.conservative,f.base,f.optimistic]:[]
 const peak=Math.max(...values.map(Math.abs),1)
 return <>
   <Summary items={[
     {name:'启动资金',value:yuan(money.capital),sub:'可退押金 '+yuan(s.deposit)},
     {name:'每月经营结余',value:yuan(f?.base),sub:'保本 '+(f?f.breakEven==null?'不可达':f.breakEven+' 单 / 日':'待测算'),color:f&&f.base<0?'#a3452a':'var(--fern)'},
     {name:'静态回本期',value:periodText(f),sub:'一次性投入 '+yuan(money.investment)},
     {name:'静态年回报率',value:f?.annualRoi?.[1]!=null?ratioText(f.annualRoi[1]):'—',sub:'按基准月结余估算'}
   ]}/>
   <div className="v5-columns">
     <section className="v5-panel">
       <div className="v5-line"><h2>三档经营测算</h2><button className="v5-text" onClick={()=>openDialog('shop',s.id)}><PenLine size={15}/>调整单店参数</button></div>
       <p>日订单 {s.orders??p.ops.orders} 单 · 客单价 {yuan(s.price??p.ops.price)} · 每单成本 {yuan(s.variable??p.ops.variable)}</p>
       <p>月租 {yuan(s.rent)} · 月固定支出 {yuan(s.fixed??p.ops.fixed)} · 每月营业 {s.days??p.ops.days} 天</p>
       {f?<><div className="v5-forecast">{['保守 80%','基准 100%','乐观 120%'].map((name,i)=>
         <div key={i}><span>{name}</span><div><i style={{...segment(Math.abs(values[i])/peak),background:values[i]<0?'#c86745':i===1?'#087d5d':'#7bbda5'}}/></div>
          <b className={values[i]<0?'v5-loss':''}>{yuan(values[i])}</b><small>{periodText(f,i)}</small></div>)}</div>
         <p>上图只改变基准订单量，色条长度表示月结余绝对值，橙色为亏损。</p>
         <div className={year.downside!=null&&year.downside<0?'v5-warn':'v5-note'}>计入分流和已采用的压力条件，稳定月结余 {yuan(year.stable?.profit)}。{downsideText(year.downside)}</div>
       </>:<div className="v5-warn">补充月租后可估算回本期和月结余。</div>}
     </section>
     <section className="v5-panel">
       <div className="v5-line"><h2>开店投入</h2><span className="v5-muted">单位 · 元</span></div>
       {Object.entries(costFields).map(([k,name])=><div key={k} className="v5-kv"><span>{name}</span><b>{yuan(s[k as keyof typeof costFields])}</b></div>)}
       <div className="v5-kv"><span>开业推广</span><b>{yuan(s.promotion)}</b></div><div className="v5-kv"><span>完整开店资金</span><b>{yuan(money.fullCash)}</b></div>
       <p>资金占用包含押金。一次性投入为零时不计算年回报率。</p>
     </section>
     <Trend key={s.id} records={sampling}/>
     <Portrait m={m}/>
   </div>
   <RetailAdvice key={p.id+s.id} p={p} s={s}/>
   <section className="v5-panel">
    <div className="v5-line"><h2>风险与核实建议</h2><Status label={m.level}/></div>
    {risks.map(x=><div className="v5-risk" key={x.title}><Status label={x.level}/><b>{x.title}</b><span>{x.text}</span></div>)}
    <p>报价来源 {s.source??'待核实'} · {s.date??'日期待补充'}　{s.address}　{s.note}</p>
   </section>
 </>
}
export function ReportSupplement({p,scores}:{p:Project,scores:SiteScore[]}){
 return <section className="v5-supplement"><h2>投资与实勘详情</h2>
   <p>{p.demo?'合成演示':'本机资料'} · 按各铺位独立假设测算。更新资料后请预览并应用，再核对地图推荐。</p>
   {p.selection&&<details className="v5-fold"><summary>商圈对比 · {p.selection.areas.length} 个商圈</summary>
     {p.selection.areas.map(x=><p key={x.name}>{x.name} · 预算内在租 {amount(x.count)} · 月租中位数 {yuan(x.rent)} · {x.source} {x.date}</p>)}
   </details>}
   {!!scores.length&&<details className="v5-fold"><summary>铺位综合评分与现场核实清单</summary>
     {scores.map(r=><p key={r.shop.id}>{r.shop.name} · {scoreLabel(r)} · {scoreText(r)}　{explainScore(scores,r)}{verification(r).join('，')}</p>)}
   </details>}
   {!!p.markets.length&&<details className="v5-fold"><summary>商圈数据 · {p.markets.length} 条</summary>
    {p.markets.map(x=><p key={x.id}>{marketLine(x)}</p>)}
   </details>}
   {p.flow.some(x=>x.kind==='shop')&&<ComparableTraffic p={p} ids={p.shops.map(s=>s.id)}/>}
   {metrics(p).map(m=>{
     const {shop:s,finance:f}=m
     const cash=funding(s),plan=projectYear(s,p.ops),last=reviewFor(p,s.id).rows.at(-1)
     return <details className="v5-fold" key={s.id}><summary>{s.id} {s.name}　{periodText(f)}　{m.level}</summary>
      <p>基础启动资金 {yuan(cash.capital)} · 基准月结余 {yuan(f?.base)} · 年回报率 {ratioText(f?.annualRoi?.[1])}</p>
      <p>完整开店资金 {yuan(cash.fullCash)} · 首年资金缺口 {yuan(plan.gap)} · 建议备款 {yuan(plan.needed)}</p>
      <p>假设订单分流 {s.loss??0}% · 稳定月结余 {yuan(plan.stable?.profit)} · 盈利优先按已确认假设计算</p>
      <p>{downsideText(plan.downside)}</p>
      {p.surveys.some(row=>row.id===s.id)&&<p>{competitorSummary(p,s.id)}</p>}
      {s.exitPlan&&exitLines(p,s).map((line,i)=><p key={i}>{line}</p>)}
      {last&&<p>{last.actual.month} 实际利润 {yuan(last.actual.profit)} · 预测利润 {yuan(last.forecast?.profit)} · 差额 {yuan(last.diff)}</p>}
      {s.stress&&<p>第 {s.stress.from} 月起涨租 {s.stress.rentRise}%，新增月人工 {yuan(s.stress.labor)}，单均成本增加 {s.stress.unitRise}%，税费占营收 {s.stress.tax}%。</p>}
      <p>{availabilityLabels[s.availability??'unknown']} · 报价有效至 {s.validUntil??'未注明'} {s.sourceUrl&&<a href={s.sourceUrl} target="_blank" rel="noopener noreferrer">查看招租原始链接</a>}</p>
      {p.visits.filter(v=>v.id===s.id).flatMap(v=>v.assessments?.map(x=><p key={v.key+x.photo}>{v.date} · {assessmentText(x)}</p>)??[])}
      <p>报价来源 {s.source??'待核实'} · {s.date??'待补充'}　全部采样均值 {amount(m.average)} 人次 / 15 分钟</p>
      {m.risks.map(x=><p key={x.title}>{x.title} · {x.text}</p>)}
     </details>
   })}
   <button className="v5-text" onClick={()=>go('analysis')}>查看经营分析 <ArrowRight size={16}/></button>
 </section>
}
function Independent({p,lab=false}:{p:Project,lab?:boolean}){
 const ready=useProjects(s=>s.readyForMap===p.id)
 const {onlineError,busy,pending,checking,progress}=useApp()
 const pendingMap=busy||pending||checking
 const failure=ready&&onlineError&&!pendingMap
 const found=p.shops.filter(x=>x.lat!=null&&x.lng!=null&&x.rent!=null)
 if(p.demo&&p.selection)return <section className="v5-panel v5-independent">
   <MapPinned size={33}/><h2>杭州三商圈模拟体验</h2>
   <p>这里使用模拟实走时间，没有真实地图坐标。可回到项目比较铺位，或另开地图示例查看路线计算。</p>
   <div className="v5-actions"><button className="v5-btn main" onClick={()=>go('properties')}>继续比铺 <ArrowRight size={15}/></button>
    <button className="v5-btn" disabled={pendingMap} onClick={async()=>{await useDemo();go(lab?'lab':'desk')}}>打开地图示例</button></div>
 </section>
 return <section className="v5-panel v5-independent">
   <MapPinned size={33}/><h2>{pendingMap?(progress||'正在核对地图'):lab?'步行路线待核对':'实勘项目尚未关联地图'}</h2>
   {failure&&<div className="v5-warn" role="alert">{onlineError.replace(/当前仍为合成演示。$/,'')} 本机项目与点位草稿已保留。</div>}
   <p>已收集 {p.shops.length} 处铺位，其中 {found.length} 处已填月租与高德坐标。{standAlone?'请把项目导入联网的网站，连接高德后核对步行路线。':'连接高德仅会带入坐标和报价完整的铺位，确认开始分析时将消耗地图额度。'}</p>
   <div className="v5-actions"><button className="v5-btn main" onClick={()=>go('properties')}>继续比铺 <ArrowRight size={15}/></button>
    {!standAlone?<button className="v5-btn" disabled={pendingMap} onClick={()=>failure?resumeMap(p):connectProject(p)}>{failure?'重试地图核对':'带入高德核对'}</button>:<button className="v5-btn" onClick={()=>openDialog('library')}>管理项目</button>}
    <button className="v5-text" disabled={pendingMap} onClick={()=>useDemo()}>返回合成演示</button>
   </div>
 </section>
}
function FieldReport({p,data,bound}:{p:Project,data:Data,bound:Record<string,string>}){
 const scores=useMemo(()=>scoreSites(p,data,bound),[p,data,bound])
 const text=useMemo(()=>projectReport(p,false,scores),[p,scores])
 return <article className="v5-panel v5-paper">
    <div className="v5-line"><h2>投资与回本对照</h2><div className="v5-actions"><button className="v5-btn" onClick={()=>printText(text)}><Printer size={15}/>打印 / PDF</button>
    <button className="v5-btn main" onClick={()=>download(p.name+'-决策书.md',text)}><Download size={15}/>下载报告</button></div></div>
    {p.applied?.rules.profit&&<ProfitSummary {...independentRanking(p,p.applied.rules)}/>}
    <p>资料来自手工录入与导入。{p.summary?'上次路线摘要为 '+p.summary+'，请重新核对。':'未接入真实路线，暂不提供路线推荐。'}</p>
    <div className="v5-scroll"><table><thead><tr>{['铺位','月租','启动资金','保守结余','基准结余','乐观结余','回本期','年回报率'].map(t=><th key={t}>{t}</th>)}</tr></thead>
    <tbody>{metrics(p).map(({shop:s,finance:f})=><tr key={s.id}><td>{s.id} · {s.name}</td><td>{yuan(s.rent)}</td><td>{yuan(funding(s).capital)}</td>
     <td>{yuan(f?.conservative)}</td><td>{yuan(f?.base)}</td><td>{yuan(f?.optimistic)}</td><td>{periodText(f)}</td><td>{ratioText(f?.annualRoi?.[1])}</td></tr>)}</tbody></table></div>
    <ReportSupplement p={p} scores={scores}/>
    {text.slice(text.indexOf('## 签约前复核')).split('\n').filter(Boolean).map(t=>t.startsWith('#')?<h2 key={t}>{t.slice(3)}</h2>:<p key={t}>{t}</p>)}
 </article>
}

const pageName={properties:'铺位对比',analysis:'经营分析',report:'决策报告',desk:'选址工作台',lab:'验证实验室'}
export function ProjectPages({data,p}:{data:Data,p:Project}){
 const {section,active,issue,saving,selected,undo,guiding}=useProjects()
 const tab=useProjects(s=>s.propertyTab)
 const evidence=tab==='visits'
 const [analysis,choose]=useState(0)
 const view=useApp(s=>s.view)
 const rows=useMemo(()=>metrics(p),[p])
 const bound=useBound(p,data)
 const profit=useMemo(()=>p.applied?.rules.profit&&!Object.keys(bound).length?independentRanking(p,p.applied.rules):null,[p,bound])
 const current=rows.find(m=>m.shop.id===selected)??rows[0]
 const page=view==='analysis'?'analysis':view
 const actions=page==='properties'||page==='analysis'
 const category=tab??section
 const position=page==='analysis'?analysis:['areas','scores','shops','flow','audience','surveys','markets','visits','listings','checks'].indexOf(category==='trial'?'areas':category)
 const scene=page==='analysis'?analysis+'-'+current?.shop.id:category
 const saveLabel=!active?'尚未保存':issue?'本页暂存':saving?'保存中…':'已保存至本机'
 return <main key={page} className="v5-page" data-surface="project" id="main-panel" tabIndex={-1}><div className={'v5-wrap'+(p.selection&&page==='properties'?' v8-project':'')}>
    <div className="v5-line v5-heading"><div>
     <div className="v5-crumb"><span className={p.demo?'demo':''}>{p.demo?'合成演示':'实勘项目'}</span>
       <button onClick={()=>openDialog('library')}>{p.name} <ChevronRight size={14}/></button>
       <ChangeMark value={saveLabel}>{saveLabel}</ChangeMark>
     </div>
     <h1>{pageName[page]}{page==='analysis'&&current&&<Choose p={p} id={current.shop.id}/>}</h1>
     <p>{p.city} · {p.area}　{profileFor(p).name}　最多 {p.count} 家　<span className="v8-amount">月租预算 {yuan(p.budget)}</span></p>
    </div>
    {actions&&<div className="v5-actions">
      {undo&&<button className="v5-text" onClick={undoPreview}><Undo2 size={15}/>撤销应用</button>}
      <button className="v5-btn" onClick={()=>openDialog('rules')}><SlidersHorizontal size={16}/>经营参数</button>
      <button className="v5-btn" onClick={()=>openDialog('assistant')}><Sparkles size={16}/>经营助手</button>
      <button className="v5-btn main" disabled={!rows.length} onClick={()=>openDialog('preview')}><ChartNoAxesCombined size={16}/>预览推荐条件</button>
    </div>}
    </div>
    {issue&&<div className="v5-warn">{issue}</div>}
    {active===p.id&&!p.demo&&!standAlone&&page==='properties'&&<FeedBindings key={'feeds/'+p.id} p={p}/>}
    {active===p.id&&page==='properties'&&<AreaMonitor key={'review/'+p.id} p={p}/>}
    {!standAlone&&active&&!p.demo&&<Suspense fallback={null}><SyncStatus key={p.id} id={p.id}/></Suspense>}
    {actions&&p.demo&&<div className="v5-band"><span>{p.selection?'模拟数据，仅供练习。':'示例资料仅供演练，真实铺位请单独建档。'}</span><button onClick={()=>openDialog('create')}>开始选址 <ArrowRight size={15}/></button></div>}
    {actions&&!p.demo&&<div className="v5-band"><span>{Object.keys(bound).length?'已关联 '+Object.keys(bound).length+' 处地图点位，请先预览再应用经营条件。':'独立比铺 · 可直接测算经营数据。连接高德后可核对步行路线。'}</span>
      <div className="v5-actions"><button onClick={()=>openDialog('exchange')}><FileArchive size={15}/>实勘包</button>
      {!standAlone&&<button onClick={()=>location.assign(fieldUrl())}><Smartphone size={15}/>手机实勘</button>}
      {!standAlone&&<button onClick={()=>connectProject(p)}>带入高德核对 <ArrowUpRight size={15}/></button>}</div>
    </div>}
    {actions&&Object.keys(bound).length>0&&profitOutdated(p,data)&&<div className="v5-warn">{previousRankingNote} <button className="v5-text" onClick={()=>openDialog('preview','profit')}>重新核对盈利推荐</button></div>}
    {p.applied&&actions&&<div className="v5-applied"><CheckCircle2 size={16}/>已应用筛选 · {p.applied.ids.length} 处通过单店条件　{p.applied.rules.availableOnly?'确认在租　':''}
      {p.applied.rules.maxPayback?'回本 ≤ '+p.applied.rules.maxPayback+' 个月　':''}{p.applied.rules.maxCapital!=null?(p.applied.rules.fullCapital?'完整开店资金':'启动资金')+' ≤ '+yuan(p.applied.rules.maxCapital):''}</div>}
    {page==='properties'&&section==='shops'&&!tab&&(profit?<ProfitSummary {...profit}/>:data.settings.strategy==='profit'&&Object.keys(bound).length>0&&!profitOutdated(p,data)?<ProfitSummary map plans={data.result.plans} reason={data.result.profitReason} checked={data.result.checked}/>:null)}
    {page==='analysis'&&!!rows.length&&<Segments className="v5-switch" multiline selection={analysis} aria-label="经营功能">
      {['单店经营','现金流与分流','压力测试','经营复盘','保本转化率','租金谈判','提前退租'].map((x,i)=><button key={x} aria-pressed={analysis===i} onClick={()=>choose(i)}>{x}</button>)}
    </Segments>}
    {page==='properties'&&<Segments className="v5-switch v8-tabs" multiline selection={category} aria-label="资料分类">
      {p.selection&&<button aria-pressed={tab==='areas'||tab==='trial'} onClick={()=>useProjects.setState({propertyTab:'areas'})}>商圈对比</button>}
      <button aria-pressed={tab==='scores'} onClick={()=>useProjects.setState({propertyTab:'scores'})}>综合评分</button>
      {(['shops','flow','audience','surveys','markets'] as const).map((v,i)=>
      <button key={v} aria-pressed={!tab&&section===v} onClick={()=>useProjects.setState({section:v,propertyTab:undefined})}>{['铺位资料','分时客流','客群画像','竞品调查','商圈数据'][i]}</button>)}
       <button aria-pressed={evidence} onClick={()=>useProjects.setState({propertyTab:'visits'})}>实勘与报价</button>
       <button aria-pressed={tab==='listings'} onClick={()=>useProjects.setState({propertyTab:'listings'})}>商铺招租</button>
       <button aria-pressed={tab==='checks'} onClick={()=>useProjects.setState({propertyTab:'checks'})}>开店核查</button></Segments>}
    <Suspense fallback={<p className="section-loading" role="status"><Spinner/> {page==='analysis'?'正在打开经营数据…':'正在加载招租线索…'}</p>}>
    <PanelMotion scene={scene} order={position}>
    {guiding===p.id&&page==='properties'&&section==='shops'&&!tab&&<NextStep rows={rows} goals={p.goals}/>}
    {(page==='desk'||page==='lab')?<Independent p={p} lab={page==='lab'}/>:
     page==='properties'&&(tab==='areas'||tab==='trial')&&p.selection?<SavedAreas key={p.id+tab} p={p} trial={tab==='trial'}/>:
     page==='properties'&&tab==='scores'?<ScoreBoard p={p} data={data} bound={bound}/>:
     page==='properties'&&tab==='listings'?<Listings p={p}/>:page==='properties'&&!tab&&section==='markets'?<MarketPanel p={p} d={data}/>:!rows.length?<Empty p={p}/>:
     page==='analysis'?(analysis===6?<ExitTrial key={p.id+current.shop.id} p={p} s={current.shop}/>:
       analysis>=4?<OpeningTool key={current.shop.id+'-'+analysis} p={p} site={current.shop} rent={analysis===5}/>:
       analysis===1?<CashPlan key={current.shop.id} p={p} s={current.shop} data={data}/>:
       analysis===2?<StressPlan key={current.shop.id} p={p} s={current.shop}/>:
       analysis===3?<Review key={current.shop.id} p={p} s={current.shop}/>:<Financials m={current} p={p}/>):
     page==='report'?<><Suspense fallback={null}><Planner p={p} data={data}/></Suspense><FieldReport p={p} data={data} bound={bound}/></>:
     tab==='checks'?<OpeningChecks key={current.shop.id} p={p} site={current.shop}/>:evidence?<Evidence p={p}/>:section==='surveys'?<Competition p={p} d={data}/>:section==='flow'||section==='audience'?<Records key={section} p={p} section={section}/>:<Portfolio p={p} rows={rows}/>}
    </PanelMotion></Suspense>
    <div className="v5-footer"><span>路线覆盖、门前人次与订单分别计算。请用实际经营资料核对预估值。</span>
       {actions&&<button className="v5-text" onClick={()=>go('report')}>查看决策报告 <ArrowRight size={16}/></button>}</div>
 </div></main>
}
