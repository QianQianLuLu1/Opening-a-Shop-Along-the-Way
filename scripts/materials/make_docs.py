"""Generate the Chinese proposal and the unsigned contest form. Render with render_docx.py."""
from pathlib import Path
from docx import Document
from docx.shared import Mm, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH as Align, WD_TAB_ALIGNMENT
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE as RT
import urllib.request
import json
import re

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / 'deliverables'
TMP = HERE / '.build'
for directory in [OUT, TMP]:
    directory.mkdir(parents=True, exist_ok=True)
# Leave any existing participant fields and signature lines untouched on rebuild.
draft = OUT / '符合性声明_本人填写签署前草稿.docx'
if not draft.exists():
    template = TMP / 'declaration.docx'
    if not template.exists():
        urllib.request.urlretrieve('https://lbsai.amap.com/assets/contest/declaration-of-conformity.docx',template)
    form = Document(template)
    summary = '顺路开店以地铁出口至办公楼的通勤路径为样本，比较取咖啡要多走多久。应用扣除旧店和新店间的重复覆盖，在租金预算内筛选扩店组合，并给出谈租门槛和实勘建议。'
    assert len(summary)<200
    for idx, old, new in [(5,'千舆作品/AI 作品','AI 作品'),(6,'请填写你的作品名称','顺路开店'),(7,'[简要描述作品能力与价值]',summary)]:
        run = form.paragraphs[idx].runs[0]
        assert old in run.text
        run.text = run.text.replace(old, new)
    # The supplied template stores the last clause, liability text and signature in one run.
    sig = form.paragraphs[13].runs[0]
    sig.text = sig.text.replace(' 三、责任条款 若','\n三、责任条款\n若').replace(' 承诺人（本人签字）','\n\n\n承诺人（本人签字）').replace(' 日期：','\n日期：')
    sig.text = sig.text.replace('＿'*24,'＿'*18)
    form.save(draft)

doc = Document()
DARK = '112B43'
TEXT = '233F56'
TEAL = '09796F'
BLUE = '145DC9'
MUTED = '526B81'
FONT = 'Microsoft YaHei'
sec = doc.sections[0]
sec.page_width, sec.page_height = Mm(210), Mm(297)
sec.left_margin = sec.right_margin = Mm(22)
sec.top_margin = sec.bottom_margin = Mm(23)
sec.header_distance = sec.footer_distance = Mm(12)
sec._sectPr.xpath('./w:docGrid')[0].set(qn('w:linePitch'),'1')
doc.core_properties.title = '顺路开店：通勤咖啡连锁选址智能体'
doc.core_properties.subject = '2026 高德空间智能开发者大赛探图者计划 V2 形式 B 作品方案'
doc.core_properties.author = '顺路开店'
def setface(obj, size, color, bold=False):
    obj.font.name = FONT
    f = obj._element.get_or_add_rPr().rFonts
    for key in list(f.attrib):
        if 'theme' in key.lower():
            del f.attrib[key]
    f.set(qn('w:eastAsia'),FONT)
    obj.font.size = Pt(size)
    obj.font.bold = bold
    obj.font.color.rgb = RGBColor.from_string(color)
for style,size,color,bold in [('Normal',11.5,TEXT,False),('Title',31,DARK,True),('Heading 1',21,DARK,True),('Heading 2',13.5,TEAL,True),('Header',9,MUTED,False),('Footer',9,MUTED,False)]:
    st = doc.styles[style]
    if style in ['Header','Footer']: st.paragraph_format.tab_stops.clear_all()
    setface(st,size,color,bold)
    for border in st.element.xpath('./w:pPr/w:pBdr'):
        border.getparent().remove(border)
    pf = st.paragraph_format
    pf.space_before = Pt(0)
    pf.space_after = Pt(7)
    pf.line_spacing = Pt(20 if style=='Normal' else size*1.55)
    pf.widow_control = True

def mk(tag,**attrs):
    elem = OxmlElement('w:'+tag)
    for k,v in attrs.items(): elem.set(qn('w:'+k),str(v))
    return elem

def tab(p):
    p.paragraph_format.tab_stops.add_tab_stop(Mm(166),WD_TAB_ALIGNMENT.RIGHT)
    p.add_run('\t')

