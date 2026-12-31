import {useEffect,useState,type FormEvent} from 'react'
import {BusyLabel,PanelMotion,Segments,Reveal} from './Feedback'
import {UserCircle2,Users,Cloud,RefreshCw,ArrowDownToLine,Plus,UploadCloud,FileArchive,ChevronRight,Check,AlertTriangle} from 'lucide-react'
import {uniqueId,type Project} from './project'
import {openDialog,persistPack,useProjects} from './projectStore'
import {unpackProject,type Share,type Pack} from './fieldPack'
import {useSync,request,operation,backup,bind,localCopy,pull,push,readBinding,remotePack,synchronize,RequestError,scheduleBackup,
 type Account,type Binding,type Drive,type Remote,type Member,type Role} from './sync'

const roles={owner:'所有者',editor:'编辑者',viewer:'查看者'}
const stamp=(x:number)=>new Date(x).toLocaleString('zh-CN',{hour12:false})
const fields=(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();return Object.fromEntries(new FormData(e.currentTarget)) as Record<string,string>}
function Scope({value,onChange,limits}:{value:Share,onChange:(v:Share)=>void,limits?:Remote}){
 return <div className="v5-actions">
   <label className="v5-check"><input type="checkbox" checked={!!value.photos} disabled={limits?.role==='editor'&&!limits.photos}
     onChange={e=>onChange({...value,photos:e.target.checked})}/>上传实勘照片</label>
   <label className="v5-check"><input type="checkbox" checked={!!value.contacts} disabled={limits?.role==='editor'&&!limits.contacts}
     onChange={e=>onChange({...value,contacts:e.target.checked})}/>上传联系人与联系方式</label>
 </div>
}
function DavPanel({p,account}:{p?:Project,account:string}){
 const {drive,busy,task}=useSync()
 const [share,select]=useState<Share>({})
 const [automatic,toggle]=useState(false)
 const [error,fail]=useState(''),[notice,tell]=useState('')
 const [preview,stage]=useState<Pack>()
 const opts={username:account,revision:drive?.revision}
 async function run(fn:()=>Promise<string>){
   fail('');tell('')
   try{await operation(p?.id??'',async()=>{const text=await fn();tell(text);return text})}
   catch(e){fail((e as Error).message)}
 }
 function connect(e:FormEvent<HTMLFormElement>){
   const v=fields(e)
   void run(async()=>{
     const drive=await request<Drive>('dav/connect',v,{username:account})
     useSync.setState({drive,task:undefined})
     return '已连接 '+drive.host+' · 首次备份会创建目录'
   })
 }
 async function refresh(){
   const drive=await request<Drive>('dav/files',undefined,opts)
   useSync.setState({drive})
   return '已获取 '+drive.files.length+' 份备份'
 }
 return <>
   <h3>WebDAV 云盘</h3>
   <p>选择提供 WebDAV 的服务，自行填写公网 HTTPS 地址。应用密码只在本站服务内存保留两小时。其他云盘可以通过「实勘包与备份」手动存取。</p>
   {!drive?<form onSubmit={connect} autoComplete="off">
     <label>WebDAV 地址<input name="url" type="url" required maxLength={2048} placeholder="https://dav.example.com/dav"/></label>
     <div className="v5-grid">
       <label>云盘账号<input name="user" required maxLength={180}/></label>
       <label>应用密码<input type="password" name="password" autoComplete="off" required maxLength={1024}/></label>
     </div>
     <label>备份目录<input name="folder" defaultValue="Shunlu" required maxLength={100}/></label>
     <div className="v5-actions"><button className="v5-btn main" disabled={busy}>连接并测试</button>
     <button className="v5-text" type="button" disabled={busy} onClick={()=>run(refresh)}>恢复本次连接</button></div>
   </form>:<>
     <div className="v5-note"><Cloud size={17}/><b>{drive.host} / {drive.folder}</b>
     <button disabled={busy} onClick={()=>run(async()=>{
       await request('dav/connect',undefined,{...opts,method:'DELETE'})
       useSync.setState({drive:undefined,task:undefined});stage(undefined)
       return '已断开云盘'
     })}>断开连接</button></div>
     {p&&<><h3>备份「{p.name}」</h3>
      <Scope value={share} onChange={select}/>
      <label className="v5-check"><input type="checkbox" checked={automatic} onChange={e=>toggle(e.target.checked)}/>本次连接自动备份</label>
      <p>每次生成独立备份，云盘文件保留至你手动清理。开启后，项目在当前页面打开并联网时，内容有变动才会再次备份，间隔至少 5 分钟。</p>
      <button disabled={busy} className="v5-btn main" onClick={()=>run(async()=>{
        const name=await backup(p,account,drive.revision,share)
        if(automatic)await scheduleBackup(p,account,drive.revision,share)
        else useSync.setState({task:undefined})
        return '已备份 '+name
      })}><UploadCloud size={16}/>立即备份</button>
      {task&&<button className="v5-text" onClick={()=>{toggle(false);useSync.setState({task:undefined})}}>停止自动备份</button>}</>}
     <div className="v5-line"><h3>备份文件 · {drive.files.length}</h3>
       <button className="v5-text" disabled={busy} onClick={()=>run(refresh)}><RefreshCw size={15}/>刷新备份</button>
     </div>
     <div className="v6-remotes">{drive.files.map(name=><button disabled={busy} key={name} onClick={()=>run(async()=>{
        stage(undefined)
        const data=await request<Blob>('dav/restore',{name},{...opts,blob:true})
        stage(await unpackProject(data));return '已校验备份，请核对项目'
     })}><FileArchive size={16}/><span>{name}</span><ChevronRight size={15}/></button>)}</div>
     {preview&&<div className="v5-note">{preview.project.name} · {preview.project.shops.length} 处铺位 · {preview.photos.size} 张照片
       <button onClick={()=>run(async()=>{await localCopy(preview);return '已恢复独立副本'})}>恢复为新项目</button></div>}
   </>}
   {error&&<p className="v5-warn" role="alert">{error}</p>}
   {notice&&<p role="status" className="v5-note">{notice}</p>}
 </>
}

