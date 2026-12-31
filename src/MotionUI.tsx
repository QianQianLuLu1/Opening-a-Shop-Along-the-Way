import {Component,createRef,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {CheckCircle2, CircleAlert, Info, TriangleAlert, X} from 'lucide-react'
import {Spinner, StateSwap} from './Feedback'
import {exitCurve,finishReplays,isReduced,ms,useReducedMotion,play,useSurfaceTransition} from './motion'
import {ui,useApp,chatVisible,compactLayout} from './store'
import {currentPlan,type Data} from './types'

type ResultsProps={data:Data,list:boolean,children:ReactNode}
type Slot={node:HTMLElement,top:number,left:number,width:number,height:number}

// React's snapshot runs immediately before DOM mutation. A previous offset
// cache goes stale when a history entry expands, wraps, or is interrupted.
export class ResultLayout extends Component<ResultsProps>{
  private root=createRef<HTMLDivElement>()
  private running=new Set<Animation>()
  private ghosts=new Set<HTMLElement>()
  private measure(){
    const root=this.root.current!,scroller=root.parentElement!
    const bounds=scroller.getBoundingClientRect()
    const blocks=new Map<string,Slot>()
    for(const node of root.querySelectorAll<HTMLElement>('[data-site-id],[data-block]')){
      const {left,top,width,height}=node.getBoundingClientRect()
      if(height)blocks.set(node.dataset.block??node.dataset.siteId!,{
        node,top:top-bounds.top,left:left-bounds.left,width,height
      })
    }
    return blocks
  }
  getSnapshotBeforeUpdate(prev:ResultsProps){
    if(prev.data===this.props.data&&prev.list===this.props.list)return null
    return isReduced()||prev.list!==this.props.list||prev.data.network!==this.props.data.network
      ? new Map<string,Slot>() : this.measure()
  }
  private animate(node:HTMLElement,frames:Keyframe[],duration:number,delay=0){
    const animation=play(node,frames,duration,undefined,delay)
    if(animation){
      this.running.add(animation)
      const release=()=>this.running.delete(animation)
      animation.finished.then(release,release)
    }
    return animation
  }
  private stop(){
    this.running.forEach(a=>a.cancel())
    this.ghosts.forEach(node=>node.remove())
    this.running.clear()
    this.ghosts.clear()
  }
  componentWillUnmount(){this.stop()}
  componentDidUpdate(prev:ResultsProps,_state:unknown,before:Map<string,Slot>|null){
    if(!before)return
    this.stop()
    const root=this.root.current!,scroller=root.parentElement!
    if(isReduced()||!root.clientWidth)return
    if(!before.size){
      const shift=prev.list===this.props.list?0:this.props.list?9:-9
      this.animate(root,[{opacity:.62,transform:'translateX('+shift+'px)'},{opacity:1,transform:'none'}],ms.normal)
      return
    }
    // Complete all reads before starting any animations.
    const after=this.measure(), height=scroller.clientHeight, scroll=scroller.scrollTop
    const shift=(before.get('summary')?.top??0)-(after.get('summary')?.top??0)
    const summary=root.querySelector<HTMLElement>('.change-summary')
    if(summary&&shift<0)this.animate(summary,[
      {clipPath:'inset(0 0 '+(-shift)+'px 0 round 10px)',opacity:.6},
      {clipPath:'inset(0 0 0px 0 round 10px)',opacity:1}
    ],ms.slow)
    for(const [id,slot] of after){
      const old=before.get(id)
      if(!old){
        if(slot.top<height&&slot.top+slot.height>0)this.animate(slot.node,[
          {opacity:.25,transform:'translateX(8px)'},{opacity:1,transform:'none'}
        ],ms.travel)
        continue
      }
      const dy=old.top-slot.top,dx=old.left-slot.left
      if(Math.abs(dy)+Math.abs(dx)<.5||Math.min(old.top,slot.top)>height||
        Math.max(old.top+old.height,slot.top+slot.height)<0)continue
      this.animate(slot.node,[
        {transform:'translate('+dx+'px,'+dy+'px)'},{transform:'none'}
      ],ms.slow)
    }
    for(const [id,slot] of before){
      if(!slot.node.dataset.siteId||after.has(id)||slot.top+slot.height<0||slot.top>height)continue
      const ghost=slot.node.cloneNode(true) as HTMLElement
      ghost.inert=true
      ghost.setAttribute('aria-hidden','true')
      ghost.removeAttribute('data-site-id')
      ghost.className='departing-card'+(slot.node.classList.contains('selected')?' selected':'')
      Object.assign(ghost.style,{top:scroll+slot.top+'px',left:slot.left+'px',width:slot.width+'px'})
      scroller.appendChild(ghost)
      this.ghosts.add(ghost)
      const fade=this.animate(ghost,[{opacity:.78},{opacity:0,transform:'translateX(-8px) scale(.98)'}],ms.fast)
      const clear=()=>{ghost.remove();this.ghosts.delete(ghost)}
      if(fade)fade.finished.then(clear,clear)
      else clear()
    }
  }
  render(){return <div className="result-body" ref={this.root}>{this.props.children}</div>}
}

const numberFormat=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0})
const integer=(v:number)=>numberFormat.format(Math.round(v))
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
    const pulse=node.closest('.stats,.in-delta')?
      play(node,[{backgroundColor:'rgba(26,180,133,.16)'},{backgroundColor:'transparent'}],ms.data):undefined
    const start=performance.now()
    let frame=0
    function tick(now:number){
      const t=Math.max(0,Math.min(1,(now-start)/ms.data))
      draw(t===1?value:from+(value-from)*(1-(1-t)**3))
      if(t<1)frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
    return ()=>{cancelAnimationFrame(frame);pulse?.cancel()}
  },[value,reduced])
  return <span className="motion-number" ref={el} aria-label={format(value)}>{format(value)}</span>
}

