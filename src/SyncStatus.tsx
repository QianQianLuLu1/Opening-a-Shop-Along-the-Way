import {useEffect,useState} from 'react'
import {Spinner,ChangeMark} from './Feedback'
import {Cloud,CloudOff,AlertTriangle} from 'lucide-react'
import {openDialog} from './projectStore'
import {useSync,readBinding,type Binding} from './sync'

export default function SyncStatus({id,field=false}:{id:string,field?:boolean}){
 const {change,conflict,notice,problem,busy,subject,task}=useSync()
 const [binding,setBinding]=useState<Binding>()
 const [online,connect]=useState(navigator.onLine)
 useEffect(()=>{
    let active=true
    readBinding(id).then(b=>{if(active)setBinding(b)}).catch(()=>{if(active)setBinding(undefined)})
    return ()=>{active=false}
 },[id,change])
 useEffect(()=>{
   function update(){connect(navigator.onLine)}
   window.addEventListener('online',update)
   window.addEventListener('offline',update)
   return ()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)}
 },[])
 const linked=task?.project===id||binding
 const related=subject===id
 const warning=conflict===id||related&&problem
 if(!linked&&!warning)return null
 const detail=conflict===id?'版本冲突，请核对本机和云端的修改':
    !online?'当前离线，'+(binding?.auto?'联网后自动同步':'本机资料已保留'):
    related&&busy?'正在处理…':related&&notice?notice:
    binding?(binding.auto?'自动同步':'手动同步')+' · 版本 '+binding.version:'云盘自动备份已开启'
 const Icon=warning?AlertTriangle:online?Cloud:CloudOff
 const action=()=>{
    if(field)location.assign(location.pathname+'?sync=1')
    else openDialog('team')
 }
 return <button className={'v6-sync-state'+(warning?' warning':'')} onClick={action} disabled={!online||busy}>
    {online&&related&&busy?<Spinner/>:<Icon size={16}/>}<span aria-live="polite"><ChangeMark value={detail}>{detail}</ChangeMark></span>
    {online&&!busy&&<b>{field?'返回工作台核对':'账号与同步'}</b>}
 </button>
}
