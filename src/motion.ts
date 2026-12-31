import {useCallback, useLayoutEffect, useRef, useSyncExternalStore} from 'react'
// Milliseconds for CSS and the Web Animations API. Motion for React uses seconds.
export const ms={press:90,fast:160,normal:210,travel:280,slow:330,data:390}
export const easeOut:[number,number,number,number]=[.2,.78,.22,1]
export const easeExit:[number,number,number,number]=[.42,0,.78,.32]
const ease='cubic-bezier('+easeOut.join(',')+')'
export const exitCurve='cubic-bezier('+easeExit.join(',')+')'

export function installMotion(){
  const root=document.documentElement
  for(const [name,value] of Object.entries(ms))
    root.style.setProperty('--'+(name==='data'?'data-time':name),value+'ms')
  root.style.setProperty('--ease-out',ease)
  root.style.setProperty('--exit',exitCurve)
  const sync=()=>{
    root.toggleAttribute('data-paused',document.hidden)
    // A preference or visibility change can restart every CSS entrance.
    // Let active progress loops continue, but settle existing surfaces.
    if(!isReduced())finishReplays(root)
  }
  root.toggleAttribute('data-paused',document.hidden)
  return subscribeMotion(sync)
}

export function finishReplays(root:Element,preserveRoute=false){
  if(typeof CSSAnimation==='undefined'||!root.getAnimations)return
  for(const animation of root.getAnimations({subtree:true})){
    if(!(animation instanceof CSSAnimation)||animation.effect?.getTiming().iterations!==1)continue
    if(preserveRoute&&/^(map-trace|map-waypoint|route-in|contact-light)$/.test(animation.animationName))continue
    animation.finish()
  }
}

const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
const print = window.matchMedia('print')
export function isReduced(){return preference.matches||document.hidden||print.matches}
const listeners=new Set<()=>void>()
function notifyMotion(){for(const fn of [...listeners])fn()}
export function subscribeMotion(notify:()=>void){
  if(!listeners.size){
    preference.addEventListener('change',notifyMotion)
    print.addEventListener('change',notifyMotion)
    document.addEventListener('visibilitychange',notifyMotion)
  }
  listeners.add(notify)
  return ()=>{
    listeners.delete(notify)
    if(!listeners.size){
      preference.removeEventListener('change',notifyMotion)
      print.removeEventListener('change',notifyMotion)
      document.removeEventListener('visibilitychange',notifyMotion)
    }
  }
}
export function useReducedMotion(){return useSyncExternalStore(subscribeMotion,isReduced,isReduced)}

// Measure only after selection or layout changes. Offsets stay relative to
// the strip even when it scrolls, or a parent is animating into view.
export function useIndicator<T extends HTMLElement>(selection:string|number,grid=false,multiline=false){
  const ref=useRef<T>(null)
  useLayoutEffect(()=>{
    const bar=ref.current
    if(!bar)return
    const measure=()=>{
      const active=bar.querySelector<HTMLElement>(grid?'td:has(button[aria-pressed=true])':
        ':scope > :is([aria-pressed=true],[aria-current=page],[aria-selected=true])')
      if(!active?.offsetWidth){
        if(multiline)bar.style.removeProperty('--active-scale')
        return
      }
      const {offsetLeft:x,offsetTop:y,offsetWidth:width,offsetHeight:height}=active
      const previous=bar.style.getPropertyValue('--active-y')
      // Crossing a wrap should never sweep through unrelated buttons.
      if(multiline&&previous&&previous!==y+'px'){
        bar.dataset.crossRow=bar.dataset.crossRow==='a'?'b':'a'
      }else if(multiline&&bar.style.getPropertyValue('--active-x')!==x+'px'){
        delete bar.dataset.crossRow
      }
      bar.style.setProperty('--active-x',x+'px')
      if(grid||multiline){
        bar.style.setProperty('--active-y',y+'px')
        bar.style.setProperty('--active-height',height+'px')
      }
      if(grid)bar.style.setProperty('--active-width',width+'px')
      else bar.style.setProperty('--active-scale',String(width/80))
    }
    const watch=new ResizeObserver(measure)
    watch.observe(bar)
    bar.querySelectorAll('button').forEach(button=>watch.observe(button))
    measure()
    return ()=>watch.disconnect()
  },[selection,grid,multiline])
  return ref
}

// A shared transform keeps adjacent segments joined throughout a transition.
export const segment=(length:number,offset=0)=>({
  transform:'translateX('+offset*100+'%) scaleX('+length+')'
})

// Normalized damped release. Keep the small overshoot for spatial motion only.
export function springEase(t:number){
  if(t<=0 || t>=1) return t<=0?0:1
  return 1-Math.exp(-7*t)*(Math.cos(6*t)+7/6*Math.sin(6*t))
}

export function play(el:Element|null, frames:Keyframe[], duration=ms.normal, easing=ease,delay=0){
  if(!el || isReduced() || !el.animate) return
  const animation=el.animate(frames,{duration,easing,delay,fill:'backwards'})
  const release=subscribeMotion(()=>animation.cancel())
  animation.finished.then(release,release)
  return animation
}

// React runs layout effects from the innermost panel out. Only the outermost
// surface should move for a single commit. A later action inside it can still
// give immediate feedback, without adding a second translation.
const arriving=new Map<Element,Animation>()
export function useSurfaceTransition(){
  const interrupted=useRef<{x:number,y:number,alpha:number}>()
  return useCallback((node:Element,direction:number,duration=ms.normal,distance=9)=>{
    const carry=interrupted.current
    interrupted.current=undefined
    if(isReduced())return
    let stationary=distance===0
    for(const [element,animation] of arriving){
      if(node.contains(element))animation.cancel()
      else if(element.contains(node)&&animation.playState==='running')stationary=true
    }
    const x=stationary?0:carry?.x??direction*distance
    const y=stationary?0:carry?.y??(direction?0:5)
    const alpha=carry?.alpha??(stationary?.76:.65)
    const animation=play(node,[
      {opacity:alpha,...(!stationary&&{transform:'translate('+x+'px,'+y+'px)'})},
      {opacity:1,...(!stationary&&{transform:'none'})}
    ],duration)
    if(!animation)return
    arriving.set(node,animation)
    const release=()=>{if(arriving.get(node)===animation)arriving.delete(node)}
    animation.finished.then(release,release)
    return ()=>{
      if(animation.playState==='running'&&!isReduced()){
        // Timing remains readable even if React has already detached the old page.
        const left=1-(animation.effect?.getComputedTiming().progress??0)
        const pose={x:x*left,y:y*left,alpha:1-(1-alpha)*left}
        interrupted.current=pose
        queueMicrotask(()=>{if(interrupted.current===pose)interrupted.current=undefined})
      }
      release()
      animation.cancel()
    }
  },[])
}