def run(p,s,sz=11.5,c=TEXT,b=False):
    r = p.add_run(s)
    setface(r,sz,c,b)
    return r
head = sec.header.paragraphs[0]
run(head,'顺路开店     通勤咖啡连锁选址智能体',9,TEAL,True)
tab(head)
run(head,'2026 高德空间智能开发者大赛',9,MUTED)
foot = sec.footer.paragraphs[0]
run(foot,'探图者计划      V2 形式 B 作品方案',9,MUTED)
tab(foot)
run(foot,'2026 年 12 月       /       ',9,MUTED)
foot._p.append(mk('fldSimple',instr='PAGE'))

def p(t, sz=11.5, color=TEXT, b=False, leading=20, before=0, after=7,style=None):
    para=doc.add_paragraph(style=style)
    pf=para.paragraph_format
    pf.line_spacing=Pt(leading)
    pf.space_before=Pt(before)
    pf.space_after=Pt(after)
    run(para,t,sz,color,b)
    return para

def small(t): return p(t,10,MUTED,leading=16,before=5,after=5)
def major(t): return p(t,14,DARK,True,leading=24,before=2,after=10)
def h(t): return p(t,13.5,TEAL,True,leading=22,before=9,after=5,style='Heading 2')
def page(label,title):
    k=p(label,10.5,BLUE,True,leading=16,after=7)
    k.paragraph_format.page_break_before=True
    p(title,21,DARK,True,leading=34,after=11,style='Heading 1')
def link(para, label, url, sz=10.5, b=False):
    edge=para.part.relate_to(url,RT.HYPERLINK,is_external=True)
    a=mk('hyperlink'); a.set(qn('r:id'),edge)
    r=run(para,label,sz,BLUE,b)
    r.font.underline=True
    a.append(r._r)
    para._p.append(a)
def table(rows,widths,right=(),size=10.5,lh=16,pad=5,highlight=()):
    assert sum(widths)==166
    tb=doc.add_table(rows=len(rows),cols=len(widths))
    tb.autofit=False
    tb.alignment=WD_TABLE_ALIGNMENT.CENTER
    tb._tbl.tblPr.append(mk('tblCellMar'))
    m=tb._tbl.tblPr[-1]
    for side in ['top','bottom','left','right']: m.append(mk(side,w=(pad if side in ['top','bottom'] else 7)*20,type='dxa'))
    for j,ww in enumerate(widths): tb.columns[j].width=Mm(ww)
    for i,row in enumerate(rows):
        trp=tb.rows[i]._tr.get_or_add_trPr()
        trp.append(mk('cantSplit'))
        if i==0: trp.append(mk('tblHeader'))
        for j,v in enumerate(row):
            cell=tb.cell(i,j)
            cell.width=Mm(widths[j])
            cell.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
            tint='DFF4F0' if i in highlight else ('F0F5FA' if i%2 else 'F9FBFD')
            cell._tc.get_or_add_tcPr().append(mk('shd', fill=DARK if i==0 else tint))
            para=cell.paragraphs[0]
            para.alignment=Align.RIGHT if j in right else Align.LEFT
            pf=para.paragraph_format
            pf.space_before=pf.space_after=Pt(0)
            pf.line_spacing=Pt(lh)
            pf.keep_with_next=(i==0)
            if isinstance(v,tuple):
                link(para,*v,sz=size,b=True)
            else:
                run(para,str(v),size,'FFFFFF' if i==0 else (TEAL if i in highlight else TEXT), i==0 or j==0 or i in highlight)
    return tb

def gap(lead=5): p('',sz=1,leading=lead,after=0)
def web(label,target): return (label,'https://lbs.amap.com/'+target)
case=json.loads((TMP/'case.json').read_text(encoding='utf-8'))

