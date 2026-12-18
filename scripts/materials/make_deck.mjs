/** Editable competition deck. Uses the Codex primary-runtime Artifact Tool. */
import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
const directory=path.dirname(fileURLToPath(import.meta.url))
const dep=process.env.RUNTIME_DEPS||path.join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies')
const skill=process.env.PRESENTATIONS_SKILL||path.join(homedir(),'.codex/plugins/cache/openai-primary-runtime/presentations/26.1130.10127/skills/presentations')
const py=path.join(dep,'python/python.exe')
process.env.RUNTIME_NODE_MODULES ||= path.join(dep,'node/node_modules')
process.env.RUNTIME_PYTHON=py
process.env.PYTHONUTF8='1'
const helper=f=>path.join(skill,'container_tools',f)
const load=f=>import(pathToFileURL(f).href)
const {Presentation,PresentationFile}=await load(path.join(process.env.RUNTIME_NODE_MODULES,'@oai/artifact-tool/dist/artifact_tool.mjs'))
const {makeSpeakerNotesParagraphs,finalizePresentation,applyPresentationChartFont}=await load(helper('artifact_tool_utils.mjs'))
const {defineLayoutSlot,fillLayoutSlot,addSlideNumber}=await load(helper('native_layout_slots.mjs'))
const workspaceDir=path.resolve(directory,'../..')
const stage=path.join(directory,'.build')
const runId=Date.now()
const out=path.join(stage,'checked')
await fs.mkdir(out,{recursive:true})
const F='Microsoft YaHei', dark='#112B43', teal='#087F63', gray='#436077', ink='#203F56', blue='#1766EC', white='#FFFFFF'
const fontPolicy={basis:'design',families:[F]}
const requirements={requestedContentSlideCount:8,requiredNativeTableOwnerSlides:[3,4,5,7],requiredNativeChartOwnerSlides:[2],materializeLiteralChartWorkbooks:true}
const presentation=Presentation.create({slideSize:{width:1280,height:720}})
const where=(left,top,width,height)=>({left,top,width,height})
const style=(size,color=dark,bold=false,ag='left')=>({typeface:F,fontSize:size+'pt',color,bold,alignment:ag,verticalAlignment:'top',autoFit:'none',insets:0,wrap:'square'})
function text(slide,name,txt,pos,size,color=dark,bold=false,ag='left'){
  if(['Title','Subtitle','Panel heading'].includes(name)&&/[。.]$/.test(txt))throw Error(txt)
  const obj=slide.shapes.add({name,geometry:'textbox',position:pos,fill:'none',line:{style:'solid',width:0,fill:'none'}})
  obj.text=txt;obj.text.style=style(size,color,bold,ag)
  return obj
}
const notes=(s,cues,sources)=>{s.speakerNotes.text=makeSpeakerNotesParagraphs({cues,sources})}
const base='《顺路开店》杭州合成案例。固定输入在 server/sample.py 的 demo_network()，默认条件见 server/models.py 的 Settings。'
const verify='合成算例复核见 docs/validation.md，可运行 python -m scripts.verify_engine。'
const m=presentation.masters.add('答辩正文')
addSlideNumber(m,{position:where(1160,668,54,28),style:style(11,gray,false,'right')})
const layout=presentation.layouts.add('问题与证据')
layout.setParentLayoutId(m.id)
const define=(lay,name,type,index,position,st)=>defineLayoutSlot(lay,{name,type,index,position,style:st})
const title=define(layout,'Title','title',0,where(66,45,1154,66),style(32,dark,true))
const sub=define(layout,'Subtitle','subtitle',1,where(68,119,1140,55),style(18,gray))
const foot=define(layout,'Footnote','body',2,where(68,667,1050,28),style(11,gray))
const cMaster=presentation.masters.add('封面')
const cLayout=presentation.layouts.add('封面与合成街区')
cLayout.setParentLayoutId(cMaster.id)
const cTitle=define(cLayout,'Title','title',0,where(58,235,466,128),style(63,white,true))
const cSub=define(cLayout,'Subtitle','subtitle',1,where(63,367,466,86),style(20,'#B8F0DE'))
function body(head,lead,source,cues,sources){
  if([head,lead].some(t=>/[。.]$/.test(t)))throw Error(head)
  const s=presentation.slides.add({layoutId:layout.id})
  s.background.fill=white
  fillLayoutSlot(s,title,head); fillLayoutSlot(s,sub,lead); fillLayoutSlot(s,foot,source)
  notes(s,cues,sources)
  return s
}
function table(s, rows, widths, top, rh, alignRight, highlight, fs=18){
  const t=s.tables.add({left:68,top,width:widths.reduce((p,q)=>p+q),height:rh*rows.length,columnWidths:widths,rows:rows.length,columns:widths.length,values:rows})
  t.styleOptions={headerRow:false,firstColumn:false,bandedRows:false}
  t.borders.assign({style:'solid',fill:white,width:1})
  rows.forEach((row,i)=>{
    t.rows[i].height=rh
    row.forEach((v,j)=>{
      const c=t.getCell(i,j)
      const emph=i==highlight
      c.fill=i===0?dark:emph?'#DCF3EB':(i%2===1?'#EEF3F6':'#F7F9FB')
      c.margins={top:7,bottom:7,left:16,right:16}
      c.anchor='center'
      c.text.style={typeface:F,fontSize:fs+'pt',bold:i===0||emph||j===0,color:i===0?white:emph?'#05654C':ink,alignment:alignRight.includes(j)?'right':'left',verticalAlignment:'middle'}
    })
  })
  return t
}
const addImage=async(s,file,alt,position,fit='cover')=>s.images.add({blob:await fs.readFile(path.join(directory,file)),contentType:'image/png',alt,fit,position})

