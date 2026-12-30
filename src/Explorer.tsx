import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowLeft,Bookmark,ChevronDown,ChevronLeft,ChevronRight,LocateFixed,MapPin,Search,SlidersHorizontal,X} from 'lucide-react'
import type {AMapSession} from './amap'
import {ui,useApp} from './store'
import {allPoints,currentPlan,distance,profileFor,type Data,type Point} from './types'
import {coord,pointAt,type Coordinate,type Pair} from './mapScene'
import {categories,identical,searchPage,suggestions,validPolygon,type Item,type Query,type Results} from './poi'
import {DrawRegion,SearchOverlays,type Drawing,type Projection} from './ExploreMap'
import {PlaceDetails} from './Online'
import {ChangeMark,ReorderGroup,Segments,Spinner,StateSwap} from './Feedback'
import {ms,play} from './motion'
import {useExit} from './MotionUI'

type Props=Projection&{data:Data,session?:AMapSession,width:number,height:number,fly:(p:Coordinate,close?:boolean)=>void,close:()=>void,closing:boolean}
type Area='city'|'nearby'|'viewport'|Drawing
const areas=[['city','城市'],['nearby','周边'],['viewport','视野'],['box','矩形'],['polygon','多边形']] as const
const blank:Pair[]=[]
const maxObserved=100

