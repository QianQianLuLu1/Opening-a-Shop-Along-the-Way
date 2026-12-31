import {useMemo,useState} from 'react'
import {Calculator,PenLine,Save} from 'lucide-react'
import {ChangeMark} from './Feedback'
import {checkRefunds,exitBasis,exitTrial,withExitPlan} from './exitFinance'
import {exitFields,isEmpty,numeric,yuan,type ExitPlan,type Project,type Shop} from './project'
import {openDialog,saveProject} from './projectStore'
import './exitTrial.css'

type Props={p:Project,s:Shop}
type MoneyKey=keyof typeof exitFields
type Draft=Partial<Record<MoneyKey,string>> & {month?:number}
const fields=Object.keys(exitFields) as MoneyKey[]

export default function ExitTrial({p,s}:Props){
 return <ExitForm key={p.id+'/'+s.id} p={p} s={s}/>
}

function ExitForm({p,s}:Props){
 const [draft,setDraft]=useState<Draft>({})
 const [confirming,confirmClear]=useState(false)
 const [status,notify]=useState('')
 const [error,fail]=useState('')
 const saved=s.exitPlan
 const month=draft.month??saved?.month??6
 const value=(key:MoneyKey)=>draft[key]??String(saved?.[key]??'')
 const dirty=month!==(saved?.month??6)||fields.some(key=>value(key)!==String(saved?.[key]??''))
 const basis=useMemo(()=>exitBasis(p,s,month),[p,s,month])
 const missing=fields.filter(key=>isEmpty(value(key)))
 let preview:ReturnType<typeof exitTrial>|undefined,problem=''
 try{
   const values:Partial<ExitPlan>={month}
   for(const key of fields)if(!isEmpty(value(key)))values[key]=numeric(value(key),exitFields[key])
   checkRefunds(basis,values)
   if(!missing.length&&!basis.missing.length)preview=exitTrial(p,s,values)
 }catch(e){problem=(e as Error).message}

 function change(next:Draft){
   setDraft(next)
   confirmClear(false)
   notify('')
   fail('')
 }
 function store(plan?:ExitPlan){
   try{
     saveProject(withExitPlan(p,s.id,plan))
     change({})
     notify(plan?'已保存退租假设':'已清空退租假设')
   }catch(e){fail((e as Error).message)}
 }
 function amountInput(key:MoneyKey,hint?:string){
   return <label key={key}>{exitFields[key]}
     <input type="number" inputMode="decimal" aria-label={exitFields[key]} name={key} required
       value={value(key)} min="0" max="1000000000" step="0.01" placeholder="元"
       onChange={event=>change({...draft,[key]:event.target.value})}/>
     {hint&&<small>{hint}</small>}
   </label>
 }
 return <section className="v5-panel v7-shell exit-trial" aria-label="提前退租试算">
   <div className="v5-line">
     <div>
       <h2><Calculator size={19}/>提前退租试算</h2>
       <p>{s.name} · 月租 {yuan(s.rent)} · 完整开店资金 {yuan(basis.fullCash)}</p>
     </div>
     <button className="v5-text" type="button" onClick={()=>openDialog('shop',s.id)}><PenLine size={15}/>调整单店参数</button>
   </div>
   {!!basis.missing.length&&<p role="alert" className="v5-warn">
     {saved?'已保存的退租假设需重新核对。':''}请先在单店参数中补齐{basis.missing.join('、')}。没有的费用请填 0。
   </p>}
   <div className="v7-pair">
     <form onSubmit={e=>{e.preventDefault();if(preview&&dirty&&!confirming)store(preview.plan)}}>
       <label>退出月份
         <select aria-label="退出月份" value={month} onChange={event=>change({...draft,month:Number(event.target.value)})}>
           {Array.from({length:12},(_,i)=><option value={i+1} key={i}>第 {i+1} 月末</option>)}
         </select>
         {s.lease!=null&&month>=s.lease&&<small>已到约定租期（{s.lease} 个月），请核对续租价格和违约金是否适用。</small>}
       </label>
       <fieldset>
         <legend>预计收回（元）</legend>
         <div className="exit-fields">
           {amountInput('depositRefund','原押金 '+yuan(s.deposit))}
           {amountInput('prepaidRefund','未抵扣 '+yuan(basis.prepaid))}
           {amountInput('stockResale','首批货剩余成本 '+yuan(basis.stock))}
           {amountInput('equipmentResale','设备原价 '+yuan(s.equipment))}
         </div>
       </fieldset>
       <fieldset>
         <legend>退出时另付（元）</legend>
         <div className="exit-fields">{amountInput('penalty')}{amountInput('clearance')}</div>
         <p>违约金已从押金中扣除的部分无需再填。没有收支的项目请填 0。</p>
       </fieldset>
       {(problem||error)&&<p role="alert" className="v5-warn">
         {saved&&!dirty?'已保存的退租假设需重新核对。':''}{problem||error}
       </p>}
       {confirming?<div className="exit-clear">
         <p>确认移除本店已保存的退租假设和当前试算？</p>
         <div className="v5-actions">
           <button className="v5-btn" type="button" onClick={()=>confirmClear(false)}>取消</button>
           <button className="v5-text" type="button" onClick={()=>store()}>确认清空</button>
         </div>
       </div>:<div className="v5-actions">
         <button type="submit" className="v5-btn main" disabled={!preview||!dirty}><Save size={15}/>保存退租假设</button>
         <button type="button" className="v5-text" onClick={()=>change({})} disabled={!dirty}>重置试算</button>
         {saved&&<button type="button" className="v5-text" onClick={()=>confirmClear(true)}>清空已保存假设</button>}
       </div>}
       <small role="status">{dirty?'当前试算尚未保存，重置可恢复原值。':
         saved&&!preview?'重新核对后再使用退租测算。':status||'保存后写入本店的决策报告，不影响铺位排名。'}</small>
     </form>
     <div className="v7-result">
       <div aria-live="polite" aria-atomic="true">
         <span>第 {month} 月末退出 · 累计净损益</span>
         <strong className={preview&&preview.net<0?'exit-deficit':''}>
           <ChangeMark value={preview?.net??'pending'}>{preview?yuan(preview.net):'待测算'}</ChangeMark>
         </strong>
         <p>{preview?preview.net<0?'预计亏损 '+yuan(-preview.net)+'。':preview.net>0?'预计收回全部投入后仍有结余。':'预计收支持平。':
           problem||basis.missing.length?'请先核对金额和单店参数。':'还需填写'+missing.map(key=>exitFields[key]).join('、')+'。'}</p>
         <div className="v5-kv">额外备款<b>{yuan(preview?.gap)}</b></div>
       </div>
       <p>按先付费、后回款估算。额外备款取退出前各月及退租付费后最大的现金缺口，不重复计入累计净损益。</p>
       <div className="v5-kv">退出月末余额<b>{yuan(basis.balance)}</b></div>
       <div className="v5-kv">加　回收合计<b>{yuan(preview?.recovered)}</b></div>
       <div className="v5-kv">减　另付合计<b>{yuan(preview?.fees)}</b></div>
       <div className="v5-kv">减　完整开店资金<b>{yuan(basis.fullCash)}</b></div>
       <p>月末余额从周转储备开始，按已保存的订单达成率、分流和压力条件逐月计算。预付租金和首批进货已抵扣相应支出。</p>
       <small>实际回收以合同和成交价为准。租金、押金等条件变动后，请重新核对退租假设。</small>
     </div>
   </div>
 </section>
}
