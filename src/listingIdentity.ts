import type {Listing,Project,Shop} from './project'
import {sameCity} from './cityIdentity'

export const unavailableAt=(s:Shop,asOf:string)=>s.availability==='unavailable'||s.availability==='leased'||
  s.availability==='expired'||!!s.validUntil&&s.validUntil<asOf

export const normal=(s:string)=>s.normalize('NFKC').replace(/\s/g,'').toLowerCase()

export function physicalKey(area:string,s:Shop){
 // A numeric ID is local to one file or project. Repeated exact addresses
 // are one stop until a person supplies distinct unit numbers.
 return s.address?'a:'+normal(s.address):'n:'+normal(area).replace(/商圈$/,'')+'|'+normal(s.name)
}

export function preferredQuote(next:Shop,old:Shop,asOf:string){
 const a=next.date??'',b=old.date??''
 if(a>asOf||b>asOf)return a<=asOf&&b>asOf
 return a>b||a===b&&unavailableAt(next,asOf)&&!unavailableAt(old,asOf)
}

// A lead can signal risk before the owner explicitly adopts it. Never use
// the provider's ID alone to associate an update with a field observation.
export function pendingQuote(p:Project,s:Shop,asOf:string){
 if(!p.listings?.length||unavailableAt(s,asOf))return
 const area=normal(p.area).replace(/商圈$/,'')
 const name=normal(s.name),address=s.address&&normal(s.address)
 let latest:Listing|undefined
 for(const row of p.listings){
   if(row.date>asOf||s.date&&s.date<=asOf&&row.date<s.date||!sameCity(row.city,p.city))continue
   if(address&&row.address){
     if(normal(row.address)!==address)continue
   }else if(normal(row.name)!==name||row.id!==s.id&&normal(row.district).replace(/商圈$/,'')!==area)continue
   if(!latest||preferredQuote(row,latest,asOf))latest=row
 }
 if(!latest)return
 if(unavailableAt(latest,asOf))return latest
 if(latest.date!==s.date&&(latest.rent!==s.rent||latest.availability!==s.availability))return latest
}
