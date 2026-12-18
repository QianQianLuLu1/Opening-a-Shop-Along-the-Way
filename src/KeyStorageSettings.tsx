import {useState} from 'react'
import {BusyLabel} from './Feedback'
import {standAlone} from './store'
import type {useApp} from './store'
import {storageAvailable} from './keyStorage'

type State=ReturnType<typeof useApp.getState>

function configured(source?:string,persisted?:boolean){
  return source==='session'||source==='local'||!!persisted
}

export function showStorageChoice(state:State){
  return !standAlone&&(configured(state.config?.amap?.source,state.config?.amap?.persisted)||
    configured(state.llmConfig.source,state.llmConfig.persisted)||state.storageMode==='browser')
}

export function sourceLabel(state:State,source?:string,persisted?:boolean){
  if(source==='local'||persisted)return '本机已保存'
  if(source==='session'&&state.storageMode==='browser')return '浏览器缓存'
  if(source==='session')return '本次会话'
  if(source==='env')return '服务端已配置'
  return '未配置'
}

export function storageNote(state:State,source?:string){
  if(source==='env')return '当前使用服务端默认配置。'
  if(state.storageMode==='browser')return '密钥保存在浏览器本地存储中，清除浏览器数据后需重新填写。'
  if(source==='none'||source===undefined)return '配置后将默认保存在本机，重启后仍有效。'
  return '密钥已保存在本机配置文件中，重启后仍有效；共享电脑可切换为浏览器缓存或清除配置。'
}

export function KeyStorageSettings({state,locked}:{state:State,locked?:boolean}){
  const [confirming,setConfirming]=useState(false)
  if(!showStorageChoice(state))return null
  const {storageMode,storageBusy,storageError}=state
  const available=storageAvailable()
  const busy=!!locked||storageBusy
  async function migrate(mode:'local'|'browser'){
    setConfirming(false)
    await state.migrateStorage(mode)
  }
  return <section className="storage-choice" aria-label="密钥保存方式">
    <h3>密钥保存方式</h3>
    <div className="storage-options" role="radiogroup" aria-label="密钥保存方式">
      <button type="button" role="radio" aria-checked={storageMode==='local'} disabled={busy}
        onClick={()=>{if(storageMode==='browser')void migrate('local')}}>
        <b>本机保存<em>默认</em></b>
        <small>写入本机配置文件，关闭浏览器或重启应用后仍保留，下次无需重新填写</small>
        {storageBusy&&storageMode!=='local'&&<BusyLabel busy label="正在迁移">{null}</BusyLabel>}
      </button>
      <button type="button" role="radio" aria-checked={storageMode==='browser'} disabled={busy||!available}
        onClick={()=>{if(storageMode==='local')setConfirming(true)}}>
        <b>浏览器缓存</b>
        <small>仅保存在当前浏览器，清除浏览器数据后失效</small>
        {storageBusy&&storageMode!=='browser'&&<BusyLabel busy label="正在迁移">{null}</BusyLabel>}
      </button>
    </div>
    {!available&&<small className="storage-disabled">当前浏览器禁用了本地存储，仅可使用本机保存。</small>}
    {confirming&&storageMode==='local'&&<div className="storage-confirm" role="alert">
      <p>密钥将以明文保存在当前浏览器的本地存储中，清除浏览器数据后需重新填写；共享电脑请谨慎使用。</p>
      <div>
        <button type="button" disabled={busy} onClick={()=>void migrate('browser')}>确认切换</button>
        <button type="button" disabled={storageBusy} onClick={()=>setConfirming(false)}>取消</button>
      </div>
    </div>}
    {storageError&&<div className="notice" role="alert">{storageError}</div>}
  </section>
}
