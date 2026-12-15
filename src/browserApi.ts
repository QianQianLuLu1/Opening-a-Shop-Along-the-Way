import {solve,refreshDemo} from './browserEngine'
import {localRequest,inspectionText,explainEdit,fieldReport} from './agent'
import {Data,Settings,Network,label,Industry,currentPlan,profiles,gapSummary} from './types'

const seed=(industry:Industry='coffee')=>(window as unknown as {__SHUNLU_CASE__:Record<Industry,{network:Network,settings:Settings}>}).__SHUNLU_CASE__[industry]
function parse(text:string, settings:Settings, n:Network){
 const s=structuredClone(settings)
 const q=text.replace(/\s+/g,'').replace(/[零一二两三四五六七八九]/g,k=>String('零一二三四五六七八九'.indexOf(k==='两'?'二':k)))
 if(/重置|恢复默认/.test(q))return structuredClone(seed(n.industry).settings)
 if(/切换|改用|采用|查看|使用|选择/.test(q)){
   if(/综合/.test(q))s.strategy='balanced'
   else if(/覆盖优先/.test(q))s.strategy='coverage'
 }
 const count=q.match(/(?:开|选|留|最多|只要|只做|不超过|调回|改为|改成|^)(?:至多|最多)?(\d+)家/)
 const limit=q.match(/(?:绕行|绕路|多走|多花|上限|限制|改到|改为|调为|^)[时长间上限调整到为是改成]*(\d+\.?\d*)(分钟|秒)/)
 const price=q.match(/客单价[为到是改成]*(\d+\.?\d*)/),orders=q.match(/(\d+)单/)
 if(count)s.count=+count[1]
 if(limit&&(limit[0]===q||!/^(\d+\.?\d*)(分钟|秒)$/.test(limit[0])))s.limit=Math.round(+limit[1]*(limit[2]==='分钟'?60:1))
 if(price)s.price=+price[1]
 if(orders)s.orders=+orders[1]
 for(const offer of q.matchAll(/(?:([A-T])(?:点位|点|店|号)?的?)?(?:月租金?|租金|预算)(?:总预算)?(上调|下调|提高|减少|上涨|降低|增加|下降|降|涨|调高|调低|上限|只剩)?[为改到成是至]*(\d+\.?\d*)(万|%|％|成)?/gi)){
  const id=offer[1]?.toUpperCase(),adjust=offer[2]||'',num=+offer[3],unit=offer[4]
  const before=id?s.rents[id]??n.candidates.find(p=>p.id===id)?.rent??0:s.budget
  const sign=/减|降|低|下/.test(adjust)?-1:1
  const v=['%','％','成'].includes(unit)?Math.round(before*(1+sign*num/(unit==='成'?10:100))):num*(unit==='万'?10000:1)
  if(id)s.rents[id]=v;else s.budget=v
 }
 const close=/关闭|关掉|停用|封闭/.test(q),open=/恢复|打开|开放|启用/.test(q)
 for(const p of n.exits){
  if(!q.includes(p.id)&&!q.includes(p.name.replaceAll(' ','')))continue
  if(close&&!s.closed.includes(p.id))s.closed.push(p.id)
  if(open)s.closed=s.closed.filter(x=>x!==p.id)
 }
 const exclude=q.match(/(排除|移除|不考虑|去掉|恢复)([A-T])(?!\d)/i)
 if(exclude){
   const id=exclude[2].toUpperCase()
   s.exclude=s.exclude.filter(x=>x!==id)
   if(exclude[1]!=='恢复')s.exclude.push(id)
 }
 if(s.count>4||s.limit>3600||s.budget<0||s.budget>1e9||s.orders>1e6||s.price>1e6||Object.values(s.rents).some(v=>v<0||v>1e9))throw Error('请检查参数。最多 4 家，绕行最多 60 分钟，预算与租金不得为负。')
 return s
}

