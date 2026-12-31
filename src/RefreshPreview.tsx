import {useState} from 'react'
import {changeLabels,type RefreshDraft} from './refresh'
import './refresh.css'

type Props={draft:RefreshDraft,chosen:Set<number>,pick:(value:Set<number>)=>void}
const pageSize=20
export default function RefreshPreview({draft,chosen,pick}:Props){
 const [filter,choose]=useState('all')
 const [page,show]=useState(0)
 const {changes}=draft
 const counts=new Map<string,number>()
 for(const row of changes)counts.set(row.kind,(counts.get(row.kind)??0)+1)
 const filtered=filter==='all'?changes:changes.filter(x=>x.kind===filter)
 const current=filtered.slice(page*pageSize,(page+1)*pageSize)
 const profiles=draft.kind==='audience'
 const active=filtered.filter(x=>x.value&&(!profiles||x.kind==='add'))
 const all=active.length>0&&active.every(x=>chosen.has(x.line))
 function toggle(lines:number[],include:boolean){
   const next=new Set(chosen)
   for(const line of lines)if(include)next.add(line);else next.delete(line)
   pick(next)
 }
 return <section className="source-changes" aria-label="核对更新">
    <h3>核对更新 <small role="status">已选 {chosen.size} / {changes.length} 条</small></h3>
    <p>{profiles?'请核对 '+draft.before.city+' · '+draft.before.area+' 的铺位编号。默认只选新增画像。新调查会整份替换旧调查，未提供的字段会清空，请逐条勾选更新。':
       draft.kind==='listings'?'默认只选新增线索。涨租、降租和状态变更需另行勾选，候选铺位仍要单独确认。未返回的线索将保留。':
       '仅追加已勾选的 15 分钟采样。重叠、重复和异常记录不会改写原值。'}</p>
    <div className="source-filters">
      <select aria-label="筛选变动类型" value={filter} onChange={e=>{choose(e.target.value);show(0)}}>
        <option value="all">全部记录（{changes.length}）</option>
        {Object.entries(changeLabels).map(([k,v])=>counts.has(k)&&<option key={k} value={k}>{v}（{counts.get(k)}）</option>)}
      </select>
      {(!profiles||active.length>0)&&<button className="v5-text" disabled={!active.length} onClick={()=>toggle(active.map(x=>x.line),!all)}>
        {all?'取消勾选':'全部勾选'}{profiles?'筛选出的新增画像':'筛选结果'}（{active.length}）</button>}
    </div>
    <p className="source-tally">{Object.entries(changeLabels).filter(([key])=>counts.has(key))
      .map(([key,name])=>name+' '+counts.get(key)+' 条').join(' · ')}</p>
    <ul>{current.map(row=><li key={row.line}>
      <label data-kind={row.kind}>
        <input type="checkbox" checked={chosen.has(row.line)} disabled={!row.value}
          aria-label={'第 '+row.line+' 条 '+row.label} onChange={e=>toggle([row.line],e.target.checked)}/>
        <span>{row.line} · {changeLabels[row.kind]}</span>
        <span className="source-detail"><b>{row.label}</b><small>{row.detail}</small></span>
      </label>
    </li>)}</ul>
    {filtered.length>pageSize&&<div className="source-filters">
      <button className="v5-btn" disabled={!page} onClick={()=>show(page-1)}>上一页</button>
      <span>{page+1} / {Math.ceil(filtered.length/pageSize)}</span>
      <button className="v5-btn" disabled={(page+1)*pageSize>=filtered.length} onClick={()=>show(page+1)}>下一页</button>
    </div>}
 </section>
}
