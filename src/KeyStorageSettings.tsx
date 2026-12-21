import {useState} from 'react'
import {BusyLabel} from './Feedback'
import {standAlone} from './store'
import type {useApp} from './store'
import {publicKeys,storageAvailable,type StorageMode} from './keyStorage'

type State=ReturnType<typeof useApp.getState>
type Service='amap'|'llm'

function configured(source?:string,persisted?:boolean){
  return source==='session'||source==='local'||!!persisted
}

export function showStorageChoice(state:State){
  if(standAlone||typeof state.config?.publicMode!=='boolean')return false
  return state.config.publicMode||configured(state.config.amap?.source,state.config.amap?.persisted)||
    configured(state.llmConfig.source,state.llmConfig.persisted)||state.storageMode==='browser'
}

export function sourceLabel(state:State,service:Service){
  const config=service==='amap'?state.config?.amap:state.llmConfig
  const source=config?.source
  if(source==='local'||config?.persisted)return '本机已保存'
  if(source==='session'&&state.storageMode==='browser'&&(!state.config?.publicMode||publicKeys.has(service)))return '浏览器缓存'
  if(source==='session')return '本次会话'
  if(source==='env')return '服务端已配置'
  return '未配置'
}

export function storageNote(state:State,service:Service,editing=false){
  if(typeof state.config?.publicMode!=='boolean')return '暂时无法确认密钥保存方式，提交时将重试。'
  const source=editing?'none':service==='amap'?state.config.amap?.source:state.llmConfig.source
  if(state.config.publicMode){
    if(state.storageMode!=='browser')return '密钥仅在服务器的会话内存中使用，空闲 2 小时或服务重启后需重新填写。'
    if(source==='session'&&!publicKeys.has(service))return '当前密钥仅用于本次会话。请点“更换密钥”重新填写后再保存，才能缓存这项配置。'
    return '本浏览器将以明文缓存密钥，会话失效后会自动重新提交给服务器。'
  }
  if(source==='env')return '当前使用服务端默认配置。'
  if(state.storageMode==='browser')return '密钥保存在浏览器本地存储中，清除浏览器数据后需重新填写。'
  if(source==='none'||source===undefined)return '配置后将默认保存在本机，重启后仍有效。'
  return '密钥已保存在本机配置文件中，重启后仍有效；共享电脑可切换为浏览器缓存或清除配置。'
}

export function KeyStorageSettings({state,locked}:{state:State,locked?:boolean}){
  const [confirming,setConfirming]=useState(false)
  if(!showStorageChoice(state))return null
  const {storageMode,storageBusy,storageError}=state
  const isPublic=state.config?.publicMode
  const primaryMode=isPublic?'session':'local'
  const available=storageAvailable()
  const busy=!!locked||storageBusy
  async function migrate(mode:StorageMode){
    setConfirming(false)
    await state.migrateStorage(mode)
  }
  return <section className="storage-choice" aria-label="密钥保存方式">
    <h3>密钥保存方式</h3>
    <div className="storage-options" role="radiogroup" aria-label="密钥保存方式">
      <button type="button" role="radio" aria-checked={storageMode===primaryMode} disabled={busy}
        onClick={()=>{if(storageMode==='browser')void migrate(primaryMode);else setConfirming(false)}}>
        <b>{isPublic?'仅本次会话':'本机保存'}<em>默认</em></b>
        <small>{isPublic?(storageMode==='browser'?'切换后清除高德和模型缓存，当前会话仍可使用':'服务器临时使用密钥，会话失效后需重新填写'):
          '写入本机配置文件，关闭浏览器或重启应用后仍保留，下次无需重新填写'}</small>
        {storageBusy&&storageMode!==primaryMode&&<BusyLabel busy label="正在迁移">{null}</BusyLabel>}
      </button>
      <button type="button" role="radio" aria-checked={storageMode==='browser'} disabled={busy||!available}
        onClick={()=>{if(storageMode===primaryMode)setConfirming(true)}}>
        <b>浏览器缓存</b>
        <small>{isPublic?'在此浏览器记住高德和模型密钥，下次自动恢复':'仅保存在当前浏览器，清除浏览器数据后失效'}</small>
        {storageBusy&&storageMode!=='browser'&&<BusyLabel busy label="正在迁移">{null}</BusyLabel>}
      </button>
    </div>
    {!available&&<small className="storage-disabled">{isPublic?'浏览器缓存不可用，可使用仅本次会话。':'当前浏览器禁用了本地存储，仅可使用本机保存。'}</small>}
    {confirming&&storageMode===primaryMode&&<div className="storage-confirm" role="alert">
      <p>{isPublic?'之后提交的高德和模型密钥将以明文保存在此浏览器。已有会话密钥需重新填写才能缓存。共享设备请使用仅本次会话。':
        '密钥将以明文保存在当前浏览器的本地存储中，清除浏览器数据后需重新填写；共享电脑请谨慎使用。'}</p>
      <div>
        <button type="button" disabled={busy} onClick={()=>void migrate('browser')}>确认切换</button>
        <button type="button" disabled={storageBusy} onClick={()=>setConfirming(false)}>取消</button>
      </div>
    </div>}
    {storageError&&<div className="notice" role="alert">{storageError}</div>}
  </section>
}
