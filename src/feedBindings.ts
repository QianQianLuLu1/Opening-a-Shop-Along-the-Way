import {today} from './project'
import {profileCopy,type SourceProfile} from './sourceData'

export const feedKinds=['listings','flow','audience'] as const
export type FeedKind=typeof feedKinds[number]
export function isFeedKind(kind:string):kind is FeedKind{
 return feedKinds.some(k=>k===kind)
}
// Kept only in this browser's metadata. The saved profile is a comparison
// snapshot, never a fallback endpoint when a template changes or disappears.
export type FeedBinding={profile:SourceProfile,days:number,queriedAt?:number,confirmedAt?:number}
export type FeedMap=Partial<Record<FeedKind,FeedBinding>>

function snapshot(profile:SourceProfile){
 const copy=profileCopy(profile)
 if(!isFeedKind(copy.kind)||!copy.url)throw Error('请先选择已保存的 HTTPS 招租、客流或客群模板')
 copy.mapping=Object.fromEntries(Object.keys(copy.mapping).sort().map(key=>[key,copy.mapping[key]]))
 return copy
}
export function sameTemplate(a:SourceProfile,b:SourceProfile){
 try{return JSON.stringify(snapshot(a))===JSON.stringify(snapshot(b))}catch{return false}
}
export function bindFeed(profile:SourceProfile,days=30,prior?:FeedBinding):FeedBinding{
 if(!Number.isInteger(days)||days<1||days>365)throw Error('提醒周期请填写 1 至 365 的整数')
 const next:FeedBinding={profile:snapshot(profile),days}
 if(prior&&sameTemplate(next.profile,prior.profile)){
   if(prior.queriedAt!==undefined)next.queriedAt=prior.queriedAt
   if(prior.confirmedAt!==undefined)next.confirmedAt=prior.confirmedAt
 }
 return next
}
function timestamp(n:unknown){
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<=0||n>=Date.UTC(9999,0,1))throw Error('本机更新记录的时间异常')
 return n
}
export function readFeedBindings(raw:unknown):FeedMap{
 if(raw===undefined)return {}
 const invalid=()=>Error('本机绑定记录格式异常，已保留原记录')
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!isFeedKind(k)))throw invalid()
 const result:FeedMap={}
 for(const kind of feedKinds){
   if(!Object.hasOwn(raw,kind))continue
   const value=(raw as FeedMap)[kind]
   if(!value||value.profile?.kind!==kind||typeof value.days!=='number')throw invalid()
   const binding=bindFeed(value.profile,value.days)
   if(value.queriedAt!==undefined)binding.queriedAt=timestamp(value.queriedAt)
   if(value.confirmedAt!==undefined){
     if(!binding.queriedAt)throw invalid()
     binding.confirmedAt=timestamp(value.confirmedAt)
   }
   result[kind]=binding
 }
 return result
}
export function assertFeed(current:FeedBinding|undefined,expected:FeedBinding|undefined){
 if(JSON.stringify(current)!==JSON.stringify(expected))throw Error('本机绑定或更新记录已变化，请重新打开并核对')
}
export function feedTime(at:number){
 const date=new Date(at)
 return new Date(at-date.getTimezoneOffset()*60000).toISOString().slice(0,16).replace('T',' ')
}
export function feedStatus(b:FeedBinding,profiles:SourceProfile[],asOf=today()){
 const matches=profiles.filter(x=>x.title===b.profile.title)
 const profile=matches.length===1&&sameTemplate(matches[0],b.profile)?matches[0]:undefined
 const last=b.queriedAt&&feedTime(b.queriedAt).slice(0,10)
 const nextDate=last?new Date(Date.parse(last)+b.days*86400000).toISOString().slice(0,10):undefined
 const future=[b.queriedAt,b.confirmedAt].some(at=>at&&feedTime(at).slice(0,10)>asOf)
 const due=!nextDate||nextDate<=asOf
 const label=!matches.length?'模板已移除，请重新绑定':!profile?'模板已变化，请重新绑定':
   future?'请核对本机日期':!nextDate?'待首次查询':due?'已到更新日 '+nextDate:'下次提醒 '+nextDate
 return {profile,due:due||!profile||future,nextDate,label}
}
export function queriedFeed(binding:FeedBinding,at=Date.now()):FeedBinding{
 if(timestamp(at)<Math.max(binding.queriedAt??0,binding.confirmedAt??0))throw Error('本机时间早于上次更新，请先核对时间')
 return {...binding,queriedAt:at}
}
export function confirmedFeed(binding:FeedBinding,queryAt:number,at=Date.now()):FeedBinding{
 if(!binding.queriedAt||binding.queriedAt!==queryAt)throw Error('已重新查询，请核对最新预览')
 if(timestamp(at)<Math.max(queryAt,binding.confirmedAt??0))throw Error('本机时间早于上次更新，请先核对时间')
 return {...binding,confirmedAt:at}
}
