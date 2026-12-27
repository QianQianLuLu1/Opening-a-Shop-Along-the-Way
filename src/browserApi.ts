import {solve,refreshDemo} from './browserEngine'
import {localRequest,inspectionText,explainEdit,fieldReport,applyOffers,applyLimit,normalize} from './agent'
import {Data,Settings,Network,label,Industry,currentPlan,strategyName,profiles,gapSummary,existingSummary} from './types'
import {decisionReason} from './scenarios'

const seed=(industry:Industry='coffee')=>(window as unknown as {__SHUNLU_CASE__:Record<Industry,{network:Network,settings:Settings}>}).__SHUNLU_CASE__[industry]
function parse(text:string, settings:Settings, n:Network){
 const s=structuredClone(settings)
 const q=text.replace(/\s+/g,'').replace(/[零一二两三四五六七八九]/g,k=>String('零一二三四五六七八九'.indexOf(k==='两'?'二':k)))
 if(/重置|恢复默认/.test(q))return structuredClone(seed(n.industry).settings)
 if(/切换|换成|改用|采用|查看|使用|选择/.test(q)){
   if(/盈利优先/.test(q)&&Object.values(s.business??{}).some(x=>x.projection))s.strategy='profit'
   else if(/综合/.test(q))s.strategy='balanced'
   else if(/覆盖优先/.test(q))s.strategy='coverage'
 }
 const count=q.match(/(?:开|选|留|最多|只要|只做|不超过|调回|改为|改成|^)(?:至多|最多)?(\d+)家/)
 const price=q.match(/客单价[为到是改成]*(\d+\.?\d*)/),orders=q.match(/(\d+)单/)
 if(count)s.count=+count[1]
 if(price)s.price=+price[1]
 if(orders)s.orders=+orders[1]
 for(const part of q.split(',')){
  applyOffers(part,s,n)
  applyLimit(part,s)
  const exits=part.match(/(?<![A-Z0-9])M\d+(?![A-Z0-9])/g)
  for(const p of n.exits){
   const name=normalize(p.name)
   if(!exits?.includes(p.id)&&!part.includes(name)&&!part.includes(name.replaceAll('口','出口')))continue
   if(/关闭|关掉|停用|封闭|封路|封了/.test(part)&&!s.closed.includes(p.id))s.closed.push(p.id)
   if(/恢复|打开|开放|启用/.test(part))s.closed=s.closed.filter(x=>x!==p.id)
   const weight=part.match(/权重(?:改为|调为|设为|为)?(\d+\.?\d*)/)
   if(part.includes('权重翻倍'))s.weights[p.id]=(s.weights[p.id]??1)*2
   else if(weight)s.weights[p.id]=Number(weight[1])
  }
  const id=part.match(/(?<![A-Z0-9])([A-T])(?![A-Z0-9]|号?口|出入口|出口)/)?.[1]
  if(id&&n.candidates.some(p=>p.id===id)){
    if(/排除|移除|不考虑|去掉/.test(part)&&!s.exclude.includes(id))s.exclude.push(id)
    else if(/恢复|重新纳入/.test(part))s.exclude=s.exclude.filter(x=>x!==id)
  }
 }
 if(Object.values(s.weights).some(v=>v<0||v>1000))throw Error('出口样本权重须在 0 至 1000 之间。')
 if(s.count>4||s.limit<0||s.limit>3600||s.budget<0||s.budget>1e9||s.orders>1e6||s.price>1e6||Object.values(s.rents).some(v=>v<0||v>1e9))throw Error('请检查参数。最多 4 家，绕行最多 60 分钟，预算与租金不得为负。')
 return s
}