p('V2 形式 B     独立 AI 应用',11,BLUE,True,leading=18,after=12)
p('顺路开店',31,DARK,True,leading=47,after=5,style='Title')
p('基于高德地图的通勤咖啡连锁选址智能体',16,TEAL,True,leading=26,after=16)
major('一个商圈已有三家店。月租预算六万元，再开两家，先去看哪两个铺位？')
p('拓店经理通常会先从地铁出口找铺。假设出口旁的两间铺都在同一条上班路上，分别看都合适。一旦一起签约，品牌可能为同一批通勤路线付了两份租金。隔一条街的第三间铺，即使单独排名靠后，也可能补上旧店一直覆盖不到的办公楼。')
p('顺路开店把问题拆到每一条上班路。对同一个地铁出口和办公楼入口，系统分别计算直接上班、途中买咖啡的步行用时。拓店经理先定能接受的额外时间，系统再把原有门店已能服务的路线扣掉，比较预算内每种组合真正多覆盖了多少条。')
h('杭州钱江新城演示案例')
table(case['compare'],[44,34,46,42],right=[2,3],highlight=[2])
small(case['source'])
h('给拓店负责人的建议')
p(case['recommendation'])
p('合成案例可离线复算。四城已完成高德接口联调，杭州另做了浏览器验证，外部模型尚未实测。签约前仍需核实租金、取餐时间、产能和订单来源。')


page('01     选题背景','为什么地铁旁的铺位也会绕远？')
major('从地铁口走到店门的时间，只说明买咖啡的前半程。')
p('通勤顾客要赶到办公室。假设一间店就在出口对面，顾客取完咖啡还要走回路口过街。另一间店离出口略远，却紧挨写字楼入口。只看离地铁口的距离，拓店经理就可能把前一间排在前面。')
p('把出发点定为江锦路 C 口，终点定为杭州平安金融中心。样板路网中，直达需要 223 秒。两个候选点分别代入同一组起终点，就可以定位差异发生在哪一段。')
h('从江锦路 C 口出发的两种选择')
table([['经停位置','走到店门','再到楼宇','总步行时间','额外步行'],
       ['市民中心东（A）','214 秒','437 秒','651 秒','428 秒'],
       ['万象城西（C）','264 秒','124 秒','388 秒','165 秒']],
      [44,29,29,35,29],right=[1,2,3,4],highlight=[2])
small('表中均为教学样板的合成时间。地铁出口的字母和候选点的编号分别标记两类位置。')
p('A 点的前半程快了 50 秒，后半程却慢了 313 秒。假设顾客愿意多走 3 分钟，只有 C 点符合条件。把上限收紧到 2 分钟，这条通勤路线就不再计入两店的覆盖。')
h('初筛能回答什么')
p('这项计算适合门店选址的第一轮筛选。拓店人员可以沿着地图去核对拐角、过街设施和门禁。取餐等候、进楼排队、电梯拥堵和出杯速度都要分开记录。假设顾客留给买咖啡的总时间仅有 3 分钟，店内平均等候 1 分钟，步行部分就只剩 2 分钟。')
p('线下核实的重点是路径方向。站在地铁口看见一家店，并不能保证走到它的柜台后还能从另一侧直接进入楼宇。现场要从同一个出口出发，走到实际取餐口，再走到楼宇安检入口，按两段分别计时。')

page('02     项目介绍','智能体怎样把一句要求变成可查的结论')
p('在选址助手输入“最多开 2 家，月租预算 6 万元”，即可同时设置店数上限和月租总预算。条件面板会显示实际采用的参数。下图展示完整应用如何分析新商圈，已有方案调参时可复用步行矩阵。')
h('系统架构与数据流')
def layer(name,desc,tint,ink):
    tb=doc.add_table(rows=1,cols=2)
    tb.alignment=WD_TABLE_ALIGNMENT.CENTER
    tb.autofit=False
    for j,w in enumerate([46,120]):
        tb.columns[j].width=Mm(w)
        c=tb.cell(0,j)
        c.width=Mm(w)
        c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
        c._tc.get_or_add_tcPr().append(mk('shd',fill=tint if j==0 else 'EEF4F8'))
        pp=c.paragraphs[0]
        pp.paragraph_format.line_spacing=Pt(17)
        pp.paragraph_format.space_before=pp.paragraph_format.space_after=Pt(5)
        pp.alignment=Align.CENTER
        run(pp,[name,desc][j],10.5,ink if not j else TEXT,j==0)
def down(a):
    para=p(a,9.5,MUTED,leading=19,before=1,after=1)
    para.alignment=Align.CENTER
