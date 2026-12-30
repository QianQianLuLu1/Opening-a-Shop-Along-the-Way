import rules from '../server/selection_rules.json'
import {cityExpression,regionInfo} from './placeNames'
import {literalCents} from './money'
import type {Industry} from './types'

export type Brief={city?:string,district?:string,areas?:string[],minArea?:number,maxArea?:number,investment?:number,industry?:Industry,budget?:number,cash?:number,months?:number,count?:number}
export type IntentResponse={intent:Brief,source:'rules'|'model',warning?:string}

const cities=new RegExp(cityExpression)
const nextCity=new RegExp(rules.otherCity+'('+cityExpression+')')
const rangeBefore=new RegExp(rules.rangeBefore),rangeAfter=new RegExp(rules.rangeAfter)
const fallback=new RegExp(rules.cityFallback)
const isRent=new RegExp('^(?:'+rules.rent+')$')
const money=new RegExp('('+rules.rent+'|'+rules.capital+')'+rules.qualifier+'('+rules.number+')(元|块)?','g')
const suffix=new RegExp('('+rules.number+')(?:元|块)?(?:的)?(月租|租金|房租|投资|启动资金|预算)','g')
const periods=new RegExp(rules.period,'g')
const shops=new RegExp('('+rules.number+')家')
const number=(s:string)=>{const cents=literalCents(s);return cents===null?null:cents/100}

// This fallback is bundled into the independent HTML. Keep extraction semantics
// aligned with server/selection.py via scripts/selection_examples.json.
export function parseBrief(text:string):Brief{
 let q=text.replaceAll('，','、').normalize('NFKC').replace(/\s+/g,'').replace(/(?<=[0-9]),(?=[0-9]{3}(?![0-9]))/g,'')
 const out:Brief={}
 const found=cities.exec(q),city=found?.[0]??fallback.exec(q)?.[1]
 const other=found&&nextCity.exec(q.slice(found.index+found[0].length))?.[1]
 if(city&&(!other||other===city)&&(found||!/想|我|在|预算|准备|计划/.test(city)))out.city=city
 const {districts,landmarks}=regionInfo(out.city??'')
 const matches=districts.filter(x=>q.includes(x))
 if(matches.length===1)out.district=matches[0]
 const named=new RegExp(rules.areaLabel).exec(q)?.[1]
 const areas=landmarks.filter(x=>q.includes(x)&&!matches.some(d=>d.includes(x))).sort((a,b)=>q.indexOf(a)-q.indexOf(b))
 if(named&&!areas.includes(named))areas.push(named)
 if(areas.length)out.areas=areas.slice(0,3)
 const size=new RegExp(rules.size,'i').exec(q)
 if(size){
   const a=number(size[2]),b=size[3]?number(size[3]):a
   if(a&&b&&a<=b&&b<=1e6){
     if(size[3]||!(/不超过|至多|最大|最多|小于等于/.test(size[1]||'')||/以内|以下/.test(size[4]||'')))out.minArea=a
     if(size[3]||!(/至少|不小于|最低|不低于|大于等于/.test(size[1]||'')||size[4]==='以上'))out.maxArea=b
   }
 }
 const upfront=new RegExp(rules.upfront).exec(q)
 if(upfront){
   const v=number(upfront[1])
   if(v!=null&&v<=2e10&&!rangeAfter.test(q.slice(upfront.index+upfront[0].length)))out.investment=v
   q=q.replace(upfront[0],'、')
 }
 const kinds=(Object.keys(rules.industries) as Industry[]).filter(k=>new RegExp(rules.industries[k],'i').test(q))
 if(kinds.length===1)out.industry=kinds[0]
 function amount(label:string,token:string,secondary=false){
   const k=isRent.test(label)?'budget':'cash',v=number(token)
   if(v!=null&&v<=(k==='budget'?1e9:2e10)&&(!secondary||out[k]==null))out[k]=v
 }
 const labelled=new Set<number>()
 for(const m of q.matchAll(money)){
   const rest=q.slice(m.index+m[0].length)
   if(!isRent.test(m[1])&&/^的(?:月租|租金|房租)/.test(rest))continue
   labelled.add(m.index+m[0].length-m[2].length-(m[3]?.length??0))
   if(rangeAfter.test(rest)||isRent.test(m[1])&&q.slice(0,m.index).endsWith('年'))continue
   if(!m[3]&&/^(?:家|个|年|月(?!租|房租)|天|平|m2|万|千|角|分|折|%|,[0-9]|[wkWK])/.test(rest))continue
   amount(m[1],m[2])
 }
 for(const m of q.matchAll(suffix))if(!labelled.has(m.index)&&!rangeBefore.test(q.slice(0,m.index)))amount(m[2],m[1],true)
 const n=shops.exec(q)?.[1],count=n?number(n):null
 if(count!=null&&Number.isInteger(count)&&count>=0&&count<=4)out.count=count
 for(const m of q.matchAll(periods)){
   if(rangeBefore.test(q.slice(0,m.index))||rangeAfter.test(q.slice(m.index+m[0].length)))continue
   if(!/^(?:之内|以内|左右|内|能|就|可|实现|收支平衡)*(?:回本|收回)/.test(q.slice(m.index+m[0].length))&&
     !/(?:回本|收回成本)(?:时间|期|周期|目标)?(?:为|在|不超过|控制在|:)?$/.test(q.slice(0,m.index)))continue
   const months=m[0]==='半年'?6:(number(m[1]||'0')??0)*12+(m[2]?6:0)+(number(m[3]||m[4]||'0')??0)
   if(Number.isInteger(months)&&months>=1&&months<=1200)out.months=months
 }
 return out
}
