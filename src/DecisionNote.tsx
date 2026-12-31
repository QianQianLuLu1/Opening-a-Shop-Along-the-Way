import {downsideText,type DecisionSummary} from './decisionSummary'
import './decisionNote.css'

export default function DecisionNote({decision,downside}:{decision:DecisionSummary,downside:number|null}){
 return <div className="site-decision" data-tone={decision.tone}>
   <div><strong>{decision.title}</strong> · {decision.reason}</div>
   <div className="site-downside" data-loss={downside!=null&&downside<0}>{downsideText(downside)}</div>
   <div>{decision.action}。</div>
 </div>
}
