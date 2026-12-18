import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {CheckCircle2, CircleAlert, Info, TriangleAlert, X} from 'lucide-react'
import {Spinner, StateSwap} from './Feedback'
import {useReducedMotion,play} from './motion'
import {ui,useApp,chatVisible,compactLayout} from './store'
import {currentPlan,type Data} from './types'

const integer=(v:number)=>Math.round(v).toLocaleString('zh-CN')
export function AnimatedNumber({value,format=integer}:{value:number,format?:(v:number)=>string}){
  const el=useRef<HTMLSpanElement>(null)
  const current=useRef(value)
  const formatter=useRef(format)
  const reduced=useReducedMotion()
  formatter.current=format
  useLayoutEffect(()=>{
    const node=el.current!
    const from=current.current
    const draw=(v:number)=>{
      const text=formatter.current(v)
      if(node.textContent!==text)node.textContent=text
      current.current=v
    }
    if(from===value||reduced){draw(value);return}
    draw(from)
    const pulse=play(node,[{backgroundColor:'rgba(26,180,133,.18)'},{backgroundColor:'transparent'}],500)
    const start=performance.now()
    let frame=0
    function tick(now:number){
      const t=Math.max(0,Math.min(1,(now-start)/390))
      draw(t===1?value:from+(value-from)*(1-(1-t)**3))
      if(t<1)frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
    return ()=>{cancelAnimationFrame(frame);pulse?.cancel()}
  },[value,reduced])
  return <span className="motion-number" ref={el} aria-label={format(value)}>{format(value)}</span>
}

// Retain a non-interactive snapshot for the duration of the exit.
export function useExit<T>(value:T|undefined,ms=170){
  const previous=useRef(value)
  const reduced=useReducedMotion()
  const [alive,setAlive]=useState(value!==undefined)
  const visible=value!==undefined
  useLayoutEffect(()=>{if(value!==undefined)previous.current=value},[value])
  useLayoutEffect(()=>{
    if(visible){setAlive(true);return}
    if(reduced){setAlive(false);return}
    const id=window.setTimeout(()=>setAlive(false),ms)
    return ()=>clearTimeout(id)
  },[visible,ms,reduced])
  return {item:value??(alive&&!reduced?previous.current:undefined),closing:!visible}
}

const kinds={success:CheckCircle2,error:CircleAlert,info:Info,warning:TriangleAlert,working:Spinner}
export function Notice({inside=false}:{inside?:boolean}){
  const {tip,tipId,tipKind,progress,modal,pending,task,taskSource,view,panel,onlineError,show}=useApp()
  const [mobile,setMobile]=useState(compactLayout.matches)
  useEffect(()=>{
    const update=()=>setMobile(compactLayout.matches)
    compactLayout.addEventListener('change',update)
    return ()=>compactLayout.removeEventListener('change',update)
  },[])
  const hiddenChat=!chatVisible({modal,view,panel},mobile)
  const compactLabel=pending?(taskSource==='reset'?'正在重置选址条件':'正在复算开店组合'):task==='chat'&&hiddenChat?'助手正在处理问题':''
  const stage=progress||(inside?compactLabel:'')
  const text=stage||tip
  const {item,closing}=useExit(text && (inside===!!modal)?{text,kind:stage?'working' as const:tipKind,id:stage?'progress':tipId}:undefined)
  const small=useExit(!text&&!modal&&!inside&&compactLabel?compactLabel:undefined,130)
  if(!text&&!modal&&!inside&&onlineError&&!compactLabel)return <div className="toast notice-feedback kind-warning online-failure" data-surface="notice" role="alert">
    <TriangleAlert size={18}/><span>{onlineError}</span>
    <button className="configure" onClick={()=>show('city')}>在线配置</button>
    <button aria-label="关闭通知" onClick={()=>ui({onlineError:''})}><X size={15}/></button>
  </div>
  if(small.item&&(!item||closing&&!small.closing))return <div role="status" aria-hidden={small.closing||undefined} className={'pending-note'+(small.closing?' leaving':'')}><Spinner size={15}/>{small.item}</div>
  if(!item)return null
  const Icon=kinds[item.kind]
  const working=item.kind==='working'
  return <div className={(working?'working':'toast')+' notice-feedback kind-'+item.kind+(closing?' leaving':'')+(inside?' in-dialog':'')}
     data-surface="notice" role={item.kind==='error'?'alert':'status'} aria-atomic="true" aria-hidden={closing||undefined} key={item.id}>
    <Icon size={18}/><StateSwap stateKey={item.text}>{item.text}</StateSwap>
    {!working&&<button aria-label="关闭通知" disabled={closing} onClick={()=>ui({tip:''})}><X size={15}/></button>}
  </div>
}

// Compare only two committed plans for the same set of commuting samples.
export function PlanChange({data}:{data:Data}) {
  const last=useRef(data)
  const [delta,setDelta]=useState<{before:string,after:string,gain:number,serial:number}>()
  const serial=useRef(0)
  useEffect(()=>{
    const prior=last.current
    last.current=data
    const a=currentPlan(prior),b=currentPlan(data)
    const before=a.ids.join('+')||'暂缓',after=b.ids.join('+')||'暂缓'
    if(prior.network!==data.network || (before===after && a.gain===b.gain)){
      setDelta(undefined)
      return
    }
    setDelta({before,after,gain:b.gain-a.gain,serial:++serial.current})
    const id=window.setTimeout(()=>setDelta(undefined),2700)
    return ()=>clearTimeout(id)
  },[data])
  const {item,closing}=useExit(delta)
  if(!item)return null
  const {before,after,gain}=item
  return <span key={item.serial} className={'plan-change'+(closing?' leaving':'')} role="status">
    {before!==after&&<span className="plan-pair">{before} → <b>{after}</b></span>}
    <span className="sample-diff">{gain===0?'覆盖不变':(gain>0?'+':'−')+Math.abs(gain)+' 条'}</span>
  </span>
}

export function useNavigationMotion(view:string,panel:string){
  const previous=useRef<{view:string,panel:string}>()
  const reduced=useReducedMotion()
  useLayoutEffect(()=>{
    const prev=previous.current
    previous.current={view,panel}
    if(!prev||reduced)return
    const mobile=compactLayout.matches
    const page=prev.view!==view
    if(!page&&(!mobile||panel===prev.panel||view!=='desk'))return
    const order=page?['desk','lab','report']:['chat','map','result']
    const forward=order.indexOf(page?view:panel)>order.indexOf(page?prev.view:prev.panel)
    const target=page?document.querySelector('#main-panel'):document.querySelector('.workspace > .'+({map:'middle',chat:'chat',result:'results'}[panel]))
    const anim=play(target,[{opacity:.35,transform:'translateX('+(forward?1:-1)*(mobile?26:15)+'px)'},{opacity:1,transform:'translateX(0)'}],page?310:265)
    return ()=>anim?.cancel()
  },[view,panel,reduced])
}

