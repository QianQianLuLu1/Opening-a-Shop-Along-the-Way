import {useState} from 'react'
import {ArrowLeft,ArrowRight,FileArchive,UsersRound} from 'lucide-react'
import {type Project,yuan} from './project'
import {openDialog,useProjects} from './projectStore'
import {cityKey,studyMembers} from './selectionAreas'
import {standAlone} from './store'
import {profileFor} from './types'
import './teamExpansion.css'

type Props={
 projects:Project[],active?:string,busy:boolean,error:string,
 onOpen:(project:Project,target:'project'|'trial'|'team'|'exchange')=>void
}
const byName=(a:string,b:string)=>a.localeCompare(b,'zh-CN')
const cityOf=(p:Project)=>cityKey(p.city)||p.city
function projectLabel(p:Project){
 const name=p.demo?p.name.replace(/^模拟\s*·\s*/,''):p.name
 const region=[p.city,p.area].filter(text=>text&&!name.includes(text)).join(' ')
 const date=new Date(p.updated).toLocaleString('zh-CN',{hour12:false})
 return [p.demo?'模拟':'实勘',name,region,date].filter(Boolean).join(' · ')
}

export default function TeamExpansion({projects,active,busy,error,onOpen}:Props){
 const [city,setCity]=useState(''),[area,setArea]=useState('')
 const [chosen,choose]=useState(active)
 const cities=[...new Set(projects.map(cityOf))].sort(byName)
 const local=projects.filter(p=>!city||cityOf(p)===city)
 const areas=[...new Set(local.map(p=>p.area))].sort(byName)
 const matches=local.filter(p=>!area||p.area===area)
 const selected=matches.find(p=>p.id===chosen)??matches.find(p=>!p.demo&&p.selection)??matches.find(p=>!p.demo)??matches[0]
 const study=selected?.selection
 // Filters choose the starting project only. Other districts remain in the trial.
 const members=study?studyMembers(selected,projects):[]
 const missing=study?.areas.filter(a=>!members.some(m=>m.area===a.name)).map(a=>a.name)??[]
 const count=members.reduce((n,p)=>n+p.shops.length,0)
 function createGroup(){
   useProjects.setState({home:true,dialog:undefined,subject:undefined})
 }
 function share(target:'team'|'exchange'){
   if(selected)onOpen(selected,target)
   else openDialog(target)
 }
 return <section className="team-expansion" aria-label="团队拓店">
   <p>选一个本机项目，按它的预算试算同组商圈。一次最多比较 3 个商圈，规划 4 家店。</p>
   {projects.length>0&&<>
     <div className="v5-grid">
       <label>筛选城市<select aria-label="筛选城市" value={city} disabled={busy}
         onChange={e=>{setCity(e.target.value);setArea('')}}>
         <option value="">全部城市</option>
         {cities.map(name=><option key={name} value={name}>{name}</option>)}
       </select></label>
       <label>筛选商圈<select aria-label="筛选商圈" value={area} disabled={busy}
         onChange={e=>setArea(e.target.value)}>
         <option value="">全部商圈</option>
         {areas.map(name=><option key={name} value={name}>{name}</option>)}
       </select></label>
     </div>
     <label>选择本机项目<select aria-label="选择本机项目" value={selected?.id??''} disabled={busy||!matches.length}
       onChange={e=>choose(e.target.value)}>
       {matches.map(p=><option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
     </select></label>
   </>}
   {selected?<div className="team-study">
     <div aria-live="polite">
       <strong>{selected.demo?'模拟演练':'实勘项目'} · {selected.city} {selected.area} · {profileFor(selected).name}</strong>
       {study?<><p>本机已备 {members.length} / {study.areas.length} 个商圈 · {count} 处候选 · 总月租上限 {yuan(selected.budget)}</p>
         <ul>{members.map(m=><li key={m.id}><span>{m.area}</span> {m.shops.length} 处</li>)}</ul>
         {missing.length>0&&<p className="team-missing">本机缺少{missing.join('、')}的同组项目。可先用已有商圈试算，或{selected.demo?'回首页重新体验杭州三商圈':standAlone?'导入对应的实勘包':'从「账号与同步」下载同组项目或导入实勘包'}。</p>}
         {!count&&<p>请先打开项目，在「商铺招租」中加入候选铺位。</p>}
         <small>筛选只影响项目列表。试算限同城、同业态、同组选址项目，模拟和实勘分开计算。</small>
       </>:<p>这是独立项目。要一起试算多个商圈，请回首页填写需求，在同一次选址中比较商圈并保存项目。</p>}
     </div>
     <div className="v5-actions">
       {study&&<button className="v5-btn main" disabled={busy||!count} onClick={()=>onOpen(selected,'trial')}>多店组合试算<ArrowRight size={15}/></button>}
       <button className="v5-btn" disabled={busy} onClick={()=>onOpen(selected,'project')}>打开项目</button>
     </div>
   </div>:<div className="v5-note">
     {projects.length?'没有匹配的本机项目。请调整筛选条件。':'本机还没有项目。请在首页填写开店需求，比较商圈后保存项目，或导入团队已有的资料。'}
   </div>}
   {error&&<p className="v5-warn" role="alert">{error}</p>}
   <h3>团队资料</h3>
   <p>{standAlone?'离线时可用实勘包交换项目。':'选中的实勘项目可逐个同步。所有者管理成员权限，编辑者可更新共享资料，查看者可下载。模拟项目仅在本机使用。'}照片和联系人默认不共享。</p>
   <div className="v5-actions">
     {!standAlone&&<button className="v5-btn" disabled={busy} onClick={()=>share('team')}><UsersRound size={16}/>账号与同步</button>}
     <button className="v5-btn" disabled={busy} onClick={()=>share('exchange')}><FileArchive size={16}/>实勘包与备份</button>
   </div>
   <div className="v5-cta">
     <button className="v5-text" disabled={busy} onClick={()=>openDialog('library')}><ArrowLeft size={15}/>返回项目管理</button>
     <button className="v5-btn" disabled={busy} onClick={createGroup}>回首页创建选址组</button>
   </div>
 </section>
}