export default function Team({p}:{p:Project}){
 const {busy,conflict,notice,problem,subject}=useSync()
 const existing=useProjects(s=>s.projects[p.id]?.value)
 const project=existing&&!existing.demo?existing:undefined
 const [account,user]=useState(''),[ready,init]=useState(false),[registration,register]=useState(false)
 const [link,choose]=useState<Binding>(),[list,items]=useState<Remote[]>([]),[members,rolesFor]=useState<Member[]>([])
 const [error,fail]=useState(''),[message,tell]=useState(''),[cloud,tab]=useState(false)
 const [auto,toggle]=useState(false),[share,change]=useState<Share>({})
 const [confirm,ask]=useState<'delete'|'replace'>()
 const remote=list.find(x=>x.id===link?.remote)
 const username=account
 async function load(name:string){
   const all=await request<Remote[]>('projects',undefined,{username:name})
   const local=project?await readBinding(project.id):undefined
   const current=local?.username===name?local:undefined
   items(all);choose(current);toggle(!!current?.auto);change({photos:!!current?.photos,contacts:!!current?.contacts})
   const thisProject=all.find(x=>x.id===current?.remote)
   if(thisProject?.role==='owner')rolesFor(await request<Member[]>('projects/'+thisProject.id+'/members',undefined,{username:name}))
   else rolesFor([])
 }
 useEffect(()=>{
   let active=true
   request<Account>('me').then(async data=>{if(active){user(data.username);await load(data.username)}})
     .catch(e=>{if(active&&e.code!==401)fail(e.message)}).finally(()=>{if(active)init(true)})
   return ()=>{active=false}
 },[])
 async function run(fn:()=>Promise<string>){
   fail('');tell('');ask(undefined)
   try{await operation(p.id,async()=>{const msg=await fn();tell(msg);return msg})}
   catch(e){fail((e as Error).message)}
 }
 function authenticate(e:FormEvent<HTMLFormElement>){
    const v=fields(e)
    void run(async()=>{
       const data=await request<Account>(registration?'register':'login',v)
       user(data.username);useSync.setState({drive:undefined,task:undefined})
       await load(data.username)
       return '已登录'
    })
 }
 async function submit(){
   if(!project)return ''
   const other=await readBinding(project.id)
   if(!link&&other&&other.username!==account)throw Error('该项目已关联其他账号，请先复制为独立本机项目')
   const result=await push(project,account,share,auto,link)
   await load(account)
   return '已保存到本站 · 版本 '+result.version
 }
 async function sync(){
   if(!project||!link)return ''
   try{
     const msg=await synchronize(project,link)
     await load(account)
     return msg
   }catch(e){
     if(e instanceof RequestError&&e.code===409)await load(account)
     throw e
   }
 }
 function updateMember(v:Record<string,string>){
   void run(async()=>{
      rolesFor(await request<Member[]>('projects/'+link!.remote+'/members',v,{username}))
      return '已更新共享权限'
   })
 }
 const changed=link&&(link.auto!==auto||!!link.contacts!==!!share.contacts||!!link.photos!==!!share.photos)
 if(!ready)return <p role="status">正在读取本站登录状态…</p>
 return <div className="v6-team">
   {!account?<form onSubmit={authenticate}>
    <Segments className="v5-switch" multiline selection={Number(registration)} aria-label="账号操作"><button type="button" aria-pressed={!registration} onClick={()=>{register(false);fail('')}}>账号登录</button>
      <button type="button" aria-pressed={registration} onClick={()=>{register(true);fail('')}}>注册账号</button></Segments>
    <p>本地选址无需账号。登录后可以选择需要同步的项目，或连接自己的云盘。</p>
    <label>本站账号<input name="username" required minLength={3} maxLength={40} placeholder="3 至 40 个字符" autoComplete="username"/></label>
    <label>登录密码<input name="password" type="password" required minLength={8} maxLength={128} placeholder="至少 8 个字符" autoComplete={registration?'new-password':'current-password'}/></label>
    <fieldset className="invite-field" disabled={!registration}><Reveal>
      {registration&&<label>注册邀请码<input name="code" maxLength={128} placeholder="仅管理员要求时填写" autoComplete="off"/></label>}
    </Reveal></fieldset>
    <button className="v5-btn main" disabled={busy} aria-busy={busy}><BusyLabel busy={busy} label="正在处理…">{registration?'注册并登录':'登录本站'}</BusyLabel></button>
   </form>:<>
    <div className="v5-line"><b><UserCircle2 size={17}/> {account}</b>
      <button className="v5-text" disabled={busy} onClick={()=>run(async()=>{
        await request('logout',{}, {username})
        user('');items([]);choose(undefined);rolesFor([]);tab(false);change({});toggle(false);register(false)
        useSync.setState({drive:undefined,task:undefined,conflict:undefined});return '已退出登录，本机项目仍保存在此浏览器'
      })}>退出登录</button>
    </div>
    <Segments className="v5-switch" multiline selection={Number(cloud)} aria-label="同步方式">
      <button aria-pressed={!cloud} onClick={()=>{tab(false);tell('');fail('')}}><Users size={16}/>本站协作</button>
      <button aria-pressed={cloud} onClick={()=>{tab(true);tell('');fail('')}}><Cloud size={16}/>自定义云盘</button>
    </Segments>
    <PanelMotion scene={Number(cloud)} order={Number(cloud)}>
    {cloud?<DavPanel p={project} account={account}/>:<>
     {project?<div className="v6-binding">
       <h3>{project.name}</h3>
       <p>{link?'关联 '+(remote?.name??'已失效的共享项目')+' · 本机基于版本 '+link.version+(remote?' · '+roles[remote.role]:''):'仅本机。首次同步会在本站保存独立的在线项目。'}</p>
       {remote&&(remote.photos||remote.contacts)&&<p>云端当前共享{[remote.photos?'实勘照片':'',remote.contacts?'联系人':''].filter(Boolean).join('和')}。在新设备上，未勾选的资料不会上传，日常同步会保留云端已有资料。</p>}
       {conflict===p.id&&link&&remote?<div className="v5-warn">
          <b><AlertTriangle size={16}/> 版本冲突</b>
          <p>云端版本 {remote.version}，本机基于版本 {link.version}。采用云端时会先将本机记录保存为历史版本。保留本机时会把云端内容另存为本机副本。</p>
          <div className="v5-actions">
           <button className="v5-btn" disabled={busy} onClick={()=>run(async()=>{await pull(link.remote,account,{p:project,b:link});return '已采用云端版本'})}>采用云端版本</button>
           {remote.role!=='viewer'&&<button className="v5-btn" disabled={busy} onClick={()=>ask('replace')}>保留本机版本</button>}
          </div>
          {confirm==='replace'&&<button className="v5-text" onClick={()=>run(async()=>{
            const bundle=await remotePack(link.remote,account)
            if(bundle.remote.version!==remote.version)throw Error('云端再次变更，请刷新列表')
            const copy={...bundle.project,id:uniqueId(),name:bundle.project.name.slice(0,105)+' · 冲突备份'}
            await persistPack(copy,bundle.photos,false,undefined,undefined,false)
            await push(project,account,share,auto,{...link,version:remote.version})
            await load(account);return '云端旧版已另存为本机项目，当前记录已上传'
          })}>确认备份并上传本机版</button>}
       </div>:<>
         {remote?.role!=='viewer'&&<Scope value={share} onChange={change} limits={remote}/>}
         <label className="v5-check"><input type="checkbox" checked={auto} onChange={e=>toggle(e.target.checked)}/>打开项目时自动同步</label>
         <p>{remote?.role==='viewer'?'查看者只能下载云端记录。本机改动可独立保存。':'项目包含地址、定位、财务数据和备注。请核对共享范围。自动同步仅在当前账号登录、项目处于前台且联网时运行。'}</p>
         <div className="v5-actions">
           {link?<><button className="v5-btn main" disabled={busy||!remote||!!changed} onClick={()=>run(sync)}><RefreshCw size={16}/>立即同步</button>
            {changed&&<button className="v5-btn" disabled={busy||!remote} onClick={()=>run(async()=>{
              if(!!link.photos!==!!share.photos||!!link.contacts!==!!share.contacts)return submit()
              await bind(project.id,{...link,auto});await load(account);return '已保存同步方式'
            })}>应用同步设置</button>}
            <button className="v5-text" disabled={busy} onClick={()=>run(async()=>{
               await bind(project.id);await load(account);return '本机已断开关联，云端原项目仍可访问'
            })}>改为仅本机</button></>:
            <button className="v5-btn main" disabled={busy} onClick={()=>run(submit)}><UploadCloud size={16}/>同步到本站</button>}
         </div>
       </>}
       {link&&remote?.role==='owner'&&<div className="v6-members">
         <h3>成员权限</h3>
         <p>使用已注册的账号添加成员。取消共享不会删除对方已下载的本机副本。</p>
         <form onSubmit={e=>updateMember(fields(e))}>
           <div className="v5-grid"><label>成员账号<input name="username" minLength={3} maxLength={40} required/></label>
            <label>成员权限<select aria-label="成员权限" name="role" defaultValue="viewer"><option value="viewer">查看者</option><option value="editor">编辑者</option></select></label></div>
           <button className="v5-btn" disabled={busy}><Plus size={16}/>保存成员权限</button>
         </form>
         {members.map(m=><div className="v5-kv" key={m.username}><span>{m.username} · {roles[m.role]}</span>
           {m.role!=='owner'&&<button className="v5-text" disabled={busy} onClick={()=>updateMember({username:m.username,role:'remove'})}>取消共享</button>}</div>)}
         {confirm==='delete'?<div className="v5-warn">删除云端资料与照片后，所有成员将无法从服务器访问。保留本机副本。
           <div className="v5-actions"><button className="v5-btn" onClick={()=>ask(undefined)}>取消</button><button className="v5-btn" disabled={busy} onClick={()=>run(async()=>{
             await request('projects/'+remote.id,undefined,{method:'DELETE',username})
             await bind(project.id);await load(account);return '云端项目已删除'
           })}>确认删除云端项目</button></div></div>:<button className="v5-text" onClick={()=>ask('delete')}>删除云端项目</button>}
       </div>}
     </div>:<p className="v5-note">打开实勘项目后可选择上传，合成演示保留在本机。</p>}
     <div className="v5-line"><h3>我的在线项目 · {list.length}</h3>
      <button className="v5-text" disabled={busy} onClick={()=>run(async()=>{await load(username);return '列表已刷新'})}>刷新列表</button></div>
     <div className="v6-remotes">
     {list.map(x=><div key={x.id} className="v5-line">
       <div><b>{x.name}</b><p>{x.owner} · {roles[x.role]} · 版本 {x.version} · {stamp(x.updated)}</p></div>
       {x.id===link?.remote?<small><Check size={14}/> 已关联</small>:
         <button className="v5-btn" disabled={busy} onClick={()=>run(async()=>{await pull(x.id,account);return '已保存本机副本'})}><ArrowDownToLine size={15}/>下载到本机</button>}
     </div>)}
     </div>
    </>}</PanelMotion>
   </>}
   {!error&&!message&&problem&&subject===p.id&&conflict!==p.id&&<p role="alert" className="v5-warn">{notice}</p>}
   {error&&<p role="alert" className="v5-warn">{error}</p>}
   {message&&<p role="status" className="v5-note">{message}</p>}
   <div className="v5-cta"><button type="button" className="v5-text" disabled={busy} onClick={()=>openDialog('library')}>返回项目管理</button><small>{busy?'处理中…':'共享设备使用后请退出，并清理本机副本'}</small></div>
 </div>
}
