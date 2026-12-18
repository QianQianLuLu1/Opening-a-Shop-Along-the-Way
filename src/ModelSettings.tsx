import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react'
import {CheckCircle2,ChevronDown,Eye,EyeOff,KeyRound} from 'lucide-react'
import {BusyLabel,useActivity} from './Feedback'
import {KeyStorageSettings,sourceLabel,storageNote} from './KeyStorageSettings'
import type {useApp} from './store'
import type {ModelInput} from './types'

type State=ReturnType<typeof useApp.getState>
type Props={state:State,closing:boolean,active:boolean,onBusy:(busy:boolean)=>void}
type Action='test'|'save'|'clear'
const providers=[
 {id:'qwen',name:'通义千问',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-plus'},
 {id:'deepseek',name:'DeepSeek',baseUrl:'https://api.deepseek.com/v1',model:'deepseek-chat'},
 {id:'openai',name:'OpenAI',baseUrl:'https://api.openai.com/v1',model:'gpt-4o-mini'},
 {id:'custom',name:'自定义',baseUrl:'',model:''}
]

// A saved key is never copied back to the browser, including when changing providers.
function draftFor({baseUrl,model}:Pick<ModelInput,'baseUrl'|'model'>):ModelInput{
 return {baseUrl,model,apiKey:''}
}

type SecretProps={title:string,value:string,error?:string,onChange:(s:string)=>void,maxLength?:number}
export function SecretField({title,value,error,onChange,maxLength}:SecretProps){
 const id=useId()
 const [visible,setVisible]=useState(false)
 const action=(visible?'隐藏':'显示')+title
 return <div className="online-secret">
  <label htmlFor={id}>{title}</label>
  <div>
   <input id={id} type={visible?'text':'password'} autoComplete="off" autoCapitalize="none" spellCheck={false}
     value={value} maxLength={maxLength} aria-invalid={!!error} aria-describedby={error}
     placeholder={'请输入'+title} onChange={e=>onChange(e.target.value)}/>
   <button type="button" title={action} aria-label={action} aria-pressed={visible} onClick={()=>setVisible(!visible)}>
    {visible?<EyeOff size={16}/>:<Eye size={16}/>}
   </button>
  </div>
 </div>
}

function validate(input:ModelInput){
 const errors:Partial<Record<keyof ModelInput,string>>={}
 if(!input.model||/\s/.test(input.model))errors.model='请填写不含空格的模型名称。'
 try{
  const url=new URL(input.baseUrl)
  if(url.protocol!=='https:'||url.username||url.password||/[\s?#\\]/.test(input.baseUrl))
   errors.baseUrl='请填写公网 HTTPS 地址，去掉账号、密码、查询参数和片段。'
  else if(/\/chat\/completions\/*$/i.test(url.pathname))
   errors.baseUrl='请去掉地址末尾的 /chat/completions。'
 }catch{errors.baseUrl='请填写完整的公网 HTTPS 地址。'}
 if(!/^[\x21-\x7e]+$/.test(input.apiKey))errors.apiKey='请填写 API Key，仅可使用不含空格的半角可见字符。'
 return errors
}

export function ModelSettings({state,closing,active,onBusy}:Props){
 const id=useId()
 const config=state.llmConfig
 const saved=config.source!=='none'
 const clearable=config.source==='session'||config.source==='local'||!!config.persisted
 const [edit,setEdit]=useState(false)
 const [draft,setDraft]=useState(()=>draftFor(providers[0]))
 const [attempted,setAttempted]=useState(false)
 const [action,setAction]=useState<Action>()
 const [feedback,setFeedback]=useState<{error?:boolean,text:string}>()
 const form=useRef<HTMLFormElement>(null)
 const notice=useRef<HTMLDivElement>(null)
 const request=useRef<AbortController>()
 useActivity(!!action&&!closing)
 useLayoutEffect(()=>()=>request.current?.abort(),[closing])
 useEffect(()=>{if(feedback&&!closing)notice.current?.scrollIntoView({block:'nearest'})},[closing,feedback])
 if(!active)return null
 const editing=!saved||edit
 const locked=state.busy||state.pending||state.checking||closing||!!action
 const provider=providers.find(p=>p.baseUrl===draft.baseUrl)?.id??'custom'
 const input={baseUrl:draft.baseUrl.trim(),model:draft.model.trim(),apiKey:draft.apiKey.trim()}
 const errors=attempted?validate(input):{}
 function replace(next:ModelInput){
  setFeedback(draft.apiKey&&draft.baseUrl!==next.baseUrl?
   {text:'服务地址已更改，请重新填写 API Key。'}:undefined)
  setAttempted(false)
  setDraft(next)
 }
 function toggleEdit(){
  replace(draftFor({baseUrl:config.baseUrl??'',model:config.model}))
  setEdit(!edit)
  setFeedback(undefined)
 }
 async function apply(kind:Action){
  if(locked||request.current)return
  const submit=editing&&kind!=='clear'
  setFeedback(undefined)
  if(submit&&Object.keys(validate(input)).length){
   setAttempted(true)
   requestAnimationFrame(()=>form.current?.querySelector<HTMLInputElement>('input[aria-invalid=true]')?.focus())
   return
  }
  const controller=new AbortController()
  request.current=controller
  setAction(kind)
  onBusy(true)
  try{
   await state.manageModel(kind,submit?input:undefined,controller.signal)
   if(controller.signal.aborted)return
   if(kind!=='test'){
    setDraft(draftFor(providers[0]))
    setEdit(false)
    setAttempted(false)
   }
   const text=kind==='save'?'模型配置已保存。':
    kind==='clear'?'已清除模型配置。':
    submit?'连接测试通过。保存后生效。':'当前模型连接测试通过。'
   setFeedback({text})
  }catch(error){
   if(!controller.signal.aborted)setFeedback({error:true,text:error instanceof Error?error.message:'操作失败，请稍后重试。'})
  }finally{
   request.current=undefined
   if(!controller.signal.aborted){setAction(undefined);onBusy(false)}
  }
 }
 return <form className="model-form" ref={form} autoComplete="off" noValidate aria-busy={!!action}
   onSubmit={e=>{e.preventDefault();if(editing)void apply('save')}}>
  <fieldset disabled={locked}>
   <div className="online-heading"><h3>对话模型</h3>
    <small>{saved?'模型已配置':'当前使用本地分析'}</small>
   </div>
   {saved&&<div className="online-current">
    <KeyRound size={16}/><span>{config.model}<small className="online-source">{sourceLabel(state,config.source,config.persisted)}</small></span>
    <button type="button" aria-expanded={edit} onClick={toggleEdit}>{edit?'取消更换':'更换密钥'}</button>
    {clearable&&<button type="button" onClick={()=>void apply('clear')}>
      <BusyLabel busy={action==='clear'} label="正在清除">清除配置</BusyLabel>
    </button>}
   </div>}
   {saved&&!edit&&config.baseUrl&&<small className="model-endpoint">{config.baseUrl}</small>}
   {editing&&<>
    <div className="model-fields">
     <div>
      <label htmlFor={id+'-provider'}>模型服务商</label>
      <div className="model-provider">
       <select id={id+'-provider'} value={provider}
         onChange={e=>replace(draftFor(providers.find(p=>p.id===e.target.value)!))}>
        {providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
       </select>
       <ChevronDown size={15} aria-hidden="true"/>
      </div>
     </div>
     <div>
      <label htmlFor={id+'-model'}>模型名称</label>
      <input id={id+'-model'} required maxLength={128} autoCapitalize="none" spellCheck={false}
        value={draft.model} placeholder="输入模型 ID"
        aria-invalid={!!errors.model} aria-describedby={errors.model?id+'-model-error':undefined}
        onChange={e=>{setDraft({...draft,model:e.target.value});setFeedback(undefined)}}/>
      {errors.model&&<div id={id+'-model-error'} className="field-error">{errors.model}</div>}
     </div>
    </div>
    <label htmlFor={id+'-url'}>Base URL</label>
    <input id={id+'-url'} type="url" required maxLength={512} autoCapitalize="none" spellCheck={false}
      value={draft.baseUrl} placeholder="https://api.example.com/v1"
      aria-invalid={!!errors.baseUrl} aria-describedby={errors.baseUrl?id+'-url-error':id+'-url-help'}
      onChange={e=>replace(draftFor({...draft,baseUrl:e.target.value}))}/>
    {errors.baseUrl?<div id={id+'-url-error'} className="field-error">{errors.baseUrl}</div>:
     <small id={id+'-url-help'}>填写兼容 OpenAI 的公网 HTTPS 地址，无需添加 /chat/completions。</small>}
    <SecretField key={draft.baseUrl} title="API Key" value={draft.apiKey} maxLength={512}
      error={errors.apiKey?id+'-key-error':undefined}
      onChange={apiKey=>{setDraft({...draft,apiKey});setFeedback(undefined)}}/>
    {errors.apiKey&&<div id={id+'-key-error'} className="field-error">{errors.apiKey}</div>}
   </>}
   <KeyStorageSettings state={state} locked={locked}/>
   <p>启用后，助手会把问题和部分选址参数发给模型服务商，合成演示也不例外。测试与对话可能收费。</p>
   <small className="online-private">{!editing&&config.source==='env'?
    '服务端默认密钥不会在此显示。':storageNote(state,editing?'none':config.source)}</small>
   {feedback&&<div className="notice model-result" ref={notice} role={feedback.error?'alert':'status'}>
    {!feedback.error&&<CheckCircle2 size={16} aria-hidden="true"/>}{feedback.text}
   </div>}
   <div className="online-actions">
    <button type="button" className="secondary" onClick={()=>void apply('test')}>
     <BusyLabel busy={action==='test'} label="测试中">测试连接</BusyLabel>
    </button>
    {editing&&<button type="submit" className="primary" disabled={!input.apiKey||!input.baseUrl||!input.model}>
     <BusyLabel busy={action==='save'} label="正在保存">保存配置</BusyLabel>
    </button>}
   </div>
  </fieldset>
 </form>
}
