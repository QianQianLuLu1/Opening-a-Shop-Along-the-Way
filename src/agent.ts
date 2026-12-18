import {currentPlan,existingSummary,label,storeCoverageChange} from './types'
import type {Data,Inspection,Settings,Network} from './types'
import {decisionReason,scenarioSummary,yuan} from './scenarios'
import {adjustment,modifiers,moneyText,priceHint} from './money'

const digits:Record<string,number>={'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'〇':0,'零':0}
const scale:Record<string,number>={'千':1000,'百':100,'十':10}
function numeral(token:string){
  const [whole,fraction]=token.split('点')
  let v=0,num=0
  for(const ch of whole){
    if(ch in scale){v+=(num||1)*scale[ch];num=0}
    else num=num*10+(digits[ch]??Number(ch))
  }
  return v+num+(fraction?Number('0.'+[...fraction].map(ch=>digits[ch]).join('')):0)
}
export function normalize(text:string){
  return text.normalize('NFKC').toUpperCase().replace(/\s+/g,'').replace(/(?<=\d),(?=\d{3}(?!\d))/g,'')
    .replace(/半分钟/g,'30秒')
    .replace(/百分之(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千]+)/g,'$1%')
    .replace(/(?<=[\d一二两三四五六七八九]万)([1-9一二两三四五六七八九])(?=元|[,;。!?、]|$)/g,'$1千')
    .replace(/([\d零〇一二两三四五六七八九十百千]+)万([\d一二两三四五六七八九]千)/g,
      (_,major,minor)=>String(numeral(major)*10000+numeral(minor)))
    .replace(/[零〇一二两三四五六七八九十百千]+(?:点[零〇一二两三四五六七八九]+)?(?=[万家单分秒元天成折%,;。!?]|$)/g,
      token=>String(numeral(token)))
}

type Parse=(text:string,settings:Settings,network:Network)=>Settings
const waitPattern=/(多|少)?(?:排队(?:等候|等待|时间|时长)?|等候|等待|等|取餐耗时|结账耗时)(?:要|了|需要|为|是|调整为|调整到|改到|改成|改为|设为|到|用时|再)*(增加|减少|多|少)?(\d+(?:\.\d+)?)(秒钟?|分钟|分半|分(?!之))(?:(\d+)秒)?/
const prefixOp=new RegExp('('+adjustment+')$')
const amountPattern=new RegExp('(月租总预算|租金预算|总预算|预算|总月租|月租总额|总租金|月租金?|租金?)'+
  modifiers+
  '('+adjustment+')?(到|至|为|成)?(\\d{1,10}(?:\\.\\d{1,2})?)(?![\\d.万千])(%|成|折)?','g')
