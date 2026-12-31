import {isEmpty,readLead,rowWriter,type Audience,type Project,type Flow,type Listing} from './project'
import {sameCity} from './cityIdentity'
import {mapSourceRows,type Mapping,type RawRow} from './sourceData'
import {listingChanges} from './listingRefresh'
import {flowChanges,sameSourceArea} from './flowReview'
import {audienceChanges} from './audienceReview'

export const changeLabels={
 add:'新增',increase:'涨租',decrease:'降租',update:'资料更新',closed:'停租或失效',
 duplicate:'无变化',conflict:'待核冲突',invalid:'异常'
}
export type RefreshRow<T>={
 line:number,label:string,detail:string,kind:keyof typeof changeLabels,value?:T
}
export type RefreshDraft={before:Project} & (
 {kind:'listings',changes:RefreshRow<Listing>[]} | {kind:'flow',changes:RefreshRow<Flow>[]} |
 {kind:'audience',changes:RefreshRow<Audience>[]}
)

export function previewRefresh(p:Project,rows:RawRow[],cfg:Mapping,requireCity=false):RefreshDraft{
 const mapped=mapSourceRows(rows,cfg)
 // Previously saved templates sometimes skipped city. Never treat a known
 // out-of-town observation as local, even if its ID happens to match.
 const keys=new Set(Object.keys(cfg.mapping))
 for(const row of rows)for(const name of Object.keys(row))keys.add(name)
 const cities=[...keys].filter(key=>cfg.mapping[key]==='city'||['城市','city','城市名称'].includes(key.trim().toLowerCase()))
 const districts=cfg.kind==='listings'?[]:[...keys].filter(key=>cfg.mapping[key]==='district'||
   ['商圈','商圈名称','区域','district','area'].includes(key.trim().toLowerCase()))
 if(requireCity&&!cities.length)throw Error('请映射城市列或勾选附带城市和区域后重新查询')
 if(requireCity&&cfg.kind==='audience'&&!districts.length)throw Error('请映射商圈列或勾选附带城市和区域后重新查询')
 for(const [i,record] of mapped.entries()){
   const values=(cols:string[])=>cols.map(col=>rows[i][col]).filter(v=>!isEmpty(v)).map(v=>String(v).trim())
   const labels=values(cities)
   if(labels.length)record.city=labels.find(name=>!sameCity(name,p.city))??labels[0]
   const areas=values(districts)
   if(areas.length)record.district=areas.find(name=>!sameSourceArea(name,p.area))??areas[0]
 }
 if(cfg.kind==='listings')return {before:p,kind:'listings',changes:listingChanges(p,mapped,requireCity)}
 if(cfg.kind==='flow')return {before:p,kind:'flow',changes:flowChanges(p,mapped,requireCity)}
 if(cfg.kind==='audience')return {before:p,kind:'audience',changes:audienceChanges(p,mapped,requireCity)}
 throw Error('请选择招租线索、客流或客群')
}

// Build a replacement project before writing anything to the catalog. A preview
// may outlive a remote sync, a project switch, or an edit in another dialog.
export function applyRefresh(p:Project,draft:RefreshDraft,chosen:ReadonlySet<number>):Project{
 if(draft.before!==p)throw Error('项目内容已变化，请重新预览')
 if(!chosen.size)throw Error('请勾选需要写入的记录')
 const selected=draft.changes.filter(row=>chosen.has(row.line))
 if(selected.length!==chosen.size||selected.some(r=>!r.value))throw Error('选择中含有不可写入的记录，请重新预览')
 if(draft.kind==='flow'){
   const append=rowWriter(p,'flow')
   let next=p
   for(const row of draft.changes)if(chosen.has(row.line))next=append(row.value!)
   return next
 }
 if(draft.kind==='audience'){
   const rows=draft.changes.filter(row=>chosen.has(row.line))
   const checked=audienceChanges(p,rows.map(row=>row.value!))
   const audience=new Map(p.audience.map(x=>[x.id,x]))
   for(const [i,row] of checked.entries()){
     if(!row.value||row.kind!==rows[i].kind)throw Error('画像资料有冲突，请重新核对')
     audience.set(row.value.id,row.value)
   }
   return {...p,audience:[...audience.values()],applied:undefined}
 }
 const all=new Map((p.listings??[]).map(x=>[x.id,x]))
 const seen=new Set<string>()
 for(const row of draft.changes){
   if(!chosen.has(row.line))continue
   const lead=readLead(row.value!)
   if(seen.has(lead.id)||all.has(lead.id)===(row.kind==='add'))throw Error('铺位编号冲突，请重新核对')
   seen.add(lead.id)
   all.set(lead.id,lead)
 }
 if(all.size>1000)throw Error('每个项目最多保存 1000 条招租线索，请减少本次勾选的新增记录')
 return {...p,listings:[...all.values()]}
}