// Retain a non-interactive snapshot for the duration of the exit.
export function useExit<T>(value:T|undefined,duration=ms.fast){
  const previous=useRef(value)
  const reduced=useReducedMotion()
  const [alive,setAlive]=useState(value!==undefined)
  const visible=value!==undefined
  useLayoutEffect(()=>{if(value!==undefined)previous.current=value},[value])
  useLayoutEffect(()=>{
    if(visible){setAlive(true);return}
    if(!alive)return
    const clear=()=>{previous.current=undefined;setAlive(false)}
    if(reduced){clear();return}
    const id=window.setTimeout(clear,duration)
    return ()=>clearTimeout(id)
  },[visible,duration,reduced,alive])
  return {item:value??(alive&&!reduced?previous.current:undefined),closing:!visible}
}

// Exit in the document layer, so the native top layer releases focus and
// pointer input immediately. A reversal continues from its current frame.
export function useDialog(closing:boolean,pose?:{current?:Keyframe}){
  const ref=useRef<HTMLDialogElement>(null)
  const fallback=useRef<Keyframe>()
  const interrupted=pose??fallback
  useLayoutEffect(()=>{
    const dialog=ref.current!,opener=document.activeElement
    const viewport=window.visualViewport
    const sheet=window.matchMedia('(max-width:730px)')
    const resize=()=>{
      const height=viewport?.height??window.innerHeight
      dialog.style.setProperty('--available-h',height+'px')
      dialog.style.setProperty('--keyboard',Math.max(0,window.innerHeight-height-(viewport?.offsetTop??0))+'px')
    }
    dialog.inert=closing
    if(!closing){
      resize()
      dialog.showModal()
      viewport?.addEventListener('resize',resize)
      viewport?.addEventListener('scroll',resize)
    }
    const edge={opacity:sheet.matches?0.35:0,transform:sheet.matches?'translateY(100%)':'translateY(10px) scale(.97)'}
    const rest={opacity:1,transform:'none'}
    const from=interrupted.current??(closing?rest:edge)
    interrupted.current=undefined
    const move=play(dialog,[from,closing?edge:rest],closing?ms.fast:sheet.matches?ms.slow:ms.travel,
      closing?exitCurve:undefined)
    const settle=()=>move?.cancel()
    sheet.addEventListener('change',settle)
    return ()=>{
      sheet.removeEventListener('change',settle)
      move?.cancel()
      if(closing)return
      viewport?.removeEventListener('resize',resize)
      viewport?.removeEventListener('scroll',resize)
      dialog.close()
      queueMicrotask(()=>{
        const {modal,reviewSite}=useApp.getState()
        if(modal||reviewSite||document.querySelector('dialog[open]'))return
        const target=opener instanceof HTMLElement&&opener!==document.body&&opener.isConnected&&
          !opener.matches(':disabled')&&!opener.closest('[inert],[aria-hidden=true]')&&opener.getClientRects().length?
            opener:document.querySelector<HTMLElement>('#main-panel')
        target?.focus({preventScroll:true})
      })
    }
  },[closing,interrupted])
  return ref
}