export function Explorer({data,session,width,height,screen,toGeo,fly,close,closing}:Props){
 const {network:n}=data
 const demo=n.source==='demo',profile=profileFor(n)
 const {focus,config,run,show,busy,pending,toast,tour}=useApp()
 const readOnly=busy||pending||!!tour
 const [word,setWord]=useState(profile.rival)
 const [types,setTypes]=useState('')
 const [area,setArea]=useState<Area>('city')
 const [region,setRegion]=useState<Pair[]>(blank),[drawing,setDrawing]=useState<Drawing>()
 const [centre,setCentre]=useState(focus?.site||currentPlan(data).ids[0]||n.candidates[0]?.id||'')
 const [radius,setRadius]=useState(500)
 const [busySearch,setBusy]=useState(false),[error,setError]=useState('')
 const [result,setResult]=useState<Results>()
 const [candidates,setCandidates]=useState<string[]>([])
 const [typing,setTyping]=useState(false),[advanced,setAdvanced]=useState(false)
 const [brand,setBrand]=useState(''),[rating,setRating]=useState(0)
 const [hours,setHours]=useState(''),[order,setOrder]=useState<'near'|'rating'|'original'>('near')
 const [chosen,choose]=useState<Item>(),[watch,setWatch]=useState(false)
 const [linked,link]=useState<string>()
 const [located,setLocated]=useState<Item>()
 const [minimised,setMinimised]=useState(false)
 const panel=useRef<HTMLElement>(null)
 const scroller=useRef<HTMLDivElement>(null)
 const listPosition=useRef<{id:string,top:number}>()
 const previousHeight=useRef(0)
 const content=useExit(minimised?undefined:true,ms.normal)
 const search=useRef<AbortController>()
 const last=useRef<Query>()
 const center=useMemo(()=>n.candidates.find(p=>p.id===centre)??(n.center?pointAt(n.center):n.candidates[0]),[n,centre])
 const observed=useMemo(()=>n.competitors.filter(p=>p.observed),[n])
 const active=chosen&&observed.find(p=>identical(chosen,p))
 const priority=useMemo(()=>{
   const list=watch?observed:(result?.items??[]).filter(p=>{
    // Keep the selected marker visible until returning to the filtered list.
    if(chosen===p)return true
    const matchesBrand=!brand.trim()||p.brand?.toLowerCase().includes(brand.trim().toLowerCase())
    const matchesHours=!hours||!!p.hours&&(hours==='known'||/24小时|24h|00:00.?(?:-|至|~).?(?:24:00|23:59)/i.test(p.hours))
    return matchesBrand&&matchesHours&&(!rating||(p.rating??-1)>=rating)
   })
   if(order==='near'&&center)return list.slice().sort((a,b)=>distance(center,a)-distance(center,b))
   if(order==='rating')return list.slice().sort((a,b)=>(b.rating??-1)-(a.rating??-1))
   return list
 },[brand,rating,hours,order,result,watch,center,observed,chosen])
 const resultIds=useMemo(()=>priority.map(item=>item.id),[priority])
 useLayoutEffect(()=>{
   if(panel.current)panel.current.inert=closing
   return ()=>{search.current?.abort()}
 },[closing])
 useEffect(()=>{
   setCandidates([])
   if(closing||!typing||!word.trim()||demo||!session?.A.AutoComplete)return
   const abort=new AbortController()
   const timeout=window.setTimeout(()=>{
     suggestions(session,n.city,word.trim(),abort.signal).then(names=>{
       if(!abort.signal.aborted)setCandidates(names)
     }).catch(()=>{})
   },320)
   return ()=>{clearTimeout(timeout);abort.abort()}
 },[word,typing,n.city,demo,session,closing])
 useEffect(()=>{
   if(closing)return
   const escape=(e:KeyboardEvent)=>{
    if(e.key!=='Escape')return
    if(drawing)setDrawing(undefined)
    else if(chosen)choose(undefined)
    else if(candidates.length)setTyping(false)
    else close()
   }
   const frame=session?.frame.document
   document.addEventListener('keydown',escape)
   frame?.addEventListener('keydown',escape)
   return ()=>{
     document.removeEventListener('keydown',escape)
     frame?.removeEventListener('keydown',escape)
   }
 },[drawing,chosen,candidates.length,close,session,closing])
 // Observe only the floating panel. Map projection changes do not need a
 // layout read. During a reversal start at the visible, partly expanded size.
 useLayoutEffect(()=>{
   const el=panel.current
   if(!el){previousHeight.current=0;return}
   const height=el.offsetHeight,from=previousHeight.current
   const resize=from&&Math.abs(height-from)>2?play(el,[
     {height:from+'px',maxHeight:from+'px'},
     {height:height+'px',maxHeight:height+'px'}
   ],ms.normal):undefined
   const measure=()=>{previousHeight.current=el.offsetHeight}
   const observer=new ResizeObserver(measure)
   observer.observe(el)
   measure()
   return ()=>{observer.disconnect();resize?.cancel()}
 },[drawing,minimised,chosen?.id,advanced,watch,result?.page,error])
 useLayoutEffect(()=>{
   const el=scroller.current,pos=listPosition.current
   if(!el)return
   el.inert=minimised
   if(!pos||minimised)return
   if(chosen){
     el.scrollTop=0
     panel.current?.querySelector<HTMLButtonElement>('header button')?.focus({preventScroll:true})
   }else{
     const item=Array.from(el.querySelectorAll<HTMLButtonElement>('.poi-results button')).find(b=>b.dataset.place===pos.id)
     el.scrollTop=pos.top
     const focus=item??panel.current?.querySelector<HTMLButtonElement>('header button')
     focus?.focus({preventScroll:true})
     listPosition.current=undefined
   }
   const swap=play(el,[{opacity:.55,transform:'translateX('+(chosen?9:-9)+'px)'},{opacity:1,transform:'none'}],ms.normal)
   return ()=>swap?.cancel()
 },[chosen?.id,minimised])
 function clear(){
   search.current?.abort()
   setBusy(false);choose(undefined);setError('');setResult(undefined);link(undefined)
   setTyping(false);last.current=undefined
 }
 function resetFilter(){setBrand('');setRating(0);setHours('');setOrder('near')}
 function changeArea(a:Area){
   setArea(a);setRegion(blank);clear()
   if(a==='box'||a==='polygon')setDrawing(a)
 }
 function select(p:Item){
   if(!chosen)listPosition.current={id:p.id,top:scroller.current?.scrollTop??0}
   setLocated(p);setError('');link(undefined)
   setTyping(false);choose(p);setMinimised(false);fly(p,true)
 }
 async function find(page=1,keywords=word.trim()){
   setTyping(false);setError('');choose(undefined);setWatch(false);link(undefined)
   if(!keywords&&!types&&!demo){setError('填写关键词或选择一个类别。');return}
   const polygon=area==='viewport'?[[0,0],[width,0],[width,height],[0,height]].map(([x,y])=>coord(toGeo(x,y))):region
   if((area==='box'||area==='polygon')&&!polygon.length){setDrawing(area);return}
   if(polygon.length&&!validPolygon(polygon)){setError('请缩小视野或重绘检索范围。');return}
   const query:Query={...(last.current??{city:n.city,keywords,types,page,size:10,polygon,radius,
     center:area==='nearby'?coord(center):undefined}),page}
   last.current=query
   search.current?.abort()
   const controller=search.current=new AbortController()
   setResult(undefined);setBusy(true)
   try{
     const next=await searchPage(n,session,query,controller.signal)
     if(!controller.signal.aborted)setResult(next)
   }catch(e){
     if(!controller.signal.aborted)setError(e instanceof Error?e.message:'地点搜索失败，请重试。')
   }finally{
     if(!controller.signal.aborted)setBusy(false)
   }
 }
 function watchPoint(p:Item){
   if(readOnly||useApp.getState().data!==data)return
   if(!active&&observed.length>=maxObserved){setError('观察名单最多保留 100 个地点。');return}
   const next=active?n.competitors.filter(x=>x!==active):[...n.competitors,makePoint(p,'W',true)]
   ui({data:{...data,network:{...n,competitors:next}}})
   toast(active?'已移出观察名单':'已加入观察名单，评分保持不变','success')
   if(watch&&active)choose(undefined)
 }
 function makePoint(p:Item,prefix:string,observed=false):Point{
   const used=new Set(allPoints(n).map(x=>x.id))
   let i=1
   while(used.has(prefix+i))i++
   const {entrance,exit,detail,sampledBy,group,...rest}=p
   return {...rest,id:prefix+i,observed,rent:0}
 }
 function add(p:Item,role:'candidate'|'store'){
   if(readOnly||useApp.getState().data!==data)return
   const prior=[...n.candidates,...n.stores].find(x=>identical(x,p)||distance(x,p)<5)
   if(prior){setError('该地点与 '+prior.id+' 重合，请选择其他位置。');return}
   if(role==='candidate'){
     const id='ABCDEFGHIJKLMNOPQRST'.split('').find(ch=>!n.candidates.some(x=>x.id===ch))
     if(!id){setError('候选点已达 20 个。');return}
     close()
     ui({temp:{...makePoint(p,''),id,rent:demo?25000:config?.amap?.options.rent??25000}})
     show('add')
   }else{
     if(n.stores.length>=40){setError('已有门店已达 40 家。');return}
     close()
     void run({source:'import',network:{...n,stores:[...n.stores,makePoint(p,'S')]}})
   }
 }
 if(drawing)return closing?null:<DrawRegion mode={drawing} toGeo={toGeo} onComplete={shape=>{
   setDrawing(undefined);setRegion(shape)
   if(!shape.length)setArea('city')
 }}/>
 const boundary=watch?blank:area==='viewport'?last.current?.polygon??blank:region
 const otherFilters=!!(brand||rating||hours||order!=='near')

 return <>
  {!closing&&<SearchOverlays items={priority} selected={chosen} anchor={located} select={select} session={session}
    linked={linked} link={link} screen={screen} boundary={boundary} nearby={!watch&&area==='nearby'?center:undefined} radius={radius}/>}
  <section ref={panel} className={'poi-panel raised'+(chosen?' poi-detail':'')+(minimised?' minimised':'')+(closing?' map-out':'')} aria-label="地点探索" aria-hidden={closing||undefined}>
   <header>
     {chosen?<button aria-label="返回检索列表" onClick={()=>{choose(undefined);setError('');setMinimised(false)}}><ArrowLeft size={17}/>返回列表</button>:<>
       <button aria-pressed={!watch} onClick={()=>setWatch(false)}>地点检索</button>
       <button aria-pressed={watch} onClick={()=>{setTyping(false);setWatch(true);setError('')}}><Bookmark size={14}/>观察 {observed.length}</button>
     </>}
     <button aria-expanded={!minimised} aria-label={minimised?'展开地点面板':'收起地点面板'} onClick={()=>setMinimised(!minimised)}><ChevronDown size={17}/></button>
     <button aria-label="关闭地点探索" onClick={close}><X size={17}/></button>
   </header>
   <div ref={scroller} className="poi-scroll" hidden={!content.item} aria-hidden={minimised}>
   {chosen?<div className="poi-place">
     <h3>{chosen.name}</h3>
     <p>{demo&&(chosen.category||chosen.group||'地点')+' · '}距参考点 {distance(located??chosen,center)} 米</p>
     {demo?<>{chosen.address&&<p>{chosen.address}</p>}
       {(chosen.brand||chosen.rating!=null||chosen.hours)&&<p>{[chosen.brand,chosen.rating!=null?chosen.rating+' 分':'',chosen.hours].filter(Boolean).join(' · ')}</p>}
     </>:<PlaceDetails key={chosen.id} point={chosen} closing={closing} onPreview={(next,move)=>{
       setLocated(next)
       if(move)fly(next,true)
       else if(!watch){
         // Refresh only this page's attributes. A preview never moves the POI
         // used for search distance, deduplication and scope checks.
         const enriched={...next,lng:chosen.lng,lat:chosen.lat,anchor:chosen.anchor}
         choose(enriched)
         setResult(page=>page&&{...page,items:page.items.map(p=>p===chosen?enriched:p)})
       }
     }}/>}
     <div className="poi-actions">
      <button disabled={readOnly} onClick={()=>add(located??chosen,'candidate')}>加入候选</button>
      <button disabled={readOnly} onClick={()=>add(located??chosen,'store')}>加入已有店</button>
      <button disabled={readOnly} aria-pressed={!!active} onClick={()=>watchPoint(located??chosen)}><StateSwap stateKey={active?'on':'off'}>{active?'移出观察':'加入观察'}</StateSwap></button>
     </div>
     <small>{tour?'演示期间可浏览地点，退出演示后可修改选区。':'观察名单仅供复查。新位置需核实入口、租金与可租状态。'}</small>
    </div>:<>
    {!watch&&<form onSubmit={e=>{e.preventDefault();last.current=undefined;void find()}}>
      <div className="poi-search">
       <input aria-label="地点关键词" value={word} maxLength={80} placeholder="地点、品牌或业态" autoComplete="off"
        onChange={e=>{clear();setWord(e.target.value);setTyping(true)}}/>
       <button aria-label="执行地点检索" aria-busy={busySearch} disabled={busySearch}><StateSwap stateKey={busySearch?'busy':'ready'}>{busySearch?<Spinner size={16}/>:<Search size={16}/>}</StateSwap>搜索</button>
      </div>
      {candidates.length>0&&<div className="poi-tips">{candidates.map(x=><button type="button" key={x} onClick={()=>{
        clear();setWord(x);void find(1,x)
      }}><MapPin size={14}/>{x}</button>)}</div>}
      <Segments selection={area} className="poi-areas" aria-label="地点搜索范围">
       {areas.map(([a,title])=><button type="button" key={a} aria-pressed={area===a} onClick={()=>changeArea(a)}>{title}</button>)}
      </Segments>
      {area==='nearby'&&<div className="poi-selects">
        <select value={centre} aria-label="检索中心" onChange={e=>{clear();setCentre(e.target.value)}}>
         {n.center&&<option value="">商圈中心</option>}
         {n.candidates.map(p=><option value={p.id} key={p.id}>{p.id} · {p.name}</option>)}
        </select>
        <select value={radius} aria-label="检索半径" onChange={e=>{clear();setRadius(+e.target.value)}}>
         {[300,500,800,1000,1500,2500].map(v=><option key={v} value={v}>{v} 米</option>)}
        </select>
        <button type="button" aria-label="定位检索中心" onClick={()=>fly(center)}><LocateFixed size={16}/></button>
      </div>}
      <div className="poi-selects">
       <select aria-label="地点类别" value={types} onChange={e=>{clear();setTypes(e.target.value)}}>
        {categories.map(([k,name])=><option key={k} value={k}>{name}</option>)}
       </select>
       <button type="button" aria-expanded={advanced} className={otherFilters?'filtered':''} onClick={()=>setAdvanced(!advanced)}>
         <SlidersHorizontal size={14}/>本页筛选{otherFilters?' · 已选':''}</button>
      </div>
      {advanced&&<div className="poi-advanced">
        <input aria-label="筛选品牌" value={brand} placeholder="品牌名" onChange={e=>setBrand(e.target.value)} maxLength={80}/>
        <select value={rating} aria-label="最低评分" onChange={e=>setRating(+e.target.value)}>
         <option value={0}>不限评分</option>{[3,3.5,4,4.5].map(x=><option key={x} value={x}>{x} 分以上</option>)}
        </select>
        <select aria-label="营业时段" value={hours} onChange={e=>setHours(e.target.value)}>
         <option value="">不限时段</option><option value="known">有营业时间</option><option value="all">全天营业</option>
        </select>
        <select aria-label="结果排序" value={order} onChange={e=>setOrder(e.target.value as typeof order)}>
          <option value="near">距离优先</option><option value="rating">高分优先</option><option value="original">原始顺序</option>
        </select>
        <small>仅筛选本页已返回的字段。</small><button type="button" onClick={resetFilter}>清空筛选</button>
      </div>}
    </form>}
    {watch?<p>本次选区的观察名单，单独保存，不参与竞争评分。</p>:result?
     <div className="poi-summary" role="status">{result.service} · 本页 <ChangeMark value={priority.length}>{priority.length}</ChangeMark> 处<br/>距离参考点为 {centre||'商圈中心'}</div>:
     <p>{demo?'在本机合成样本中检索。':'在'+n.city+'检索高德地点。输入联想和搜索都会向高德发送关键词并占用额度。'}{region.length?'已选好范围，点击搜索查看结果。':area==='viewport'?'移动地图后点击搜索。':'可输入关键词，也可清空后选择类别。'}</p>}
    {!busySearch&&!priority.length&&(watch||result)&&<p>{watch?'还没有加入观察的地点。':otherFilters&&result?.items.length?'当前筛选无匹配，可清空筛选。':'没有匹配地点，试试扩大范围。'}</p>}
    <ReorderGroup className="poi-results" order={resultIds}>{priority.map((p,i)=><button key={p.id} data-place={p.id} data-order-id={p.id}
      data-linked={linked===p.id||undefined} onPointerEnter={e=>{if(e.pointerType!=='touch')link(p.id)}} onPointerLeave={()=>link(undefined)}
      onFocus={()=>link(p.id)} onBlur={()=>link(undefined)} onClick={()=>select(p)}>
      <b>{i+1}</b><span>{p.name}<small>{p.address||p.category||p.group||n.area}{p.rating!=null?' · '+p.rating+' 分':''}</small></span>
      <small>{distance(p,center)} 米</small>
    </button>)}</ReorderGroup>
    {result&&!watch&&(result.page>1||result.more)&&<div className="poi-pages">
      <button disabled={result.page===1} onClick={()=>void find(result.page-1)}><ChevronLeft size={14}/>上一页</button>
       第 {result.page} 页
      <button disabled={!result.more} onClick={()=>void find(result.page+1)}>下一页<ChevronRight size={14}/></button>
    </div>}
   </>}
   {error&&<p className="notice" role="alert">{error}</p>}
   </div>
  </section>
 </>
}
