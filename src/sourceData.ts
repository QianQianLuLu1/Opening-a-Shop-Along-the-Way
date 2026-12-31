import cities from './cityReferences'
import {sameCity} from './cityIdentity'
import {csvColumns,leadColumns,editSite,rowWriter,readLead,required,today,unavailable,uniqueId,type Project,type Listing,type Market,type Section} from './project'
import {latestCompetitors} from './competitorIdentity'

export type ImportKind=Section|'listings'
export type Definition={name:string,unit:string}
export type Mapping={kind:ImportKind,mapping:Record<string,string>,extras:Definition[]}
export type SourceProfile=Mapping&{title:string,url:string,path:string,format:'csv'|'json',areaParams:boolean}
export type RawRow=Record<string,string|number|boolean|null>
export const kindNames={markets:'商圈数据',listings:'招租线索',shops:'候选铺位',flow:'客流',audience:'客群',surveys:'竞品调查',actuals:'月报'}
export {leadColumns}
const areaColumns={city:'城市',district:'商圈'}
export const columnsFor=(kind:ImportKind)=>kind==='listings'?leadColumns:
  kind==='flow'||kind==='audience'?{...csvColumns[kind],...areaColumns}:csvColumns[kind]
export function autoMap(names:string[],kind:ImportKind,extras:Definition[]=[]){
 const fields=Object.entries(columnsFor(kind))
 const alias:Record<string,string>={'核实日期':'date','数据日期':'date','统计范围':'scope','资料来源':'source','商圈':'district','月租金':'rent','租金':'rent','名称':'name','面积（㎡）':'area','区县':'district','报价来源':'source','公告链接':'sourceUrl',
   '城市名称':'city','采样位置':'kind','采样日期':'date','开始时间':'time','采样人次':'people'}
 return Object.fromEntries(names.map(name=>{
  const k=name.trim()
  const found=fields.find(([id,v])=>id===k.toLowerCase()||id===k||v===k)?.[0]
  const key=found??(kind==='markets'&&['商圈','商圈名称','区域'].includes(k)?'scope':
    Object.hasOwn(alias,k)&&Object.hasOwn(columnsFor(kind),alias[k])?alias[k]:kind==='markets'&&extras.some(x=>x.name===k)?'@'+k:'')
  if((kind==='flow'||kind==='audience')&&['area','商圈名称','区域'].includes(k.toLowerCase()))return [name,'district']
  return [name,key]
 }))
}
export function publicReferences(city:string):Market[]{
 const q=city.trim().replace(/市$/,'')
 return cities.filter(([,names])=>names.includes(q)).map(([id,,value,date])=>({
   id:'GN'+id,scope:q+' · 城市条目',date,source:'GeoNames · 城市条目更新日',sourceUrl:'https://www.geonames.org/'+id+'/',
   verified:false,extra:[{name:'城市参考人口',unit:'人',value}]
 }))
}
export function mapSourceRows(rows:RawRow[],cfg:Mapping){
 const {kind,mapping,extras}=cfg
 if(!rows.length||rows.length>5000)throw Error('每次请选 1 至 5000 条记录')
 const picked=Object.entries(mapping).filter(([,key])=>key)
 if(!picked.length)throw Error('至少映射一列')
 if(new Set(picked.map(([,key])=>key)).size!==picked.length)throw Error('同一指标不能对应多列')
 const columns=columnsFor(kind)
 return rows.map((record,i)=>{
   try{
     const raw:Record<string,unknown>={}
     const custom=[]
     for(const [col,key] of picked){
       const data=Object.hasOwn(record,col)?record[col]:null
       const v=typeof data==='string'?data.trim():data
       if(key.startsWith('@')&&kind==='markets'){
          const def=extras.find(x=>x.name===key.slice(1))
          if(!def)throw Error('自定义指标未定义')
          if(v!=null&&v!=='')custom.push({...def,value:v})
       }else if(Object.hasOwn(columns,key))raw[key]=key==='id'&&typeof v==='number'?String(v):v
       else throw Error('请重新检查字段映射')
     }
     if(custom.length){
       if(raw.extra)throw Error('自定义指标列与单独指标不能同时导入')
       raw.extra=custom
     }
     return raw
   }catch(e){throw Error('第 '+(i+1)+' 条 · '+(e as Error).message)}
 })
}
export function importRows(p:Project,rows:RawRow[],cfg:Mapping){
 const {kind}=cfg
 const rawRows=mapSourceRows(rows,cfg)
 let next=p
 const append=kind==='listings'?undefined:rowWriter(p,kind)
 const listings=[...(p.listings??[])]
 const known=new Set(listings.map(x=>x.id))
 const identities=new Set(listings.map(leadKey))
 for(const [i,raw] of rawRows.entries()){
   try{
     if(kind==='listings'){
        const lead=readLead({...raw,id:raw.id||'L'+uniqueId().slice(0,12),city:raw.city||p.city,district:raw.district||p.area})
        if(known.has(lead.id)||identities.has(leadKey(lead)))throw Error('与已有招租线索重复，请编辑原记录')
        if(listings.length>=1000)throw Error('招租线索不能超过 1000 条')
        known.add(lead.id);identities.add(leadKey(lead));listings.push(lead)
     }else next=append!(raw)
   }catch(e){throw Error('第 '+(i+1)+' 条 · '+(e as Error).message)}
 }
 return kind==='listings'?{...p,listings}:next
}
const leadKey=(s:Listing)=>JSON.stringify([s.city,s.district,s.name,s.address,s.source,s.date])
export function addCandidate(p:Project,x:Listing){
 const l=readLead(x)
 if(l.date>today())throw Error('资料日期晚于今天，请先核实')
 if(!sameCity(l.city,p.city))throw Error('请在同一城市的项目中添加铺位')
 if(unavailable(l))throw Error('该线索已过期或不可租，请先复核')
 if(p.shops.some(s=>s.id===l.id||s.name===l.name&&(!s.address||!l.address||s.address===l.address)))throw Error('编号或铺位已在候选清单，请核实原记录')
 return editSite(p,l)
}
export function updateCandidate(p:Project,x:Listing){
 const lead=readLead(x)
 const prev=p.shops.find(s=>s.id===lead.id)
 if(!prev||prev.name!==lead.name||prev.address&&lead.address&&prev.address!==lead.address||
    !sameCity(p.city,lead.city))throw Error('同编号的名称、地址或城市不同，请先核对')
 if(lead.date>today())throw Error('资料日期晚于今天，请先核实')
 if(prev.date&&prev.date<=today()&&lead.date<prev.date)throw Error('候选铺位已有更新的实勘资料，请保留较新的记录')
 if(prev.date===lead.date&&unavailable(prev)&&!unavailable(lead))throw Error('同日已有不可租记录，请先核实出租状态')
 const common={...prev,address:lead.address??prev.address,area:lead.area??prev.area,transfer:lead.transfer??prev.transfer,lease:lead.lease??prev.lease,payment:lead.payment??prev.payment}
 if(lead.rent==null){
   // A status-only notice cannot turn an earlier rent into a fresh quote.
   return editSite(p,{...common,availability:unavailable(lead)?effectiveStatus(lead):prev.availability})
 }
 return editSite(p,{...common,rent:lead.rent,availability:lead.availability,source:lead.source,date:lead.date,
    sourceUrl:lead.sourceUrl,validUntil:lead.validUntil})
}
type LeadFilter=Partial<Record<'city'|'district'|'maxRent'|'minArea'|'maxArea'|'minRent'|'status',string>>
export function effectiveStatus(x:Listing){
 return unavailable(x)&&!['unavailable','leased'].includes(x.availability??'')?'expired':x.availability??'unknown'
}
export function findLeads(records:Listing[],f:LeadFilter){
 return records.filter(x=>
   (!f.city||x.city.includes(f.city.trim().replace(/市$/,'')))&&
   (!f.district||[x.district,x.name,x.address].some(t=>t?.includes(f.district!.trim())))&&
   (!f.minArea||x.area!=null&&x.area>=+f.minArea)&&(!f.maxArea||x.area!=null&&x.area<=+f.maxArea)&&
   (!f.minRent||x.rent!=null&&x.rent>=+f.minRent)&&(!f.maxRent||x.rent!=null&&x.rent<=+f.maxRent)&&
   (!f.status||effectiveStatus(x)===f.status)
 ).sort((a,b)=>b.date.localeCompare(a.date))
}
export function rivalAnalysis(p:Project,id:string){
 const observations=p.surveys.filter(x=>x.id===id),asOf=today()
 const future=observations.filter(r=>r.date>asOf).length
 const latest=latestCompetitors(observations,asOf)
 const medianOf=(values:number[])=>{
   if(!values.length)return null
   values.sort((a,b)=>a-b)
   const i=Math.floor(values.length/2)
   return values.length%2?values[i]:(values[i-1]+values[i])/2
 }
 const trading=latest.filter(s=>s.status!=='已停业'&&s.status!=='暂停营业')
 const bands=[100,300,500].map((end,i)=>{
   const start=[0,100,300][i]
   const shops=trading.filter(x=>x.distance!=null&&x.distance<=end&&(i===0||x.distance>start))
   return {label:start+'–'+end+' 米',shops}
 })
 const prices=trading.flatMap(s=>s.price??[])
 const median=medianOf(prices)
 return {latest,count:latest.length,brands:new Set(latest.flatMap(x=>x.brand??[])).size,median,priced:prices.length,
   trading,bands,future,closed:latest.length-trading.length,
   rating:medianOf(trading.flatMap(s=>s.rating??[])),queue:medianOf(trading.flatMap(s=>s.queue??[]))}
}
// Save only the layout of a data source. Credentials and responses never enter templates.
export function profileCopy(x:SourceProfile):SourceProfile{
 const title=required(x.title,'模板名称',60)
 const url=x.url.trim()
 if(url){
   let dest
   try{dest=new URL(url)}catch{throw Error('请填写完整的 HTTPS 接口地址')}
   if(dest.protocol!=='https:'||dest.port||dest.username||dest.password||dest.search||dest.hash||url.length>2048)throw Error('请用不含密钥、查询参数和片段的 HTTPS 默认端口地址')
 }
 const names=new Set<string>()
 const extras=x.extras.map(t=>{
   const name=required(t.name,'指标名称',32)
   if(names.has(name))throw Error('自定义指标名称重复')
   names.add(name)
   return {name,unit:required(t.unit,'指标单位',16)}
 })
 if(!Object.hasOwn(kindNames,x.kind)||extras.length>20)throw Error('请核对模板类型与指标数量')
 // An empty value is a deliberate skip, even if autoMap recognises the header.
 const entries=Object.entries(x.mapping)
 const columns=columnsFor(x.kind)
 if(entries.length>80||entries.some(([col,k])=>!col.trim()||col.length>100||typeof k!=='string'||
    k!==''&&!Object.hasOwn(columns,k)&&!(x.kind==='markets'&&k.startsWith('@')&&names.has(k.slice(1)))))throw Error('请重新核对模板中的字段映射')
 const mapping=Object.fromEntries(entries)
 return {kind:x.kind,title,url,path:x.path.trim(),format:x.format==='csv'?'csv':'json',areaParams:x.areaParams===true,mapping,extras}
}

export const templateKey='shunlu.source.templates.v1'
export function templates():SourceProfile[]{
 try{
    const list=JSON.parse(localStorage.getItem(templateKey)??'[]')
    return Array.isArray(list)?list.flatMap(x=>{try{return [profileCopy(x)]}catch{return []}}):[]
 }catch{return []}
}
