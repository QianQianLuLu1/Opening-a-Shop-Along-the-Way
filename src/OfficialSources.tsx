import {useState} from 'react'
import {Copy,ExternalLink} from 'lucide-react'
import {cityKey,regionInfo} from './placeNames'

// Confirmed on the issuing site or linked in a public exchange's directory.
// These are user-opened references, not a promise of inventory or API access.
const regional:Record<string,string>={
 江苏省:'jsggzy.jszwfw.gov.cn/',吉林省:'www.jl.gov.cn/ggzy/',湖北省:'www.hbggzyfwpt.cn/',
 西藏自治区:'ggzy.xizang.gov.cn/',新疆维吾尔自治区:'ggzy.xinjiang.gov.cn/',
 宁夏回族自治区:'ggzyjy.fzggw.nx.gov.cn/',甘肃省:'ggzyjy.gansu.gov.cn/',
 北京市:'ggzyfw.beijing.gov.cn/',安徽省:'ggzy.ah.gov.cn/',重庆市:'www.cqggzy.com/'
}
const local:Record<string,string>={
 杭州:'ggzy.hzctc.hangzhou.gov.cn/',南京:'njggzy.nanjing.gov.cn/njweb/',无锡:'ggzyjy.wuxi.gov.cn/',
 南通:'ggzyjy.nantong.gov.cn/',镇江:'ggzy.zhenjiang.gov.cn/',连云港:'ggzy.lyg.gov.cn/',淮安:'ggzy.huaian.gov.cn/',
 徐州:'ggzy.zwb.xz.gov.cn/',扬州:'ggzyjyzx.yangzhou.gov.cn/',宿迁:'ggzy.xzspj.suqian.gov.cn/',
 乌鲁木齐:'zwfw.wlmq.gov.cn/ggzy/',长春:'www.jl.gov.cn/ggzy/ccsggzy/'
}
export function OfficialSources({city,area,offline}:{city:string,area:string,offline:boolean}){
 const c=cityKey(city)
 const {province}=regionInfo(city)
 const query=[...new Set([c,area,'商铺出租'])].filter(Boolean).join(' ')
 const [msg,note]=useState('')
 const links:[string,string][]=[]
 if(Object.hasOwn(local,c))links.push([c+'公共资源交易平台',local[c]])
 if(c==='杭州')links.push(['杭州产权交易所','www.hzaee.com/'])
 if(province&&regional[province])links.push([province+'公共资源交易平台',regional[province]])
 links.push(['全国公共资源交易平台','www.ggzy.gov.cn/'])
 return <div className="v7-sources-row v9-links">
   <b>查找公开公告</b>
   {!offline&&links.map(([label,url])=><a key={url} href={'https://'+url} target="_blank" rel="noopener noreferrer">{label} <ExternalLink size={13}/></a>)}
   {offline&&<span>联网后可到{links[0][0]}查找公告。</span>}
   <div>搜索「{query}」<button className="v5-text" type="button" onClick={async()=>{
      try{await navigator.clipboard.writeText(query);note('已复制')}catch{note('请直接选中并复制关键词')}
   }}><Copy size={14}/>复制关键词</button><small role="status">{msg}</small></div>
   <small>平台只供查阅，访问受限时可搜索「{c} 公共资源交易中心 资产招租」。请核对报价周期、用途和截止日。</small>
 </div>
}
