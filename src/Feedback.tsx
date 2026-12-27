import {useLayoutEffect,useRef, type ReactNode, type HTMLAttributes} from 'react'
import {create} from 'zustand'
import {AnimatePresence, LazyMotion, MotionConfig, domAnimation, useIsPresent} from 'motion/react'
import * as m from 'motion/react-m'
import {LoaderCircle} from 'lucide-react'
import {easeOut,installMotion,ms,useIndicator,useReducedMotion} from './motion'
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

export function Segments({selection,...props}:HTMLAttributes<HTMLDivElement>&{selection:string|number}){
  const ref=useIndicator<HTMLDivElement>(selection)
  return <div ref={ref} role="group" data-surface="segments" {...props}/>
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