{
  const s=presentation.slides.add({layoutId:cLayout.id})
  s.background.fill=dark
  await addImage(s,'cover.png','顺路开店应用中的钱江新城合成街区示意图',where(540,0,740,720))
  fillLayoutSlot(s,cTitle,'顺路开店')
  fillLayoutSlot(s,cSub,'通勤咖啡连锁选址智能体')
  text(s,'赛事','2026 高德空间智能开发者大赛',where(62,64,468,50),15,'#C2D1E2')
  text(s,'场景及说明','杭州钱江新城合成案例',where(64,614,455,44),15,'#C2D1E2')
  notes(s,['假设你是一家连锁咖啡的拓店经理，手中有八个铺位，最多再开两家。你会直接选排名第一和第二的铺位吗？'],[base,'画面取自本项目演示街区 src/streets.ts，位置和路网均为示意。'])
}
{
  const s=body('组合选址比单店排名多覆盖了 4 条上班路','以钱江新城为背景，月租预算 6 万元，8 个候选点，3 家旧店。每条路线只计一次','顺路开店合成案例。各方法先独立选址，再按额外步行不超过 180 秒复核新增路线数。',
    ['先看结果。直接挑两家，新增十三条。把两家放到一起算，新增十七条。','月租同时增加两千元。只看覆盖还不够，稍后会追问这笔钱值不值。'],[base,verify])
  text(s,'Panel heading','不同选点方法下的新增通勤路线数（条）',where(68,208,700,50),19,dark,true)
  const chart=s.charts.add('bar',{
    position:where(62,274,697,321),categories:['组合优化','直线距离','入口步行','单店排名'],
    series:[{name:'新增通勤路线数（条）',values:[17,16,13,13],fill:'#8FAFC5',points:[{idx:0,fill:teal},{idx:1,fill:'#6994B8'},{idx:2,fill:'#95AEBF'},{idx:3,fill:'#95AEBF'}]}],
    barOptions:{direction:'column',grouping:'clustered',gapWidth:69},hasLegend:false,
    xAxis:{line:{style:'solid',width:1,fill:'#B8C5CD'},textStyle:{typeface:F,fontSize:'16pt',fill:ink}},
    yAxis:{min:0,max:21,majorUnit:5,tickLabelPosition:'none',majorGridlines:null,line:{width:0,fill:'none'}},
    dataLabels:{showValue:true,position:'outEnd',textStyle:{typeface:F,fontSize:'20pt',bold:true,fill:dark}}
  })
  applyPresentationChartFont(chart,{fontFamily:F})
  text(s,'Panel heading','35 条样本从哪里来？',where(815,230,398,50),20,dark,true)
  text(s,'路线定义','4 个站口和 12 个楼宇入口组成 48 对起终点。其中 35 对可在 15 分钟内步行直达。',where(815,300,388,147),18,ink)
  text(s,'旧店覆盖','旧店已覆盖 7 条，新店只在其余 28 条路线中争取新增覆盖。',where(815,464,390,133),18,ink)
}
{
  const s=body('途经 A 点买咖啡，比途经 C 点多走 263 秒','从江锦路 C 口前往杭州平安金融中心，样板路网的直达时间为 223 秒','顺路开店合成案例。绕行时间等于两段经店步行时间之和减去直达时间，不含取餐等待。',
    ['经市民中心东的第一段更快，但从店门走到办公楼，万象城西少花三百一十三秒。','顾客额外愿走三分钟时，只有万象城西在这条路上算顺路。'],[base,'起点 M3、终点 O8，分段计算见 scripts/materials/case.py。'])
  table(s,[['买咖啡的位置','站口到店','店到楼宇','合计用时','额外步行'],['A   市民中心东','214 秒','437 秒','651 秒','428 秒'],['C   万象城西','264 秒','124 秒','388 秒','165 秒']],[316,208,208,206,206],222,82,[1,2,3,4],2,19)
  text(s,'关键证据','到 A 点先省了 50 秒，之后去办公室却多走了 313 秒。',where(68,509,1144,44),22,dark,true)
  text(s,'适用条件','只允许多走 3 分钟，C 点符合条件。若再用 1 分钟排队，两处都超时。',where(69,570,1144,49),18,gray)
}
{
  const s=body('第二家店选 C 点，能补上 6 条新路线','先固定来福士南（B），它单独覆盖了 11 条旧店尚未覆盖的路线','顺路开店合成案例。候选店新增量均已扣除旧店覆盖，两家新店之间的重复样本也只计一次。',
    ['单店排名里，市民中心东能新增十条，万象城西只能新增七条。','固定 B 后再选，A 的十条里有八条已由 B 覆盖，C 的七条里只有一条重复。'],[base,verify,'集合运算见 scripts/materials/case.py。'])
  table(s,[['第二家店','单独新增','与 B 重复','再增加','两店新增'],['A   市民中心东','10 条','8 条','2 条','13 条'],['C   万象城西','7 条','1 条','6 条','17 条']],[312,208,208,208,208],202,82,[1,2,3,4],2,19)
  text(s,'重复路线','11 + 10 − 8 = 13',where(70,495,519,70),33,gray,true)
  text(s,'方案名称','B 和 A 每月合租 55,000 元',where(70,576,510,56),18,gray)
  text(s,'互补路线','11 + 7 − 1 = 17',where(674,495,518,70),33,teal,true)
  text(s,'方案名称','B 和 C 每月合租 57,000 元',where(674,576,510,56),18,ink)
}
{
  const s=body('取餐多等一分钟，首选从 B 和 C 变成 A 和 H','假设顾客为买咖啡预留 3 分钟，排队用掉 1 分钟后，额外步行额度只剩 120 秒','顺路开店合成案例。A 为市民中心东，B 为来福士南，C 为万象城西，H 为江锦路西。',
    ['第一行和第二行相比，只修改绕行时间。放宽限制后，老店覆盖数也在变化。','答辩现场可输入“预算降到 3 万元”，验证系统是否只保留一家。'],[base,'独立复算见 scripts/materials/case.py。'])
  table(s,[['绕行上限','月租预算','入选位置','组合月租','旧店覆盖','净新增'],['120 秒','6 万元','A 和 H','50,000 元','6 条','14 条'],['180 秒','6 万元','B 和 C','57,000 元','7 条','17 条'],['240 秒','6 万元','A 和 C','56,000 元','12 条','18 条'],['180 秒','3 万元','仅 B','28,000 元','7 条','11 条']],[178,180,173,249,185,179],197,64,[0,1,3,4,5],1,17)
  text(s,'判断变化','如果月租预算减半，已有报价只够再开一家。',where(68,554,1133,65),22,dark,true)
}
{
  const s=body('多覆盖一条路线，值得每月多付 6,000 元吗？','B 和 C 新增 17 条，月租 57,000 元。换成 B 和 H 仍有 16 条，月租降到 51,000 元','独立经营假设。两方案的其他成本相同。订单门槛按每天需完成的整数单量向上取整。',
    ['这次换一个对手。次优组合虽然少一条，却便宜六千。','每天多卖十四单只贡献五千八百八十元，十五单贡献六千三百元。能否卖出来还要看订单证据。'],[base,'单均贡献 22 − 8 = 14 元。6,000 ÷ 14 ÷ 30 = 14.29，向上取整为 15。'])
  text(s,'经营门槛','每天多卖 15 单',where(66,243,671,120),51,teal,true)
  text(s,'计算条件','每单收入 22 元，变动成本 8 元。\n按每月营业 30 天，每单贡献 14 元。',where(72,395,619,123),21,ink)
  text(s,'Panel heading','哪一个报价更合适？',where(758,238,450,56),21,dark,true)
  text(s,'经营证据','站口到楼宇的路线数量无法换算成实际购买人数。',where(758,311,442,108),19,ink)
  text(s,'谈租条件','若拿不出新增订单的证据，先保留月租更低的备选，核实客流和报价后再谈。',where(758,435,450,160),19,ink)
}


