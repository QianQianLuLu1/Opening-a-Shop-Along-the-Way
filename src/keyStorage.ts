import type {OnlineOptions} from './types'

export type StorageMode='local'|'session'|'browser'
export type StoredAmap={webKey:string,jsKey:string,securityCode:string,options?:OnlineOptions}
export type StoredLlm={apiKey:string,baseUrl:string,model:string}

const AMAP_PATTERN=/^[A-Za-z0-9_-]{1,128}$/
const API_KEY_PATTERN=/^[\x21-\x7e]{1,512}$/
type Range=[number,number,boolean]

const OPTION_RANGES:Record<keyof OnlineOptions,Range>={
  radius:[500,2500,true],exits:[1,12,true],offices:[1,25,true],candidates:[1,20,true],
  competitors:[1,25,true],rent:[0,1e9,false],qps:[1,30,true],maxRequests:[1,200,true]
}

function store():Storage|null{
  try{return typeof window==='undefined'?null:window.localStorage}catch{return null}
}

export function storageAvailable():boolean{
  try{
    const slot=store()
    if(!slot)return false
    slot.setItem('shunlu.probe.v1','1')
    slot.removeItem('shunlu.probe.v1')
    return true
  }catch{return false}
}

function validOption(key:keyof OnlineOptions,value:unknown):boolean{
  if(typeof value!=='number'||!Number.isFinite(value))return false
  const [min,max,integer]=OPTION_RANGES[key]
  if(integer&&!Number.isInteger(value))return false
  if(key==='rent'&&Number(value.toFixed(2))!==value)return false
  return value>=min&&value<=max
}

function parseOptions(value:unknown):OnlineOptions|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined
  const source=value as Record<string,unknown>
  const result:Partial<OnlineOptions>={}
  for(const key of Object.keys(OPTION_RANGES) as (keyof OnlineOptions)[]){
    if(validOption(key,source[key]))result[key]=source[key] as number
  }
  return Object.keys(result).length?result as OnlineOptions:undefined
}

function readJSON<T>(key:string,valid:(value:unknown)=>T|undefined):T|undefined{
  const slot=store()
  if(!slot)return undefined
  try{
    const raw=slot.getItem(key)
    if(raw===null)return undefined
    const value=valid(JSON.parse(raw))
    if(value===undefined)slot.removeItem(key)
    return value
  }catch{
    try{slot.removeItem(key)}catch{}
    return undefined
  }
}

function writeChecked(key:string,value:unknown):boolean{
  try{
    const slot=store()
    if(!slot)return false
    const text=JSON.stringify(value)
    slot.setItem(key,text)
    return slot.getItem(key)===text
  }catch{return false}
}

function clearKey(key:string):boolean{
  try{
    const slot=store()
    if(!slot)return false
    slot.removeItem(key)
    return slot.getItem(key)===null
  }catch{return false}
}

function validAmap(value:unknown):StoredAmap|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined
  const {webKey,jsKey,securityCode,options}=value as Record<string,unknown>
  if(![webKey,jsKey,securityCode].every(v=>typeof v==='string'&&AMAP_PATTERN.test(v)))return undefined
  if(jsKey===webKey||jsKey===securityCode)return undefined
  const parsed=parseOptions(options)
  return {webKey:webKey as string,jsKey:jsKey as string,securityCode:securityCode as string,...(parsed?{options:parsed}:{})}
}

function validLlm(value:unknown):StoredLlm|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined
  const {apiKey,baseUrl,model}=value as Record<string,unknown>
  if(typeof apiKey!=='string'||!API_KEY_PATTERN.test(apiKey))return undefined
  if(typeof baseUrl!=='string'||!baseUrl.trim()||baseUrl.length>512)return undefined
  if(typeof model!=='string'||!model.trim()||model.length>128||/\s/.test(model))return undefined
  return {apiKey,baseUrl:baseUrl.trim(),model:model.trim()}
}

// A domain can change deployment modes. Never restore a local workstation's
// browser credentials to the public service, or vice versa.
function scopedKeys(prefix:string,defaultMode:'local'|'session'){
  const modeKey=prefix+'key-storage.v1'
  const amapKey=prefix+'amap-keys.v1'
  const llmKey=prefix+'llm-keys.v1'
  return {
    getMode():StorageMode{
      try{return store()?.getItem(modeKey)==='browser'?'browser':defaultMode}catch{return defaultMode}
    },
    setMode(mode:StorageMode):boolean{
      if(mode!=='browser')return clearKey(modeKey)
      try{
        const slot=store()
        slot?.setItem(modeKey,'browser')
        return slot?.getItem(modeKey)==='browser'
      }catch{return false}
    },
    readAmap:()=>readJSON(amapKey,validAmap),
    writeAmap:(value:StoredAmap)=>writeChecked(amapKey,value),
    clearAmap:()=>clearKey(amapKey),
    readLlm:()=>readJSON(llmKey,validLlm),
    writeLlm:(value:StoredLlm)=>writeChecked(llmKey,value),
    clearLlm:()=>clearKey(llmKey),
    has(service:'amap'|'llm'){
      try{return !!store()?.getItem(service==='amap'?amapKey:llmKey)}catch{return false}
    }
  }
}

export const localKeys=scopedKeys('shunlu.','local')
export const publicKeys=scopedKeys('shunlu.public.','session')
