import {useEffect,useState} from 'react'
import {CalendarClock} from 'lucide-react'
import type {Project} from './project'
import {localRead,localWrite,openDialog,useProjects} from './projectStore'
import {kindNames,templates,templateKey,type SourceProfile} from './sourceData'
import {standAlone} from './store'
import {assertFeed,feedKinds,feedStatus,feedTime,readFeedBindings,sameTemplate,
  type FeedBinding,type FeedKind,type FeedMap} from './feedBindings.ts'
import './feedBindings.css'

const changed='shunlu:feeds'
const storageKey=(p:Project)=>'feeds/'+p.id
export function notifyTemplates(){
 window.dispatchEvent(new Event(changed))
}
type State={id:string,bindings:FeedMap,profiles:SourceProfile[],error?:string}
export function useBoundFeeds(p:Project,enabled=true){
 const stored=useProjects(s=>!!s.projects[p.id])
 const available=enabled&&stored&&!p.demo
 const [result,show]=useState<State>()
 useEffect(()=>{
   if(!available){show(undefined);return}
   let revision=0
   async function load(){
     const ticket=++revision
     try{
       const bindings=readFeedBindings(await localRead('meta',storageKey(p)))
       if(ticket===revision)show({id:p.id,bindings,profiles:templates()})
     }catch{
       if(ticket===revision)show({id:p.id,bindings:{},profiles:[],error:'无法读取本机更新提醒，请检查浏览器存储。仍可手动导入资料。'})
     }
   }
   function storage(e:StorageEvent){if(!e.key||e.key===templateKey)void load()}
   void load()
   window.addEventListener(changed,load)
   window.addEventListener('focus',load)
   window.addEventListener('storage',storage)
   return ()=>{
     revision++
     window.removeEventListener(changed,load)
     window.removeEventListener('focus',load)
     window.removeEventListener('storage',storage)
   }
 },[available,p.id])
 return available?(result?.id===p.id?result:null):undefined
}

function checkProject(p:Project){
 const state=useProjects.getState()
 if(p.demo||state.active!==p.id||state.projects[p.id]?.value!==p)throw Error('项目已切换或修改，请重新核对')
}
export async function checkFeed(p:Project,kind:FeedKind,expected:FeedBinding){
 const all=readFeedBindings(await localRead('meta',storageKey(p)))
 checkProject(p)
 assertFeed(all[kind],expected)
 const {profile,label}=feedStatus(expected,templates())
 if(!profile)throw Error(label)
 return profile
}
export async function writeBinding(p:Project,kind:FeedKind,before?:FeedBinding,next?:FeedBinding){
 const key=storageKey(p)
 async function update(){
   const all=readFeedBindings(await localRead('meta',key))
   checkProject(p)
   assertFeed(all[kind],before)
   if(next){
     const {profile,label}=feedStatus(next,templates())
     if(!profile||profile.kind!==kind)throw Error(label)
     all[kind]=next
   }else delete all[kind]
   await localWrite('meta',key,Object.keys(all).length?all:undefined)
   notifyTemplates()
 }
 // Serialize read/modify/write for independent tabs sharing this browser.
 if(navigator.locks)await navigator.locks.request('shunlu/'+key,update)
 else await update()
}

function LastUpdate({binding:b}:{binding:FeedBinding}){
 return <small>上次成功查询 {b.queriedAt?feedTime(b.queriedAt):'暂无'} · 上次确认写入 {b.confirmedAt?feedTime(b.confirmedAt):'暂无'}</small>
}
type Preferences={
 binding?:FeedBinding,profiles:SourceProfile[],cfg:SourceProfile,web:boolean,
 load:(profile:SourceProfile)=>void,save:(days:number,profile?:SourceProfile)=>void
}
export function FeedPreferences({binding,profiles,cfg,web,load,save}:Preferences){
 const [days,set]=useState(String(binding?.days??30))
 const status=binding&&feedStatus(binding,profiles)
 const selected=web&&profiles.find(x=>x.title===cfg.title&&sameTemplate(x,cfg))||undefined
 const same=!!(selected&&binding&&sameTemplate(selected,binding.profile))
 if(!binding&&(!web||standAlone))return null
 return <section className="feed-preferences" aria-label="项目更新提醒">
   {binding&&status&&<>
    <strong>已绑定「{binding.profile.title}」 · {status.label}</strong>
    <LastUpdate binding={binding}/>
   </>}
   {!standAlone&&<>
    {selected?<div className="feed-controls">
     <label>提醒周期（天）<input type="number" inputMode="numeric" min="1" max="365" step="1"
       value={days} onChange={e=>set(e.target.value)}/></label>
     <button type="button" className="v5-btn" disabled={same&&Number(days)===binding?.days}
       onClick={()=>save(Number(days),selected)}>{same?'保存提醒周期':binding?'重新绑定模板':'绑定到当前项目'}</button>
    </div>:web&&<p>保存 HTTPS 模板后，可为这个项目设置更新提醒。</p>}
    {status?.profile&&!same&&<button className="v5-text" type="button" onClick={()=>load(status.profile!)}>载入绑定模板</button>}
    <p>仅在本机提醒。请核对接口地址，按需填写令牌。「测试连接」和「查询数据」都会联网，提醒周期从成功查询当天算起。</p>
   </>}
   {binding&&<button className="v5-text" type="button" onClick={()=>save(0)}>解除绑定</button>}
 </section>
}

export default function FeedBindings({p,kind}:{p:Project,kind?:FeedKind}){
 const state=useBoundFeeds(p)
 if(!state||state.error)return null
 const rows=(kind?[kind]:feedKinds).map(k=>{
   const binding=state.bindings[k]
   if(!binding)return null
   const status=feedStatus(binding,state.profiles)
   // The project header already displays all due reminders on the website.
   if(kind?status.due&&!standAlone:!status.due)return null
   const online=status.profile&&!standAlone
   return <div className="feed-row" key={k} data-due={status.due} role="group" aria-label={kindNames[k]+'更新'}>
    <CalendarClock size={17} aria-hidden="true"/>
    <div><strong>{kindNames[k]} · {binding.profile.title}</strong>　{status.label}
     <LastUpdate binding={binding}/></div>
    <button className="v5-text" type="button" onClick={()=>openDialog('sources',online?'feed/'+k:k)}>
     {standAlone?'导入本机表格':online?'核对接口并更新':'管理绑定'}</button>
   </div>
 })
 return rows.some(Boolean)?<aside className="feed-reminders" aria-label="授权资料更新提醒">{rows}</aside>:null
}
