import type {Priority} from './project'
import {Segments} from './Feedback'
import {priorityNames,type PriorityScope} from './priority'
import './priority.css'

type Props={value:Priority,onChange:(priority:Priority)=>void,scope:PriorityScope,disabled?:boolean}

export default function PriorityPicker({value,onChange,scope,disabled}:Props){
 return <Segments selection={value} multiline className="priority-picker" aria-label={scope==='visit'?'考察排序':'自动组合排序'}>
   {(['profit','payback','downside'] as const).map(key=>
     <button key={key} type="button" disabled={disabled} onClick={()=>onChange(key)} aria-pressed={value===key}>
       {priorityNames[key]}
     </button>)}
 </Segments>
}