// React unmounts forms, subscriptions and network effects at close. Keep the
// last painted content in an inert sibling for the short exit. React alone
// owns the live subtree. Strip credentials before attaching the snapshot.
type FrameProps={scene:string,closing:boolean,children:ReactNode,interrupted:{current?:Keyframe}}
type DialogSnapshot={height:number,scrollTop:number,pose:Keyframe,veil?:string,frame?:HTMLElement}
class DialogFrame extends Component<FrameProps>{
  private live=createRef<HTMLDivElement>()
  private outgoing=createRef<HTMLDivElement>()
  private resize?:Animation
  getSnapshotBeforeUpdate(previous:FrameProps):DialogSnapshot|null{
    if(isReduced()||previous.closing===this.props.closing&&previous.scene===this.props.scene)return null
    const live=this.live.current!,dialog=live.parentElement!
    // Read the transform before the outgoing subtree is removed. A mobile
    // sheet's translateY(100%) would otherwise refer to an empty dialog.
    const {opacity,transform}=getComputedStyle(dialog)
    const backdrop=dialog.previousElementSibling
    const veil=this.props.closing?getComputedStyle(dialog,'::backdrop').opacity:
      previous.closing&&backdrop?.matches('.dismissed-backdrop')?getComputedStyle(backdrop).opacity:undefined
    const snapshot={height:dialog.offsetHeight,scrollTop:dialog.scrollTop,pose:{opacity,transform},veil}
    if(!this.props.closing)return snapshot
    const frame=live.cloneNode(true) as HTMLElement
    frame.inert=true
    for(const el of frame.querySelectorAll('[id]'))el.removeAttribute('id')
    for(const field of frame.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('input,textarea')){
      field.removeAttribute('name')
      field.removeAttribute('form')
      if(field.matches('input[type=password],input[autocomplete=off],input[type=hidden],input[type=file],textarea,.online-secret input')){
        field.value=''
        field.removeAttribute('value')
        field.textContent=''
      }
    }
    return {...snapshot,frame}
  }
  componentDidUpdate(prev:FrameProps,_state:unknown,snapshot:DialogSnapshot|null){
    const target=this.outgoing.current!,dialog=target.parentElement!
    if(prev.closing===this.props.closing&&prev.scene===this.props.scene)return
    this.resize?.cancel()
    if(this.props.closing!==prev.closing)this.props.interrupted.current=snapshot?.pose
    if(snapshot?.frame){
      const backdrop=dialog.previousElementSibling
      if(backdrop instanceof HTMLElement&&backdrop.matches('.dismissed-backdrop'))
        backdrop.style.setProperty('--veil-from',snapshot.veil||'1')
      dialog.style.height=snapshot.height+'px'
      target.replaceChildren(snapshot.frame)
      dialog.scrollTop=snapshot.scrollTop
    }else if(prev.closing){
      target.replaceChildren()
      dialog.style.setProperty('--veil-from',snapshot?.veil||'0')
      dialog.style.removeProperty('height')
      dialog.scrollTop=0
    }else if(snapshot){
      const height=dialog.offsetHeight
      if(Math.abs(snapshot.height-height)>1)
        this.resize=play(dialog,[{height:snapshot.height+'px'},{height:height+'px'}])
    }
  }
  componentWillUnmount(){this.resize?.cancel()}
  render(){
    return <>
      <div ref={this.live} className="dialog-frame">{!this.props.closing&&this.props.children}</div>
      <div ref={this.outgoing} className="dialog-frame" aria-hidden="true"/>
    </>
  }
}

