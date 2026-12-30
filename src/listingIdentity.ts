import {unavailable,type Shop} from './project'

export const normal=(s:string)=>s.normalize('NFKC').replace(/\s/g,'').toLowerCase()

export function physicalKey(area:string,s:Shop){
 // A numeric ID is local to one file or project. Repeated exact addresses
 // are one stop until a person supplies distinct unit numbers.
 return s.address?'a:'+normal(s.address):'n:'+normal(area).replace(/商圈$/,'')+'|'+normal(s.name)
}

export function preferredQuote(next:Shop,old:Shop,asOf:string){
 const a=next.date??'',b=old.date??''
 if(a>asOf||b>asOf)return a<=asOf&&b>asOf
 return a>b||a===b&&unavailable(next,asOf)&&!unavailable(old,asOf)
}
