import {Component, lazy, Suspense, type ComponentProps} from 'react'
import {ArrowLeft, CircleAlert, RefreshCw} from 'lucide-react'
import {Spinner, useActivity} from './Feedback'
import {presentation} from './timing'
import './loading.css'

function Lines({count=3}:{count?:number}){
  return <div className="skeleton-lines">{Array.from({length:count},(_,i)=><i key={i}/>)}</div>
}

export function WorkspaceFailure({message,retry}:{message:string,retry:()=>void}){
  return <main className="view-failure"><div className="load-failure">
    <CircleAlert size={28}/><strong>工作台加载失败</strong>
    <p role="alert">{message}</p>
    <button type="button" className="primary" onClick={retry}><RefreshCw size={16}/>重试</button>
  </div></main>
}

export function WorkspaceSkeleton(){
  return <div className="desk-skeleton">
    <div className="desk-side" aria-hidden="true"><i/><Lines/><Lines count={5}/><i/></div>
    <div className="desk-center">
      <div className="desk-map">
        <div className="desk-status" role="status"><Spinner/>正在载入工作台</div>
      </div>
      <div className="desk-controls" aria-hidden="true"><i/><i/><i/></div>
    </div>
    <div className="desk-side" aria-hidden="true"><i/><Lines/><i/><i/><Lines/></div>
  </div>
}

export function ResultsSkeleton({list,analyzing=false}:{list:boolean,analyzing?:boolean}){
  return <div className="results-skeleton">
    <div role="status"><Spinner size={15}/>{analyzing?'正在分析商圈':list?'正在整理候选点位':'正在整理推荐组合'}</div>
    <div aria-hidden="true">
      {!list&&<div className="ghost-stats"><Lines count={2}/><Lines count={2}/></div>}
      <Lines/><Lines/><Lines/>
    </div>
  </div>
}

function AnalysisSkeleton({lab}:{lab:boolean}){
  useActivity(true)
  return <div className={'view-skeleton '+(lab?'for-lab':'for-report')}>
    <div role="status"><Spinner/>正在载入{lab?'验证实验室':'决策报告'}…</div>
    <div aria-hidden="true">
      {lab?<div className="ghost-chart"><i/><i/><i/><i/></div>:<Lines count={11}/>}
      <Lines count={4}/><Lines count={7}/>
    </div>
  </div>
}

// Bind the skeleton to a visit, even if the module is already cached.
function analysisPage(signal:AbortSignal){
  return lazy(async()=>{
    const reveal=presentation(170,signal)
    const page=await import('./Insights')
    await reveal()
    return page
  })
}
export class AnalysisView extends Component<ComponentProps<typeof import('./Insights').default>>{
  private visit=new AbortController()
  state={failed:false,View:analysisPage(this.visit.signal)}
  componentWillUnmount(){this.visit.abort()}
  static getDerivedStateFromError(){return {failed:true}}
  render(){
    const {View,failed}=this.state
    if(failed)return <div className="view-failure"><div className="load-failure">
      <CircleAlert size={28}/><strong role="alert">分析视图加载失败</strong>
      <p>当前方案已保留，请检查连接后重试。</p>
      <button className="primary" onClick={()=>this.setState({failed:false,View:analysisPage(this.visit.signal)})}><RefreshCw size={16}/>重试</button>
      <button className="link" onClick={this.props.onBack}><ArrowLeft size={15}/>返回工作台</button>
    </div></div>
    return <Suspense fallback={<AnalysisSkeleton lab={this.props.page==='lab'}/>}>
      <View {...this.props}/>
    </Suspense>
  }
}
