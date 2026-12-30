// Keep the grammar and cent precision aligned with server/money.py. Runs
// before general Chinese numeral replacement so a compound price is atomic.
export const adjustment='提高|增加|上涨|上调|调高|加|涨|提升|降低|减少|下降|下调|调低|缩减|削减|下浮|降|减|少|压缩|砍掉|收紧|缩短|放宽|延长'
export const moneyKeys='月租总预算|租金预算|总预算|预算|总月租|月租总额|总租金|月租金?|租金?|'+
  '客单价?|每单成本|单均变动成本|变动成本|固定成本|固定支出|日均订单|日订单'
export const modifiers='(?:上限|最高|只剩|剩下|只有|仅有|再|为|是|按|改成|调整|改|设|打|调)*'
export const priceHint='请填写完整的非负金额，例如 22,999.99 元或 2.299999 万元。金额精确到分，本次未改变任何条件。'
const digits='零〇一二两三四五六七八九点'
const num='0-9'+digits+'十百千万亿.'
const hasPrice=new RegExp(moneyKeys+'|报价|房租|谈到|降|减|涨|加|便宜|让')
const pricePattern=new RegExp(
  '((?:'+moneyKeys+'|报价|房租|谈到)'+modifiers+'(?:'+adjustment+')?(?:到|至|为|成)?|'+
  '(?:降|减|涨|加|便宜|让)(?:到|至)?(?=(?:百分之|[-−负+¥]?['+num+']+(?:元|万|千|成|%|折))))'+
  '(百分之)?¥?([-−负+]?['+num+']+)(元|%|折|成)?','g')
const unfinished=new RegExp('(?:'+moneyKeys+'|报价|房租|谈到)'+modifiers+'(?:'+adjustment+')?'+
  '(?:到|至|为|成|改为|设为|调整为|谈到)(?:[-−负+¥])?(?=$|[,;。!、])')
const invalidTail=new RegExp('^(?:(?:到|至|或|或者|[-−~+]|E[+-]?)['+num+']|[KW角分几]|多元|左右|上下|['+num+'])')

function section(token:string,minor=false){
  if(/^\d+$/.test(token)){
    if(minor&&token.length===1)return Number(token)*1000 // 两万三
    if(minor&&(token.length>4||(token.length<4&&!token.startsWith('0'))))return null
    return Number(token)
  }
  if(token.startsWith('十'))token='1'+token
  const m=token.match(/^(?:([1-9])千)?(?:0?([1-9])百)?(?:0?([1-9])十)?(0?[1-9])?$/)
  if(!token||!m||(m[4]&&!m[3]&&!m[4].startsWith('0')))return null
  return +(m[1]||0)*1000+ +(m[2]||0)*100+ +(m[3]||0)*10+ +(m[4]||0)
}

export function literalCents(token:string){
  if(token.length>40)return null
  token=token.replace(/[零〇一二两三四五六七八九点]/g,ch=>'001223456789.'[digits.indexOf(ch)])
  const m=token.match(/^(\d+)(?:\.(\d+))?([十百千万]?)$/)
  if(m){
    const precision=2+(m[3]?'十百千万'.indexOf(m[3])+1:0)
    const fraction=m[2]||''
    if(fraction.length>precision)return null
    return Number(m[1]+fraction.padEnd(precision,'0'))
  }
  const parts=token.split('.')
  if(parts.length>2||parts.length===2&&(!/\d$/.test(parts[0])||!/^\d{1,2}$/.test(parts[1])))return null
  const units=parts[0].split('万')
  if(units.length>2)return null
  const high=section(units[0]),low=units[1]?section(units[1],true):0
  if(high===null||low===null)return null
  return (high*(units.length===2?10000:1)+low)*100+Number((parts[1]||'').padEnd(2,'0'))
}

export function moneyText(text:string):string|null{
  text=text.normalize('NFKC').toUpperCase().replace(/\s+/g,'')
  if(!hasPrice.test(text))return text
  if(unfinished.test(text)||/\d,{2,}\d/.test(text))return null
  for(const group of text.match(/\d+(?:,\d+)+/g)??[]){
    if(!/^\d{1,3}(?:,\d{3})+$/.test(group))return null
  }
  text=text.replace(/(?<=\d),(?=\d)/g,'')
  let out='',start=0
  for(const m of text.matchAll(pricePattern)){
    const cents=literalCents(m[3])
    if(cents===null||cents>100_000_000_000||invalidTail.test(text.slice(m.index+m[0].length))||m[2]&&m[4])
      return null
    const unit=m[2]?'%':m[4]||(/[千万]/.test(m[3])?'元':'')
    const number=String(Math.floor(cents/100))+(cents%100?'.'+String(cents%100).padStart(2,'0'):'')
    out+=text.slice(start,m.index)+m[1]+number+unit
    start=m.index+m[0].length
  }
  return out+text.slice(start)
}
