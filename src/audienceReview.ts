import {ages,amount,demographicLabels,groups,isEmpty,readAudience,today,yuan,type Audience,type Project} from './project'
import {sameCity} from './cityIdentity'
import {sameSourceArea} from './flowReview'
import type {RefreshRow} from './refresh'

const fields=['date','source','period','sampleSize','spend',...groups,...ages] as const
const identical=(a:Audience,b:Audience)=>fields.every(k=>a[k]===b[k])
const labels={date:'日期',source:'来源',period:'时段',sampleSize:'样本量',spend:'均次消费',...demographicLabels}
function describe(row:Audience,key:typeof fields[number]){
 const value=row[key]
 if(value==null)return '未提供'
 if(typeof value==='string')return value
 if(key==='spend')return yuan(value)
 if(key==='sampleSize')return amount(value)+' 份'
 return amount(value)+'%'
}
function differences(item:Audience,existing?:Audience){
 return fields.filter(k=>item[k]!==existing?.[k]).map(k=>
   labels[k]+' '+(existing?describe(existing,k)+' → ':'')+describe(item,k)
 ).join(' · ')
}

// A profile is a single dated survey. Keeping omitted fields from an older
// survey would attribute its respondents and spending to a different sample.
export function audienceChanges(p:Project,rows:Record<string,unknown>[],requireArea=false):RefreshRow<Audience>[]{
 const end=today(),shops=new Map(p.shops.map(s=>[s.id,s.name]))
 const profiles=new Map(p.audience.map(x=>[x.id,x]))
 const seen=new Map<string,{line:number,profile:Audience,conflict?:number}>()
 const preview=rows.map((raw,index):RefreshRow<Audience>=>{
   const line=index+1
   const invalid=(detail:string)=>({line,label:'第 '+line+' 条画像',kind:'invalid' as const,detail})
   if(requireArea&&(isEmpty(raw.city)||isEmpty(raw.district)))return invalid('未返回城市或商圈，无法核对所属项目')
   if(!isEmpty(raw.city)&&!sameCity(String(raw.city),p.city))return invalid('城市与当前项目不符')
   if(!isEmpty(raw.district)&&!sameSourceArea(String(raw.district),p.area))return invalid('商圈与当前项目不符')
   let value:Audience
   try{value=readAudience(raw)}catch(e){return invalid((e as Error).message)}
   const {id,date}=value
   if(!shops.has(id))return invalid('未找到铺位 '+id)
   const label='铺位 '+id+' · '+shops.get(id)
   if(date>end)return {line,label,kind:'invalid',detail:date+' · 调查日期晚于今天'}
   const old=profiles.get(id)
   if(old){
     if(identical(value,old))return {line,label,kind:'duplicate',detail:date+' · 已记录'}
     if(date<old.date)return {line,label,kind:'conflict',detail:date+' · 已保留较新的 '+old.date+' 调查'}
     if(date===old.date)return {line,label,kind:'conflict',detail:'同日调查不一致，请核实后手动编辑 · '+differences(value,old)}
   }
   const prior=seen.get(id)
   if(!prior)seen.set(id,{line,profile:value})
   else if(!identical(value,prior.profile))prior.conflict??=line
   return {line,label,detail:differences(value,old),kind:old?'update':'add',value}
 })
 return preview.map((item):RefreshRow<Audience>=>{
   const {value,...row}=item
   if(!value)return item
   const first=seen.get(value.id)!
   if(first.conflict)return {...row,kind:'conflict',detail:'同批第 '+first.line+'、'+first.conflict+' 条为同一铺位提供了不同画像，请核对后只保留一份'}
   if(first.line!==row.line)return {...row,kind:'duplicate',detail:'与第 '+first.line+' 条重复'}
   return item
 })
}
