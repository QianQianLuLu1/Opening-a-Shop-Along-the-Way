import {useEffect,useState} from 'react'
import {ListChecks} from 'lucide-react'
import {ChangeMark} from './Feedback'
import {preparationStatus,updatePreparation,type PreparationKey} from './preparation.ts'
import {today,type Project,type Shop} from './project'
import {saveProject,useProjects} from './projectStore'
import './preparation.css'

function useLocalDay(){
 const [day,setDay]=useState(today)
 useEffect(()=>{
   const now=new Date()
   const midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1)
   const refresh=()=>setDay(today())
   const timer=window.setTimeout(refresh,midnight.valueOf()-now.valueOf()+50)
   window.addEventListener('focus',refresh)
   return ()=>{
     window.clearTimeout(timer)
     window.removeEventListener('focus',refresh)
   }
 },[day])
 return day
}

export default function Preparation({p,s}:{p:Project,s:Shop}){
 const [error,fail]=useState('')
 const issue=useProjects(state=>state.issue)
 const day=useLocalDay()
 const {progress,done,rows,action,blocked}=preparationStatus(p,s,day)
 function save(key:PreparationKey,change:{done:boolean}|{due:string}){
   try{
     saveProject(updatePreparation(p,s.id,key,change))
     fail('')
   }catch(e){fail((e as Error).message)}
 }
 return <section className="prep-list v5-panel v7-shell" aria-label="开店筹备">
  <div className="prep-heading">
    <h2><ListChecks size={19} aria-hidden/>开店筹备</h2>
    <div className="prep-progress" role="status">
      <progress aria-label="筹备完成项数" max={rows.length} value={done}/>
      <ChangeMark value={progress}>{progress}</ChangeMark>
    </div>
  </div>
  <p><b>{s.name}</b> · 变动随铺位自动保存，可取消勾选。筹备进度不会更改开店核查结果。</p>
  <div className={blocked?'v5-warn':'v5-note'} role="status">{action}</div>
  {(error||issue)&&<p role="alert" className="v5-warn">{error||issue}</p>}
  <ol>
    {rows.map(r=><li key={r.key} data-state={r.status}>
      <label className="prep-task">
        <input type="checkbox" checked={r.done} aria-label={r.name}
          onChange={e=>save(r.key,{done:e.currentTarget.checked})}/>
        <b>{r.name}</b>
      </label>
      <p>{r.note}</p>
      <span className="prep-status">{r.status}</span>
      <label className="prep-date">截止日
       <input type="date" max="9999-12-31" aria-label={r.name+'截止日'} value={r.due??''}
         onChange={e=>{
           const field=e.currentTarget
           if(field.validity.valid)save(r.key,{due:field.value})
         }}
         onBlur={e=>{if(!e.currentTarget.validity.valid)e.currentTarget.reportValidity()}}/>
      </label>
    </li>)}
  </ol>
 </section>
}