type SurfaceProps={
  active:boolean,onDismiss:()=>void,labelledBy:string,scene:string,className:string,children:ReactNode
  busy?:boolean,dismissOnBackdrop?:boolean
}
export function SurfaceDialog(props:SurfaceProps){
  const {scene,className}=props
  const {item,closing}=useExit(props.active?{scene,className}:undefined)
  return item===undefined?null:<DialogLayer {...props} {...item} closing={closing}/>
}
function DialogLayer({scene,closing,onDismiss,labelledBy,className,children,busy,dismissOnBackdrop}:SurfaceProps&{closing:boolean}){
  const interrupted=useRef<Keyframe>()
  const ref=useDialog(closing,interrupted)
  const arrive=useSurfaceTransition()
  const backdrop=useRef(false)
  const last=useRef(scene)
  useLayoutEffect(()=>{
    backdrop.current=false
    if(closing||last.current===scene)return
    last.current=scene
    const dialog=ref.current!
    dialog.scrollTop=0
    dialog.querySelector<HTMLElement>(':is(.v5-cap,.modal-head,.field-heading) button')?.focus({preventScroll:true})
    const body=dialog.querySelector('.v5-dialog-body,.dialog-body,.field-dialog form')
    if(body)return arrive(body,0)
  },[scene,closing,ref,arrive])
  return <>
    {closing&&<div aria-hidden="true" className="dismissed-backdrop"/>}
    <dialog ref={ref} data-surface="dialog" className={className+(closing?' leaving':'')}
      aria-hidden={closing||undefined} aria-labelledby={closing?undefined:labelledBy} aria-busy={busy}
      onPointerDown={event=>{backdrop.current=event.target===event.currentTarget}}
      onPointerCancel={()=>{backdrop.current=false}}
      onClick={event=>{
        if(dismissOnBackdrop&&!closing&&backdrop.current&&event.target===event.currentTarget)onDismiss()
        backdrop.current=false
      }}
      onCancel={event=>{event.preventDefault();if(!closing)onDismiss()}}>
      <DialogFrame closing={closing} scene={scene} interrupted={interrupted}>{children}</DialogFrame>
    </dialog>
  </>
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

export function useNavigationMotion(view:string,panel:string,project?:string){
  const previous=useRef<{view:string,panel:string,project?:string}>()
  const reduced=useReducedMotion()
  const enter=useSurfaceTransition()
  useLayoutEffect(()=>{
    const prev=previous.current
    previous.current={view,panel,project}
    if(!prev||!prev.view||!view||document.hidden)return
    if(view==='home'&&!document.documentElement.classList.contains('m-enter-done'))return
    const mobile=compactLayout.matches
    const page=prev.view!==view||prev.project!==project
    if(!page&&(!mobile||panel===prev.panel||view!=='desk'))return
    const order=page?['home','desk','properties','analysis','lab','report']:['chat','map','result']
    const fromSelection=prev.view==='home'&&view==='properties'
    const direction=Math.sign(order.indexOf(page?view:panel)-order.indexOf(page?prev.view:prev.panel))
    const selector=page?'#main-panel':'.workspace > .'+({map:'middle',chat:'chat',result:'results'}[panel])
    let stop:(()=>void)|undefined,watch:MutationObserver|undefined,accent:Animation|undefined
    function arrive(){
      const target=document.querySelector(selector)
      if(!target)return false
      watch?.disconnect()
      if(fromSelection&&!document.querySelector('dialog[open]')){
        const site=target.querySelector<HTMLElement>('.v8-sites [aria-pressed=true]')
        if(site){
          site.focus({preventScroll:true})
          site.scrollIntoView({block:'nearest',behavior:'instant'})
          accent=play(site,[{backgroundColor:'#c4efde',borderColor:'#17a77d'},{backgroundColor:'#eff9f4',borderColor:'#087357'}],ms.data)
        }
      }
      // Revealing a hidden pane must not replay old replies or map markers.
      if(view==='desk'&&!reduced)finishReplays(target,true)
      // Moving a map ancestor changes the coordinate system during a drag.
      const map=target.matches('.workspace,.middle')
      stop=enter(target,direction,page?ms.travel:ms.normal,map?0:mobile?14:10)
      return true
    }
    // The first project page can mount after a Suspense fallback. Watch just
    // the root's direct children until that commit, never the map or data rows.
    if(!arrive()&&page){
      watch=new MutationObserver(arrive)
      watch.observe(document.getElementById('root')!,{childList:true})
    }
    return ()=>{watch?.disconnect();stop?.();accent?.cancel()}
  },[view,panel,project,reduced,enter])
}

