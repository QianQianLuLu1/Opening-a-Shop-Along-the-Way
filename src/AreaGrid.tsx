import {useMemo,useState} from 'react'
import {ArrowRight,Download,MapPin,ShieldAlert} from 'lucide-react'
import {amount,today,yuan,type AreaSummary,type Project} from './project'
import {areaReason,areaSource,areaPriority,destinations,studyMembers,latestAreas} from './selectionAreas'
import {loadProject,say,useProjects} from './projectStore'
import type {Industry} from './types'
import {download} from './projectReport'
import {areaDelta,comparisonReport,evidenceLines,evidenceNote} from './areaReview'
import StoreTrial from './StoreTrial'
import {BusyLabel,ChangeMark,PanelMotion,ReorderGroup,Segments} from './Feedback'

type GridProps={
 areas:AreaSummary[],budget:number,industry:Industry,demo:boolean,active?:string,first?:AreaSummary[],members?:Project[],
 choose:(name:string)=>void,disabled?:boolean,pending?:string,unavailable?:(name:string)=>boolean
}

export function AreaGrid({areas,budget,industry,demo,active,choose,disabled,pending,unavailable,first,members}:GridProps){
 const sampled=areas.some(x=>x.stops!=null||x.rivals!=null||x.destinations!=null)
 const measure=(value?:number,unit='')=>value==null?'待核实':amount(value)+unit
 return <section className="v8-comparison" aria-label="同城商圈对比">
  <p className="v8-priority">{areaPriority(areas)}</p>
  <ReorderGroup className="v8-area-list" order={areas.map(a=>a.name)} revision={first?'latest':'first'}>
   {areas.map(a=>{
     const {reason,risk}=areaReason(a,budget)
     const absent=unavailable?.(a.name)
     const member=members?.find(m=>m.area===a.name)
     const evidence=member?evidenceLines(member):[]
     const count=measure(a.count,' 处'),rent=a.rent==null?'待核实':yuan(a.rent)
     return <article key={a.name} data-order-id={a.name} className={'v8-area'+(a.name===active?' current':'')}>
       <div className="v8-area-title"><MapPin size={19}/><h3>{a.name}</h3>
        {demo?<small>模拟</small>:a.name===active?<small>当前</small>:!a.count&&!a.verified&&<small>待核实</small>}</div>
       <div className="v8-rent"><div><span>预算内在租</span><strong><ChangeMark value={count}>{count}</ChangeMark></strong></div>
        <div><span>月租中位数</span><strong><ChangeMark value={rent}>{rent}</ChangeMark></strong></div></div>
       {first&&<p className="v9-delta">{areaDelta(first,areas,a.name)}</p>}
       <dl>
         <div><dt>商圈客流</dt><dd>{measure(a.people,' 人次')}{a.period&&<small>{a.period}</small>}</dd></div>
         <div><dt>均次消费</dt><dd>{a.spend==null?'待核实':yuan(a.spend)}</dd></div>
         {a.workers!=null&&<div><dt>办公人口</dt><dd>{measure(a.workers,' 人')}</dd></div>}
         {a.residents!=null&&<div><dt>常住人口</dt><dd>{measure(a.residents,' 人')}</dd></div>}
         {sampled&&<><div><dt>{destinations[industry]}样本</dt><dd>{measure(a.destinations,' 处')}</dd></div>
          <div><dt>交通站点 / 同业样本</dt><dd>{measure(a.stops)} / {measure(a.rivals)}</dd></div></>}
       </dl>
       {evidence.length>0&&<details className="v9-evidence"><summary>分时客流、客群与竞品样本</summary>
         {evidence.map(x=><p key={x}>{x}</p>)}</details>}
       <p>{absent?'本机暂无可用的同组项目。':reason}</p>
       <p className="v8-risk"><ShieldAlert size={16}/>{risk}</p>
       <small className="v8-source">{areaSource(a)}</small>
       <button className="v8-main" aria-label={'查看'+a.name+'铺位'} disabled={disabled||absent} aria-busy={pending===a.name}
         onClick={()=>choose(a.name)}><BusyLabel busy={pending===a.name} label="保存中…">
           {absent?'本机暂无该项目':'查看铺位'}{!absent&&<ArrowRight size={16}/>}
         </BusyLabel></button>
     </article>
   })}
  </ReorderGroup>
  <div className="v8-notes">
   {demo?<p>本次使用合成资料，租金、客流、同业和路线均为模拟。</p>:
    <p>按预算内确认在租数、商圈资料核实状态、地点样本和租金依次比较。月租中位数取近 30 天内有效的在租报价。仅有地名时请先收集资料。</p>}
   {sampled&&<p>地点样本取参照点周边 800 米，每类最多 20 处。地点数量不能代表空铺数或实际客流。</p>}
   {first?<><p>{evidenceNote}</p><p>本机复查保留首次的地点样本及日期。报价按最近资料计算，同日以实勘为先，失效或已出租优先排除。</p></>:
    <p>客流请按相同时段和统计范围核对。首次比较会保留，后续可在商圈对比页复查。</p>}
   {!demo&&<p>区划地名参考 china-division（2023 年 6 月），交通地标来自 GeoNames（CC BY 4.0）。地名仅供定位。</p>}
  </div>
 </section>
}

