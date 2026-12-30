import {literalCents} from './money'
import {dateOf,quoteWarning,unavailable,type Listing} from './project'

const figure='([0-9零〇一二两三四五六七八九十百千万点.]+)'
const amount=(s:string)=>{const n=literalCents(s);return n==null?undefined:n/100}
const ambiguous=/^(?:[-–—~至到或起+]|每?(?:平|m2|天|日)|[\/／·](?:平|m2|天|日)|以上|以下|左右|万|千|%|,\d+(?=元|块))/i
const datePattern='(20\\d\\d)[./年-](\\d{1,2})[./月-](\\d{1,2})'
const date=(text:string,label:string)=>{
 const m=new RegExp('(?:'+label+')(?:日期|时间)?[:为至]*'+datePattern).exec(text)
 if(m)try{return dateOf(m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'))}catch{/* leave invalid dates blank */}
}

// Local, deterministic extraction. Never forward the full announcement or
// presume that an advertised space is still available.
export function parseNotice(text:string){
 if(!text.trim()||text.length>12000)throw Error('请粘贴一条公告，最多 12000 字')
 const clean=text.normalize('NFKC').replace(/https?:\/\/[^\s，,。;；]+/gi,' ')
   .replace(/(?:联系人|联系(?:电话|方式)|手机号?|电话|微信|邮箱)\s*[:：]?[^\n,;。]*/g,' ')
   .replace(/[\w.-]+@[\w.-]+|(?:\+?86[- ]?)?1[3-9](?:[- ]?\d){9}/g,' ')
 const s=clean.replace(/[ \t]/g,'').replace(/(?<=\d),(?=\d{3}(?!\d))/g,'')
 const fields:Partial<Listing>={availability:/已出租|已成交|已租出|已签约/.test(s)?'leased':
   /停止招租|已撤回|不再出租/.test(s)?'unavailable':/已失效|已过期/.test(s)?'expired':'unknown'}
 const notes:string[]=[]
 const read=(label:string)=>new RegExp('(?:^|[\\n,;。])(?:'+label+')[:为]([^,;。\\n]{2,100})').exec(s)?.[1].trim()
 fields.name=read('铺位名称|名称|项目名称|标题|标的名称')??s.match(/^([^。;,\n:]{2,40}(?:商铺|门面|旺铺|铺位))(?:招租|出租|转让)/)?.[1]
 fields.address=read('地址|坐落|地点|位置|标的地址|房屋坐落')
 fields.source=read('来源|发布单位|公告来源')
 fields.date=date(s,'发布|公告日期|挂牌开始|信息日期|刊登')
 fields.validUntil=date(s,'(?:报名|挂牌|公告|报价)?截止|有效期|有效至|挂牌结束')
 fields.payment=s.match(/押[零一二两三四五六七八九十\d]+付[一二两三四五六七八九十年季月\d]+/)?.[0]
 const lease=new RegExp('(?:租期|租赁期限|租赁期)[:为]*'+figure+'(年|个月|月)').exec(s)
 if(lease&&!ambiguous.test(s.slice(lease.index+lease[0].length))){
   const n=(amount(lease[1])??0)*(lease[2]==='年'?12:1)
   if(Number.isInteger(n)&&n>0&&n<=1200)fields.lease=n
 }
 const sizes=Array.from(s.matchAll(new RegExp(figure+'(?:平方米|平米|平方|m2|平(?!台))','gi')))
 if(sizes.length===1&&!/[-~—到至]/.test(s[sizes[0].index-1]??'')){
   const n=amount(sizes[0][1])
   if(n&&n<=1e6)fields.area=n
 }
 const fee=new RegExp('(?:转让费|转店费|顶手费)[:为共￥¥]*'+figure+'元?').exec(s)
 if(fee&&!ambiguous.test(s.slice(fee.index+fee[0].length)))fields.transfer=amount(fee[1])
 else if(/免转让费|无转让费|转让费[:为]?[无免]/.test(s))fields.transfer=0
 const prices:{n:number,annual:boolean}[]=[]
 const prefix=new RegExp('((?:每?[年月](?:租金?|房租))|(?:租金|房租)[:为]?每[年月])[:为共￥¥]*'+figure+'(?:元|块)?','g')
 for(const m of s.matchAll(prefix)){
   const n=amount(m[2])
   if(n!=null&&!ambiguous.test(s.slice(m.index+m[0].length)))prices.push({n,annual:m[1].includes('年')})
 }
 const suffix=new RegExp(figure+'(?:元|块)(?:/|每)(月|年)','g')
 for(const m of s.matchAll(suffix)){
   const n=amount(m[1])
   if(n!=null&&!ambiguous.test(s.slice(m.index+m[0].length))&&!/物业费|管理费|[-—至到~]/.test(s.slice(Math.max(0,m.index-5),m.index)))prices.push({n,annual:m[2]==='年'})
 }
 const amounts=new Set(prices.map(v=>v.n+'/'+v.annual))
 if(amounts.size===1&&!/(?:竞价|起拍|底价|起租价)|(?:每|\/)(?:平方|平米|m2)/i.test(s)){
   const {n,annual}=prices[0]
   fields.rent=annual?Math.round(n*100/12)/100:n
   if(annual)notes.push('年租已除以 12 换算为月租，请核对税费和递增条款。')
 }else notes.push('未确定唯一的整铺月租，请核实计价周期、面积单价或竞价条件。')
 if(!fields.date)notes.push('补充公告发布日期，不能用今天替代。')
 if(!fields.area)notes.push('面积缺失或有多个数值，请核对实租面积。')
 return {fields,notes}
}

const key=(s?:string)=>s?.normalize('NFKC').replace(/\s+/g,'').toLowerCase()
export function leadWarnings(l:Listing,all:Listing[],days=30){
 const notes:string[]=[]
 const warning=quoteWarning(l,days)
 if(warning)notes.push(warning)
 const peers=all.filter(x=>x.id!==l.id&&key(x.city.replace(/市$/,''))===key(l.city.replace(/市$/,''))&&key(x.district)===key(l.district))
 if(peers.some(x=>l.address&&key(l.address)===key(x.address)||key(x.name)===key(l.name)&&(!l.address||!x.address)))notes.push('可能是同一铺位，请核对地址和编号')
 if(l.rent===0)notes.push('报价为零，请确认是否全期免租')
 if(l.rent!=null&&l.rent>0&&l.area&&!unavailable(l)){
   const prices=peers.flatMap(x=>x.rent&&x.area&&x.availability==='available'&&!quoteWarning(x,days)?[x.rent/x.area]:[]).sort((a,b)=>a-b)
   if(prices.length>=3){
     const median=(prices[Math.floor(prices.length/2)]+prices[Math.floor((prices.length-1)/2)])/2
     const rate=l.rent/l.area
     if(rate>3*median||rate<median/3)notes.push('每平方米月租与同区有效报价中位数相差超过 3 倍，请核对单位')
   }
 }
 return notes
}
