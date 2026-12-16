// Author and validate an editable, local revision of the supplied presentation.
// v4_deck.py owns the browser captures, calculation checks and PDF rendering.
import path from 'node:path'
import fs from 'node:fs/promises'
import {homedir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {fileURLToPath, pathToFileURL} from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const original = path.join(root, 'deliverables/顺路开店_决赛答辩.pptx')
const stage = path.resolve(process.argv[2])
const output = path.join(stage, 'approved')
await fs.mkdir(output, {recursive:true})
const dependencies = process.env.RUNTIME_DEPS ||
  path.join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies')
const skill = process.env.PRESENTATIONS_SKILL || path.join(homedir(),
  '.codex/plugins/cache/openai-primary-runtime/presentations/26.1130.10127/skills/presentations')
const python = process.env.RUNTIME_PYTHON ||= path.join(dependencies, 'python/python.exe')
process.env.RUNTIME_NODE_MODULES ||= path.join(dependencies, 'node/node_modules')
process.env.RUNTIME_BIN_DIR ||= path.join(dependencies, 'bin')
process.env.PYTHONUTF8 = '1'
const helper = name => path.join(skill, 'container_tools', name)
const load = file => import(pathToFileURL(file).href)
const {FileBlob,PresentationFile} = await load(path.join(process.env.RUNTIME_NODE_MODULES,
  '@oai/artifact-tool/dist/artifact_tool.mjs'))
const {makeSpeakerNotesParagraphs,finalizePresentation,applyPresentationChartFont} =
  await load(helper('artifact_tool_utils.mjs'))
const family = 'Microsoft YaHei'
const fontPolicy = {basis:'design', families:[family]}
const requirements = {
  requestedContentSlideCount:8, requiredNativeChartOwnerSlides:[2], requiredNativeTableOwnerSlides:[4,5,6,7,8],
  materializeLiteralChartWorkbooks:true,
}
const white='#FFFFFF', dark='#093F35', green='#05775C', mint='#DCF3E9', gray='#48635D',
      body='#1B3933', amber='#924B0B', subtle='#F0F6F3'
const rect = (left,top,width,height) => ({left,top,width,height})
const style = (size,color=body,bold=false,alignment='left') => ({
  typeface:family, fontSize:size+'pt', color,bold,alignment,
  verticalAlignment:'top', autoFit:'none', insets:0, wrap:'square',
})
const media = name => fs.readFile(path.join(stage, name+'.png'))
const picture = async (s,name,alt,position) => s.images.add({
  blob:await media(name), contentType:'image/png', position, alt, fit:'contain',
})
const pres = await PresentationFile.importPptx(await FileBlob.load(original))
const slides = pres.slides.items
const masters = pres.masters.items
const sourceInspection = await pres.inspect({kind:'layout',maxChars:15000})
const summary = pres.layouts.items.map(x => [x.name, x.placeholders.summary()])
if (slides.length !== 9 || slides[0].images.items.length !== 1 ||
    !summary.find(([name,slots]) => name==='问题与证据' && slots.length===3)) {
  throw Error('The source presentation no longer matches the supplied nine-slide edition.')
}
await fs.writeFile(path.join(stage, 'source-layout.ndjson'),sourceInspection.ndjson)
// Keep the source masters, native page field, layout slots and all nine slides.
// Rebuild only the exhibits whose scope, comparison or dimensions changed.
const prior = await pres.inspect({
  select:'$.slides[*].elements[?(@.kind == "table" || @.kind == "chart")]',include:['id','kind'],
})
for (const e of prior.records) pres.delete(e.id)
for (const s of slides.slice(1)) {
  if (s.layout.name !== '问题与证据') throw Error('Unexpected V2 body layout')
  for (const item of [...s.shapes.items]) {
    if (!['Title','Subtitle','Footnote'].includes(item.name)) item.delete()
  }
  s.background.fill=white
}
const layout = (s,name,pos,format) => {
  const item = s.layout.placeholders.items.find(x => x.name===name)
  if (!item) throw Error('Missing source placeholder: '+name)
  // Imported paragraphs carry a separate per-level override. Keep the native
  // paragraph indents and inherit the revised role style at every level.
  for (const entry of item.levelsStyles) delete entry.textStyle
  item.position=pos
  item.text.style=format
}
layout(slides[1],'Title',rect(64,41,1152,66),style(32,dark,true))
layout(slides[1],'Subtitle',rect(66,114,1150,57),style(18,gray))
layout(slides[1],'Footnote',rect(101,665,1062,31),style(11,gray))
layout(slides[0],'Title',rect(57,188,518,127),style(63,white,true))
layout(slides[0],'Subtitle',rect(63,322,505,149),style(31,'#B3F2CD',true))
const bodyMaster = masters.find(m => m.name==='答辩正文')
await picture(bodyMaster,'mark','顺路开店',rect(66,662,24,24))
const folio = bodyMaster.shapes.items.find(el => el.name==='Page number')
folio.position=rect(1168,665,46,27)
folio.text.style=style(11,gray,false,'right')
const named = (s,role) => s.shapes.items.find(sh => sh.name===role)
function heading(s,role,value) {
  if (!value.trim() || /[。.]$/.test(value)) throw Error(value)
  named(s,role).text=value
}
function write(s,name,value,pos,size,color=body,bold=false,align='left') {
  if (name==='Panel heading' && /[。.]$/.test(value)) throw Error(value)
  const o = named(s,name) && name!=='Panel heading' ? named(s,name) :
    s.shapes.add({name,geometry:'textbox',position:pos,fill:'none',line:{style:'solid',width:0,fill:'none'}})
  o.position=pos
  o.text=value
  o.text.style=style(size,color,bold,align)
  return o
}
const notesPlan=[]
function notes(s,cues,sources) {
  s.speakerNotes.text=makeSpeakerNotesParagraphs({cues,sources})
  notesPlan.push({cues,sources})
}
function page(n,title,subtitle,foot,cues,sources) {
  const s=slides[n-1]
  heading(s,'Title',title)
  heading(s,'Subtitle',subtitle)
  named(s,'Footnote').text=foot
  notes(s,cues,sources)
  return s
}
function table(s,values,x,y,widths,heights,opts={}) {
  const sum=vals => vals.reduce((a,b)=>a+b,0)
  const t=s.tables.add({left:x,top:y,width:sum(widths),height:sum(heights),
    rows:values.length,columns:widths.length,columnWidths:widths,values})
  t.styleOptions={headerRow:false,firstColumn:false,bandedRows:false,bandedColumns:false}
  const divider={style:'solid',fill:white,width:1.5}
  values.forEach((row,i) => {
    t.rows[i].height=heights[i]
    row.forEach((v,j) => {
      const cell=t.getCell(i,j)
      const hit=i===opts.hit || opts.accent?.(i,j)
      const align=opts.right?.includes(j)?'right':opts.center?.includes(j)?'center':'left'
      cell.fill=i===0?dark:hit?mint:i%2?subtle:'#F8FAF9'
      cell.borders={top:divider,right:divider,bottom:divider,left:divider}
      cell.anchor='center'
      cell.margins={left:opts.pad??16,right:opts.pad??16,top:5,bottom:5}
      cell.text.style={typeface:family,fontSize:(i===0?(opts.head??17):(opts.size??18))+'pt',
        bold:i===0 || j===0 || !!hit,alignment:align,verticalAlignment:'middle',
        color:i===0?white:hit?dark:opts.negative?.(i,j)?amber:body}
    })
  })
  return t
}
const sample='顺路开店 V4 杭州咖啡合成案例。server/sample.py 的 demo_network() 与 server/profiles.py 的 defaults()。'
const report='《顺路开店 V4 作品方案》'
const compute='server/engine.py 的 _Scores 按加权新增量、总月租、平均额外耗时排序。样板各出口等权。'
const proof='docs/validation.md，《顺路开店组合决策复核》。独立枚举程序见 scripts/verify_engine.py。'
const ui='顺路开店 V4 本地合成演示。画面取自 src/Pivot.tsx 和 src/Map.tsx，示意街区由 src/streets.ts 绘制。'

{
  const s=slides[0]
  s.background.fill='#073F35'
  const image=s.images.items[0]
  image.replace({blob:await media('cover'),contentType:'image/png',
    alt:'杭州钱江新城合成街区。首选来福士南 B 店和万象城西 C 店。'})
  image.frame=rect(602,0,678,720)
  image.crop={left:0,top:0,right:0,bottom:0}
  heading(s,'Title','顺路开店')
  heading(s,'Subtitle','多等一秒，\n为什么要换一家店？')
  await picture(s,'mark','顺路开店标志',rect(63,57,44,44))
  write(s,'赛事','2026 高德空间智能开发者大赛',rect(123,62,464,45),16,'#DBF3E9')
  write(s,'产品','基于高德地图的多业态选址智能体',rect(65,564,509,46),19,white,true)
  write(s,'场景及说明','探图者计划　V4 版　杭州钱江新城合成案例',rect(66,620,514,42),15,'#C6E4D9')
  notes(s,[
    '请把自己放在拓店经理的位置。你手上有八处铺位，最多再开两家。现在只改一件事，顾客在 C 店多等一秒。你会换掉第二家店吗？',
    '先交代演示口径。今天用杭州商圈作背景，所有门店和步行时间均为合成样本。'
  ],[sample,ui,'图标来自本项目 public/mark.svg。'])
}
{
  const s=page(2,'同样开两家，B + C 比 A + B 多覆盖 4 条上班路',
    '杭州咖啡连锁已有 3 家店，从 8 处候选铺中最多再选 2 家。月租 6 万元以内，共有 33 组可选',
    '杭州合成样本。35 条路线可在 15 分钟内直达，旧店已覆盖 7 条。绕行和等待合计不超过 180 秒，每条只计一次。',
    ['先看表现最好的 B 店。它能新增 11 条。单独看，A 店能带来 10 条，可其中 8 条与 B 重复。',
     '换成单独只新增 7 条的 C 店，重复只剩 1 条。两店一共新增 17 条。和月租低 6,000 元的 B + H 相比，优势又只剩一条。'],
    [sample,report+'第 1、4 页。4 个出口与 12 个楼宇入口配成 48 对，35 对可在 15 分钟内直达。',proof])
  write(s,'Panel heading','扣除旧店后，各组合新增的路线数（条）',rect(66,205,630,48),19,dark,true)
  const chart=s.charts.add('bar',{
    position:rect(59,255,607,332),categories:['A + B','B + H','B + C'],
    series:[{name:'新增路线（条）',values:[13,16,17],fill:'#9DB7AC',
      points:[{idx:0,fill:'#B4C9C0'},{idx:1,fill:'#72AC9A'},{idx:2,fill:green}]}],
    barOptions:{direction:'column',grouping:'clustered',gapWidth:69},hasLegend:false,
    xAxis:{line:{style:'solid',width:1,fill:'#A6BDB2'},textStyle:{typeface:family,fontSize:'18pt',fill:body}},
    yAxis:{min:0,max:20,majorUnit:5,tickLabelPosition:'none',majorGridlines:null,line:{width:0,fill:'none'}},
    dataLabels:{showValue:true,showSeriesName:false,showLegendKey:false,showCategoryName:false,
      showPercent:false,showBubbleSize:false,position:'outEnd',textStyle:{typeface:family,fontSize:'23pt',bold:true,fill:dark}}
  })
  applyPresentationChartFont(chart,{fontFamily:family})
  write(s,'Panel heading','单店排名前两名，重复 8 条',rect(727,205,493,49),20,dark,true)
  write(s,'单店排名','B 店新增 11 条，A 店新增 10 条。',rect(727,264,495,49),17,gray)
  write(s,'单店排名去重','11 + 10 − 8 = 13 条',rect(724,310,496,70),29,body,true)
  write(s,'Panel heading','保留 B 店，改选 C 店',rect(727,410,495,48),20,dark,true)
  write(s,'组合比较','C 店新增 7 条，只有 1 条与 B 重复。',rect(727,467,500,46),17,gray)
  write(s,'组合去重','11 + 7 − 1 = 17 条',rect(724,516,496,76),29,green,true)
}
{
  const s=page(3,'绕到 C 店买咖啡，最多能等多久？',
    '从江锦路 C 口（M3）出发，经万象城西（C）去杭州平安金融中心（O8）',
    '顺路开店杭州合成样本。蓝色实线表示经店路径，灰色虚线表示直达路径，两条路有部分重合。',
    ['先找到蓝色实线上的 C。站口到店要 264 秒，取完咖啡再到办公楼要 124 秒。灰色虚线是可以直接走过去的那一段。',
     '这条路在原始报价下很关键。旧店、B 店和 H 店都无法在三分钟的额外时间内覆盖它。'],
    [sample,report+'第 2 页。M3 到 O8 直达 223 秒，经 B 多用 924 秒，经 H 多用 297 秒。',ui])
  await picture(s,'walk','江锦路 C 口经 C 店至杭州平安金融中心的合成路线与直达对照',rect(66,189,578,434))
  write(s,'Panel heading','经店两段步行减去直达用时',rect(697,211,543,50),20,dark,true)
  write(s,'分段计时','站口到店 264 秒，店到楼 124 秒。\n直接走到楼下只用 223 秒。',rect(697,270,524,89),18,gray)
  write(s,'绕行算式','264 + 124 − 223 = 165 秒',rect(693,368,538,71),27,dark,true)
  write(s,'时间预算','假设顾客最多愿意多花 180 秒',rect(697,479,525,45),18,body)
  write(s,'等待余量','只剩 15 秒等咖啡',rect(693,525,536,84),35,green,true)
}
{
  const s=page(4,'等 15 秒选 B + C，再等 1 秒就改选 B + H',
    '只改 C 店的等待时间，其他条件不变。绕行和等候合计不超过 180 秒，才算顺路',
    '顺路开店杭州合成样本。等待计入经过 C 店的每条路线。B 是来福士南，H 是江锦路西。',
    ['先说“C 店排队 15 秒”，再问“那再多等一秒呢？”。第二句没提店名，助手会接着改 C 店。',
     '系统重新评估预算内的所有组合。B + C 少了一条独有路线，新增数和 B + H 持平。覆盖优先策略随后看租金，H 替代了 C。'],
    [report+'第 2、4 页。B 店月租 28,000 元，C 店 29,000 元，H 店 23,000 元。',compute,ui])
  table(s,[['C 店等待','经 C 多用','B + C 新增','B + H 新增','首选'],
           ['15 秒','180 秒','17 条','16 条','B + C'],
           ['16 秒','181 秒','16 条','16 条','B + H']],
    66,201,[129,147,162,161,137],[64,78,78],{right:[0,1,2,3],center:[4],hit:2,pad:13})
  write(s,'租金比较','B + C 月租 57,000 元，B + H 月租 51,000 元。',rect(66,477,752,51),19,body)
  write(s,'租金差','同样新增 16 条，B + H 每月少付 6,000 元。',rect(64,535,767,72),21,green,true)
  await picture(s,'pivot','等待调到 16 秒后，工作台提示超时 1 秒，并给出 C 店议价上限',rect(845,192,363,402))
}
{
  const s=page(5,'C 店月租降到 22,999 元，B + C 才重新入选',
    'C 店仍等 16 秒，两组都新增 16 条。“覆盖优先”在同分时比月租，同价时再比平均额外耗时',
    '顺路开店杭州合成样本。22,999 元是本轮覆盖优先的整元报价上限。平均耗时只统计各组确定新增的路线。',
    ['让业主先把 C 店月租降到和 H 店一样。两组都是 51,000 元，但 B + H 的顾客平均少花 18.5 秒。',
     '再降一元就改变了租金排序。此前超时的路线依旧超时。综合权衡还看配套和竞争，因此仍会选 B + H。'],
    [report+'第 2、4、5 页。',compute,'C 等待 16 秒、报价 22,999 元时，B + C 综合得分 13.8313，B + H 为 14.9039。'])
  table(s,[['C 店月租','B + C 月租','B + H 月租','覆盖优先','综合权衡'],
           ['23,000 元','51,000 元','51,000 元','B + H','B + H'],
           ['22,999 元','50,999 元','51,000 元','B + C','B + H']],
    66,196,[222,232,232,232,230],[63,79,79],{right:[0,1,2],center:[3,4],accent:(i,j)=>i===2&&[0,1,3].includes(j)})
  write(s,'Panel heading','同价时，B + H 平均少用 18.5 秒',rect(66,470,570,52),20,dark,true)
  write(s,'比时间','B + H 平均多用 36.3 秒，\nB + C 平均多用 54.8 秒。',rect(67,535,536,94),18,body)
  write(s,'Panel heading','为什么综合权衡仍选 B + H？',rect(685,470,530,52),20,dark,true)
  write(s,'综合得分','加上配套与竞争因素，B + H 得 14.90 分，\n高于 B + C 的 13.83 分。',rect(685,535,538,100),18,body)
}
{
  const s=page(6,'每月多付 6,000 元租金，要多卖多少单？',
    '回到原报价，先不计等待。B + C 比 B + H 多覆盖 1 条路线，每月多付 6,000 元',
    '顺路开店杭州合成测算。每店每月另有固定支出 24,000 元，未单列装修、税费和新旧店之间的订单转移。',
    ['请把额外租金和实际订单连起来。若其他成本相同，每天多卖 14 单，每月只能多贡献 5,880 元。每天多卖 15 单，才有 6,300 元。',
     '再把每店日均订单从 150 单降到 120 单。B + C 转为亏损，B + H 还剩 1,800 元。需要用可比门店订单验证这个风险。'],
    [report+'第 5 页。日均多卖订单的整数门槛为 6,000 ÷ 14 ÷ 30 向上取整。','server/engine.py 的 _finance()，server/profiles.py 的咖啡默认参数。'])
  write(s,'订单门槛','每天多卖 15 单',rect(62,216,531,106),46,green,true)
  write(s,'经营口径','每单收入 22 元，变动成本 8 元，\n每单可拿出 14 元抵租金。',rect(68,350,521,107),19,body)
  write(s,'计算依据','每月营业 30 天，两店合计每天需\n多卖 6,000 ÷ 14 ÷ 30 ≈ 14.29 单。',rect(68,472,520,110),19,gray)
  write(s,'Panel heading','不同订单量下，两家店合计月结余',rect(622,202,590,52),20,dark,true)
  table(s,[['每店日均','B + C','B + H'],['120 单','−4,200 元','1,800 元'],
           ['150 单','21,000 元','27,000 元'],['180 单','46,200 元','52,200 元']],
    622,267,[166,215,211],[57,65,65,65],{right:[0,1,2],negative:(i,j)=>i===1&&j===1})
  write(s,'经营限制','能否多卖 15 单，还要看可比门店的订单。',rect(622,559,594,74),17.5,dark,true)
}
{
  const s=page(7,'换个业态，选址助手怎样重新规划？',
    '内置规则按业态选择起终点，求解器逐条算绕行、逐组比较。可选语言模型辅助提取参数',
    '三组合成样本独立计算，编号只在各自样本内有效。独立枚举验证给定条件下的计算，不检验真实需求。',
    ['同样是顺路，咖啡看上班途中，茶饮看去商场和影院途中，便利店看回家途中。每组都按 6 万元、最多两家和 180 秒计算。',
     '模型不可用也能试算。缺少门店指向时助手会先追问，既有结果保持不变。用户可检查每条路线、调整报价并撤销。',
     '我们用另一套程序逐个枚举小规模候选组合。两套程序的答案一致，说明在给定条件下计算符合预期。'],
    [report+'第 3、4、6 页。server/advisor.py、server/profiles.py 和 server/engine.py。',proof,
     '包含等待和已采纳复核的同批合成输入，覆盖优先与综合权衡分别通过 128 / 128 组对照。各组样本不可累加。'])
  table(s,[['业态','出发点','目的地','入样路线','首选组合','新增路线'],
           ['咖啡','地铁出口','办公楼','35 条','B + C','17 条'],
           ['茶饮','地铁口或公交站','商场或影院','44 条','A + B','28 条'],
           ['便利店','地铁口或公交站','住宅小区','31 条','A + B','15 条']],
    66,195,[140,242,218,175,191,182],[57,66,66,66],{right:[3,5],center:[4],size:17.5})
  write(s,'Panel heading','另一套程序逐一枚举组合，复核两种策略',rect(66,493,1128,51),20,dark,true)
  write(s,'独立枚举对照','覆盖优先 128 组全部一致，综合权衡 256 组全部一致。',rect(66,553,1148,66),22,green,true)
}

// Only a locally supplied, versioned summary can contribute a live result.
// No POI text, links, routes, upstream messages or credentials are imported.
async function editionCheck() {
  const filename=path.join(root,'.artifacts/v4-live-summary.json')
  const data=await fs.readFile(filename,'utf8').catch(e=>{
    if (e.code==='ENOENT') return null
    throw e
  })
  if (!data) return null
  const v=JSON.parse(data.replace(/^\uFEFF/,''))
  if (v.city!=='杭州' || v.area!=='钱江新城' || !/^4\./.test(v.version) ||
      !/^2026-\d\d-\d\d$/.test(v.date) ||
      !['analysis','loca','poi','map','mcpCenter','walking','mcpWalking','applied','trip'].every(k=>typeof v[k]==='boolean')) {
    throw Error('Unrecognized V4 live summary')
  }
  if (!v.analysis || ![v.firstSeconds,v.totalSeconds].every(t=>Number.isFinite(t)&&t>0&&t<86400) ||
      v.totalSeconds<v.firstSeconds) return null
  const steps={map:'底图',poi:'地点检索',loca:'Loca 图层',mcpCenter:'MCP 定位',walking:'详细步行',
    mcpWalking:'MCP 步行对照',applied:'采用复核',trip:'生成实勘链接'}
  const pending=Object.entries(steps).filter(([k])=>!v[k]).map(([,label])=>label)
  const supplement=await fs.readFile(path.join(root,'.artifacts/v4-walk-summary.json'),'utf8').catch(e=>{
    if (e.code==='ENOENT') return null
    throw e
  })
  if (supplement) {
    const w=JSON.parse(supplement.replace(/^\uFEFF/,''))
    if (w.date!==v.date || w.city!==v.city || w.area!==v.area || w.mode!=='one-service-only-triple' ||
        ![v.webCalls,w.webCalls,w.cumulativeCalls].every(n=>Number.isInteger(n)&&n>0&&n<10000) ||
        w.cumulativeCalls!==v.webCalls+w.webCalls) throw Error('Unexpected V4 supplemental check')
    if (!v.walking && ['analysis','map','loca','poi','mcpCenter'].every(k=>v[k]===true) &&
        ['ok','walking','mcpWalking','applied','trip'].every(k=>w[k]===true)) return {
      status:'杭州实网首轮 '+v.firstSeconds.toFixed(2)+' 秒返回首份结果，'+v.totalSeconds.toFixed(2)+' 秒完成分析，详细步行复核未完成。',
      detail:'同商圈另选三个点，仅在服务端补测。三段步行、MCP 对照、复核后重算和生成实勘链接均通过。',
      foot:v.date+' 杭州钱江新城。Web 与 MCP 请求首轮 '+v.webCalls+' 次、补测 '+w.webCalls+
        ' 次，JS 地图另计。未打开实勘链接，手机端唤起待测。',
      note:'V4 杭州联调摘要 .artifacts/v4-live-summary.json 和 .artifacts/v4-walk-summary.json。首轮 '+
        v.firstSeconds.toFixed(2)+' 秒返回首份结果，'+v.totalSeconds.toFixed(2)+
        ' 秒完成商圈分析。补测使用另一组起点、候选店、目的地，原路线未通过。两次合计 '+w.cumulativeCalls+' 次 Web 和 MCP 请求。'
    }
  }
  return {
    status:'杭州实网单次分析，'+v.firstSeconds.toFixed(2)+' 秒返回首份结果，'+v.totalSeconds.toFixed(2)+' 秒完成商圈分析。',
    foot:v.date+' 杭州钱江新城。'+(pending.length?'本轮未验证'+pending.join('、')+'。':'本轮已验证详细步行与实勘链接生成。')+'手机端唤起需另测。',
    note:'项目 V4 杭州钱江新城单次联调摘要，'+v.date+'，.artifacts/v4-live-summary.json。计时只包含商圈分析。'
  }
}
{
  const live=await editionCheck()
  const s=page(8,'高德地图怎样帮拓店人员核实一条路？',
    '联网模式先查入口和步行时间。用户确认详细规划后，系统才用同一次复核的三段用时重算',
    live?.foot??'在线模式需配置高德授权。本页列出已接入的能力，未计入本版实网测试。手机端唤起需另测。',
    ['查找商圈后，先批量比较直达和经店用时。只有需复核的路线才单独查详细步行规划，避免把两轮结果混用。',
     '点选过街步骤可定位路段。入口移动后，系统会让原复核失效。情景连线只表示出行关系，实际走法以详细规划和现场为准。',
     live?[live.detail,live.foot].filter(Boolean).join(''):'现场用本地合成演示复算。'],
    [report+'第 7、8 页。server/providers.py、src/RouteWorkbench.tsx、src/amapLayers.ts、src/Map.tsx。',...(live?[live.note]:[])])
  table(s,[['拓店问题','使用的高德能力','如何核实'],
           ['店门在哪？','MCP 商圈定位、Web 地点搜索','查同名地点和入口，核对门店位置。'],
           ['到底绕多远？','Web 步行测距与路径规划','对照直达和经店两段，检查过街步骤。'],
           ['哪些路重复？','JS API 2.0、Loca 2.0','在地图上查看重叠覆盖和方案差异。'],
           ['如何带到现场？','MCP 专属地图、步行导航','生成实勘链接，扫码分段核对路线。']],
    66,180,[222,407,519],[54,62,62,62,62],{size:17,pad:14})
  write(s,'验证范围',live?.status??'缺失路段保留为待核实，旧店覆盖不明的路线不计入确定新增。',rect(66,518,1151,50),20,green,true)
  if(live?.detail) write(s,'单独补测',live.detail,rect(66,575,1150,73),17,body)
}
{
  const s=page(9,'先去 C 店计时，再决定和谁谈租',
    '建议连续三个工作日早高峰实走这条路。分别记录直达与经店步行时间，另记排队和取餐用时',
    '按合成路线和原报价试算。现场人次仅作展示，等待和报价可录入重算。租赁与经营条件须另行核实。',
    ['拓店经理先核对门禁、入口和铺位能否出租。把实勘等待和业主报价录入工作台，应用记录并重算，再把结果带到谈判桌。',
     '一天等 12 秒，另一天等 20 秒，建议分别复算。只有方案经得住现场波动，且有订单证据支持租差，才值得推进。',
     '这一秒的价值，是告诉我们签约前该先去哪里、测什么。欢迎评委再改一个条件，看看结论是否还站得住。'],
    [report+'第 6 页。src/Pivot.tsx 中 FieldDialog、src/Footfall.tsx。',ui])
  write(s,'Panel heading','如果实际等待不超过 15 秒',rect(66,209,680,55),22,dark,true)
  write(s,'短等候','按原报价，先看 B + C。请运营团队核实，\n两店能否比 B + H 每天多卖 15 单。',rect(66,272,614,106),19,body)
  write(s,'Panel heading','如果实际等待达到 16 秒',rect(66,409,680,55),22,dark,true)
  write(s,'长等候','原报价下先看 B + H。拿到 C 店新报价后，\n录入现场记录，重新比较两种策略。',rect(66,470,614,108),19,body)
  write(s,'复测','等待在临界值两侧波动时，两种情况都要算。',rect(65,587,614,54),19,green,true)
  await picture(s,'field','合成案例中的实勘记录。候选点 C，等待 16 秒，月租报价 29,000 元。',rect(691,189,524,393))
  write(s,'现场交接','应用记录并重算后，可导出决策报告。',rect(703,587,523,54),17,gray,true)
}

await fs.writeFile(path.join(stage,'expected-notes.json'),JSON.stringify(notesPlan,null,2))
const candidatePath=path.join(stage,'candidate.pptx')
const rawPath=path.join(stage,'artifact.pptx')
await (await PresentationFile.exportPptx(pres)).save(rawPath)
// Fill the document title and Explorer counts which the exporter defaults to
// "Presentation" and zero. Do not modify the slides or the validated file.
const prepareDraft = `
from zipfile import ZipFile
import sys
with ZipFile(sys.argv[1]) as src, ZipFile(sys.argv[2], "x") as dst:
    for item in src.infolist():
        name = item.filename
        data = src.read(name)
        if name == "docProps/core.xml":
            data = data.replace(b"<dc:title>Presentation</dc:title>", "<dc:title>顺路开店 V4 决赛答辩</dc:title>".encode())
        if name == "docProps/app.xml":
            for prop in ["Slides", "Notes"]:
                data = data.replace(f"<ap:{prop}>0<".encode(), f"<ap:{prop}>9<".encode())
        if "/charts/chart" in name and name.endswith(".xml"):
            print(name)
        dst.writestr(item, data)
`
const chartFiles=execFileSync(python,['-X','utf8','-c',prepareDraft,rawPath,candidatePath],
  {encoding:'utf8'}).trim().split(/\r?\n/)
if (chartFiles.length!==1) throw Error('Expected a single editable V4 comparison chart')
const chartSources=Object.fromEntries(chartFiles.map(k=>[k,
  '顺路开店 V4 杭州咖啡合成样本，docs/validation.md 第 1 节。统一按额外 180 秒、扣除旧店后新增路线数计算。']))
const finalPath=path.join(output,'v4-defense.pptx')
await finalizePresentation({
  ...requirements,workspaceDir:stage,candidatePath,finalPath,pythonExecutable:python,chartSources,
  integrityValidatorPath:helper('inspect_presentation_package_integrity.py'),
  layoutValidatorPath:helper('inspect_presentation_layout_geometry.py'),
  layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-bullet-geometry',
    ...requirements.requiredNativeTableOwnerSlides.flatMap(x=>['--require-native-table-slide',String(x)])],
  fontPolicy,verifyArtifactToolImport:true,receiptPath:path.join(stage,'validation.json')
})
console.log('Editable deck validated:',finalPath)
