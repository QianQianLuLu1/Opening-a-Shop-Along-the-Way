import {checkedProject,readLead,today,uniqueId,type AreaSummary,type Project} from './project'
import {createStudy,refreshSummary,type Criteria} from './selectionAreas'

export const exampleCriteria:Criteria={city:'杭州',industry:'coffee',cash:300000,budget:30000,count:1,months:18}
const source='模拟调查'
const districts=[
 {name:'钱江新城',spend:26,workers:46500,stops:12,destinations:19,rivals:14,people:3850,
  labels:['江畔办公楼北门','地铁口沿街铺','花园连廊','商业楼下沉广场'],rent:[24500,29000,21500,18000],
  orders:[166,172,139,125],walk:[58,84,152,95],competitors:[6,10,4,5],traffic:[138,162,85,93]},
 {name:'武林广场',spend:23,workers:35200,stops:15,destinations:16,rivals:18,people:4210,
  labels:['剧院侧街','写字楼西门','广场东侧','商场一层'],rent:[19800,23200,28500,36000],
  orders:[141,154,162,174],walk:[138,62,38,78],competitors:[8,7,13,14],traffic:[87,133,157,181]},
 {name:'湖滨',spend:31,workers:19600,stops:10,destinations:8,rivals:19,people:2830,
  labels:['步行街南口','湖边街角','小巷转角','商厦门厅'],rent:[30000,26200,20800,25600],
  orders:[169,148,137,140],walk:[40,63,145,96],competitors:[15,9,5,8],traffic:[124,110,86,98]}
]

// The fixture is a closed exercise. It has no real addresses, POI IDs or
// coordinates, and never binds to the standalone workbench's different graph.
export function demoStudy():Project[]{
 // Keep Friday, Saturday and Monday comparable even when the file is used next year.
 const now=new Date(today()),daysSinceMonday=(now.getUTCDay()+6)%7
 const day=(ago:number)=>new Date(now.valueOf()-ago*86400000).toISOString().slice(0,10)
 const [friday,saturday,date]=[3,2,0].map(k=>day(daysSinceMonday+k))
 const options=districts.map((x,i)=>{
   const summary:AreaSummary={name:x.name,date,source,spend:x.spend,workers:x.workers,people:x.people,period:'工作日 08:00–09:00',
     stops:x.stops,destinations:x.destinations,rivals:x.rivals}
   const markets=[{id:'M'+i,scope:x.name,date,source,period:summary.period,people:x.people,spend:x.spend,workers:x.workers},
     {id:'T'+i,scope:x.name,date,source:'模拟公告',planKind:'商业综合体' as const,planName:'模拟街区商业项目',
       planStage:'建设中' as const,expectedOn:day(-180),verified:false}]
   const listings=x.labels.map((name,j)=>readLead({id:'P0'+(j+1),city:'杭州',name,district:x.name,rent:x.rent[j],area:43+j*5,
     availability:j<3||i===1?'available':i===0?'leased':'unknown',source,date,lease:36}))
   return refreshSummary({summary,markets,listings},exampleCriteria)
 })
 return createStudy(exampleCriteria,options).map((p,i)=>{
   const x=districts[i]
   const shops=p.listings!.map(({id,name,rent,area,availability},j)=>({
     id,name,rent,area,availability,date,source,lease:36,orders:x.orders[j],rivals:x.competitors[j],
     renovation:48000+j*4200,equipment:30000,franchise:0,transfer:20000,deposit:rent!,stock:8000,
     prepaid:rent!,reserve:25000,promotion:4000,walkSeconds:x.walk[j],waiting:12*j,
     walkPath:x.name+'站到办公楼北门',walkDate:date,walkSource:'模拟实走',passers:1850+135*j,delivery:25,
     targetNet:12000
   }))
   const flow=shops.flatMap(({id},j)=>[friday,saturday,date].flatMap((d,k)=>
     ['08:00','12:00','18:00'].map((time,t)=>({kind:'shop' as const,id,time,date:d,source,
      people:Math.round(x.traffic[j]*[1,.72,.9][t]*(k===1?[.48,1.05,1.37][i]:1)+3*k)}))))
   // The second neighbourhood has two full observation periods for the trend demo.
   if(i===1)for(const shop of shops)for(let k=0;k<28;k++){
     const sample=day(k)
     if([friday,saturday,date].includes(sample))continue
     for(const time of ['08:00','12:00','18:00']){
       const recent=flow.find(r=>r.id===shop.id&&r.time===time&&r.date===date)!
       flow.push({...recent,date:sample,people:recent.people+(k<=13?0:time==='12:00'?9:-8)})
     }
   }
   const audience=shops.map(({id},j)=>({id,source,date,period:'工作日 08:00–10:00',sampleSize:100,spend:x.spend+j,young:22+j,adult:57-j,middle:17,senior:4,
     office:65-i*17,resident:15,student:5,visitor:15+i*17}))
   const surveys=shops.flatMap(({id},j)=>['早班咖啡','晴日小馆','橡果手冲'].map((name,k)=>({
      id,key:uniqueId(),name,branchId:'D'+i+'-'+k,source,date,brand:name.slice(0,2),distance:78+167*k+j*4,product:['美式','美式','手冲'][k],
      price:[16,22,29][k],rating:[4.2,4.6,4.4][k],queue:5+k+j,period:'08:00–08:30',sales:24-2*k+j,
      hours:['07:00–19:00','07:30–21:00','08:00–20:00'][k],status:'营业中' as const
   })))
   return checkedProject({...p,demo:true,name:'模拟 · '+p.name,shops,flow,audience,surveys})
 })
}
