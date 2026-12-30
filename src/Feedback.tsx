import {Component,useLayoutEffect,useRef, type ReactNode, type HTMLAttributes} from 'react'
import {create} from 'zustand'
import {AnimatePresence, LazyMotion, MotionConfig, domAnimation, useIsPresent} from 'motion/react'
import * as m from 'motion/react-m'
import {LoaderCircle} from 'lucide-react'
import {easeOut,installMotion,isReduced,ms,play,useIndicator,useReducedMotion} from './motion'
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
  const interrupted=useRef<Keyframe>()
  useLayoutEffect(()=>{
    const node=ref.current!,prev=last.current
    last.current={scene,order}
    const start=interrupted.current
    interrupted.current=undefined
    if((prev?prev.scene===scene:!enter)||isReduced())return
    const direction=prev?Math.sign(order-prev.order):0
    const animation=play(node,[
      start??{opacity:.62,transform:direction?'translateX('+direction*9+'px)':'translateY(5px)'},
      {opacity:1,transform:'none'}
    ])
    return ()=>{
      if(animation?.playState==='running'&&!isReduced()){
        const css=getComputedStyle(node)
        interrupted.current={opacity:css.opacity,transform:css.transform}
      }
      animation?.cancel()
    }
  },[scene,order,enter])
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

type GroupProps=HTMLAttributes<HTMLElement>&{order:readonly string[],as?:'div'|'tbody'}
type Positions=Map<string,{element:HTMLElement,x:number,y:number}>
// Measure before the React commit, including any unfinished translations.
// Only retained, visible rows travel. Removed controls leave the tab order immediately.
export class ReorderGroup extends Component<GroupProps>{
  private root:HTMLElement|null=null
  private attach=(node:HTMLElement|null)=>{this.root=node}
  private running=new Set<Animation>()
  private measure(){
    const positions:Positions=new Map()
    for(const element of this.root!.querySelectorAll<HTMLElement>(':scope > [data-order-id]')){
      const {x,y,bottom,height}=element.getBoundingClientRect()
      if(height&&bottom>=0&&y<innerHeight)positions.set(element.dataset.orderId!,{element,x,y})
    }
    return positions
  }
  getSnapshotBeforeUpdate(prev:GroupProps){
    const {order}=this.props
    if(isReduced()||prev.order.length===order.length&&order.every((id,i)=>prev.order[i]===id))return null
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
    const {order,as:Tag='div',...props}=this.props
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
      initial={{opacity:.75}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:.14}}>
      <i/>
    </m.div>}
  </AnimatePresence>
}

export function Spinner({size=16,className=''}:{size?:number,className?:string}){
  return <LoaderCircle size={size} aria-hidden="true" className={'turn '+className}/>
}

type RevealProps={children:ReactNode,floating?:boolean,className?:string}
function RevealPart({children,floating,className}:RevealProps){
  const ref=useRef<HTMLDivElement>(null)
  const present=useIsPresent()
  useLayoutEffect(()=>{if(ref.current)ref.current.inert=!present},[present])
  const hidden=floating?{opacity:0,y:7,scale:.975}:{opacity:0,height:0}
  const shown=floating?{opacity:1,y:0,scale:1}:{opacity:1,height:'auto'}
  return <m.div ref={ref} className={className} aria-hidden={!present||undefined}
    initial={hidden} animate={shown} exit={{...hidden,transition:{duration:ms.fast/1000,ease:easeOut}}}>
    {children}
  </m.div>
}

// Keep a disclosure's contents in place while folding, without exposing its
// buttons to pointer or keyboard input once the user has closed it.
export function Reveal({children,floating=false,className='reveal-fold'}:RevealProps){
  const reduced=useReducedMotion()
  if(reduced)return children?<div className={className}>{children}</div>:null
  return <AnimatePresence initial={false}>
    {children&&<RevealPart key="content" floating={floating} className={className}>{children}</RevealPart>}
  </AnimatePresence>
}

function SwapPart({children}:{children:ReactNode}){
  const current=useIsPresent()
  return <m.span className="swap-part" aria-hidden={!current||undefined}
    initial={{opacity:0,y:4}} animate={{opacity:1,y:0}}
    exit={{opacity:0,y:-3,transition:{duration:.1}}}>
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
