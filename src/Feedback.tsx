import {Component,useLayoutEffect,useRef, type ReactNode, type HTMLAttributes} from 'react'
import {create} from 'zustand'
import {AnimatePresence, LazyMotion, MotionConfig, domAnimation, useIsPresent, usePresence} from 'motion/react'
import * as m from 'motion/react-m'
import {LoaderCircle} from 'lucide-react'
import {easeOut,exitCurve,installMotion,isReduced,ms,play,useIndicator,useReducedMotion,useSurfaceTransition} from './motion'
import {installAppearance} from './appearance'
import {useApp} from './store'

export function FeedbackProvider({children}:{children:ReactNode}) {
  useLayoutEffect(installMotion,[])
  useLayoutEffect(installAppearance,[])
  return <LazyMotion features={domAnimation} strict>
    <MotionConfig reducedMotion="user" transition={{duration:ms.normal/1000,ease:easeOut}}>
      {children}
    </MotionConfig>
  </LazyMotion>
}

export function Segments({selection,multiline=false,...props}:HTMLAttributes<HTMLDivElement>&{selection:string|number,multiline?:boolean}){
  const ref=useIndicator<HTMLDivElement>(selection,false,multiline)
  return <div ref={ref} role="group" data-surface="segments" data-wrap={multiline||undefined} {...props}/>
}

// Keep the live subtree in place, including its inputs, selection and scroll.
// When interrupted, carry the visible offset forward instead of replaying a full slide.
type PanelProps=HTMLAttributes<HTMLDivElement>&{scene:string|number,order?:number,enter?:boolean}
export function PanelMotion({scene,order=0,enter=false,...props}:PanelProps){
  const ref=useRef<HTMLDivElement>(null)
  const last=useRef<{scene:string|number,order:number}>()
  const arrive=useSurfaceTransition()
  useLayoutEffect(()=>{
    const node=ref.current!,prev=last.current
    last.current={scene,order}
    if(prev?prev.scene===scene:!enter)return
    return arrive(node,prev?Math.sign(order-prev.order):0)
  },[scene,order,enter,arrive])
  return <div ref={ref} {...props}/>
}

// Values that must be accurate even during a gesture (money, clocks, counters)
// change synchronously. Only the highlight is animated.
export function ChangeMark({value,className='',children}:{value:string|number,className?:string,children:ReactNode}){
  const ref=useRef<HTMLSpanElement>(null)
  const previous=useRef(value)
  useLayoutEffect(()=>{
    if(previous.current===value)return
    previous.current=value
    const animation=play(ref.current,[{backgroundColor:'rgba(25,174,124,.19)'},{backgroundColor:'transparent'}],ms.data)
    return ()=>animation?.cancel()
  },[value])
  return <span className={'change-mark '+className} ref={ref}>{children}</span>
}

type GroupProps=HTMLAttributes<HTMLElement>&{order:readonly string[],as?:'div'|'tbody',revision?:string|number}
type Positions=Map<string,{element:HTMLElement,x:number,y:number}>
// Measure before the React commit, including any unfinished translations.
// Only retained, visible rows travel. Removed controls leave the tab order immediately.
export class ReorderGroup extends Component<GroupProps>{
  private root:HTMLElement|null=null
  private attach=(node:HTMLElement|null)=>{this.root=node}
  private running=new Set<Animation>()
  private measure(){
    const positions:Positions=new Map()
    const rows=this.root!.querySelectorAll<HTMLElement>(':scope > [data-order-id]')
    // Paged records and imported lists can contain thousands of rows. Locate
    // the first visible row in their normal layout before reading visual offsets.
    let first=0,last=rows.length
    if(rows.length>100){
      const origin=this.root!.getBoundingClientRect().top-rows[0].offsetTop
      let end=rows.length
      while(first<end){
        const mid=(first+end)>>>1
        if(rows[mid].offsetTop+rows[mid].offsetHeight+origin<0)first=mid+1
        else end=mid
      }
      last=first
      while(last<rows.length&&rows[last].offsetTop+origin<innerHeight)last++
    }
    const read=(element:HTMLElement)=>{
      const {x,y,bottom,height}=element.getBoundingClientRect()
      if(height&&bottom>=0&&y<innerHeight)positions.set(element.dataset.orderId!,{element,x,y})
    }
    for(let i=first;i<last;i++)read(rows[i])
    if(rows.length>100)for(const animation of this.running){
      const target=(animation.effect as KeyframeEffect)?.target
      if(target instanceof HTMLElement&&!positions.has(target.dataset.orderId!))read(target)
    }
    return positions
  }
  getSnapshotBeforeUpdate(prev:GroupProps){
    const {order}=this.props
    if(isReduced()||prev.revision===this.props.revision&&prev.order.length===order.length&&order.every((id,i)=>prev.order[i]===id))return null
    return this.measure()
  }
  private stop(){
    this.running.forEach(animation=>animation.cancel())
    this.running.clear()
  }
  componentWillUnmount(){this.stop()}
  componentDidUpdate(_prev:GroupProps,_state:unknown,before:Positions|null){
    if(!before)return
    this.stop()
    const after=this.measure()
    for(const [id,{element,x,y}] of after){
      const old=before.get(id)
      if(old&&Math.abs(old.x-x)+Math.abs(old.y-y)<.5)continue
      const start=old?{transform:'translate('+(old.x-x)+'px,'+(old.y-y)+'px)'}:{opacity:.45,transform:'translateY(5px)'}
      const animation=play(element,[start,{transform:'none',opacity:1}],old?ms.slow:ms.normal)
      if(!animation)continue
      this.running.add(animation)
      const release=()=>this.running.delete(animation)
      animation.finished.then(release,release)
    }
  }
  render(){
    const {order,revision,as:Tag='div',...props}=this.props
    return <Tag ref={this.attach} {...props}/>
  }
}

