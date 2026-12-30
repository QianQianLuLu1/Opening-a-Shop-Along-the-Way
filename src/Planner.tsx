import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowRight,BookOpen,Download,Printer,Sparkles} from 'lucide-react'
import {businessPlan,editionNames,planDigest,type Edition,type Advice,type RouteInfo} from './businessPlan'
import {planSummary,profitOutdated,type Project} from './project'
import {download,printText} from './projectReport'
import {api,standAlone,useApp} from './store'
import {useBound,useProjects} from './projectStore'
import {currentPlan,profiles,type Data} from './types'
import {scoreSites,type SiteScore} from './scoreSites'
import {BusyLabel,PanelMotion,useActivity} from './Feedback'

type Target={enabled:boolean,host:string,model:string,revision:string}
function Contents({text}:{text:string}){
 const parts=text.split('\n\n')
 return <article className="v7-document">
  {parts.map((t,i)=>{
    if(t.startsWith('# '))return <h2 key={i}>{t.slice(2)}</h2>
    if(t.startsWith('## '))return <h3 key={i}>{t.slice(3)}</h3>
    if(t.startsWith('|')){
       const [head,,...rows]=t.split('\n').map(s=>s.slice(1,-1).split('|'))
       return <div className="v5-scroll" key={i}><table><thead><tr>{head.map((cell,j)=><th key={j}>{cell}</th>)}</tr></thead>
        <tbody>{rows.map((r,n)=><tr key={n}>{r.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div>
    }
    return <p key={i} className={t.startsWith('- ')?'v7-bullet':''}>{t.startsWith('- ')?t.slice(2):t}</p>
  })}
 </article>
}
function Draft({p,id,edition,route,scores}:{p:Project,id:string,edition:Edition,route?:RouteInfo,scores:SiteScore[]}){
 const [target,review]=useState<Target>(),[advice,set]=useState<Advice>()
 const [error,fail]=useState(''),[busy,lock]=useState(false)
 useActivity(busy)
 const controller=useRef<AbortController>()
 useEffect(()=>()=>controller.current?.abort(),[])
 const digest=useMemo(()=>planDigest(p,id,edition),[p,id,edition])
 const content=useMemo(()=>businessPlan(p,id,edition,advice,route,scores),[p,id,edition,advice,route,scores])
 async function ai(send?:Target){
   if(busy||standAlone)return
   const ctrl=new AbortController()
   controller.current=ctrl
   const signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(25000)])
   lock(true);fail('');review(undefined)
   try{
    if(!send){
     const dst=await api<Target>('llm/plan-target',undefined,signal)
     if(!dst.enabled||!dst.revision||!dst.host)throw Error('未配置可用模型。可在设置的选址助手中配置，或直接使用本地规划书。')
     review(dst)
    }else{
     const r=await fetch('/api/llm/plan',{method:'POST',signal,body:JSON.stringify(digest),headers:{
       'Content-Type':'application/json','X-Plan-Consent':'once','X-LLM-Revision':send.revision}})
     if(r.status===409)throw Error('服务配置已更改，请重新核对后发送。')
     if(!r.ok)throw Error('未获得可用建议。仍可导出本地版本。')
     const result=await r.json()
     if(typeof result.focus!=='string'||typeof result.action!=='string')throw Error('建议格式不正确。')
     set(result)
    }
   }catch(e){if(!ctrl.signal.aborted)fail((e as Error).message||'获取建议失败，已保留本地版本。')}
   finally{if(!ctrl.signal.aborted)lock(false)}
 }
 const explanation=[editionNames[edition],digest.industry==='custom'?'自定义业态':profiles[p.industry].name,
   {pending:'条件待核实',failed:'条件不符',passed:'已完成核查'}[digest.checks],
   {positive:'稳定结余为正',loss:'无法盈利',unknown:'盈亏待核实'}[digest.profit],
   {sampled:'已填全天客流',missing:'成交率待测算',review:'需复核客流'}[digest.traffic],
   {available:'确认在租',unavailable:'不可租',unknown:'租赁待核实'}[digest.lease],
   {missing:'资金待补齐',ready:'备款测算通过',gap:'有缺口或超目标'}[digest.funding],
   digest.competition==='recorded'?'已有竞品调查':'竞品待调查']
 return <>
  <div className="v5-actions v7-plan-actions">
    <button className="v5-btn main" onClick={()=>download(p.name+'-'+id+'-'+editionNames[edition]+'.md',content)}><Download size={15}/>下载规划书</button>
    <button className="v5-btn" onClick={()=>printText(content)}><Printer size={15}/>打印规划书 / PDF</button>
    {!standAlone&&<button className="v5-btn" aria-busy={busy} disabled={busy||!!target} onClick={()=>void ai()}>
      <BusyLabel busy={busy} label="正在请求…"><Sparkles size={15}/>AI 优化建议</BusyLabel>
    </button>}
    {advice&&<button className="v5-text" onClick={()=>set(undefined)}>移除 AI 建议</button>}
  </div>
  {target&&<PanelMotion className="v7-consent" scene={target.revision} enter>
    <b>请核对本次摘要</b>
    <p>{explanation.join(' · ')}</p>
    <p>仅将上述分类发送至 {target.host} 的 {target.model}，服务可能计费。不会发送店名、地址、具体金额、联系方式、照片或自由填写的备注。</p>
    <div className="v5-actions"><button className="v5-btn" onClick={()=>review(undefined)}>取消</button>
      <button className="v5-btn main" onClick={()=>void ai(target)}>确认发送本次摘要</button></div>
  </PanelMotion>}
  {error&&<p role="alert" className="v5-warn">{error}</p>}
  <Contents text={content}/>
 </>
}
export default function Planner({p,data}:{p:Project,data:Data}){
 const [edition,choose]=useState<Edition>()
 const [id,select]=useState('')
 const selected=useProjects(s=>s.selected)
 const waiting=useApp(s=>s.pending||s.busy)
 const bound=useBound(p,data)
 const scores=useMemo(()=>edition?scoreSites(p,data,bound):[],[p,data,bound,edition])
 const ids=currentPlan(data).ids
 const valid=Object.keys(bound).length>0&&!profitOutdated(p,data)
 const chosen=p.shops.find(x=>x.id===id)??p.shops.find(x=>x.id===selected)??p.shops.find(x=>valid&&ids.includes(bound[x.id]))??p.shops[0]
 if(!chosen)return null
 const route=valid?{inPlan:ids.includes(bound[chosen.id]),summary:planSummary(data)}:undefined
 return <section className="v5-panel v7-planner v7-shell">
    <div className="v5-line">
      <h2><BookOpen size={20}/>开店规划书</h2>
      <select aria-label="规划书铺位" value={chosen.id} onChange={e=>select(e.target.value)}>
       {p.shops.map(s=><option key={s.id} value={s.id}>{s.id} · {s.name}</option>)}
      </select>
    </div>
    <p>按当前资料在本机生成。合成演示仅供练习，分享前请核对数据来源、地址和核查备注。</p>
    <div className="v7-editions">
     {(['owner','partner'] as const).map(v=><button key={v} disabled={!!waiting} aria-label={editionNames[v]} aria-pressed={v===edition} onClick={()=>choose(edition===v?undefined:v)}>
       <div><b>{editionNames[v]}</b><small>{v==='owner'?'装修采购、招聘培训和开业排期':'备选铺位、现金流和敏感性分析'}</small></div><ArrowRight size={17}/>
     </button>)}
    </div>
    {edition&&!waiting&&<PanelMotion scene={edition+'/'+chosen.id} order={edition==='owner'?0:1} enter>
      <Draft key={[p.id,p.updated,chosen.id,edition].join('/')} p={p} id={chosen.id} edition={edition} route={route} scores={scores}/>
    </PanelMotion>}
 </section>
}
