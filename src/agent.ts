import {currentPlan,label} from './types'
import type {Data,Inspection,Settings,Network} from './types'
import {scenarioSummary,yuan} from './scenarios'

const digits:Record<string,number>={'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'〇':0,'零':0}
const scale:Record<string,number>={'千':1000,'百':100,'十':10}
export function normalize(text:string){
  return text.normalize('NFKC').toUpperCase().replace(/\s+/g,'').replace(/(?<=\d),(?=\d{3}(?!\d))/g,'')
    .replace(/半分钟/g,'30秒').replace(/[零〇一二两三四五六七八九十百千]+(?=万元?|[家单分秒元天]|$)/g,token=>{
      let v=0,num=0
      for(const ch of token){
        if(ch in digits)num=num*10+digits[ch]
        else{v+=(num||1)*scale[ch];num=0}
      }
      return String(v+num)
    })
}

type Parse=(text:string,settings:Settings,network:Network)=>Settings
const waitPattern=/(多|少)?(?:排队(?:等候|等待|时间|时长)?|等候|等待|等|取餐耗时|结账耗时)(?:要|了|需要|为|是|调整为|调整到|改到|改成|改为|设为|到|用时|再)*(增加|减少|多|少)?(\d+(?:\.\d+)?)(秒钟?|分钟|分半)(?:(\d+)秒)?/
export function localRequest(text:string,settings:Settings,n:Network,parse:Parse,focus?:string){
  const q=normalize(text)
  if(/重置|恢复默认/.test(q))return {settings:parse(q,settings,n),focusSite:undefined}
  const candidates=[...n.candidates,...n.stores]
  let site=candidates.find(p=>p.id===focus)
  const waits={...settings.waitSeconds}
  let edited=false
  const parts:string[]=[]
  const clarify=(message:string)=>({settings,message,focusSite:undefined})
  for(let part of q.split(/[,;。!?，]|然后|同时|并且/)){
    const found=part.match(/(?<![A-Z0-9])([A-Z]|S\d+)(?![A-Z0-9]|号?口|出入口|出口)/)
    const named=candidates.find(p=>p.name.length>1&&part.includes(p.name.replace(/\s+/g,'')))
    if(found||named)site=named??candidates.find(p=>p.id===found?.[1])
    if(found&&!site&&/租金|报价|谈到|月租/.test(part))return clarify('请先指定本轮候选店，未能识别这个点位。')
    const m=part.match(waitPattern)
    if(m){
      if(!site)return clarify('请说明在哪家店排队，例如“C 店排队 15 秒”。本次未改变任何条件。')
      const adjustment=m[2]||m[1]
      let seconds=m[4].startsWith('分')?+m[3]*60+(m[4]==='分半'?30:Number(m[5]??0)):+m[3]
      if(adjustment)seconds=(waits[site.id]??0)+seconds*(/减少|少/.test(adjustment)?-1:1)
      if(seconds<0||seconds>3600||!Number.isInteger(seconds))return clarify('等待时间需为 0 至 3600 整秒，本次未改变任何条件。')
      waits[site.id]=seconds
      edited=true
      part=part.replace(m[0],'')
    }
    const quote=/(?:月租|租金|报价|房租)?(?:再)?谈到|报价(?:改为|为|到)?(?=\d)/
    if(quote.test(part)){
      if(!site||!n.candidates.includes(site))return clarify('请指定谈租的候选店，例如“C 店租金谈到 23000 元”。')
      part=part.replace(quote,site.id+'店租金改为')
    }
    if(named&&n.candidates.includes(named))part=part.replace(named.name.replace(/\s+/g,''),named.id)
    parts.push(part)
  }
  const next=parse(parts.join(','),settings,n)
  if(edited)next.waitSeconds=waits
  const change=(id:string)=>settings.waitSeconds?.[id]!==next.waitSeconds?.[id]||settings.rents[id]!==next.rents[id]
  if(next.observedSites?.some(change))next.observedSites=next.observedSites.filter(id=>!change(id))
  return {settings:next,focusSite:site?.id,changed:site&&change(site.id)}
}

export function inspectionText(d:Data,item:Inspection){
  const n=d.network
  const from=n.exits.find(p=>p.id===item.exit)?.name,to=n.offices.find(p=>p.id===item.office)?.name
  const leg='从'+from+'经 '+item.site+' 店到'+to
  if(item.walk===null)return leg+'的步行时间有待复核，请核准入口后再比较直达和经店用时。'
  let text='优先核查'+leg+'。步行绕行 '+item.walk+' 秒，等待 '+item.wait+' 秒，上限 '+d.settings.limit+' 秒。'
  if(item.after&&item.testWait!=null)text+='如果该店等待 '+item.testWait+' 秒，重新比较后选 '+label(item.after)+'，新增 '+item.after.gain+' 条，月租 '+yuan(item.after.rent)+' 元。'
  return text
}

export function explainEdit(d:Data,prior:Data,id:string){
  const current=currentPlan(d),old=currentPlan(prior)
  const delta=scenarioSummary(old,current)
  const f=d.result.finance.find(v=>v.id===id)
  let text=id+' 店等待 '+(d.settings.waitSeconds?.[id]??0)+' 秒'+(f?'，月租 '+yuan(f.rent)+' 元。':'。')
  text+=(delta.changed?'由 '+label(old)+' 改选 ':'仍选 ')+label(current)+'，新增 '+current.gain+' 条，'+delta.rent+'。'
  const cross=[...prior.result.routes].sort((a,b)=>Number(delta.lost.includes(b.id))-Number(delta.lost.includes(a.id))).find(oldRow=>{
    const now=d.result.routes.find(r=>r.id===oldRow.id)?.via[id]
    return old.covered.includes(oldRow.id)&&oldRow.via[id]!=null&&oldRow.via[id]!<=d.settings.limit&&now!=null&&now>d.settings.limit
  })
  if(cross){
    const total=d.result.routes.find(row=>row.id===cross.id)?.via[id]
    text+='从'+d.network.exits.find(p=>p.id===cross.exit)?.name+'到'+d.network.offices.find(p=>p.id===cross.office)?.name+'，经 '+id+' 店共多用 '+total+' 秒，超过 '+d.settings.limit+' 秒上限。'
  }
  return text+(f?.threshold!=null?'按覆盖优先，'+id+' 店能入选的整元月租上限为 '+yuan(f.threshold)+' 元。':'')
}

export function fieldReport({network:n,settings:s,result:r}:Data){
  const rows=['## 实勘记录与谈租条件','额外耗时包含步行绕行与门店等待。']
  for(const p of [...n.candidates,...n.stores]){
    const id=p.id,field=s.observedSites?.includes(id)
    if(!field&&s.waitSeconds?.[id]==null&&s.rents[id]==null&&!s.fieldNotes?.[id])continue
    const f=r.finance.find(v=>v.id===id)
    const number=f?.rent??s.rents[id]??p.rent
    const note=(s.fieldNotes?.[id]??'').replace(/[\x00-\x1f\x60<>\\*_\[\]|#]/g,' ').trim()
    rows.push('- '+id+' 店（'+(field?'实勘演练':'试算')+'）等待 '+(s.waitSeconds?.[id]??0)+' 秒'+
      (n.candidates.includes(p)?'，月租 '+yuan(number)+' 元':'')+(f?.threshold!=null?'，覆盖优先整元月租上限 '+yuan(f.threshold)+' 元':'')+
      (s.exclude.includes(id)?'，已排除出本轮选址':'')+(note?'。备注　'+note:'')+'。')
  }
  if(r.inspections[0])rows.push('## 优先核查的路线',inspectionText({network:n,settings:s,result:r},r.inspections[0]))
  return rows
}
