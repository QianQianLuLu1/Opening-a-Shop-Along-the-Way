import {useId,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {Flame,Map,SunMedium} from 'lucide-react'
import {changeAppearance,displayMode,subscribeContrast,useAppearance} from './appearance'
import {useReducedMotion} from './motion'
import {background} from './streets'

const levels=[
  ['realistic','真实','轻度模糊，保留更多地图细节。'],
  ['natural','自然','适度模糊，透出地图的色彩。'],
  ['soft','柔和','加深模糊，让文字和图标更突出。']
] as const

// Reuse the offline streets so previewing a material never opens a second
// map session, reveals a user's locations or changes the workspace topic.
function MaterialPreview(){
  const canvas=useRef<HTMLCanvasElement>(null)
  const [heat,setHeat]=useState(true)
  useLayoutEffect(()=>{
    const el=canvas.current!
    const draw=()=>{
      const w=el.clientWidth,h=el.clientHeight
      const k=Math.max(.64,w/610)
      background(el,w,h,k,w/2-694*k,h/2-619*k,true)
    }
    draw()
    const watch=new ResizeObserver(draw)
    watch.observe(el)
    return ()=>watch.disconnect()
  },[])
  return <div className="material-preview" data-heat={heat}>
    <canvas ref={canvas} aria-hidden="true"/>
    <div role="group" aria-label="材质预览图层" className="preview-layers raised">
      <button type="button" aria-pressed={!heat} onClick={()=>setHeat(false)}><Map size={17}/>街区</button>
      <button type="button" aria-pressed={heat} onClick={()=>setHeat(true)}><Flame size={17}/>热力</button>
    </div>
  </div>
}

export function AppearanceSettings(){
  const id=useId()
  const {material,touchLight,allowTransparency}=useAppearance()
  const mode=useSyncExternalStore(subscribeContrast,displayMode)
  const reduced=useReducedMotion()
  const detail=mode==='contrast'?'已按系统高对比度设置使用实色背景。':
    mode==='unsupported'?'当前浏览器不支持背景模糊，已使用实色背景。':
    mode==='reduced'&&!allowTransparency?'系统已减少透明度。开启通透材质后可预览模糊效果。':
    levels.find(([key])=>key===material)![2]
  return <section className="appearance-settings" aria-labelledby={id}>
    <div className="material-heading">
      <h3 id={id}>高级材质</h3>
      {mode==='reduced'&&<button className="transparency-switch" type="button" role="switch"
        aria-label="启用通透材质" aria-checked={allowTransparency} onClick={()=>changeAppearance({allowTransparency:!allowTransparency})}>
        通透材质<i aria-hidden="true"/>
      </button>}
    </div>
    <MaterialPreview/>
    <div className="material-levels" role="radiogroup" aria-label="材质模糊程度" aria-describedby={id+'-detail'}>
      {levels.map(([key,name])=><label key={key} data-contact="">
        <input type="radio" name={id} value={key} checked={material===key} onChange={()=>changeAppearance({material:key})}/>
        {name}
      </label>)}
    </div>
    <p id={id+'-detail'} aria-live="polite">{detail}</p>
    <button type="button" className="light-switch" role="switch" aria-checked={touchLight}
      aria-labelledby={id+'-light'} aria-describedby={id+'-hint'} onClick={()=>changeAppearance({touchLight:!touchLight})}>
      <SunMedium size={21} aria-hidden="true"/>
      <span><b id={id+'-light'}>点触光感</b>
        <small id={id+'-hint'}>{reduced||mode==='contrast'?'已按系统辅助功能设置暂停光感。':'轻触材质表面，在指尖亮起微光。'}</small>
      </span>
      <i aria-hidden="true"/>
    </button>
  </section>
}