// Tasks scoped to a component (map, file, report, etc.) may overlap a calculation.
// Only subscribe the progress indicator to their count, never lock unrelated controls.
const useLocalCount=create<number>(()=>0)
export function useActivity(active:boolean){
  useLayoutEffect(()=>{
    if(!active)return
    useLocalCount.setState(n=>n+1)
    return ()=>useLocalCount.setState(n=>n-1)
  },[active])
}
export function TaskProgress(){
  const main=useApp(s=>!!s.task)
  const local=useLocalCount(n=>n>0)
  const visible=main||local
  const reduced=useReducedMotion()
  if(reduced)return visible?<div className="task-progress" aria-hidden="true"/>:null
  return <AnimatePresence>
    {visible&&<m.div className="task-progress" aria-hidden="true"
      initial={{opacity:.75}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:ms.fast/1000}}>
      <i/>
    </m.div>}
  </AnimatePresence>
}

export function Spinner({size=16,className=''}:{size?:number,className?:string}){
  return <LoaderCircle size={size} aria-hidden="true" className={'turn '+className}/>
}

type RevealProps={children:ReactNode,floating?:boolean,className?:string}
function RevealPart({children,floating,className,enter}:RevealProps&{enter:boolean}){
  const ref=useRef<HTMLDivElement>(null)
  const [present,remove]=usePresence()
  const reduced=useReducedMotion()
  const first=useRef(true)
  const interrupted=useRef<Keyframe>()
  const done=useRef(remove)
  done.current=remove
  // Form owners also disable the enclosing fieldset during exit. Do not
  // override a control's own disabled state on a quick reversal.
  useLayoutEffect(()=>{ref.current!.inert=!present},[present])
  useLayoutEffect(()=>{
    const node=ref.current!
    const initial=first.current
    first.current=false
    const from=interrupted.current
    interrupted.current=undefined
    // AnimatePresence registers the exit in its parent's layout effect.
    const settle=()=>{if(!present)queueMicrotask(()=>done.current?.())}
    if(reduced){settle();return}
    if(present&&!from&&(!initial||!enter))return
    const folded=floating?{opacity:0,transform:'translateY(6px) scale(.98)'}:{opacity:0,height:'0px'}
    const full=floating?{opacity:1,transform:'none'}:{opacity:1,height:node.getBoundingClientRect().height+'px'}
    const anim=play(node,[from??(present?folded:full),present?full:folded],
      present?ms.normal:ms.fast,present?undefined:exitCurve)
    if(!anim){settle();return}
    if(!present){
      anim.effect?.updateTiming({fill:'both'})
      anim.finished.then(()=>done.current?.(),()=>{})
    }
    return ()=>{
      if(anim.playState==='running'&&!isReduced()){
        const {opacity,transform,height}=getComputedStyle(node)
        interrupted.current=floating?{opacity,transform}:{opacity,height}
      }
      anim.cancel()
    }
  },[present,reduced,floating])
  return <div ref={ref} className={className} aria-hidden={!present||undefined}>{children}</div>
}

// Keep a disclosure's contents in place while folding, without exposing its
// buttons to pointer or keyboard input once the user has closed it.
export function Reveal({children,floating=false,className='reveal-fold'}:RevealProps){
  const mounted=useRef(false)
  useLayoutEffect(()=>{mounted.current=true},[])
  return <AnimatePresence initial={false}>
    {children&&<RevealPart key="content" enter={mounted.current} floating={floating} className={className}>{children}</RevealPart>}
  </AnimatePresence>
}

function SwapPart({children}:{children:ReactNode}){
  const current=useIsPresent()
  return <m.span className="swap-part" aria-hidden={!current||undefined}
    initial={{opacity:0,y:4}} animate={{opacity:1,y:0}}
    exit={{opacity:0,y:-3,transition:{duration:ms.press/1000}}}>
    {children}
  </m.span>
}
// Swap only the visual label. The button, its keyboard focus and hit area stay put.
export function StateSwap({stateKey,children,className=''}:{
  stateKey:string|number,children:ReactNode,className?:string
}){
  const reduced=useReducedMotion()
  return <span className={'state-swap '+className}>
    {reduced?<span className="swap-part">{children}</span>:
      <AnimatePresence initial={false}><SwapPart key={stateKey}>{children}</SwapPart></AnimatePresence>}
  </span>
}

export function BusyLabel({busy,label,children}:{busy:boolean,label:string,children:ReactNode}){
  return <StateSwap stateKey={busy?'busy':'ready'}>
    {busy?<><Spinner/>{label}</>:children}
  </StateSwap>
}