{
  const s=body('高德工具负责查路，求解器负责比较组合','四城核心接口通过复核，杭州另在浏览器中验证了地图、路线和实勘链接生成','《高德在线演示四城联调报告》，2026 年 12 月 13 日。四城分析耗时 36.8 至 43.2 秒，均超过 30 秒目标。答辩案例使用合成数据。',
    ['杭州、上海、深圳和北京都复核了商圈、步行矩阵和分段路线。上海的 48 条样本均有待核实路段。','杭州生成了实勘链接，未测试客户端唤起。外部模型和远程部署也未实测。','调租时复用步行时间，移动点位后重算矩阵。本地规则可以直接调参，模型为可选项。'],['《高德在线演示四城联调报告》复测结果、实际调用和验证范围属 V2 阶段历史记录，未随 V4 版本分发。','https://lbs.amap.com/api/mcp-server/summary','https://lbs.amap.com/api/webservice/guide/api-advanced/newpoisearch','https://lbs.amap.com/api/webservice/guide/api/direction','https://lbs.amap.com/api/webservice/guide/api/newroute','https://lbs.amap.com/product/loca'])
  table(s,[['业务问题','服务与工具','用来核对什么'],['商圈在哪里？','高德 MCP 与 POI 搜索','同名地点、出口和楼宇入口'],['哪条路顺路？','距离测量与步行路径规划','直达和经店的分段用时'],['哪些位置互补？','组合求解器与 Loca 图层','楼宇入口的新增和重复覆盖'],['先去哪里核查？','地图 JS API 与导航链接','核对店门位置并安排实勘']],[292,418,434],201,77,[],-1,17.5)
}
{
  const s=body('128 组模拟测试中，两套程序选出了相同组合','按固定随机种子改变候选点、报价和缺失路径，由独立程序逐个检查全部子集','顺路开店组合决策复核。随机种子为 0 至 127，候选点 3 至 8 个。结果仅检验模型内的计算。',
    ['这个试验是在检查求解代码，不能拿来证明销量准确。','参考程序用位掩码独立枚举，并比对可行组合总数和逐条新增样本。'],[verify,'独立程序在 scripts/verify_engine.py，应用的求解代码在 server/engine.py。'])
  text(s,'一致结果','128 / 128',where(64,232,588,135),60,teal,true)
  text(s,'复核范围','最优位置、逐条新增样本与\n预算内可行组合数均一致。',where(70,393,558,115),22,ink)
  text(s,'Panel heading','与单店顺选相比',where(674,223,524,59),22,dark,true)
  text(s,'测试结果','17 组增加了加权覆盖。\n105 组结果持平。\n6 组没有可确认的正新增。',where(674,306,533,156),20,ink)
  text(s,'结论限制','经营效果仍要用独立订单验证。',where(674,502,535,74),19,teal,true)
}
{
  const s=body('先核对入口和报价，再决定是否签约','样板推荐先走访来福士南和万象城西，同时保留江锦路西作为低租金备选','顺路开店合成案例。按单店每月固定成本 24,000 元（不含租金）、每单贡献 14 元、每月营业 30 天核算。',
    ['收尾时，请评委任选一个条件修改，例如把预算减半或限制步行两分钟。','观察新增的具体路线、哪些路线消失，再说出影响签约的条件。'],[base,'单店日保本单量等于（月固定成本加月租）除以营业天数和单均贡献，向上取整。'])
  text(s,'Panel heading','早高峰先走两趟',where(66,225,541,56),25,teal,true)
  text(s,'实走复核','从同一站口出发，先直达办公楼。\n第二趟经过取餐口，分开记录\n过街、门禁和取餐等待。',where(66,310,520,176),20,ink)
  text(s,'Panel heading','逐店核对保本门槛',where(661,225,548,56),25,teal,true)
  text(s,'报价复核','来福士南每天至少要卖 124 单，\n万象城西至少 127 单。若达不到，\n先与物业谈租。',where(661,310,541,180),20,ink)
  text(s,'结论','若关键路线走不通，或订单不足以覆盖租金差，重新比较备选。',where(67,543,1146,72),22,dark,true)
}
for (const [i,s] of presentation.slides.items.entries()){
  const png=await presentation.export({slide:s,format:'png',scale:1})
  await fs.writeFile(path.join(stage,'slide'+(i+1)+'.png'),new Uint8Array(await png.arrayBuffer()))
}
const candidatePath=path.join(stage,'draft.pptx')
await (await PresentationFile.exportPptx(presentation)).save(candidatePath)
const chartPaths=execFileSync(py,['-X','utf8','-c','from zipfile import ZipFile;import sys;print(*[x for x in ZipFile(sys.argv[1]).namelist() if "/charts/chart" in x and x.endswith(".xml")], sep="\\n")',candidatePath],{encoding:'utf8'}).trim().split(/\r?\n/)
const chartSources=Object.fromEntries(chartPaths.map(k=>[k,'顺路开店合成案例。docs/validation.md 第一节，新增通勤样本按额外绕行 180 秒复核。']))
const finalPath=path.join(out,'defense-'+runId+'.pptx')
const receiptPath=path.join(stage,'defense-'+runId+'.validation.json')
const result=await finalizePresentation({
 ...requirements,workspaceDir,candidatePath,finalPath,pythonExecutable:py,chartSources,
 integrityValidatorPath:helper('inspect_presentation_package_integrity.py'),layoutValidatorPath:helper('inspect_presentation_layout_geometry.py'),
 layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-bullet-geometry',
   ...requirements.requiredNativeTableOwnerSlides.flatMap(x=>['--require-native-table-slide',String(x)])],
 fontPolicy,verifyArtifactToolImport:true,receiptPath
})
console.log('PPTX',finalPath)



