import {useEffect,useState} from 'react'
import {ArrowRight,Check,Clock3,Grid2X2} from 'lucide-react'
import {useApp,compactLayout,ui} from './store'
import {label} from './types'
import {useIndicator} from './motion'
import {Spinner} from './Feedback'
import type {Data} from './types'
import {yuan} from './scenarios'
import type {OfferGrid} from './offerGrid'
import './offer.css'

export function OfferButton({site}:{site?:string}){
  const {show,busy,pending,tour,data}=useApp()
  const d=data!
  const eligible=(id?:string)=>!!id&&!d.settings.exclude.includes(id)&&d.network.candidates.some(p=>p.id===id)
  const first=[site,...d.result.inspections.map(i=>i.site),...d.result.best.ids,...d.network.candidates.map(p=>p.id)].find(eligible)
  if(tour||!first||!d.settings.count)return null
  return <button disabled={busy||pending} className="offer-open" data-surface="actions" onClick={()=>show('offers',first)}
    aria-label="比较等待与报价"><Grid2X2 size={15}/>等待与报价试算表<ArrowRight size={14}/></button>
}

export function OfferPanel({data,initial,locked}:{data:Data,initial:string,locked:boolean}){
  const [site,setSite]=useState(initial)
  const [selection,pick]=useState(0)
  const [table,setTable]=useState<OfferGrid>()
  const [error,fail]=useState(false)
  const {previewScenario,probe}=useApp()
  const {network:n,settings:s}=data
  const options=n.candidates.filter(p=>!s.exclude.includes(p.id))
  const route=probe?.site===site?probe.routeId:undefined
  useEffect(()=>{
    const abort=new AbortController()
    setTable(undefined)
    fail(false)
    async function compare(){
      const {offerGrid}=await import('./offerGrid')
      // The standalone edition is a single file. Yield between expensive
      // solves so a different site or closing the dialog cancels pending work.
      const rows=await offerGrid(data,site,route,abort.signal,()=>new Promise(done=>setTimeout(done,0)))
      if(abort.signal.aborted)return
      pick(rows.cells.findIndex(c=>c.current))
      setTable(rows)
    }
    compare().catch(()=>{if(!abort.signal.aborted)fail(true)})
    return ()=>abort.abort()
  },[site,data,route])
  const chosen=table?.cells[selection]
  const grid=useIndicator<HTMLTableElement>(chosen?selection:-1,true)
  const count=table?.cells.filter(c=>c.plan.ids.includes(site)).length
  return <div className="offer-body">
    <div className="offer-pick"><label>候选点
      <select value={site} onChange={e=>{setTable(undefined);setSite(e.target.value)}} disabled={locked}>
        {options.map(p=><option key={p.id} value={p.id}>{p.id}　{p.name}</option>)}
      </select>
    </label><span>{s.strategy==='balanced'?'综合权衡':'覆盖优先'} · {n.source==='demo'?'合成样本':'本轮样本'}</span></div>
    {error?<p role="alert">无法完成本轮比较。可切换候选店，或关闭后重试。</p>:!table||!chosen?
      <div role="status" className="offer-progress"><Spinner/>正在用当前样本重算 9 组条件…</div>:<>
      <div className="offer-key"><strong>{site} 店入选 {count} / 9 格</strong><span><i/>入选</span><span><i/>未选</span></div>
      <table ref={grid} aria-label="不同等待和报价下的推荐组合">
        <thead><tr><th scope="col">等待<br/>月租（元）</th>{table.quotes.map(q=><th scope="col" key={q}>{yuan(q)}</th>)}</tr></thead>
        <tbody>{table.waits.map((w,i)=><tr key={w}><th scope="row">{w} 秒</th>
          {table.cells.slice(i*3,i*3+3).map((trial,j)=>{
            const match=trial.plan.ids.includes(site)
            return <td key={trial.quote}><button type="button" aria-pressed={selection===3*i+j}
              aria-label={'等待 '+w+' 秒，月租 '+yuan(trial.quote)+' 元，'+label(trial.plan)}
              data-included={match} onClick={()=>pick(3*i+j)}>
              <b>{label(trial.plan)}</b><small>新增 {trial.plan.gain} 条</small>
              {trial.current&&<span title="当前条件" aria-label="当前条件"><Check size={11}/></span>}
            </button></td>
          })}
        </tr>)}</tbody>
      </table>
      <div className="offer-guide"><Clock3 size={14}/><span>{table.trigger!=null?
        '一条路线绕行 '+yuan(table.walk!)+' 秒，等 '+table.trigger+' 秒便超出 '+s.limit+' 秒上限。':
        '当前没有可用于计算等待临界值的路线。'}{table.threshold!=null?
          '等 '+table.reference+' 秒时，覆盖优先下的整元月租上限为 '+yuan(table.threshold)+' 元。':
          '等 '+table.reference+' 秒时，覆盖优先下仅靠降租无法入选。'}</span></div>
      <div className="offer-choice" aria-live="polite">
        <strong key={'terms'+selection}>{site} 店等 {chosen.wait} 秒 · 报价 {yuan(chosen.quote)} 元</strong>
        <span key={'plan'+selection}>{label(chosen.plan)}　合计 {yuan(chosen.plan.rent)} 元/月</span>
        <p key={chosen.reason}>{chosen.reason}</p>
      </div>
      <button type="button" className="primary" disabled={locked||chosen.current} onClick={()=>{
        previewScenario(site,chosen.wait,chosen.quote)
        if(compactLayout.matches)ui({panel:'result'})
      }}>{chosen.current?'当前条件 · 选择其他格试算':'应用这组条件'}{!chosen.current&&<ArrowRight size={16}/>}</button>
      <p className="offer-foot">每格独立重算。入选格数不代表开店成功率。临界差异请用现场多次测量核实。</p>
    </>}
  </div>
}