export function SavedAreas({p,trial=false}:{p:Project,trial?:boolean}){
 const projects=useProjects(s=>s.projects)
 const [mode,switchMode]=useState<'first'|'latest'|'trial'>(trial?'trial':'first')
 const members=useMemo(()=>studyMembers(p,Object.values(projects).map(x=>x.value)),[p,projects])
 const current=useMemo(()=>latestAreas(p,members),[p,members,mode])
 const study=p.selection
 if(!study)return null
 const target=(name:string)=>members.find(x=>x.area===name)
 const live=mode==='latest'
 const budget=live?p.budget:study.budget??p.budget
 return <div className="v8-saved">
   <div className="v9-heading">
    <h2>商圈对比</h2>
    <Segments selection={mode} multiline aria-label="商圈比较方式" className="v9-modes">
     <button aria-pressed={mode==='first'} onClick={()=>switchMode('first')}>查看首次比较</button>
     <button aria-pressed={live} onClick={()=>switchMode('latest')}>使用最新数据重新比较</button>
     <button aria-pressed={mode==='trial'} onClick={()=>switchMode('trial')}>多店组合试算</button>
    </Segments>
   </div>
   <PanelMotion scene={mode==='trial'?'trial':'comparison'} order={mode==='trial'?1:0}>
   {mode==='trial'?<StoreTrial key={p.id} p={p} members={members}/>:<>
    <div className="v9-heading v9-date">
     <p>{p.city} · {live?'本机复查 '+today():'首次比较 '+(study.comparedOn??'日期未记录')} · 月租预算 {yuan(budget)}
       {live&&budget!==study.budget&&study.budget!=null&&'（首次 '+yuan(study.budget)+'）'}</p>
     {live&&<button className="v5-text" onClick={()=>download(p.city+'商圈复查.md',comparisonReport(p,current,members))}><Download size={15}/>下载复查报告</button>}
    </div>
    {live&&<p className="v9-note">复查使用本机同组项目的报价、实勘与商圈资料。按本项目当前总月租和面积范围计算，不修改首次结果，也不会重新请求地图。</p>}
    <AreaGrid areas={live?current:study.areas} demo={p.demo} budget={budget} industry={p.industry} active={p.area}
     members={live?members:undefined} first={live?study.areas:undefined}
     unavailable={name=>!target(name)} choose={name=>{
       const next=target(name)
       if(next)void loadProject(next,false).catch(e=>say(e.message,'error'))
     }}/>
   </>}
   </PanelMotion>
 </div>
}
