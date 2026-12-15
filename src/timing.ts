import {isReduced,subscribeMotion} from './motion'

// Start the visual clock with the action. Only successful results wait for the
// remainder. Callers recheck request ownership after awaiting the returned gate.
export function presentation(ms:number, signal?:AbortSignal, start=performance.now()){
  const deadline=start+(isReduced()||document.hidden?0:ms)
  return ()=>{
    const remaining=deadline-performance.now()
    if(remaining<=0||signal?.aborted||isReduced()||document.hidden)return Promise.resolve()
    return new Promise<void>(resolve=>{
      const finish=()=>{
        clearTimeout(timer)
        unsubscribe()
        signal?.removeEventListener('abort',finish)
        document.removeEventListener('visibilitychange',finish)
        resolve()
      }
      const timer=window.setTimeout(finish,Math.ceil(remaining))
      const unsubscribe=subscribeMotion(finish)
      signal?.addEventListener('abort',finish)
      document.addEventListener('visibilitychange',finish)
    })
  }
}

// The standalone engine is synchronous. Let the browser paint the pending UI
// before doing that work, with a timer fallback for throttled/hidden frames.
export function beforeLocalWork(signal?:AbortSignal){
  if(document.hidden||isReduced()||signal?.aborted)return Promise.resolve()
  return new Promise<void>(resolve=>{
    const finish=()=>{
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      signal?.removeEventListener('abort',finish)
      resolve()
    }
    let frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(finish)})
    const timer=window.setTimeout(finish,80)
    signal?.addEventListener('abort',finish)
  })
}
