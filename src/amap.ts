// Only safe, local messages leave this adapter. SDK errors can contain request URLs.
export class OnlineError extends Error {
  constructor(message:string,readonly code:string='network',readonly field?:string){super(message)}
  get needsConfig(){return this.code==='config'||this.code==='auth'}
}

export interface MapWindow extends Window {
  Array:ArrayConstructor
  JSON:JSON
  loadMapSDK:(key:string)=>Promise<any>
  loadCoverage:(key:string)=>Promise<any>
}

type Coordinate={lng:number,lat:number}
export type AMapSession={map:any,A:any,frame:MapWindow,three:boolean,buildings?:any,view:MapViewport,coverage:()=>Promise<any>}
export interface MapViewport {
  project:(point:Coordinate)=>{x:number,y:number}
  unproject:(x:number,y:number)=>Coordinate
  fit:(points:Coordinate[],immediate:boolean,padding?:number[],maxZoom?:number)=>void
}

// AMap uses instanceof Array for some inputs. An array from the workbench
// fails that check inside the iframe, even if its coordinates are valid.
function viewport(map:any,A:any,arrays:ArrayConstructor):MapViewport{
  const position=({lng,lat}:Coordinate)=>arrays.of(lng,lat)
  return {
    project:point=>map.lngLatToContainer(position(point)),
    unproject:(x,y)=>map.containerToLngLat(new A.Pixel(x,y)),
    fit(points,immediate,padding=[128,52,90,52],maxZoom=16){
      const markers=arrays.from(points,p=>new A.Marker({position:position(p)}))
      if(markers.length)map.setFitView(markers,immediate,arrays.from(padding),maxZoom)
    }
  }
}

function mapError(reason:unknown){
  if(reason instanceof OnlineError)return reason
  const raw=typeof reason==='string'?reason:String((reason as any)?.info??(reason as any)?.message??'')
  if(/INVALID_USER_SCODE|INVALID_USER_SIGNATURE|1000[78]/i.test(raw))
    return new OnlineError('高德安全密钥校验失败，请确认它与 JS API Key 配套。','auth','securityCode')
  if(/INVALID_USER_DOMAIN|10006/i.test(raw))
    return new OnlineError('当前域名未获授权，请检查 JS API Key 的域名白名单。','auth','jsKey')
  if(/INVALID_USER_KEY|USERKEY_PLAT_NOMATCH|USER_KEY_RECYCLED|1000[19]|10013/i.test(raw))
    return new OnlineError('JS API Key 无效或类型不符，请使用 Web 端（JS API）Key。','auth','jsKey')
  if(/PRIVILEGES|NO_EFFECTIVE_INTERFACE|10012|10041/i.test(raw))
    return new OnlineError('JS 地图权限不足或已过期，请检查高德控制台授权。','auth','jsKey')
  if(/OVER_LIMIT|QPS|EXCEEDED|TOO_FREQUENT/i.test(raw))
    return new OnlineError('JS 地图调用受限，请核对账号配额后重试。','quota')
  return new OnlineError('高德地图未通过核验，请检查网络、JS API Key、配套安全密钥和域名白名单。','map')
}

// A base layer can finish loading even if the service proxy has a wrong jscode.
// Check one signed JS service request as well as the actual map completion event.
export function openMap(host:HTMLElement,key:string,center:[number,number],signal:AbortSignal,animate:boolean){
  return new Promise<AMapSession>((resolve,reject)=>{
    signal.throwIfAborted()
    const frame=document.createElement('iframe')
    frame.title='高德在线地图'
    frame.style.cssText='display:block;border:0;width:100%;height:100%'
    let map:any,disposed=false,ready=false
    function dispose(){
      if(disposed)return
      disposed=true
      clearTimeout(timer)
      try{map?.destroy()}finally{frame.remove()}
    }
    function fail(error:unknown){
      if(disposed||ready)return
      dispose()
      reject(mapError(error))
    }
    const timer=window.setTimeout(()=>fail(new OnlineError('高德地图加载超时，请检查网络和地图授权后重试。','map')),20000)
    signal.addEventListener('abort',()=>{dispose();reject(signal.reason)},{once:true})
    frame.onerror=fail
    frame.onload=async()=>{
      if(disposed||map)return
      try {
        const w=frame.contentWindow as MapWindow
        const A=await w.loadMapSDK(key)
        if(disposed)return
        const location=w.Array.from(center)
        let three=false,buildings:any
        try{
          const gl=w.document.createElement('canvas').getContext('webgl')
          three=!!gl
          gl?.getExtension('WEBGL_lose_context')?.loseContext()
        }catch{/* The JS API can still use the flat view. */}
        const create=(spatial:boolean)=>new A.Map('map',{zoom:15,mapStyle:'amap://styles/whitesmoke',
          viewMode:spatial?'3D':'2D',pitch:spatial?50:0,rotation:spatial?-15:0,
          showBuildingBlock:!A.Buildings,rotateEnable:spatial,pitchEnable:spatial,zooms:w.Array.of(3,20),
          center:location,showIndoorMap:false,animateEnable:animate,resizeEnable:true})
        try{map=create(three)}catch(error){
          const graphicsFailure=/webgl|context lost|3d|render|gpu/i.test(String((error as Error)?.message??error))
          if(!three||!graphicsFailure||mapError(error).code!=='map')throw error
          three=false;map=create(false)
        }
        await Promise.all([
          new Promise<void>(done=>map.on('complete',()=>done())),
          new Promise<void>((done,error)=>new A.Geocoder().getAddress(location,(status:string,result:any)=>{
            if(status==='complete'&&result?.info==='OK')done()
            else error(result)
          }))
        ])
        if(disposed)return
        if(three&&map.getPitch&&map.getPitch()===0)three=false
        if(three&&A.Buildings){
          try{
            buildings=new A.Buildings({zooms:w.Array.of(17,20),heightFactor:1,zIndex:11})
            map.add(buildings)
          }catch{buildings=undefined;map.setFeatures?.(w.Array.of('bg','road','point','building'))}
        }
        if(A.Scale&&map.addControl)map.addControl(new A.Scale({position:'LB',offset:new A.Pixel(10,34)}))
        clearTimeout(timer)
        ready=true
        resolve({map,A,frame:w,three,buildings,view:viewport(map,A,w.Array),coverage:()=>w.loadCoverage(key)})
      }catch(error){fail(error)}
    }
    frame.src='/amap.html'
    host.appendChild(frame)
  })
}

export async function testMap(key:string,signal:AbortSignal){
  const host=document.createElement('div')
  host.style.cssText='position:fixed;left:-500px;top:0;width:400px;height:300px;visibility:hidden'
  host.setAttribute('aria-hidden','true')
  document.body.appendChild(host)
  const probe=new AbortController()
  const abort=()=>probe.abort()
  signal.addEventListener('abort',abort,{once:true})
  try{
    signal.throwIfAborted()
    // Fixed diagnostic location. Never send a user's synthetic points to AMap.
    await openMap(host,key,[120.215,30.246],probe.signal,false)
  }finally{
    signal.removeEventListener('abort',abort)
    probe.abort()
    host.remove()
  }
}
