import {useState} from 'react'
import {Trash2} from 'lucide-react'
import {amenityOptions,destinationOptions,originTitles,profiles,type Industry,type CustomProfile} from './types'
import {industryTemplate,readProfile,type IndustryTemplate,type Project} from './project'
import {useProjects,storeTemplate} from './projectStore'

const defaultGroups:Record<Industry,[string[],string[]]>={
 coffee:[['写字楼'],['商务园区','公交站']],tea:[['购物中心','电影院'],['餐厅','休闲娱乐']],
 convenience:[['住宅小区'],['社区服务','快递站']],restaurant:[['写字楼','购物中心'],['休闲娱乐','公交站']],
 fastfood:[['写字楼','商务园区'],['便利店','公交站']],bakery:[['写字楼','住宅小区'],['咖啡','购物中心']],
 pharmacy:[['医院','住宅小区'],['社区服务','诊所']],fruit:[['住宅小区','菜市场'],['快递站','社区服务']]
}
export function formProfile(v:Record<string,string>){
 return readProfile({name:v.profileName,rival:v.rival,origin:v.origin as CustomProfile['origin'],
   destinations:[v.destination,v.destination2].filter(Boolean),amenities:[v.amenity,v.amenity2].filter(Boolean),
   priorities:{coverage:Number(v.coverageWeight),amenities:Number(v.amenitiesWeight),competition:Number(v.competitionWeight)}})
}

export function IndustryFields({industry,initial,saveOption=false}:{industry:Industry,initial?:CustomProfile,saveOption?:boolean}){
 const [name,rename]=useState(initial?.name??'')
 const [to,around]=defaultGroups[industry]
 const pri=initial?.priorities??{coverage:60,amenities:20,competition:20}
 function pair(key:string,label:string,options:string[],values:string[]){
   return [0,1].map(i=><label key={key+i}>{label}{i?'二（可选）':'一'}
     <select aria-label={label+(i?'二（可选）':'一')} name={key+(i?'2':'')} defaultValue={values[i]??''} required={!i}>
       {i===1&&<option value="">不选择</option>}
       {options.map(k=><option key={k}>{k}</option>)}
     </select></label>)
 }
 return <div className="industry-fields">
   <div className="v5-grid">
     <label>业态名称<input required name="profileName" maxLength={24} placeholder="例如 宠物护理" value={name} onChange={e=>rename(e.target.value)}/></label>
     <label>竞品关键词<input required name="rival" maxLength={32} placeholder="例如 宠物店" defaultValue={initial?.rival}/></label>
   </div>
   <label>出发点类型<select aria-label="出发点类型" name="origin" defaultValue={initial?.origin??(industry==='coffee'?'metro':'mixed')}>
     {Object.entries(originTitles).map(([k,v])=><option value={k} key={k}>{v}</option>)}
   </select></label>
   <div className="v5-grid">
     {pair('destination','目标目的地',destinationOptions,initial?.destinations??to)}
     {pair('amenity','周边配套',amenityOptions,initial?.amenities??around)}
   </div>
   <h3>综合权衡的默认权重</h3>
   <p>各填 0–100，按比例计算。高德会在铺位周边 500 米内按关键词查同业，按所选类别查配套。</p>
   <div className="v5-grid three">
     {([['coverage','覆盖权重'],['amenities','配套权重'],['competition','竞争权重']] as const).map(([k,label])=>
       <label key={k}>{label}<input type="number" inputMode="numeric" required min={0} max={100} step={1} name={k+'Weight'} defaultValue={pri[k]}/></label>)}
   </div>
   {!initial&&<p>经营参数从“{profiles[industry].name}”起步，可按实际修改。</p>}
   {saveOption&&<TemplateOption name={name.trim()}/>}
 </div>
}
export function TemplateOption({name,create=false}:{name:string,create?:boolean}){
 const known=useProjects(s=>s.templates.some(t=>t.customProfile.name===name))
 return <label className="v5-check" key={String(known)}><input type="checkbox" name="saveTemplate" defaultChecked={create&&!known}/>
   {known?'用本次参数更新同名本机模板，其他项目保持原样':'同时保存为本机业态模板，供其他项目复用'}</label>
}
export async function saveTemplateIfSelected(p:Project,raw:Record<string,string>){
 if(p.customProfile&&raw.saveTemplate==='on')await storeTemplate(industryTemplate(p))
}
export function ReuseTemplate({template,choose}:{template?:IndustryTemplate,choose:(t?:IndustryTemplate)=>void}){
 const templates=useProjects(s=>s.templates)
 const [error,fail]=useState('')
 if(!templates.length)return null
 async function remove(){
   if(!template||!confirm('删除本机模板“'+template.customProfile.name+'”？已建项目保持原样。'))return
   try{await storeTemplate(template,true);choose(undefined)}catch(e){fail((e as Error).message)}
 }
 return <>
   <div className="industry-reuse">
    <label>使用本机业态模板<select aria-label="使用本机业态模板" value={template?.customProfile.name??''} onChange={e=>choose(templates.find(t=>t.customProfile.name===e.target.value))}>
      <option value="">选择模板</option>{templates.map(t=><option key={t.customProfile.name}>{t.customProfile.name}</option>)}
    </select></label>
    {template&&<button className="v5-text" type="button" onClick={remove}><Trash2 size={15}/>删除模板</button>}
   </div>
   {error&&<p className="v5-warn" role="alert">{error}</p>}
 </>
}
