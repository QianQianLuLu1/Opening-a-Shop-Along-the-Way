import {useState,type FormEvent} from 'react'
import {ArrowRight} from 'lucide-react'
import {useApp,ui} from './store'
import {samplingKey,type Footfall,type Network} from './types'
import {sameCity} from './cityIdentity'
import {sameSourceArea} from './flowReview'
import './footfall.css'
import {activeProject,saveProject,useProject} from './projectStore'
import {insertRow,today} from './project'

const defaults=['08:00','12:00','18:00']
const validTime=/^(?:[01]\d|2[0-3]):[0-5]\d$/
const minutes=(value:string)=>Number(value.slice(0,2))*60+Number(value.slice(3))
const hasSlot=(t:Footfall,i:number)=>Object.values(t.counts).some(v=>v[i]!=null)

export function FootfallEditor({network,disabled}:{network:Network,disabled:boolean}){
 const {show,tally,data}=useApp()
 const p=useProject(data!)
 const compatible=p.demo===(network.source==='demo')&&!(p.demo&&p.selection)&&sameCity(p.city,network.city)&&
   sameSourceArea(p.area,network.area)&&samplingKey(network)===samplingKey(p)
 const [saveRequested,archive]=useState(!!activeProject())
 const store=compatible&&saveRequested
 const [error,setError]=useState('')
 const [confirm,setConfirm]=useState(false)
 const slots=tally?.times??defaults
 function commit(event:FormEvent<HTMLFormElement>){
   event.preventDefault()
   if(disabled)return
   const values=new FormData(event.currentTarget)
   const get=(key:string)=>String(values.get(key)??'').normalize('NFKC').trim()
   const times=slots.map((_,i)=>get('time'+i).replace(/^(\d):/,'0$1:'))
   if(times.some(t=>!validTime.test(t)||minutes(t)>1425)){
     setError('请按 08:00 的格式填写开始时间，最晚从 23:45 开始。')
     return
   }
   if(times.some((t,i)=>i>0&&minutes(t)-minutes(times[i-1])<15)){
     setError('请按时间先后排列，每段相隔至少 15 分钟。')
     return
   }
   const counts:Footfall['counts']={}
   for(const p of network.exits){
     const entries=times.map((_,i)=>get(p.id+'-'+i))
     if(entries.some(v=>v&&!/^\d{1,6}$/.test(v))){
       setError('请核对 '+p.name+'，填写不超过 6 位的非负整数。')
       return
     }
     counts[p.id]=entries.map(v=>v===''?null:Number(v))
   }
   const next={day:get('day'),times,counts,slot:tally?.slot??0}
   if(next.day>today()){setError('采样日期晚于今天，请核对日期。');return}
   if(!hasSlot(next,next.slot))next.slot=times.findIndex((_,i)=>hasSlot(next,i))
   if(next.slot<0){setError('请至少录入一处人次。未采集的格子可以留空。');return}
   if(store){
     if(!next.day){setError('请填写采样日期后再保存至项目。');return}
     try{
       let draft=p
       for(const [id,row] of Object.entries(counts))for(const [slot,people] of row.entries()){
         if(people==null)continue
         const time=times[slot]
         draft={...draft,flow:draft.flow.filter(x=>x.kind!=='origin'||x.id!==id||x.date!==next.day||x.time!==time)}
         draft=insertRow(draft,'flow',{kind:'origin',id,date:next.day,time,people,source:p.demo?'合成演练':'地图实勘'})
       }
       saveProject(draft)
     }catch(e){setError((e as Error).message);return}
   }
   ui({tally:next,heatScope:'field',topic:'heat',focus:undefined})
   show()
 }
 return <form className="foot-editor" autoComplete="off" onSubmit={commit} onInput={()=>{setError('');setConfirm(false)}} noValidate>
   <p>以同一天、同一方向为准。每个起点从表头时间开始数 15 分钟，填经过人次。未采集留空，确认无人经过填 0。</p>
   <label className="foot-date">采样日期（选填）<input type="date" name="day" defaultValue={tally?.day??today()}/></label>
   <table><thead><tr><th scope="col">起点</th>{slots.map((t,i)=>
      <th key={i} scope="col"><input aria-label={'第 '+(i+1)+' 段开始时间'} name={'time'+i} defaultValue={t} maxLength={5}/></th>)}</tr></thead>
   <tbody>{network.exits.map(p=><tr key={p.id}>
     <th scope="row"><b>{p.id}</b> {p.name}</th>
     {slots.map((_,i)=><td key={i}><input aria-label={p.id+' 第 '+(i+1)+' 段人次'} type="text" inputMode="numeric"
        name={p.id+'-'+i} placeholder="—" defaultValue={tally?.counts[p.id]?.[i]??''}/></td>)}
   </tr>)}</tbody></table>
   <label className="v5-archive"><input type="checkbox" disabled={!compatible} checked={store} onChange={e=>archive(e.target.checked)}/>同时保存到本机项目</label>
   {!compatible&&<p className="notice">当前地图与项目的区域、业态或数据来源不一致。请先打开对应项目的地图再保存起点采样。</p>}
   <p className="notice">{network.source==='demo'?'当前为合成起点，仅供演练。':''}{store?'按日期、起点、时段更新已有记录，空白不覆盖。可在铺位对比查看多日记录，预览后采用客流加权。':'只在本页显示，不上传。刷新或重载地图会清空。'}</p>
   {error&&<p role="alert">{error}</p>}
   <button type="submit" disabled={disabled} className="primary">查看分时热力 <ArrowRight size={15}/></button>
   {!!tally&&<button type="button" className="secondary" disabled={disabled} onClick={()=>{
     if(!confirm){setConfirm(true);return}
     ui({tally:undefined,heatScope:'all',focus:undefined});show()
   }}>{confirm?'确认清空本页人次记录':'清空人次记录'}</button>}
 </form>
}

export function TimeSlots({tally}:{tally:Footfall}){
 const show=useApp(s=>s.show)
 return <>
   <div className="legend-buttons period-picker" role="group" aria-label="采样时段">
    {tally.times.map((t,i)=><button key={i} aria-pressed={i===tally.slot} disabled={!hasSlot(tally,i)}
      onClick={()=>ui({tally:{...tally,slot:i},focus:undefined})}>{t}</button>)}
   </div>
   <p>{tally.day&&tally.day.slice(5).replace('-','/')+' · '}手工录入 · 人次 / 15 分钟<button onClick={()=>show('footfall')}>编辑</button></p>
 </>
}
