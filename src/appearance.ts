import {create} from 'zustand'
import {isReduced,subscribeMotion} from './motion'

export type Material='realistic'|'natural'|'soft'
type Appearance={material:Material,touchLight:boolean,allowTransparency:boolean}
const defaults:Appearance={material:'natural',touchLight:true,allowTransparency:false}
const storageKey='shunlu.appearance.v1'

function readAppearance():Appearance{
  try{
    const saved=JSON.parse(localStorage.getItem(storageKey)??'null')
    const material=saved?.material
    return {
      material:material==='realistic'||material==='soft'?material:defaults.material,
      touchLight:typeof saved?.touchLight==='boolean'?saved.touchLight:defaults.touchLight,
      allowTransparency:saved?.allowTransparency===true
    }
  }catch{return defaults}
}

// This store is independent of business data, credentials and the map session.
export const useAppearance=create<Appearance>(readAppearance)
export function changeAppearance(patch:Partial<Appearance>){
  useAppearance.setState(patch)
  try{localStorage.setItem(storageKey,JSON.stringify(useAppearance.getState()))}
  catch{/* A file URL or a private browser may allow in-memory settings only. */}
}

const highContrast=window.matchMedia('(forced-colors: active), (prefers-contrast: more)')
const reduceTransparency=window.matchMedia('(prefers-reduced-transparency: reduce)')
const blurSupported=CSS.supports('backdrop-filter','blur(1px)')||CSS.supports('-webkit-backdrop-filter','blur(1px)')
export const displayMode=()=>highContrast.matches?'contrast':!blurSupported?'unsupported':reduceTransparency.matches?'reduced':'normal'
export function subscribeContrast(update:()=>void){
  const queries=[highContrast,reduceTransparency]
  queries.forEach(query=>query.addEventListener('change',update))
  return ()=>queries.forEach(query=>query.removeEventListener('change',update))
}

// Keep the highlight in the control's own stacking context (including native
// dialogs). No extra children, gesture capture, synthetic clicks or frame loop.
export function installAppearance(){
  const root=document.documentElement
  let active:HTMLElement|undefined
  let expiry=0
  function clear(){
    if(!active)return
    window.clearTimeout(expiry)
    active.removeAttribute('data-lit')
    active.style.removeProperty('--light-x')
    active.style.removeProperty('--light-y')
    active=undefined
  }
  function sync(){
    const {material,touchLight,allowTransparency}=useAppearance.getState()
    root.dataset.material=material
    root.toggleAttribute('data-solid',!blurSupported||highContrast.matches||(reduceTransparency.matches&&!allowTransparency))
    root.dataset.touchLight=touchLight?'on':'off'
    if(!touchLight||isReduced()||highContrast.matches)clear()
  }
  function illuminate(event:MouseEvent){
    if(event.button!==0||isReduced()||highContrast.matches||!useAppearance.getState().touchLight)return
    const target=event.target
    if(!(target instanceof Element))return
    const control=target.closest<HTMLElement>('button, a[href], summary, [data-contact]')
    if(!control?.closest('.raised, [data-surface]')||
      control.closest(':disabled, [aria-disabled=true], [inert], [aria-hidden=true], .leaving, .map-out'))return
    clear()
    const box=control.getBoundingClientRect()
    if(!box.width||!box.height)return
    const percent=(v:number,size:number)=>Math.min(100,Math.max(0,v/size*100))+'%'
    const keyboard=event.type==='click'
    control.style.setProperty('--light-x',keyboard?'50%':percent(event.clientX-box.left,box.width))
    control.style.setProperty('--light-y',keyboard?'50%':percent(event.clientY-box.top,box.height))
    control.setAttribute('data-lit','')
    active=control
    expiry=window.setTimeout(clear,300)
  }
  function press(event:PointerEvent){
    if(event.isPrimary)illuminate(event)
  }
  function keyboard(event:MouseEvent){
    if(event.detail===0&&event.isTrusted)illuminate(event)
  }
  function restore(event:StorageEvent){
    if(event.key===storageKey||event.key===null)useAppearance.setState(readAppearance())
  }
  const unsubscribe=useAppearance.subscribe(sync)
  const contrast=subscribeContrast(sync)
  const motion=subscribeMotion(sync)
  sync()
  window.addEventListener('storage',restore)
  document.addEventListener('pointerdown',press,true)
  document.addEventListener('click',keyboard,true)
  document.addEventListener('pointercancel',clear,true)
  document.addEventListener('visibilitychange',clear)
  return ()=>{
    clear()
    unsubscribe()
    contrast()
    motion()
    window.removeEventListener('storage',restore)
    document.removeEventListener('pointerdown',press,true)
    document.removeEventListener('click',keyboard,true)
    document.removeEventListener('pointercancel',clear,true)
    document.removeEventListener('visibilitychange',clear)
  }
}
