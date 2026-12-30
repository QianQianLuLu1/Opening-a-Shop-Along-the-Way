import places from '../server/selection_places.json'
import rules from '../server/selection_rules.json'

const regions=places.cities as Record<string,(string|string[])[]>
const landmarks:Record<string,string[]>=rules.landmarks
const stops:Record<string,Record<string,number>>=places.stations
export const cityKey=(name:string)=>name.trim().replace(/市$/,'')
export const sameCity=(a:string,b:string)=>cityKey(a)===cityKey(b)
export const cityList=Object.keys(regions)
export function regionInfo(city:string){
 const k=cityKey(city)
 const row=Object.hasOwn(regions,k)?regions[k]:undefined
 return {province:row?.[0] as string|undefined,districts:(row?.[1] as string[]|undefined)??[],
   landmarks:Object.hasOwn(landmarks,k)?landmarks[k]:[],stations:Object.hasOwn(stops,k)?stops[k]:{}}
}
export function referenceNames(city:string){
 const {districts,landmarks,stations}=regionInfo(city)
 if(landmarks.length)return landmarks
 // These labels are options, never a ranking of business potential.
 const named=Object.keys(stations).filter(n=>n.startsWith(cityKey(city)))
 return [...named,...districts.filter(x=>x.endsWith('区')),...districts.filter(x=>!x.endsWith('区'))].slice(0,3)
}
export function referenceSource(city:string,name:string){
 const {landmarks,districts,stations}=regionInfo(city)
 if(landmarks.includes(name))return '内置地名参考'
 if(Object.hasOwn(stations,name))return 'GeoNames 交通地标参考'
 if(districts.includes(name))return '区划地名参考（2023 年）'
 return '手动指定'
}
export const cityExpression=Array.from(new Set([...rules.cities.split('|'), ...cityList]))
  .sort((a,b)=>b.length-a.length).join('|')
