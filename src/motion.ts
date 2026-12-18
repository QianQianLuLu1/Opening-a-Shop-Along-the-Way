import {useLayoutEffect, useRef, useSyncExternalStore} from 'react'
import type {RefObject} from 'react'

const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
export function isReduced(){return preference.matches}
export function subscribeMotion(notify:()=>void){
  preference.addEventListener('change',notify)
  return ()=>preference.removeEventListener('change',notify)
}
export function useReducedMotion(){return useSyncExternalStore(subscribeMotion,isReduced,isReduced)}

// Measure only after selection or layout changes. Offsets stay relative to
// the strip even when it scrolls, or a parent is animating into view.
export function useIndicator<T extends HTMLElement>(selection:string|number){
  const ref=useRef<T>(null)
  useLayoutEffect(()=>{
    const bar=ref.current!
    function measure(){
      const active=bar.querySelector<HTMLElement>(':scope > :is([aria-pressed=true],[aria-current=page])')
      if(!active?.offsetWidth)return
      bar.style.setProperty('--active-x',active.offsetLeft+'px')
      bar.style.setProperty('--active-width',active.offsetWidth+'px')
    }
    const watch=new ResizeObserver(measure)
    watch.observe(bar)
    bar.querySelectorAll('button').forEach(button=>watch.observe(button))
    measure()
    return ()=>watch.disconnect()
  },[selection])
  return ref
}

// Normalized damped release. Keep the small overshoot for spatial motion only.
export function springEase(t:number){
  if(t<=0 || t>=1) return t<=0?0:1
  return 1-Math.exp(-7*t)*(Math.cos(6*t)+7/6*Math.sin(6*t))
}

export function play(el:Element|null, frames:Keyframe[], duration=240, easing='cubic-bezier(.2,.75,.2,1)',delay=0){
  if(!el || isReduced() || !el.animate) return
  const animation=el.animate(frames,{duration,easing,delay,fill:'backwards'})
  const stop=()=>animation.cancel()
  const release=()=>preference.removeEventListener('change',stop)
  preference.addEventListener('change',stop)
  animation.finished.then(release,release)
  return animation
}

// Keep the last rendered position when a second reorder interrupts the first.
export function useCardLayout(parent:RefObject<HTMLElement>,identity:string){
  type Slot={top:number,left:number,node:HTMLElement}
  const previous=useRef(new Map<string,Slot>())
  const running=useRef(new Map<string,Animation>())
  const outgoing=useRef(new Set<HTMLElement>())
  const reduced=useReducedMotion()
  useLayoutEffect(()=>{
    const root=parent.current
    if(!root)return
    const next=new Map<string,Slot>()
    const active=new Map<string,Animation>()
    const container=root.parentElement!
    const bounds=container.getBoundingClientRect()
    const offsetY=bounds.top-container.scrollTop
    outgoing.current.forEach(node=>node.remove())
    outgoing.current.clear()
    for(const el of root.querySelectorAll<HTMLElement>('[data-site-id]')){
      const id=el.dataset.siteId!
      const prev=previous.current.get(id)
      const box=el.getBoundingClientRect()
      const fromY=box.top-offsetY,fromX=box.left-bounds.left
      running.current.get(id)?.cancel()
      const rect=el.getBoundingClientRect()
      const top=rect.top-offsetY,left=rect.left-bounds.left
      next.set(id,{top,left,node:el})
      if(reduced||!rect.height)continue
      const dy=prev?Math.min(64,Math.max(-64,prev.top-top+fromY-top)):10
      const dx=prev?prev.left-left+fromX-left:0
      if(!prev||Math.abs(dy)+Math.abs(dx)>1){
        const anim=play(el,[
          {transform:'translate('+dx+'px,'+dy+'px)',opacity:prev?1:.25},
          {transform:'translate(0,0)',opacity:1}
        ],320,undefined,prev?0:Math.min(5,next.size-1)*32)
        if(anim)active.set(id,anim)
      }
    }
    // Removed cards must never remain clickable, focusable or selectable.
    if(!reduced&&root.clientWidth){
      for(const [id,slot] of previous.current){
        if(next.has(id)||slot.top<container.scrollTop-145||slot.top>container.scrollTop+container.clientHeight)continue
        const ghost=slot.node.cloneNode(true) as HTMLElement
        ghost.inert=true
        ghost.setAttribute('aria-hidden','true')
        ghost.removeAttribute('data-site-id')
        ghost.className='departing-card'+(slot.node.classList.contains('selected')?' selected':'')
        Object.assign(ghost.style,{top:slot.top+'px',left:slot.left+'px',width:root.clientWidth+'px'})
        container.appendChild(ghost)
        outgoing.current.add(ghost)
        const fade=play(ghost,[{opacity:.65,transform:'scale(1)'},{opacity:0,transform:'scale(.96)'}],155)
        const clear=()=>{ghost.remove();outgoing.current.delete(ghost)}
        if(fade)fade.finished.then(clear,clear)
        else clear()
      }
    }
    for(const [id,a] of running.current)if(!active.has(id))a.cancel()
    running.current=active
    previous.current=next
  },[identity,reduced,parent])
  useLayoutEffect(()=>()=>{running.current.forEach(a=>a.cancel());outgoing.current.forEach(node=>node.remove())},[])
}

