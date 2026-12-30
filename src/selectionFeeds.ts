import {newProject,type Project} from './project'
import {autoMap,importRows,profileCopy,type SourceProfile,type RawRow} from './sourceData'
import {sameCity,type Criteria} from './selectionAreas'

export type Feed={profile:SourceProfile,token:string}
type Table={columns:string[],rows:RawRow[]}
type FetchTable=(body:Record<string,string>)=>Promise<Table>

// Only a source selected for this run may be called. The access token is
// passed to the existing bounded proxy, never to the project or the model.
export async function queryFeeds(c:Criteria,feeds:Feed[],fetchTable:FetchTable,signal:AbortSignal,report?:(message:string)=>void){
 const projects:Project[]=[],warnings:string[]=[],receipts:string[]=[]
 if(feeds.length>4)throw Error('一次最多选 4 个授权接口')
 for(const [i,feed] of feeds.entries()){
   signal.throwIfAborted()
   const profile=profileCopy(feed.profile)
   const {kind,url,path,format,areaParams,title}=profile
   if(!url||!['listings','markets'].includes(kind))throw Error('请使用商圈或招租接口模板')
   report?.('查询授权资料 '+(i+1)+' / '+feeds.length+' · '+title)
   try{
     const params:Record<string,string>=areaParams?{city:c.city}:{}
     if(areaParams&&c.district)params.district=c.district
     const {columns,rows}=await fetchTable({url,format,path:format==='json'?path:'',token:feed.token,...params})
     signal.throwIfAborted()
     const mapping=autoMap(columns,kind,profile.extras)
     for(const key of columns)if(Object.hasOwn(profile.mapping,key))mapping[key]=profile.mapping[key]
     const city=columns.find(k=>mapping[k]==='city'||['城市','city','城市名称'].includes(k.trim().toLowerCase()))
     const valid=rows.filter(r=>{
       const value=city?String(r[city]??'').trim():''
       return value?sameCity(value,c.city):areaParams
     })
     if(!valid.length){warnings.push(title+' 没有匹配本市的记录。请映射城市列或启用区域参数。');continue}
     const unique=[...new Map(valid.map(r=>[JSON.stringify(r),r])).values()]
     const draft=newProject('本次查询',c.city,'',c.industry)
     const project=importRows(draft,unique,{...profile,mapping})
     if(project.listings?.some(x=>!sameCity(x.city,c.city)))throw Error()
     projects.push(areaParams&&c.district?{...project,area:c.district}:project)
     receipts.push(title+' '+unique.length+' 条'+(valid.length<rows.length?'（已跳过外地或无城市记录）':''))
   }catch{
     signal.throwIfAborted()
     warnings.push(title+' 未能导入，请检查授权、字段和重复编号。其余资料仍可使用。')
   }
 }
 return {projects,warnings,receipts}
}
