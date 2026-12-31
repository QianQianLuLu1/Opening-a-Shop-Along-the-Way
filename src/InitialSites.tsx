import {useId,useLayoutEffect,useRef,useState} from 'react'
import {ChevronRight,Download,FileUp,MapPinned,Plus,Trash2} from 'lucide-react'
import {ReorderGroup,Reveal,Spinner,useActivity} from './Feedback'
import {parseSiteCSV,replaceSiteDraft,siteErrors,siteId,siteLimit,siteTitle,type SiteDraft,type SiteKind,type SiteRow} from './siteDraft'

type Props={
  scope:string,draft:SiteDraft,errors:ReturnType<typeof siteErrors>,target:number,rent:number,
  invalid:boolean,reading:boolean,onReading:(reading:boolean)=>void
}
const fields={name:'名称',lng:'经度',lat:'纬度',rent:'月租（元）'}
const kinds=['stores','candidates'] as const
const coordinates=['name','lng','lat'] as const

export function InitialSites({scope,draft,errors,target,rent,invalid,reading,onReading}:Props){
  const id=useId()
  const own=draft.candidates.length,stores=draft.stores.length
  const [open,setOpen]=useState(!!(own||stores))
  const [notice,notify]=useState<{kind:SiteKind,message:string,error?:boolean}>()
  const current=useRef<AbortController>()
  const rowIds=useRef(new WeakMap<SiteRow,string>())
  const serial=useRef(0)
  // The visible A/B/S1 codes follow row order. Retain the same DOM input
  // across edits and deletions without adding UI fields to the saved draft.
  function rowId(row:SiteRow){
    let key=rowIds.current.get(row)
    if(!key){key=id+'-row-'+(++serial.current);rowIds.current.set(row,key)}
    return key
  }
  const focusAfter=useRef<string>()
  useLayoutEffect(()=>{
    const target=focusAfter.current
    focusAfter.current=undefined
    if(open&&target)document.getElementById(target)?.focus()
  },[draft,open])
  useActivity(reading)
  useLayoutEffect(()=>()=>{
    if(current.current){current.current.abort();onReading(false)}
  },[onReading])

  function change(kind:SiteKind,rows:SiteRow[]){
    notify(undefined)
    replaceSiteDraft(scope,{...draft,[kind]:rows,
      supplementCandidates:draft.supplementCandidates&&(kind==='stores'||!!rows.length)})
  }
  function add(kind:SiteKind){
    const row={name:'',lng:'',lat:'',rent:''}
    focusAfter.current=rowId(row)+'name'
    change(kind,[...draft[kind],row])
  }
  function remove(kind:SiteKind,index?:number){
    const rows=index===undefined?[]:draft[kind].filter((_,i)=>i!==index)
    const next=index===undefined?undefined:rows[index]??rows[index-1]
    focusAfter.current=next?rowId(next)+'delete':id+kind+'add'
    change(kind,rows)
  }
  async function read(kind:SiteKind,file:File){
    if(current.current)return
    const task=current.current=new AbortController()
    onReading(true)
    notify(undefined)
    try{
      if(file.size>100000)throw Error('文件超过 100 KB。')
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      const rows=await parseSiteCSV(text,kind)
      if(task.signal.aborted)return
      const incoming=siteErrors({...draft,[kind]:rows},kind)
      const bad=incoming[kind].flatMap((reason,i)=>reason?['第 '+(i+2)+' 行'+reason]:[])
      if(bad.length)throw Error(bad.join('\n'))
      change(kind,rows)
      notify({kind,message:'已载入 '+rows.length+' 行，可直接修改。'})
    }catch(e){
      if(!task.signal.aborted)notify({kind,error:true,message:e instanceof TypeError?'请使用 UTF-8 编码的 CSV 文件。':
        e instanceof Error?e.message:'文件读取失败，请重新选择。'})
    }finally{
      if(!task.signal.aborted){current.current=undefined;onReading(false)}
    }
  }

  return <div className="own-sites">
    <button type="button" className="sites-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <MapPinned size={15}/>自有点位
      <small>{invalid?'请检查点位':own||stores?'已有 '+stores+' 家 · 候选 '+own+' 个':'可选 · 手填或导入 CSV'}</small>
      {reading?<Spinner size={14}/>:<ChevronRight size={16}/>}
    </button>
    <fieldset disabled={!open}><Reveal>{open&&<div className="sites-content">
      <small>填入本商圈的高德坐标（GCJ-02）。每份 UTF-8 CSV 不超过 100 KB，校验通过后替换对应列表。</small>
      {kinds.map(kind=>{
        const label=siteTitle[kind],rows=draft[kind]
        const columns:(keyof SiteRow)[]=kind==='stores'?[...coordinates]:[...coordinates,'rent']
        const template='data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+columns.join(',')+'\r\n')
        return <section key={kind} className={'own-list '+kind} aria-label={label}>
          <div className="site-tools">
            <b>{label} <small>{rows.length} / {siteLimit[kind]}{errors[kind].some(Boolean)&&' · 有效 '+errors[kind].filter(e=>!e).length}</small></b>
            <a href={template} download={label+'.csv'} aria-label={'下载'+label+'模板'}><Download size={13}/>模板</a>
            <input type="file" id={id+kind} hidden accept=".csv,text/csv" aria-label={'导入'+label+' CSV'}
              onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void read(kind,file)}}/>
            <button type="button" aria-label={'导入'+label+' CSV'} onClick={()=>document.getElementById(id+kind)?.click()}>
              <FileUp size={14}/>导入</button>
            <button type="button" id={id+kind+'add'} aria-label={'添加'+label} disabled={rows.length>=siteLimit[kind]} onClick={()=>add(kind)}>
              <Plus size={14}/>手填</button>
            {!!rows.length&&<button type="button" aria-label={'清空'+label} onClick={()=>remove(kind)}>清空</button>}
          </div>
          {notice?.kind===kind&&<small className="site-import-result" role={notice.error?'alert':'status'}>{notice.message}</small>}
          <ReorderGroup order={rows.map(rowId)}>{rows.map((row,i)=>{
            const code=siteId(kind,i),prefix=rowId(row),reason=errors[kind][i]
            return <div key={prefix} data-order-id={prefix} className="own-row">
              <b>{code}</b>
              {columns.map(field=><label key={field}>
                {fields[field]}<input id={prefix+field} aria-label={code+' '+fields[field]}
                  autoComplete="off" value={row[field]} inputMode={field==='name'?'text':'decimal'}
                  aria-invalid={!!reason} aria-describedby={reason?prefix+'error':undefined}
                  placeholder={field==='rent'&&Number.isFinite(rent)?'默认 '+rent:''}
                  onChange={e=>{
                    const next={...row,[field]:e.target.value}
                    rowIds.current.set(next,prefix)
                    change(kind,rows.map((item,j)=>j===i?next:item))
                  }}
                  onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/>
              </label>)}
              <button type="button" id={prefix+'delete'} aria-label={'删除 '+code} onClick={()=>remove(kind,i)}>
                <Trash2 size={14}/></button>
              {reason&&<small role="alert" id={prefix+'error'}>{code} · {reason}</small>}
            </div>
          })}</ReorderGroup>
        </section>
      })}
      {!!own&&<>
        <label className="site-supplement"><input type="checkbox" checked={draft.supplementCandidates}
          onChange={e=>replaceSiteDraft(scope,{...draft,supplementCandidates:e.target.checked})}/>用高德自动补充候选点</label>
        <small>{draft.supplementCandidates?'按高级设置的目标总数补充，保留全部自有点位。':'仅使用自有候选点。'}
          月租留空时使用高级设置的默认值，填 0 表示免租。</small>
      </>}
      <small>预计自有候选 {own} 个，高德最多补充 {target-own} 个。草稿仅在本页面保留，分析成功后清除。</small>
    </div>}</Reveal></fieldset>
  </div>
}