layer('地图工作台','React 与地图 JS API 展示范围、候选点和当前约束',DARK,'FFFFFF')
down('↓   选址请求')
layer('意图识别与校验','对话解析器提取条件，FastAPI 校验范围和数值',BLUE,'FFFFFF')
down('↓   地点与路线查询')
layer('高德服务接入','MCP 检索位置，Web 服务获取出入口和分段步行时间',TEAL,'FFFFFF')
down('↓   通勤时间矩阵')
layer('组合优化与经营测算','Python 引擎枚举可行方案，计算新增覆盖和逐店保本门槛',DARK,'FFFFFF')
down('↓   候选排序与证据')
layer('结果与复核','地图和决策书解释取舍，勘察人员据此核对关键路段',TEAL,'FFFFFF')
h('对话里出现的数字从哪里来？')
p('完整应用用本地规则解析常见指令，也可选配大模型。模型只接收用户输入和预算、店数、绕行及经营参数，求解器在校验参数后计算结果。单文件 HTML 通过浏览器内的 TypeScript 引擎复算合成案例。')
h('调整租金时，哪些步骤需要再跑一次？')
p('调整预算、报价或绕行上限时，求解器直接使用已有步行时间重新筛选组合。移动铺位、新增候选点或导入门店后，系统重新计算步行矩阵，在线模式下会再次请求高德服务。')
p('线上模式需要有效的高德授权。系统按工具返回值判断调用状态，并标注缺失数据。离线模式使用自建街区和约定的步行规则，便于断网演示和独立验算。每次分析均标注来源。')

page('02     项目介绍','第二家店能多覆盖哪几条路线？')
p('样板设置 4 个地铁出口和 12 个办公楼入口。先组合出 48 对起终点，只纳入步行直达不超过 15 分钟的 35 对。每对初始权重相同。这个筛选范围和顾客愿意为买咖啡多走的时间是两个独立条件。')
h('计算每个铺位对每条路线的影响')
p('用出口到店和店到楼宇的时间之和减去直达时间，得到额外步行时间。直达时间缺失时不纳入样本。经店路段缺失或经店比直达快超过 1 秒时，标为待核实。其余路线若多走的时间不超过上限，就计入覆盖，同一路线只计一次。')
p('先合并所有旧店的覆盖集合，再把这部分从每个新址的集合中扣掉。以 180 秒为上限，35 条路线中已有 7 条在旧店覆盖范围内。下表只计算剩余 28 条路线。')
table([['两店组合','第一店新增','第二店新增','两者重复','合并后新增'],
       ['来福士南和市民中心东','11 条','10 条','8 条','13 条'],
       ['来福士南和万象城西','11 条','7 条','1 条','17 条']], [49,30,30,26,31],right=[1,2,3,4],size=10,highlight=[2])
small('只对去除旧店后的新增路线求并集。例如第二行组合的新增量为 11 加 7 减 1，共 17 条。')
h('为什么放弃单独排名更高的市民中心东')
p('来福士南已覆盖的 11 条路线里，有 8 条也经过市民中心东。两店一起开，第二家只补了 2 条。万象城西单独只能新增 7 条，但与来福士南只重叠 1 条，因此能额外补上 6 条。')
p('系统枚举预算内所有不超过指定店数的组合。先比较去重后的新增覆盖权重，再比较月租和绕行时间。20 个候选点最多选 4 个，含暂不开店，一共只有 6,196 个子集。结果的适用范围限于这批候选、当前约束和已知样本。')
p('当旧店是否覆盖某条路线还无法确认时，即使新店可达，也先不计入确定新增。系统按确认新增的加权下界排序，另列可能覆盖的上界，方便拓店人员优先核查可能改变推荐的路段。')

