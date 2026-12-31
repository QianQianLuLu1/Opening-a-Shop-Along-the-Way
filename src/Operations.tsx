import {useState,type CSSProperties,type FormEvent} from 'react'
import {ArrowDownToLine,Check,FileUp,Plus,Save,TrendingUp} from 'lucide-react'
import {currentPlan,type Data} from './types'
import {csvFile,insertRow,metrics,readShop,today,yuan,amount,ratioText,periodText,type Project,type Shop} from './project'
import {adoptMonth,flatYear,freezeLaunch,projectYear,reviewFor,type Actual} from './forecast'
import {launchTiming} from './businessCases'
import BusinessCaseCard from './BusinessCaseCard'
import {cents,funding} from './businessMath'
import {openDialog,saveProject,useBound} from './projectStore'
import {download} from './projectReport'
import {ChangeMark,PanelMotion,StateSwap} from './Feedback'
import './operations.css'

function TrendBars({rows,label}:{rows:{name:string,a?:number|null,b?:number|null}[],label:string}){
 const peak=Math.max(1,...rows.flatMap(x=>[Math.abs(x.a??0),Math.abs(x.b??0)]))
 // Preserve the minimum visible height for nonzero amounts. Zero sits on the axis.
 const scale=(value:number)=>Math.sign(value)*Math.max(.65/48,Math.abs(value)/peak)
 return <div className="v6-chart" aria-label={label} role="img">
  {rows.map(x=><div key={x.name} title={x.name+' · '+yuan(x.a)+' / '+yuan(x.b)}>
   <div>{[x.a,x.b].map((value,i)=>value!=null&&<i key={i} className={(i?'accent':'base')+(value<0?' neg':'')}
     style={{'--bar-value':scale(value)} as CSSProperties}/>)}</div><small>{x.name}</small>
  </div>)}
 </div>
}
const period=(n:number|null,ready:boolean)=>n!=null?amount(n)+' 个月':ready?'无法回本':'待补充'
const total=(parts:(number|undefined|null)[])=>parts.some(x=>x==null)?null:parts.reduce<number>((acc,n)=>acc+cents(n!),0)/100
function Totals({items}:{items:[string,string,string][]}){
 return <section className="v5-metrics">{items.map(([label,value,note])=><div key={label}><span>{label}</span>
   <strong><ChangeMark value={value}>{value}</ChangeMark></strong><small>{note}</small></div>)}</section>
}
export function CashPlan({p,s,data}:{p:Project,s:Shop,data:Data}){
 const links=useBound(p,data)
 const [curve,setCurve]=useState((s.curve??flatYear()).map(String))
 const [losses,setLosses]=useState<Record<string,string>>(()=>Object.fromEntries(p.shops.map(x=>[x.id,String(x.loss??0)])))
 const [saved,tell]=useState(''),[error,fail]=useState('')
 const [chosen,select]=useState(()=>p.shops.filter(x=>x.id===s.id||currentPlan(data).ids.includes(links[x.id])).map(x=>x.id))
 const group=metrics(p).filter(x=>chosen.includes(x.shop.id))
 const plan=(x:Shop)=>projectYear({...x,loss:Math.max(0,Math.min(100,Number(losses[x.id])||0)),curve:x===s?curve.map(v=>Math.min(300,Math.max(0,+v||0))):x.curve},p.ops)
 const year=plan(s)
 const cash=funding(s)
 const adjusted=group.map(m=>plan(m.shop))
 const previous=total(group.map(m=>m.finance?.base)),after=total(adjusted.map(x=>x.stable?.profit))
 const paths=chosen.map(id=>links[id])
 const overlap=paths.every(Boolean)&&paths.length>1?data.result.routes.filter(route=>!route.old&&!route.unknown&&
   paths.filter(id=>route.via[id]!=null&&route.via[id]!<=data.settings.limit).length>1).length:null
 function save(e:FormEvent){
   e.preventDefault()
   try{
     const shops=p.shops.map(x=>{
       if(!chosen.includes(x.id)&&x.id!==s.id)return x
       return readShop({...x,loss:losses[x.id],curve:x===s?curve:x.curve})
     })
     saveProject({...p,shops,applied:undefined})
     fail('');tell('已保存试算，预览推荐条件后可更新盈利排名')
   }catch(e){fail((e as Error).message)}
 }
 return <form className="v6-finance" onSubmit={save} onChange={()=>{tell('');fail('')}}>
   <Totals items={[
     ['完整开店资金',yuan(cash.fullCash),'基础启动资金 '+yuan(cash.capital)],
     ['首年资金缺口',yuan(year.gap),'周转储备用尽后仍需补足'],
     ['建议备款',yuan(year.needed),'开店资金和首年额外缺口'],
     ['分流后稳定月结余',yuan(year.stable?.profit),'静态回本 '+period(year.payback,cash.investment!=null&&!!year.stable)]
   ]}/>
   <section className="v5-panel">
    <div className="v5-line"><div><h2>多店分流试算</h2><p>选择要一起开的铺位，调整各店预计减少的订单比例。保存并确认经营假设后可用于盈利优先推荐。</p></div>
      <button type="button" className="v5-text" onClick={()=>openDialog('shop',s.id)}>补充 {s.id} 开店费用</button></div>
    <div className="v6-sites">{p.shops.map(x=><label key={x.id} title={x.name}><input type="checkbox" aria-label={'选择分流铺位 '+x.id} checked={chosen.includes(x.id)} disabled={x.id===s.id}
       onChange={e=>select(e.target.checked?[...chosen,x.id]:chosen.filter(id=>id!==x.id))}/>{x.id} · {x.name}</label>)}</div>
    {overlap!=null&&<p className="v5-note">共同覆盖 {overlap} 条新增样本路线。{overlap?'建议核查高峰时段是否服务同一批顾客。':''}路线重叠无法直接换算为订单分流。</p>}
    <div className="v6-table"><table><thead><tr>{['铺位','预计分流 %','月订单变化','稳定月结余','分流后结余','分流前回本','分流后回本'].map(x=><th key={x}>{x}</th>)}</tr></thead>
     <tbody>{group.map(({shop,finance:f},i)=>{
       const a=adjusted[i]
       return <tr key={shop.id}><td><b>{shop.id}</b> · {shop.name}</td>
        <td><input className="v6-number" aria-label={shop.id+' 订单分流比例'} type="number" step=".01" min="0" max="100" required value={losses[shop.id]??'0'} onChange={e=>setLosses({...losses,[shop.id]:e.target.value})}/></td>
        <td>{a.stable?amount(+((a.stable.orders-a.input.orders*a.input.days).toFixed(2))):'待补充'}</td>
        <td>{yuan(f?.base)}</td><td className={(a.stable?.profit??0)<0?'v5-loss':''}>
          <ChangeMark value={a.stable?.profit??''}>{yuan(a.stable?.profit)}</ChangeMark></td><td>{periodText(f)}</td><td>{period(a.payback,f?.investment!=null)}</td></tr>
     })}</tbody>
    </table></div>
    <div className="v5-note"><b>{chosen.length} 店合计</b>　稳定月结余 {yuan(previous)} → {yuan(after)}　变动 {yuan(after==null||previous==null?null:(cents(after)-cents(previous))/100)}　完整开店资金 {yuan(total(group.map(x=>x.finance?.fullCash)))}</div>
   </section>
   <section className="v5-panel">
    <div className="v5-line"><div><h2>{s.id} · 开业后 12 个月</h2><p>按稳定期订单的达成率试算，再扣除分流。首月可低于 100%，之后按月调整。</p></div>
     <button type="button" className="v5-text" onClick={()=>{setCurve(flatYear().map(String));tell('')}}>恢复每月 100%</button></div>
    <div className="v6-curve">{curve.map((value,i)=><label key={i}>第 {i+1} 月 %
       <input aria-label={'第 '+(i+1)+' 月订单达成率'} type="number" required value={value} min="0" max="300" step=".01" onChange={e=>setCurve(curve.map((v,j)=>j===i?e.target.value:v))}/></label>)}</div>
    {!year.needed&&year.needed!==0&&<p className="v5-warn">请补齐月租、投入、押金、首批进货、预付租金、开业推广和周转储备，无此费用填 0。</p>}
    {!!year.months.length&&<>
      <div className="v6-legend"><span>经营结余</span><span>净现金流</span><small>单位为元，负值向下</small></div>
      <TrendBars label="首年每月经营结余与净现金流" rows={year.months.map(x=>({name:String(x.month),a:x.profit,b:x.net}))}/>
      <details open className="v5-fold"><summary>逐月查看</summary><div className="v6-table"><table><thead><tr>{['月份','预计订单','营收','经营结余','净现金流','月末可用现金'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>
       {year.months.map(x=><tr key={x.month}><td>第 {x.month} 月</td><td>{amount(+x.orders.toFixed(2))}</td><td>{yuan(x.revenue)}</td><td>{yuan(x.profit)}</td><td>{yuan(x.net)}</td><td className={(x.balance??0)<0?'v5-loss':''}>{yuan(x.balance)}</td></tr>)}
      </tbody></table></div></details>
    </>}
    <p>首批进货先抵扣变动成本，预付租金按月抵扣。月末现金从周转储备开始累计。开业推广计入一次性投入，押金、库存、预付和储备不再计入回本成本。</p>
    {error&&<p role="alert" className="v5-warn">{error}</p>}
   </section>
   <div className="v6-save"><span role="status">{saved||'保存后用于报告及盈利推荐预览'}</span><button className="v5-btn main" type="submit"><Save size={16}/>保存试算假设</button></div>
 </form>
}

function ActualForm({p,s,row,close}:{p:Project,s:Shop,row?:Actual,close:()=>void}){
 const [error,fail]=useState('')
 return <form className="v6-actual" onSubmit={e=>{
   e.preventDefault()
   try{
     const v=Object.fromEntries(new FormData(e.currentTarget))
     const next=insertRow({...p,actuals:p.actuals.filter(x=>x!==row)},'actuals',{...v,id:s.id})
     saveProject(next);close()
   }catch(e){fail((e as Error).message)}
 }}>
   <div className="v6-curve">
    <label>经营月份<input name="month" type="month" required defaultValue={row?.month??today().slice(0,7)}/></label>
    <label>营业天数<input name="days" type="number" min="0" max="31" required defaultValue={row?.days??s.days??p.ops.days}/></label>
    <label>总订单<input name="orders" type="number" min="0" step="1" required defaultValue={row?.orders}/></label>
    <label>营业额<input name="revenue" type="number" min="0" step=".01" required defaultValue={row?.revenue}/></label>
    <label>总成本<input name="cost" type="number" min="0" step=".01" required defaultValue={row?.cost}/></label>
    <label>实际利润<input name="profit" type="number" step=".01" placeholder="自动计算" defaultValue={row&&cents(row.profit)!==cents(row.revenue)-cents(row.cost)?row.profit:''}/></label>
   </div>
   <p>总成本包括月租及所有当月支出。实际利润留空时按营业额减总成本计算，若填写则采用你的账面利润。</p>
   {error&&<div className="v5-warn" role="alert">{error}</div>}
   <div className="v5-actions"><button className="v5-btn main">保存月报</button><button type="button" className="v5-text" onClick={close}>取消</button></div>
 </form>
}
export function Review({p,s}:{p:Project,s:Shop}){
 const r=reviewFor(p,s.id)
 const [start,change]=useState(today().slice(0,7)),[entry,open]=useState<Actual|'new'>()
 const [apply,preview]=useState<Actual>(),[error,fail]=useState(''),[msg,tell]=useState('')
 const last=r.rows.at(-1),chart=r.rows.slice(-12)
 const negative=r.rows.filter(x=>x.actual.profit<0)
 const adoption=apply&&apply.days&&apply.orders?{orders:Math.round(apply.orders/apply.days),price:apply.revenue/apply.orders}:undefined
 const known=!!r.launch&&r.rows.some(x=>x.forecast)
 return <div className="v6-books">
   <Totals items={[
    ['最近实际月利润',yuan(last?.actual.profit),last?.actual.month??'等待月报'],
    ['比开业预测',yuan(last?.diff),last?.forecast?'预测 '+yuan(last.forecast.profit):'暂无对应预测'],
    ['开业后累计利润',known?yuan(r.total):'待补充',negative.length+' 个亏损月'],
    ['实际回本进度',ratioText(r.progress),r.launch?'一次性投入 '+yuan(r.launch.investment):'请先保存开业预测']
   ]}/>
   <section className="v5-panel">
    <div className="v5-line"><h2>开业预测</h2><span className="v5-muted">{r.launch?'已锁定 · 开业月份 '+r.launch.start:'尚未锁定'}</span></div>
    {r.launch?<><p>{r.launch.lockedOn&&'锁定日期 '+r.launch.lockedOn+' · '}{launchTiming(r.launch)}。</p>
     <p>预计日订单 {r.launch.orders} 单，客单价 {yuan(r.launch.price)}，分流 {r.launch.loss}%，月租 {yuan(r.launch.rent)}。前 12 个月按锁定的达成率计算，之后为 100%。修改当前假设不会覆盖此预测。</p></>:
     <form onSubmit={e=>{
       e.preventDefault()
       try{saveProject(freezeLaunch(p,s.id,start));fail('')}catch(e){fail((e as Error).message)}
     }}>
      <p>锁定本店已保存的成本、分流和各月订单达成率。月报可在锁定前补录，每家店只锁定一次。</p>
      <div className="v5-actions"><input required type="month" aria-label="开业月份" value={start} onChange={e=>change(e.target.value)}/>
       <button className="v5-btn"><Check size={15}/>锁定开业预测</button></div>
     </form>}
    {error&&<p className="v5-warn" role="alert">{error}</p>}
    {!!r.missed&&<div className="v5-warn">还缺 {r.missed} 个月报，回本进度只计入已记录的月份。</div>}
    {last&&last.actual.profit<0&&<div className="v5-warn">{last.actual.month} 亏损 {yuan(-last.actual.profit)}，请检查订单、售价与固定成本。</div>}
   </section>
   <section className="v5-panel">
    <div className="v5-line"><h2>{s.id} · 经营月报</h2>
     <div className="v5-actions">
       <button className="v5-btn" onClick={()=>openDialog('import',undefined,'actuals')}><FileUp size={15}/>导入月报</button>
       <button className="v5-btn" onClick={()=>download('经营月报.csv',csvFile(p,'actuals'))}><ArrowDownToLine size={15}/>导出全部</button>
       <button className="v5-btn main" onClick={()=>{preview(undefined);open('new')}}><Plus size={15}/>录入月报</button>
     </div>
    </div>
    {entry&&<PanelMotion scene={entry==='new'?'new':entry.month} enter>
      <ActualForm key={entry==='new'?'new':entry.month} row={entry==='new'?undefined:entry} s={s} p={p} close={()=>open(undefined)}/>
    </PanelMotion>}
    {apply&&adoption&&<PanelMotion className="v5-note" scene={apply.month}>
      <span>将 {apply.month} 的日均 {adoption.orders} 单、客单价 {yuan(+adoption.price.toFixed(2))} 和营业 {apply.days} 天用于本店后续测算。保留原成本、分流假设和开业预测。</span>
      <button onClick={()=>{
        try{saveProject(adoptMonth(p,apply));preview(undefined);tell('经营假设已更新，地图方案需另行预览。')}
        catch(e){fail((e as Error).message)}
      }}>确认采用</button><button onClick={()=>preview(undefined)}>取消</button></PanelMotion>}
    {msg&&<p role="status">{msg}</p>}
    {!chart.length?<p>还没有经营月报。按月填写订单与收支，可查看实际利润偏差。</p>:<>
     <div className="v6-legend"><span>预测利润</span><span>实际利润</span><small>最近 {chart.length} 期 · 元</small></div>
     <TrendBars label="预测利润与实际利润趋势" rows={chart.map(x=>({name:x.actual.month.slice(2),a:x.forecast?.profit,b:x.actual.profit}))}/>
     <div className="v6-table"><table><thead><tr>{['月份','订单','营业额','总成本','预测','实际利润','差额','操作'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>
     {[...r.rows].reverse().map(({actual:a,forecast:f,diff})=><tr key={a.month}><td>{a.month}</td><td>{a.orders}</td><td>{yuan(a.revenue)}</td><td>{yuan(a.cost)}</td><td>{yuan(f?.profit)}</td>
       <td className={a.profit<0?'v5-loss':''}>{yuan(a.profit)}</td><td className={(diff??0)<0?'v5-loss':''}>{yuan(diff)}</td>
       <td><button className="v5-text" onClick={()=>{preview(undefined);open(a)}}>编辑</button>　<button className="v5-text" disabled={!a.days||!a.orders} onClick={()=>{open(undefined);preview(a);tell('')}}><TrendingUp size={14}/>采用参数</button>
      　<button className="v5-text" onClick={()=>openDialog('remove',a.id+'/'+a.month,'actuals')}>删除</button></td></tr>)}
     </tbody></table></div>
    </>}
   </section>
   <BusinessCaseCard key={p.id+'/'+s.id+'/'+p.updated} p={p} id={s.id}/>
 </div>
}

const adjustments=[
 ['rentRise','涨租比例 %',300],['from','涨租生效月',12],['labor','新增月人工（元）',1e9],
 ['unitRise','单均成本涨幅 %',300],['tax','税费占营收 %',100],['loss','预计订单分流 %',100]
] as const
const neutral={rentRise:0,from:1,labor:0,unitRise:0,tax:0}
const cautious={rentRise:10,from:7,labor:1000,unitRise:5,tax:2}
export function StressPlan({p,s}:{p:Project,s:Shop}){
 const [reset,reload]=useState(0)
 const [values,edit]=useState({...(s.stress??neutral),loss:s.loss??0})
 const [curve,adjust]=useState(s.curve??flatYear())
 const [confirm,ask]=useState(false)
 const [status,tell]=useState('')
 const standard={...s,curve:flatYear(),stress:undefined,loss:0}
 const conservative={...s,curve:flatYear().map(()=>80),stress:cautious,loss:Math.max(s.loss??0,10)}
 const {loss,...stress}=values
 const custom={...s,curve,stress,loss}
 const rows=[standard,conservative,custom].map(x=>projectYear(x,p.ops))
 const active=rows[2]
 const bad=active.months.filter(x=>x.profit<0)
 function choose(x:Shop){
   reload(n=>n+1);edit({...(x.stress??neutral),loss:x.loss??0});adjust(x.curve??flatYear());ask(false);tell('')
 }
 function save(e:FormEvent){
   e.preventDefault()
   if(!confirm){ask(true);return}
   try{
     const shop=readShop(custom)
     saveProject({...p,shops:p.shops.map(x=>x.id===s.id?shop:x),applied:undefined})
     ask(false);tell('已采用压力假设，原开业预测保留。请重新预览盈利推荐。')
   }catch(err){tell((err as Error).message)}
 }
 if(s.rent==null)return <section className="v5-panel"><h2>请先填写月租</h2><button className="v5-btn" onClick={()=>openDialog('shop',s.id)}>补充铺位资料</button></section>
 return <form className="v6-finance" onSubmit={save} onChange={()=>{ask(false);tell('')}}>
    <section className="v5-panel">
      <div className="v5-line"><div><h2>经营压力测试</h2><p>{s.id} · {s.name}　调整数字即可试算，确认采用后才写入当前铺位。</p></div>
        <div className="v5-actions"><button type="button" className="v5-btn" onClick={()=>choose(standard)}>恢复正常</button>
          <button type="button" className="v5-btn" onClick={()=>choose(conservative)}>填入保守假设</button></div></div>
      <div className="v6-curve">{adjustments.map(([key,title,max])=><label key={key}>{title}
        <input type="number" required min={key==='from'?1:0} max={max} step={key==='from'?1:.01} defaultValue={values[key]} key={reset}
          onChange={e=>{const v=Number(e.target.value);if(Number.isFinite(v))edit({...values,[key]:Math.max(key==='from'?1:0,Math.min(max,v))})}}/></label>)}</div>
      <h3>淡旺季 · 各月订单达成率</h3>
      <div className="v6-curve">{curve.map((pct,i)=><label key={i}>第 {i+1} 月 %
        <input type="number" required min={0} max={300} step=".01" key={reset} defaultValue={pct} onChange={e=>adjust(curve.map((v,n)=>n===i?Math.min(300,Math.max(0,Number(e.target.value)||0)):v))}/></label>)}</div>
      <p>人工为现有固定支出之外的增量。税费按营业额比例估算，请避免与单均成本重复计算。稳定期按涨租生效后、达成率 100% 计算。</p>
    </section>
    <section className="v5-panel" aria-live="polite">
      <h2>三种情景对比</h2>
      <div className="v6-table"><table><thead><tr>{['情景','稳定月结余','首年经营结余','亏损月份','静态回本','首年资金缺口','建议备款'].map(x=><th key={x}>{x}</th>)}</tr></thead>
       <tbody>{rows.map((y,i)=><tr key={i}><td><b>{['正常','保守','自定义'][i]}</b></td><td className={y.stable!.profit<0?'v5-loss':''}>
         <ChangeMark value={y.stable!.profit}>{yuan(y.stable!.profit)}</ChangeMark></td>
        <td>{yuan(total(y.months.map(m=>m.profit)))}</td><td>{y.months.filter(m=>m.profit<0).length} 个月</td>
        <td>{period(y.payback,funding(s).investment!=null)}</td><td>{yuan(y.gap)}</td><td>{yuan(y.needed)}</td></tr>)}</tbody></table></div>
      <p>正常情景用基准成本，分流为零。保守情景按每月达成 80%、分流至少 10%、第 7 月涨租 10%、人工增加 1,000 元、成本上涨 5%、税费 2% 估算。</p>
      {bad.length>0&&<div className="v5-warn">自定义情景预计第 {bad.map(m=>m.month).join('、')} 月亏损。</div>}
      {active.needed==null&&<button className="v5-text" type="button" onClick={()=>openDialog('shop',s.id)}>补齐开店费用，查看资金缺口</button>}
      <div className="v6-legend"><span>正常月结余</span><span>自定义月结余</span></div>
      <TrendBars label="各月经营结余对照" rows={active.months.map((m,i)=>({name:m.month+'月',a:rows[0].months[i].profit,b:m.profit}))}/>
      <details className="v5-fold"><summary>查看自定义逐月账目</summary><div className="v6-table"><table>
        <thead><tr>{['月份','营业额','租金','税费','月结余','月末现金'].map(x=><th key={x}>{x}</th>)}</tr></thead>
        <tbody>{active.months.map(x=><tr key={x.month}><td>{x.month}</td><td>{yuan(x.revenue)}</td><td>{yuan(x.rent)}</td><td>{yuan(x.tax)}</td><td>{yuan(x.profit)}</td><td>{yuan(x.balance)}</td></tr>)}</tbody>
      </table></div></details>
    </section>
    <div className="v6-save"><span role="status">{status||(confirm?'将更新本铺位的分流、成本压力和 12 个月达成率。':'可先核对结果，再决定是否采用。')}</span>
      {confirm&&<button type="button" className="v5-btn" onClick={()=>ask(false)}>取消</button>}
      <button type="submit" className="v5-btn main"><StateSwap stateKey={Number(confirm)}>{confirm?'确认采用':'采用压力假设'}</StateSwap></button></div>
 </form>
}
