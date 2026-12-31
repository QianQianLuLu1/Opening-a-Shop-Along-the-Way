import {useState} from 'react'
import {ChangeMark} from './Feedback'
import {Calculator,Check,FileCheck2,PenLine} from 'lucide-react'
import {checkHelp,checkNames,checkStates,openingNumbers,reviewState,type Checks} from './opening'
import {amount,canNegotiate,withOpeningChecks,readShop,today,yuan,type Project,type Shop} from './project'
import {openDialog,saveProject,say,selectSite} from './projectStore'
import Preparation from './Preparation.tsx'

// Desktop drafts live only as long as the corresponding shop. The phone
// stores its drafts transactionally with the other field observations.
const drafts=new WeakMap<Shop,Checks>()
type CheckProps={p:Project,site:Shop,onSave?:(next:Project)=>void,busy?:boolean,draft?:Checks,onDraft?:(checks?:Checks)=>void}
export function OpeningChecks({p,site,onSave,busy,draft,onDraft}:CheckProps){
 const [entries,set]=useState<Checks>(()=>draft??drafts.get(site)??site.checks??{})
 function change(value:Checks){
   set(value)
   const dirty=JSON.stringify(value)!==JSON.stringify(site.checks??{})
   if(onDraft)onDraft(dirty?value:undefined)
   else if(dirty)drafts.set(site,value)
   else drafts.delete(site)
 }
 const [error,fail]=useState('')
 const {keys,failed,pending}=reviewState(p,{...site,checks:entries})
 const dirty=JSON.stringify(entries)!==JSON.stringify(site.checks??{})
 return <><section className="v5-panel v7-checks v7-shell">
  <div className="v5-line"><h2><FileCheck2 size={19}/> 开店核查</h2>
    {!onSave&&<select aria-label="核查铺位" value={site.id} onChange={e=>selectSite(e.target.value)}>
      {p.shops.map(s=><option value={s.id} key={s.id}>{s.id} · {s.name}</option>)}</select>}
  </div>
  <p>按当地规定和实际经营方式逐项确认。必需条件不符合时排除该铺位，待核实的铺位仍可试算。</p>
  <form onSubmit={e=>{
    e.preventDefault()
    try{
      const next=withOpeningChecks(p,site.id,entries)
      if(onSave)onSave(next)
      else{
        saveProject(next)
        drafts.delete(site)
        set(next.shops.find(x=>x.id===site.id)!.checks??{})
        say('已保存开店核查')
      }
      fail('')
    }catch(e){fail((e as Error).message)}
  }}>
   <div className={failed.length?'v5-warn':'v5-note'} role="status">
     {failed.length?(dirty?'保存后排除':'已排除')+' · '+failed.map(k=>checkNames[k]).join('、'):'无已确认的不符合项'}　{pending.length} 项待核实
   </div>
   {keys.map(k=>{
    const rec=entries[k],status=rec?.status??'pending'
    const patch=(v:Partial<NonNullable<Checks[typeof k]>>)=>change({...entries,[k]:{status,...rec,...v,date:today()}})
    return <div key={k} className={'v7-check '+status}>
      <div><b><ChangeMark value={status}>{checkNames[k]}</ChangeMark></b><p>{checkHelp[k]}</p></div>
      <select value={status} aria-label={checkNames[k]} onChange={e=>patch({status:e.target.value as typeof status})}>
        {Object.entries(checkStates).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select>
      <label><input aria-label={checkNames[k]+'核查依据'} placeholder="核查依据或待办" maxLength={160} value={rec?.note??''} onChange={e=>patch({note:e.target.value})}/>
       {rec&&<small>记录于 {rec.date}</small>}</label>
    </div>
   })}
   {error&&<p role="alert" className="v5-warn">{error}</p>}
   <div className="v5-cta" data-dirty={dirty||undefined}><small>{dirty?'核查草稿尚未应用':'核查结果仅作签约前参考'}</small>
     {dirty&&<button type="button" className="v5-text" disabled={busy} onClick={()=>change(site.checks??{})}>撤销编辑</button>}
     <button type="submit" className="v5-btn main" disabled={busy||!dirty}><Check size={16}/>保存核查</button>
   </div>
  </form>
 </section>
 {!onSave&&(dirty?<p className="v5-note">保存或撤销上方核查草稿后，可继续管理开店筹备进度。</p>:
    <Preparation key={p.id+site.id} p={p} s={site}/>)}
 </>
}
export function OpeningTool({p,site,rent}:{p:Project,site:Shop,rent:boolean}){
 const [input,set]=useState<Record<string,string>>({})
 const [error,fail]=useState('')
 const [saved,mark]=useState(false)
 const current={...site,...input}
 let s:Shop|undefined,problem=''
 try{s=readShop(current)}catch(e){problem=(e as Error).message}
 const n=s&&openingNumbers(p,s)
 function field(key:'passers'|'delivery'|'targetNet'|'rentMonths',label:string,unit:string,placeholder:string){
   return <label>{label}（{unit}）
    <input type="number" aria-label={label} min={key==='rentMonths'?1:0} step={key==='targetNet'?0.01:1} placeholder={placeholder}
     value={current[key]??''} onChange={e=>{mark(false);set({...input,[key]:e.target.value});fail('')}}/></label>
 }
 return <section className="v5-panel v7-shell">
   <div className="v5-line"><h2><Calculator size={19}/> {rent?'租金谈判':'保本转化率'}</h2>
    <button className="v5-text" onClick={()=>openDialog('shop',site.id)}><PenLine size={15}/>调整单店参数</button></div>
   <p>{site.name} · 月租 {yuan(site.rent)}　预计每天 {site.orders??p.ops.orders} 单　每月营业 {site.days??p.ops.days} 天</p>
   <div className="v7-pair">
    <form onSubmit={e=>{
      e.preventDefault()
      try{
       if(!s)return
       saveProject({...p,shops:p.shops.map(x=>x.id===s!.id?s!:x)})
       set({});mark(true);say(rent?'已保存谈租目标，实际报价不变':'已保存转化率参数')
      }catch(e){fail((e as Error).message)}
    }}>
     {rent?<>{field('targetNet','目标月结余','元','留空按保本计算')}
       {field('rentMonths','谈租回本期限','月',p.goals.months?'沿用项目目标 '+p.goals.months+' 个月':'可选，按一次性投入计算')}
       <p>按基准单量测算，取目标利润、回本期限和项目总月租预算中最低的上限。多店组合还需复核总预算。分流和涨租请另做压力测试。</p>
     </>:<>{field('passers','全天门前客流','人次','完整营业日经过的人次')}
       {field('delivery','日均外卖单量','单','没有外卖请填 0')}
       <p>外卖已包含在预计总单量中。按每单贡献相同试算，如有平台扣点，请计入单均变动成本。门前 15 分钟采样和地图路线不会自动折算全天客流。</p>
     </>}
     {(problem||error)&&<p className="v5-warn" role="alert">{problem||error}</p>}
     <div className="v5-actions"><button disabled={!s} className="v5-btn main" type="submit">{rent?'保存谈租目标':'保存转化率参数'}</button>{saved&&<span role="status">已保存</span>}</div>
    </form>
    <div className="v7-result" aria-live="polite">
     {n&&s?(rent&&!canNegotiate(p,s)?<p>暂停谈租。请先核对出租状态和开店条件。</p>:rent?<><span>建议月租上限</span><strong><ChangeMark value={n.offer??'unknown'}>{n.incomplete?'待补充投入':n.offer==null?'免租仍未达标':yuan(n.offer)}</ChangeMark></strong>
       <p>{n.incomplete?'请在单店参数中补齐装修、设备、加盟和转让费。':n.offer==null?'先核对成本、订单与目标，再决定是否继续谈租。':n.reduce==null?'补充月租可测算降租幅度。':n.reduce>0?'每月至少需降租 '+yuan(n.reduce)+'。建议以同类铺位报价为依据，先谈固定租金，再确认物业费与递增条款。':'当前报价在目标内。建议确认租期、免租期和续租涨幅。'}</p>
       <div className="v5-kv">保本月租上限<b>{yuan(n.maxRent)}</b></div>
       <div className="v5-kv">按目标结余<b>{yuan(n.incomeCap)}</b></div>
       <div className="v5-kv">{n.months?n.months+' 个月回本':'回本期限'}<b>{n.months?yuan(n.paybackCap):'未设限'}</b></div>
       <div className="v5-kv">项目月租预算<b>{yuan(p.budget)}</b></div>
      </>:<><span>保本所需到店成交率</span>
       <strong><ChangeMark value={n.conversion??'unknown'}>{n.conversion==null?'待测算':n.conversion>0&&n.conversion<.01?'低于 0.01%':amount(n.conversion)+'%'}</ChangeMark></strong>
       <p>{s.rent==null?'请先补充月租。':n.breakEven==null?'单均贡献不为正，无法按订单保本。':s.passers==null?'请补测完整营业日门前客流。':!s.passers?'全天客流为 0，无法计算成交率。':s.delivery==null?'请填写外卖日单量，没有请填 0。':n.conversion!>100?'所需订单数超过经过人次，请复核客流、外卖和成本。':'每天需从 '+amount(s.passers)+' 人次中获得 '+amount(n.walkIn)+' 单到店消费。'}</p>
       {s.delivery!=null&&s.delivery>(s.orders??p.ops.orders)&&<p className="v5-warn">外卖单量超过预计总订单，请核对单店参数。</p>}
       <div className="v5-kv">每日保本单量<b>{amount(n.breakEven)}</b></div>
       <div className="v5-kv">扣除日均外卖<b>{amount(s.delivery)}</b></div>
       <div className="v5-kv">还需到店订单<b>{amount(n.walkIn)}</b></div>
      </>):<p>请核对左侧参数</p>}
    </div>
   </div>
 </section>
}