page('03     商业价值','为多覆盖一条路线，值得多付多少租金？')
major('每月多付 6,000 元房租，需要每天多卖 15 单。')
p('比较两种组合。来福士南和万象城西每月合租 57,000 元，新增 17 条路线。把万象城西换成江锦路西，合租降至 51,000 元，仍然新增 16 条。两者差一条，具体涉及的路线可能不同。')
p('假设两店的其他成本相同，每张订单收入 22 元，原料、包材等变动成本合计 8 元，每单还剩 14 元抵扣固定支出。营业 30 天，每天多卖 14 单只贡献 5,880 元。增加到 15 单才达到 6,300 元，可以抵消月租差。')
h('把日单量假设换算成谈租上限')
p('单店每月除租金之外还需支付 24,000 元固定支出。将假设日单量乘以单均贡献和营业天数，再扣除这笔固定支出，就是不计目标利润的最高可承受月租。')
table([['假设日均订单','每月贡献总额','可承受月租','与 C 点报价之差'],
       ['120 单','50,400 元','26,400 元','少 2,600 元'],
       ['150 单','63,000 元','39,000 元','多 10,000 元'],
       ['180 单','75,600 元','51,600 元','多 22,600 元']], [38,42,38,48],right=[0,1,2,3],highlight=[2])
small('以万象城西月租 29,000 元为参照。按每天 150 单上下浮动 20%，这是经营假设。')
h('转成可以执行的看铺任务')
p('按相同条件，万象城西每天至少要卖 127 单，来福士南至少要卖 124 单。两家分开核算，防止组合总数掩盖某家长期亏损。如果实勘支持的产能低于门槛，先谈租或调整店型。')
p('签约前应另算装修摊销、转让费、税费和资金占用。若顾客只是从旧店转到新店，品牌整体并未获得同等新增收入。只有看过同品牌门店的订单变化，才有依据估计真实分流。')

page('03     商业价值','哪些变化会推翻推荐？')
p('拓店经理可以选择最难确认的条件做压力测试。下表保持样板路网和候选报价不变，每次仅改变允许绕行的时间或月租总预算。每组试验都按该条件重新计算旧店已经覆盖的路线。')
table([['步行上限','总预算','入选位置','组合月租','旧店已覆盖','净新增'],
       ['120 秒','6 万元','A 和 H','50,000 元','6 条','14 条'],
       ['180 秒','6 万元','B 和 C','57,000 元','7 条','17 条'],
       ['240 秒','6 万元','A 和 C','56,000 元','12 条','18 条'],
       ['180 秒','3 万元','B','28,000 元','7 条','11 条']], [25,24,30,33,30,24],right=[0,1,3,4,5],size=10,highlight=[2])
small('A 为市民中心东，B 为来福士南，C 为万象城西，H 为江锦路西。每次最多新增两店。')
h('早高峰排队会改变看铺顺序')
p('如果总共只有 3 分钟，取餐平均等候 1 分钟，就按 120 秒的绕行额度复算。此时首选变成市民中心东和江锦路西。两家月租少了 7,000 元。假设通勤者愿意多花 4 分钟，市民中心东和万象城西则排到首位。')
p('路线上限放宽，旧店能服务的范围也变大。因此，比较 180 秒与 240 秒两行时，除新增数外还要看旧店覆盖。把两项相加，品牌总覆盖从 24 条变为 30 条，样本总数均为 35 条。')
h('先验证最可能改变选择的事实')
p('先沿江锦路 C 口到办公楼的路线检查门禁，再选择相同工作日时段实测出杯和排队。如果确认某出口临时关闭，从样本中移除对应起点并重算。该情景没有模拟人群改走其他出口，复核时需要补充替代路径。')
p('月租预算降到 3 万元时，现有报价无法容纳两家店，来福士南可单独新增 11 条路线。若没有任何可负担的位置，保留暂缓扩店的选项，明确下一轮应调整报价或扩大找铺范围。')


page('03     商业价值与验证','把计算正确和经营有效分开验证')
h('对照实验用了同一批候选位置')
p('合成样板共得到 33 个预算内非空组合。先按各自的规则挑选位置，再把结果放回同一项通勤任务，统一以额外绕行不超过 180 秒、扣除旧店后的新增路线数进行复核。')
table([['选点规则','判定条件','入选位置','复核后新增'],
       ['直线距离','出口距门店不超过 300 米','B 和 H','16 条'],
       ['入口步行','从出口到店不超过 4 分钟','A 和 B','13 条'],
       ['逐家挑选','按单店新增量依次选入','A 和 B','13 条'],
       ['通勤绕行','比较到办公室前的额外步行','B 和 C','17 条']], [32,68,30,36],right=[3],highlight=[4])
