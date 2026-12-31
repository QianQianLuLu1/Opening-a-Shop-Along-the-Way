import {useState} from 'react'
import {amount,yuan,type Project,type Shop} from './project'
import {priceTrial,retailAdvice} from './retailAdvice.ts'
import './retailAdvice.css'

type Props={p:Project,s:Shop}

function PriceTrial({p,s,price}:Props&{price:number}){
 const [input,edit]=useState(String(price))
 const base=priceTrial(p,s,price)
 let result:ReturnType<typeof priceTrial>|undefined
 let error=''
 try{result=priceTrial(p,s,input)}
 catch(e){error=(e as Error).message}
 const orders=(n:number|null)=>n==null?'不可达':amount(n)+' 单 / 日'
 return <div className="retail-trial">
   <label>试算客单价（元）
     <input type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={input}
        aria-invalid={!!error} onChange={e=>edit(e.target.value)}/>
   </label>
   <div role="status">
     {error?<span className="v5-loss">{error}</span>:result&&<>
       <div>每单贡献 <b>{yuan(result.contribution)}</b></div>
       {s.rent==null?<div>请补充月租后再算保本单量。</div>:<>
         <div>每日保本 <b>{result.price!==price&&orders(base.breakEven)+' → '}{orders(result.breakEven)}</b></div>
         <div>基准月结余 <b className={result.monthly!<0?'v5-loss':''}>{result.price!==price&&yuan(base.monthly)+' → '}{yuan(result.monthly)}</b></div>
       </>}
       {result.contribution<=0&&<span className="v5-loss">客单价未超过单均成本，增加订单也无法保本。</span>}
     </>}
   </div>
   <button type="button" className="v5-text" disabled={input===String(price)} onClick={()=>edit(String(price))}>重置客单价</button>
 </div>
}

export default function RetailAdvice({p,s}:Props){
 const r=retailAdvice(p,s)
 return <details className="v5-panel retail-advice">
   <summary>试营业建议 <small>选品、调价试算和营业时段</small></summary>
   <p>{r.notice}</p>
   <div className="retail-columns">
     <section>
       <h3>先试什么</h3>
       <p>{r.assortment}</p>
       <h3>调价后每天要卖多少单</h3>
       <p>{r.pricing}</p>
       <PriceTrial key={[p.id,s.id,r.price].join('/')} p={p} s={s} price={r.price}/>
       <p>只改变客单价，沿用每日 {amount(s.orders??p.ops.orders)} 单和基准成本，未计分流和压力条件。临时试算不会写入项目或报告。</p>
     </section>
     <section>
       <h3>什么时候值得试</h3>
       {r.periods.map(period=><div className="retail-period" key={period.label}>
         <strong>{period.label}</strong>
         <span>{period.suggestion}</span>
         <p>{period.summary}。</p>
       </div>)}
       <p>{r.method}</p>
     </section>
   </div>
 </details>
}