const shopRent=(key:string)=>/^(月租金?|租金?)$/.test(key)
const shopPattern=/(?<![A-Z0-9])([A-Z]|S\d+)(?![A-Z0-9]|号?口|出入口|出口)/g
const nextShop=/(?<=[秒分元半万千%折成])(?:和|且|并|还有)?(?=(?:[A-Z]|S\d+)(?:店|号店|点位|点|号)?(?:再|的|排队|等|取餐耗时|结账耗时|报价|租金|房租|月租|涨租|降租|谈到))/g
const negative=/(?:等|等待|等候|取餐耗时|结账耗时|排队|报价|租金|房租|月租|预算)(?:要|了|需要|为|是|调整为|调整到|改到|改成|改为|设为|到|谈到|时间)*[-−]\d/
const timePattern=new RegExp('('+adjustment+')?(\\d+(?:\\.\\d+)?)(分钟|分半|分(?!之)|秒)(?:(\\d+)秒)?')
class InvalidPrice extends Error {}
export function applyLimit(part:string,s:Settings){
  const m=part.match(timePattern)
  if(!m||(!/绕行|绕路|多走|多花|上限|限制|延长|缩短|放宽|改到|改为|调为/.test(part)&&m[0]!==part))return
  let seconds=m[3]==='秒'?+m[2]:+m[2]*60+(m[3]==='分半'?30:Number(m[4]??0))
  if(m[1])seconds=s.limit+seconds*(/降|减|少|下|低|缩|收紧/.test(m[1])?-1:1)
  s.limit=Math.round(seconds)
}
export function applyOffers(part:string,s:Settings,n:Network){
  let start=0
  const bound=part.match(/(?<![A-Z0-9])([A-T])(?![A-Z0-9]|号?口|出入口|出口)/)?.[1]
  for(const m of part.matchAll(amountPattern)){
    const prefix=part.slice(start,m.index)
    start=m.index+m[0].length
    const id=shopRent(m[1])?bound:undefined
    const point=n.candidates.find(p=>p.id===id)
    if(shopRent(m[1])&&!point)continue
    const old=point?s.rents[point.id]??point.rent:s.budget
    const op=m[2]||prefix.match(prefixOp)?.[1]||''
    const relative=op&&!m[3]
    const sign=/降|减|少|下|低|缩|砍|收紧/.test(op)?-1:1
    const unit=m[5]
    let value=Number(m[4])
    if(['%','成','折'].includes(unit)){
      const ratio=value/(unit==='%'?100:10)
      value=old*(relative?1+sign*ratio:ratio)
    }else if(relative)value=old+sign*value
    value=Math.round((value+Number.EPSILON*Math.abs(value))*100)/100
    if(value<0||value>1e9)throw new InvalidPrice()
    if(point)s.rents[point.id]=value
    else s.budget=value
  }
}
export function localRequest(text:string,settings:Settings,n:Network,parse:Parse,focus?:string){
  const canonical=moneyText(text)
  if(canonical===null)return {settings,message:priceHint,focusSite:undefined}
  const q=normalize(canonical)
  if(/重置|恢复默认/.test(q))return {settings:parse(q,settings,n),focusSite:undefined}
  const candidates=[...n.candidates,...n.stores]
  let site=candidates.find(p=>p.id===focus)
  const waits={...settings.waitSeconds}
  let edited=false
  const parts:string[]=[]
  const clarify=(message:string)=>({settings,message,focusSite:undefined})
  if(negative.test(q))return clarify('请填写非负的等待时间、月租或预算。本次未改变任何条件。')
  for(let part of q.replace(nextShop,',').split(/[,;。!?，、]|然后|同时|并且/)){
    const shops=[...part.matchAll(shopPattern)]
    const found=shops[0]
    if(new Set(shops.map(m=>m[1])).size>1&&/排队|等|耗时|租金|月租|报价|房租|谈到/.test(part))
      return clarify('请分别说明每家店的等待时间或月租报价。本次未改变任何条件。')
    const named=candidates.find(p=>p.name.length>1&&part.includes(normalize(p.name)))
    if(found||named)site=named??candidates.find(p=>p.id===found?.[1])
    else if(/(?<![A-Z0-9])(?:M\d+(?![A-Z0-9])|[A-Z](?:号?口|出入口|出口))/.test(part)||
        n.exits.some(p=>part.includes(normalize(p.name))))site=undefined
    if(found&&!site&&/租金|房租|报价|谈到|月租/.test(part))return clarify('请先指定本轮候选店，未能识别这个点位。')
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
    part=part.replace(/(?:月租|租金|报价|房租)?(?:再)?谈到/g,'租金改为').replace(/报价|房租/g,'租金')
      .replace(/^((?:[A-Z]|S\d+)(?:店|号店|点位|点|号)?)?(?:那|再|还能|能否|能不能)*(降|减|涨|加|便宜|让)(到|至)?(?=\d+(?:\.\d+)?[万千成%元])/,
        (_,target,op,to)=>(target||'')+'租金'+(/便宜|让/.test(op)?'降':op)+(to||''))
    if([...part.matchAll(amountPattern)].some(m=>shopRent(m[1]))){
      if(!site||!n.candidates.includes(site))return clarify('请指定谈租的候选店，例如“C 店租金谈到 23000 元”。调整总额请说“总预算”。')
      if(!named&&!found)part=site.id+'店'+part
      part=part.replace(/(?<=元)再(?=降|减|涨|加)/g,'租金再')
    }
    if(named&&n.candidates.includes(named))part=part.replace(normalize(named.name),named.id)
    parts.push(part)
  }
  let next:Settings
  try{next=parse(parts.join(','),settings,n)}
  catch(error){
    if(error instanceof InvalidPrice)return clarify(priceHint)
    throw error
  }
  if(edited)next.waitSeconds=waits
  const change=(id:string)=>settings.waitSeconds?.[id]!==next.waitSeconds?.[id]||settings.rents[id]!==next.rents[id]
  if(next.observedSites?.some(change))next.observedSites=next.observedSites.filter(id=>!change(id))
  return {settings:next,focusSite:site?.id,changed:candidates.some(p=>change(p.id))}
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

export function explainEdit(d:Data,prior:Data,focus?:string){
  const current=currentPlan(d),old=currentPlan(prior)
  const delta=scenarioSummary(old,current)
  const sites=[...d.network.candidates,...d.network.stores]
  const edits=sites.filter(p=>d.settings.waitSeconds?.[p.id]!==prior.settings.waitSeconds?.[p.id]||
    d.settings.rents[p.id]!==prior.settings.rents[p.id])
  const id=edits.find(p=>p.id===focus)?.id??edits[0]?.id??focus
  if(!id)return decisionReason(prior,d,focus)
  const f=d.result.finance.find(v=>v.id===id)
  let text=(edits.length?edits:sites.filter(p=>p.id===id)).map(p=>
    p.id+' 店等待 '+(d.settings.waitSeconds?.[p.id]??0)+' 秒'+
    (d.network.candidates.includes(p)?'，月租 '+yuan(d.settings.rents[p.id]??p.rent)+' 元。':'。')).join('')
  if(d.settings.budget!==prior.settings.budget)text+='总预算 '+yuan(d.settings.budget)+' 元。'
  if(d.settings.limit!==prior.settings.limit)text+='额外耗时上限 '+d.settings.limit+' 秒。'
  for(const p of d.network.exits){
    if((d.settings.weights[p.id]??1)!==(prior.settings.weights[p.id]??1))
      text+=p.id+' 权重 '+(d.settings.weights[p.id]??1)+'。'
  }
  if(!d.settings.count)return text+decisionReason(prior,d,id)+existingSummary(d.result)
  text+=storeCoverageChange(prior,d)
  text+=current.ids.length?(delta.changed?'由 '+label(old)+' 改选 ':'仍选 ')+label(current)+'。':'建议暂缓开店。'
  const cross=old.ids.includes(id)&&prior.result.routes.find(oldRow=>{
    if(!delta.lost.includes(oldRow.id))return false
    const now=d.result.routes.find(r=>r.id===oldRow.id)?.via[id]
    return oldRow.via[id]!=null&&oldRow.via[id]!<=prior.settings.limit&&now!=null&&now>d.settings.limit
  })
  if(cross){
    const total=d.result.routes.find(row=>row.id===cross.id)?.via[id]
    text+='从'+d.network.exits.find(p=>p.id===cross.exit)?.name+'到'+d.network.offices.find(p=>p.id===cross.office)?.name+'，经 '+id+' 店共多用 '+total+' 秒，超过 '+d.settings.limit+' 秒上限。'
  }
  text+=decisionReason(prior,d,id)
  return text+(d.settings.strategy==='coverage'&&f?.threshold!=null?'按覆盖优先，'+id+' 店能入选的整元月租上限为 '+yuan(f.threshold)+' 元。':'')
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