function explanation(q:string,{settings:s,result:r,network:n}:Data){
 const b=currentPlan({settings:s,result:r,network:n}),alt=label(b)===label(r.best)?r.second:r.best
 if(/复核|先查|实勘|现场|风险|临界|核查|推翻|为什么选|排队/.test(q)){
    const target=q.toUpperCase().match(/(?<![A-Z0-9])[A-T](?![A-Z0-9]|口)/)?.[0]
    const check=r.inspections.find(x=>!target||x.site===target)
    if(check)return inspectionText({settings:s,result:r,network:n},check)
 }
 if(/缺口|未覆盖|盲区|补点/.test(q))return gapSummary({network:n,result:r,settings:s})
 if(/双方案|综合|覆盖优先|两套方案/.test(q)){
   const a=r.best,c=r.balanced
   return label(a)===label(c)?'两种策略都建议'+label(a)+'。调整预算或配套及竞争权重可检查结论是否稳定。':
     '覆盖优先选 '+label(a)+'，新增 '+a.gain+' 条。综合权衡选 '+label(c)+'，新增 '+c.gain+' 条。后者月租变化 '+(c.rent-a.rent)+' 元，平均绕行变化 '+(c.detour-a.detour).toFixed(1)+' 秒。'
 }
 if(/周边|配套|区位|竞品|竞争|同行/.test(q)){
   const ids=[...new Set(q.toUpperCase().match(/(?<![A-Z0-9])[A-T](?![A-Z0-9]|口)/g)??[])]
   const keys=ids.length?ids:b.ids
   return '合成案例共 '+n.competitors.filter(p=>!p.observed).length+' 个同业样本。'+keys.map(id=>{
      const v=r.context.sites[id]
      return v?id+' 点 500 米内'+Object.entries(v.counts).map(([k,v])=>k+' '+v).join('、')+'，同业 '+v.rivals+(v.nearest!=null?'，最近约 '+v.nearest+' 米':'')+'。':''
   }).join('')
 }
 if(!b.ids.length)return '当前约束下没有可确认新增覆盖的组合，建议暂缓开店。'
 if(/客流|人流|热力|人数|销量|营收/.test(q))return '热力按每条路线的起终点各计一半权重。路线样本仅说明顺路程度。请先实测目标客群人数、进店率、订单量，才能检验营收假设。'
 if(/实勘|考察|风险|现场/.test(q))return '先走访 '+label(b)+'。在目标营业时段对比直达和经店路线，核实门禁、过街等待，检查租约与物业费。'
 const name=q.match(/([A-T])(?:点|的?月租|店)/i)?.[1]?.toUpperCase()
 const f=r.finance.find(t=>t.id===name)
 const first='首选 '+label(b)+'，月租合计 '+b.rent.toLocaleString()+' 元，新增覆盖 '+b.gain+' 条。'
 if(f)return first+f.id+' 点'+(f.threshold==null?'仅靠降租无法入选。':'进入覆盖优先方案的月租上限是 '+f.threshold.toLocaleString()+' 元。')
 if(/保本|经营|利润/.test(q))return first+r.finance.filter(v=>b.ids.includes(v.id)).map(v=>v.id+' 点'+(v.breakEven==null?'无法保本':'每日保本 '+v.breakEven+' 单')).join('，')+'。'
 if(alt&&/值得|备选|次选|次优/.test(q)){
  const premium=b.rent-alt.rent+(b.ids.length-alt.ids.length)*s.fixed
  return first+'备选 '+label(alt)+' 月租 '+alt.rent.toLocaleString()+' 元，新增 '+alt.gain+' 条。'+(premium>0&&s.price>s.variable?'首选日均合计至少多卖 '+Math.ceil(premium/((s.price-s.variable)*s.days))+' 单才能补齐成本差额。':'请结合实勘复核位置条件。')
 }
 return first+'同一顺路样本只计一次。按单店顺选 '+label(r.baseline)+'，新增 '+r.baseline.gain+' 条。'
}
function printout(data:Data){
 const {result:r,settings:s}=data
 return ['# 顺路开店 · 扩店决策书','杭州钱江新城 · 浏览器合成案例，不能用于签约。','业态为'+profiles[data.network.industry].name+'，当前采用'+(s.strategy==='balanced'?'综合权衡':'覆盖优先')+'。','## 双方案对照',explanation('双方案',data),explanation('配套',data),'## 比选结果',
 '预算 '+s.budget+' 元，最多开 '+s.count+' 家，允许额外绕行 '+s.limit+' 秒。已有门店覆盖 '+r.existing+'/'+r.total+' 条。',explanation('次选',data),
 '## 未覆盖路线与扩店假设',gapSummary(data),
 '## 比选方法', ...r.methods.map(m=>'- '+m.label+'，'+(m.ids.join(' + ')||'暂缓开店')+'，新增 '+m.gain+' 条。'),
 '- 综合权衡，'+label(r.balanced)+'，新增 '+r.balanced.gain+' 条。','覆盖、配套和竞争的有效权重比为 '+r.context.weights.join(' / ')+'。',...r.context.notes,
 '## 情境变化 · 覆盖优先', ...r.stability.map(t=>'- '+t.label+'，'+(t.ids.join(' + ')||'暂缓开店')+'，新增 '+t.gain+' 条。'),
 '## 单店经营门槛','单均贡献 '+(s.price-s.variable).toFixed(2)+' 元，月固定支出（除租金）'+s.fixed+' 元，营业 '+s.days+' 天，日均 '+s.orders+' 单。',
 '|点位|月租|保本单量/日|保守结余|基准结余|乐观结余|','|---|---:|---:|---:|---:|---:|',
 ...r.finance.map(f=>'|'+[f.id,f.rent,f.breakEven??'无法保本',f.conservative,f.base,f.optimistic].join('|')+'|'),
 ...fieldReport(data),'## 实勘核查','- 复走目标时段动线，核实门禁、过街与步行时间。','- 分时段记录客流和转化，取得真实报价，回填复算。'].join('\n')
}

export function offline(path:string,body:unknown){
 if(path==='status')return {live:false,web:false,jsKey:'',llm:false,model:'浏览器规则'}
 const req=body as {network:Network,settings:Settings,text?:string,focusSite?:string}
 if(path==='demo'||path.startsWith('demo?')){
   const data=structuredClone(seed((new URLSearchParams(path.split('?')[1]).get('industry')||'coffee') as Industry))
   return {...data,result:solve(data.network,data.settings)}
 }
 if(!req?.network||req.network.source!=='demo')throw Error('此版本仅计算合成案例')
 const n=path==='analyze'?refreshDemo(req.network):req.network
 const intent=path==='chat'?localRequest(req.text!,req.settings,n,parse,req.focusSite):undefined
 const s=intent?.settings??req.settings
 const result=solve(n,s)
 const data={network:n,settings:s,result}
 if(path==='simulate')return result
 if(intent){
   const focusSite=intent.focusSite
   const text='message' in intent?intent.message:'changed' in intent&&intent.changed&&focusSite?
      explainEdit(data,{...req,result:solve(n,req.settings)},focusSite):explanation(req.text!,data)
   return {...data,text,focusSite}
 }
 if(path==='report')return {markdown:printout(data)}
 if(path==='analyze')return data
 throw Error('请在完整版中连接高德')
}

