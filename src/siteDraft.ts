import {create} from 'zustand'
import Papa from 'papaparse'
import {samplingKey,type AnalysisTarget,type InitialSites,type Point} from './types'

export type SiteKind='stores'|'candidates'
export type SiteRow={name:string,lng:string,lat:string,rent:string}
export type SiteDraft=Record<SiteKind,SiteRow[]>&{supplementCandidates:boolean}
export const siteLimit={stores:40,candidates:20}
export const siteTitle={stores:'已有门店',candidates:'候选点'}
export const siteId=(kind:SiteKind,index:number)=>kind==='stores'?'S'+(index+1):String.fromCharCode(65+index)
export const emptySites:SiteDraft={stores:[],candidates:[],supplementCandidates:false}

// Keep only editable cell text in this tab. A failed analysis closes the dialog
// before the map has been verified, so component state alone would lose the rows.
const drafts=create<Record<string,SiteDraft>>(()=>({}))
export const siteKey=(t:AnalysisTarget)=>JSON.stringify([t.city.trim(),t.area.trim(),t.centerPoiId,samplingKey(t)])
export function useSiteDraft(key:string){
  return drafts(state=>state[key]??emptySites)
}
export function replaceSiteDraft(key:string,draft:SiteDraft){
  if(draft.stores.length||draft.candidates.length)drafts.setState({[key]:draft})
  else drafts.setState(({[key]:_,...rest})=>rest,true)
}
export function discardSiteDraft(target:AnalysisTarget){
  replaceSiteDraft(siteKey(target),emptySites)
}

function coordinate(value:string,min:number,max:number){
  return /^\d+(?:\.\d+)?$/.test(value.trim())&&+value>=min&&+value<=max
}
export function siteErrors(draft:SiteDraft,incoming?:SiteKind){
  const seen=new Map<string,string>()
  function check(kind:SiteKind){
    return draft[kind].map(({name,lng,lat,rent},i)=>{
      const errors:string[]=[]
      if(!name.trim()||name.trim().length>100)errors.push('名称需为 1 至 100 个字')
      if(!coordinate(lng,73,136))errors.push('经度需为 73 至 136')
      if(!coordinate(lat,3,54))errors.push('纬度需为 3 至 54')
      if(kind==='candidates'&&rent.trim()&&(!/^\d+(?:\.\d{1,2})?$/.test(rent.trim())||+rent>1e9))
        errors.push('月租需为 0 至 10 亿元，最多两位小数')
      if(!errors.length){
        const key=JSON.stringify([name.trim(),(+lng).toFixed(6),(+lat).toFixed(6)])
        const previous=seen.get(key)
        if(previous)errors.push('与 '+previous+' 的名称和坐标重复')
        else seen.set(key,siteId(kind,i))
      }
      return errors.join('，')
    })
  }
  // Attribute a cross-list duplicate to the incoming row, regardless of which
  // list is being replaced by a file.
  return incoming==='stores'?{candidates:check('candidates'),stores:check('stores')}:
    {stores:check('stores'),candidates:check('candidates')}
}

export function initialSites(draft:SiteDraft,defaultRent:number):InitialSites{
  function points(kind:SiteKind):Point[]{
    return draft[kind].map(({name,lng,lat,rent},i)=>({
      id:siteId(kind,i),name:name.trim(),lng:+lng,lat:+lat,
      rent:kind==='stores'?0:rent.trim()?+rent:defaultRent
    }))
  }
  return {stores:points('stores'),candidates:points('candidates'),
    supplementCandidates:!!draft.candidates.length&&draft.supplementCandidates}
}

export async function parseSiteCSV(text:string,kind:SiteKind):Promise<SiteRow[]>{
  const result=Papa.parse<string[]>(text,{delimiter:',',skipEmptyLines:'greedy'})
  const [raw,...rows]=result.data
  const fields=raw?.map(s=>s.trim())??[]
  const required=['name','lng','lat']
  if(!required.every(col=>fields.includes(col))||new Set(fields).size!==fields.length)
    throw Error('请核对表头，必填列为 name,lng,lat。')
  if(!rows.length||rows.length>siteLimit[kind])throw Error(siteTitle[kind]+'需为 1 至 '+siteLimit[kind]+' 行。')
  const rent=kind==='candidates'?fields.indexOf('rent'):-1
  const errors=result.errors.map(e=>'第 '+((e.row??0)+1)+' 行 CSV 格式有误')
  const points=rows.map((row,i)=>{
    if(row.length!==fields.length&&!(rent===fields.length-1&&row.length===rent))
      errors.push('第 '+(i+2)+' 行的列数与表头不一致')
    const cell=(key:string)=>row[fields.indexOf(key)]?.trim()??''
    return {name:cell('name'),lng:cell('lng'),lat:cell('lat'),rent:row[rent]?.trim()??''}
  })
  if(errors.length)throw Error(errors.join('\n'))
  return points
}