small('目标指标本身采用绕行时间，结果只能说明各方法在这项任务中的差异，不能证明谁更接近真实销量。')
h('用另一套程序检查枚举结果')
p('独立验证程序对 128 组固定随机种子的合成网络逐个枚举，比较最优集合、确认新增的路线和可行组合数。128 组均与主程序一致。其中 17 组的加权新增量高于逐家选择，105 组持平，6 组没有可确认的正新增。')
p('复算时，在安装依赖后的项目根目录执行 python -m scripts.verify_engine。可核对随机种子 0 至 127 的生成逻辑、对照方法和运行环境下的计时结果。计时仅覆盖本机计算，不包含外部服务或界面渲染。')
h('四城接口联调与后续实勘')
p('据《高德在线演示四城联调报告》，2026 年 12 月 13 日，杭州、上海、深圳和北京均通过商圈检索、步行矩阵及逐段路线复核。四次分析用时 36.8 至 43.2 秒，均超过 30 秒目标。上海的 48 条样本均有待核实路段，暂时无法确认新增覆盖。建议先实走关键路线，单独记录门禁和过街等待。')
p('后续如获得经营数据授权，应按整片商圈留出验证，只使用决策日前已知信息。跟踪新店和相邻旧店的净增订单，单列促销与季节变化。当前没有这项经营验证的结论。')

page('04     高德能力清单','每项高德能力如何进入选址决策')
p('杭州另在浏览器中核验了底图、地点详情和步行路线，并生成实勘链接。其余三城核验了应用接口。高德客户端唤起、外部大模型和远程部署尚未实测。')
table([['开放平台能力','使用位置','业务用途与限制'],
       [web('地图 JS API 2.0','api/javascript-api-v2/guide/abc/jscode'),'交互地图','检查样本所在的街区和候选门店位置，结合路径核查入口。安全密钥由服务端管理。'],
       [web('Loca','product/loca'),'覆盖图层','用楼宇入口的覆盖样本数标示差异，避免把路线数解读为真实到访人数。'],
       [web('高德地图 MCP','api/mcp-server/summary'),'智能体工具','检索商圈、核对地点详情、复核步行路线。工具可用时生成实勘专属地图链接。'],
       [web('地理编码','api/webservice/guide/api/georegeo'),'范围核对','把地址定位到地图上，并用逆地理编码核对所属城市，减少同名地点混淆。'],
       [web('POI 搜索 2.0','api/webservice/guide/api-advanced/newpoisearch'),'选点与抽样','检索站口、办公楼、咖啡店及备选参照点。搜索结果有限，不能推断全部商铺数量或出租状态。'],
       [web('距离测量','api/webservice/guide/api/direction'),'通勤矩阵','按终点批量查询步行用时。系统跳过估算直线距离超过 5 公里的路段，标为未知。'],
       [web('路径规划 2.0','api/webservice/guide/api/newroute'),'逐段复核','检查站口到店和店到办公楼的步行路线，查看分段时间、导航动作和过街方式。'],
       [web('URI API','api/uri-api/guide/travel/route'),'现场勘察','在手机打开高德地图复查候选位置，按实际地点确认导航目的地。']],
       [42,31,93],size=10,lh=15,pad=5)
h('上线前的核查')
para=p('完整应用可在页面填写三项高德凭据，或沿用服务端配置。请对照',leading=19)
link(para,'官方配额说明','https://lbs.amap.com/pages/base_service_price',11.5)
run(para,'设置请求频率和单次预算。在线报告不导出原始路线或地图。按')
link(para,'平台服务协议','https://lbs.amap.com/pages/terms',11.5)
run(para,'处理第三方内容，未经许可不建立高德原始数据档案或训练数据集。')
para=p('录屏采用合成案例。四城接口记录和现场实勘结果应分别说明。可查阅',leading=19)
link(para,'赛事说明','https://juejin.cn/post/7712335392757907506',11.5)
run(para,'核对提交材料，商业部署前另行确认服务许可。')

alltext=''.join(doc.element.body.itertext())
chars = len(re.findall(r'[\u4e00-\u9fff]', ''.join(t.text or '' for t in doc.element.body.iter(qn('w:t')))))
assert chars>=3000, chars
print('Proposal Chinese characters',chars)
doc.save(OUT/'顺路开店_V2作品方案.docx')