function invested(f:Data['result']['finance'][number]){
 if(f.investment==null)return f.id+' 店待补充装修、设备、加盟与转让费用。'
 const months=f.payback?.[1],roi=f.annualRoi?.[1]
 return f.id+' 店基础启动资金 '+(f.capital==null?'待补充押金':f.capital.toLocaleString('zh-CN')+' 元')+
   '，完整开店资金 '+(f.fullCash==null?'待补充':f.fullCash.toLocaleString('zh-CN')+' 元')+
   '，基准月结余 '+f.base+' 元，回本期 '+(months==null?'无法回本':months+' 个月')+
   '，静态年回报率 '+(roi==null?'不适用':roi+'%')+'。'+(f.conservative<0?'订单减少 20% 后亏损。':'')
}
function explanation(q:string,data:Data,focusSite?:string){
 const {settings:s,result:r,network:n}=data
 const b=currentPlan(data),alt=r.alternatives?r.alternatives.runnerUp:label(b)===label(r.best)?r.second:r.best
 if(/盈利优先|最赚钱|盈利推荐/.test(q)){
   const e=r.profit.earnings
   return !e?r.profitReason:'盈利优先选 '+label(r.profit)+'，分流后稳定月结余 '+e.monthly.toLocaleString('zh-CN')+' 元。'
 }
 if(/回本|投资回报|启动资金|经营风险|对比铺位|比较铺位/.test(q)){
   const ids=q.toUpperCase().match(/(?<![A-Z0-9])[A-T](?![A-Z0-9]|口)/g)??b.ids
   return r.finance.filter(f=>!ids.length||ids.includes(f.id)).map(invested).join('')||'请先在铺位对比中补充经营资料。'
 }
 if(/为什么|为何|没选|同价|没入选|排序依据|推荐理由/.test(q)&&!/最近|离地铁近|离站近/.test(q))
   return '当前建议 '+label(b)+'。'+decisionReason(data,data,focusSite)
 if(/复核|先查|实勘|现场|风险|临界|核查|推翻|为什么选|排队/.test(q)){
    const target=q.toUpperCase().match(/(?<![A-Z0-9])[A-T](?![A-Z0-9]|口)/)?.[0]
    const check=r.inspections.find(x=>!target||x.site===target)
    if(check)return inspectionText({settings:s,result:r,network:n},check)
 }
 if(/缺口|未覆盖|盲区|补点/.test(q))return gapSummary({network:n,result:r,settings:s})
 if(/双方案|综合|覆盖优先|两套方案/.test(q)){
   if(!s.count)return '开店上限为 0 家，两种策略都按已有门店计算。'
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
 if(!s.count)return '暂不新增门店。'+existingSummary(r)
 if(!b.ids.length)return '当前约束下没有可确认新增覆盖的组合，建议暂缓开店。'
 if(/客流|人流|热力|人数|销量|营收/.test(q))return '热力按每条路线的起终点各计一半权重。路线样本仅说明顺路程度。请先实测目标客群人数、进店率、订单量，才能检验营收假设。'
 if(/实勘|考察|风险|现场/.test(q))return '先走访 '+label(b)+'。在目标营业时段对比直达和经店路线，核实门禁、过街等待，检查租约与物业费。'
 const name=q.match(/([A-T])(?:点|的?月租|店)/i)?.[1]?.toUpperCase()
 const f=r.finance.find(t=>t.id===name)
 const first='首选 '+label(b)+'，月租合计 '+b.rent.toLocaleString()+' 元，新增覆盖 '+b.gain+' 条。'
 if(f)return first+f.id+' 点'+(f.threshold==null?'仅靠降租无法入选。':'进入覆盖优先方案的整元月租上限是 '+f.threshold.toLocaleString()+' 元。')
 if(/保本|经营|利润/.test(q))return first+r.finance.filter(v=>b.ids.includes(v.id)).map(v=>v.id+' 点'+(v.breakEven==null?'无法保本':'每日保本 '+v.breakEven+' 单')).join('，')+'。'
 if(alt&&/值得|备选|次选|次优/.test(q)){
  const premium=b.rent-alt.rent+(b.ids.length-alt.ids.length)*s.fixed
  return first+decisionReason(data,data)+'备选 '+label(alt)+' 月租 '+alt.rent.toLocaleString()+' 元，新增 '+alt.gain+' 条。'+(premium>0&&s.price>s.variable?'首选日均合计至少多卖 '+Math.ceil(premium/((s.price-s.variable)*s.days))+' 单才能补齐成本差额。':'请结合实勘复核位置条件。')
 }
 return first+'同一顺路样本只计一次。按单店顺选 '+label(r.baseline)+'，新增 '+r.baseline.gain+' 条。'
}
function printout(data:Data){
 const {result:r,settings:s}=data
 return ['# 顺路开店 · 扩店决策书','杭州钱江新城 · 浏览器合成案例，不能用于签约。','业态为'+profiles[data.network.industry].name+'，当前采用'+strategyName[s.strategy]+'。',...(s.strategy==='profit'?[explanation('盈利优先',data)]:[]),'## 双方案对照',explanation('双方案',data),explanation('配套',data),'## 比选结果',
 '预算 '+s.budget+' 元，最多开 '+s.count+' 家，允许额外绕行 '+s.limit+' 秒。已有门店覆盖 '+r.existing+'/'+r.total+' 条。',explanation('次选',data),
 '## 未覆盖路线与扩店假设',gapSummary(data),
 '## 比选方法', ...r.methods.map(m=>'- '+m.label+'，'+(m.ids.join(' + ')||'暂缓开店')+'，新增 '+m.gain+' 条。'),
 '- 综合权衡，'+label(r.balanced)+'，新增 '+r.balanced.gain+' 条。','覆盖、配套和竞争的有效权重比为 '+r.context.weights.join(' / ')+'。',...r.context.notes,
 '## 情境变化 · 覆盖优先', ...r.stability.map(t=>'- '+t.label+'，'+(t.ids.join(' + ')||'暂缓开店')+'，新增 '+t.gain+' 条。'),
 '## 单店经营门槛','单均贡献 '+(s.price-s.variable).toFixed(2)+' 元，月固定支出（除租金）'+s.fixed+' 元，营业 '+s.days+' 天，日均 '+s.orders+' 单。',
 '|点位|月租|保本单量/日|保守结余|基准结余|乐观结余|','|---|---:|---:|---:|---:|---:|',
 ...r.finance.map(f=>'|'+[f.id,f.rent,f.breakEven??'无法保本',f.conservative,f.base,f.optimistic].join('|')+'|'),
 ...r.finance.filter(f=>s.business?.[f.id]).map(invested),
 ...fieldReport(data),'## 实勘核查','- 复走目标时段动线，核实门禁、过街与步行时间。','- 分时段记录客流和转化，取得真实报价，回填复算。'].join('\n')
}

export function offline(path:string,body:unknown){
 if(path==='status')return {live:false,web:false,jsKey:'',llm:false,model:'浏览器规则'}
 const req=body as {network:Network,settings:Settings,text?:string,focusSite?:string}
 if(path==='demo'||path.startsWith('demo?')){
   const data=structuredClone(seed((new URLSearchParams(path.split('?')[1]).get('industry')||'coffee') as Industry))
   return {...data,result:solve(data.network,data.settings)}
 }
 if(!req?.network||req.network.source!=='demo')throw Error('离线时地图仅计算合成案例')
 const n=path==='analyze'?refreshDemo(req.network):req.network
 const intent=path==='chat'?localRequest(req.text!,req.settings,n,parse,req.focusSite):undefined
 const s=intent?.settings??req.settings
 const result=solve(n,s)
 const data={network:n,settings:s,result}
 if(path==='simulate')return result
 if(intent){
   const focusSite=intent.focusSite
   if('message' in intent)return {...data,text:intent.message,focusSite}
   let text=explanation(req.text!,data,focusSite)
   const inputs=['budget','limit','count','exclude','closed','strategy','weights','rents','waitSeconds'] as const
   if(inputs.some(k=>JSON.stringify(s[k])!==JSON.stringify(req.settings[k]))){
     const before={...req,result:solve(n,req.settings)}
     if('changed' in intent&&intent.changed)text=explainEdit(data,before,focusSite)
     else text+=decisionReason(before,data,focusSite)
   }
   return {...data,text,focusSite}
 }
 if(path==='report')return {markdown:printout(data)}
 if(path==='analyze')return data
 throw Error('请联网访问网站后连接高德')
}

