// Match the server: normalize NFKC, strip whitespace and lowercase. A comparable
// period has H:MM or HH:MM endpoints separated by - – — ~ or 至, within one day.
// Accept 24:00 only as the end. Use HH:MM-HH:MM for valid increasing intervals.
// Keep other labels in the duplicate key, but never compare them as equal hours.
import {normal} from './listingIdentity'
import type {Survey} from './project'

export function comparisonPeriod(value?:string){
 const m=normal(value??'').match(/^([0-9]{1,2}):([0-9]{2})[-–—~至]([0-9]{1,2}):([0-9]{2})$/)
 if(!m)return
 const [,h1,m1,h2,m2]=m.map(Number)
 const start=h1*60+m1,end=h2*60+m2
 if(m1>59||m2>59||end>1440||end<=start)return
 return m[1].padStart(2,'0')+':'+m[2]+'-'+m[3].padStart(2,'0')+':'+m[4]
}

type Branch=Pick<Survey,'name'|'branchId'>
export function competitorKey(row:Branch){
 const branch=normal(row.branchId??'')
 return branch?'b:'+branch:'n:'+normal(row.name)
}

export function surveyKey(row:Branch&Pick<Survey,'id'|'date'|'period'|'product'>){
 return JSON.stringify([row.id,competitorKey(row),row.date,comparisonPeriod(row.period)??normal(row.period??''),normal(row.product??'')])
}

export const mapSurveySource=(demo:boolean)=>demo?'合成地图采样 · 待核实':'高德地图采样 · 待核实'
export const isMapSurvey=(row:Pick<Survey,'source'>)=>row.source===mapSurveySource(true)||row.source===mapSurveySource(false)

// A saved map lead is not an observation and cannot supersede verified evidence.
// Several products observed at the same moment may disagree on operating status.
export function latestCompetitors(rows:Survey[],asOf:string){
 const latest=new Map<string,Survey>()
 const stamp=(r:Survey)=>r.date+' '+(comparisonPeriod(r.period)??'')
 for(const row of rows){
   if(row.date>asOf||isMapSurvey(row))continue
   const id=competitorKey(row),old=latest.get(id)
   if(!old||stamp(row)>stamp(old))latest.set(id,row)
   else if(stamp(row)===stamp(old)&&row.status!==old.status)latest.set(id,{...old,status:'待核实'})
 }
 return [...latest.values()].sort((a,b)=>stamp(b).localeCompare(stamp(a)))
}
