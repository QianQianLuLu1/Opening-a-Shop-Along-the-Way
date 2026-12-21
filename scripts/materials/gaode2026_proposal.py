"""生成并校验「顺路开店」高德 2026 探图者大赛参赛作品方案（独立 DOCX）。

只整理项目现有实现与文档中已核实的事实，不请求高德或模型接口，不读取任何密钥。
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
from io import BytesIO
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.shared import Mm, Pt, RGBColor
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT = ROOT / "deliverables" / "顺路开店_高德2026探图者大赛作品方案.docx"
PREVIEW_DIR = ROOT / ".artifacts" / "gaode2026-proposal"
FONT = "Microsoft YaHei"
WIDTH = 166
WEB = "https://lbs.amap.com/"

GREEN, INK, BODY, MUTED = "0B6B55", "123B33", "243F39", "506A63"
AMBER, LINK, MINT, PALE = "9B5216", "136087", "DDF2E9", "F1F6F4"

SECTIONS = [
    "一、项目概述与选题背景",
    "二、目标用户与痛点",
    "三、总体方案与核心流程",
    "四、高德地图与开放平台能力应用及必要性",
    "五、关键功能与技术实现",
    "六、创新点与差异化",
    "七、应用价值与落地推广",
    "八、当前完成度与已验证结果",
    "九、风险与后续规划",
]

REQUIRED_FACTS = [
    "17 条", "57,000", "51,000", "22,999", "23,000", "36.3", "54.8",
    "128/128", "256/256", "323/323", "47 次", "6.06", "10.23",
    "2026 年 12 月 16 日", "杭州钱江新城", "501", "165", "180",
    "maps_text_search", "maps_schema_personal_map", "v3/distance",
    "v5/direction/walking", "v5/place/around", "v3/geocode/regeo",
    "PlaceSearch", "AutoComplete", "IndoorMap", "HeatMapLayer",
    "PrismLayer", "PulseLinkLayer", "Loca", "URI API",
]

BANNED = ["AMAP_", "webKey", "jsKey", "securityCode", "apiKey", "TODO", "sk-"]


def _element(tag: str, **attrs):
    obj = OxmlElement("w:" + tag)
    for key, value in attrs.items():
        obj.set(qn("w:" + key), str(value))
    return obj


def _face(obj, size: float, color: str, bold: bool = False):
    obj.font.name = FONT
    fonts = obj._element.get_or_add_rPr().rFonts
    for attr in list(fonts.attrib):
        if "theme" in attr.lower():
            del fonts.attrib[attr]
    fonts.set(qn("w:eastAsia"), FONT)
    obj.font.size = Pt(size)
    obj.font.color.rgb = RGBColor.from_string(color)
    obj.font.bold = bold


def _write(p, text: str, size: float, color: str = BODY, bold: bool = False):
    run = p.add_run(text.replace("`", ""))
    _face(run, size, color, bold)
    return run


def _link(p, title: str, path: str, size: float = 10.0):
    url = WEB + path.lstrip("/")
    rel = p.part.relate_to(url, RT.HYPERLINK, is_external=True)
    item = _element("hyperlink")
    item.set(qn("r:id"), rel)
    run = _write(p, title, size, LINK, True)
    run.font.underline = True
    item.append(run._r)
    p._p.append(item)


def _font_paths() -> tuple[Path, Path]:
    fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    regular, bold = fonts / "msyh.ttc", fonts / "msyhbd.ttc"
    if not regular.is_file() or not bold.is_file():
        raise FileNotFoundError("缺少微软雅黑字体 msyh.ttc / msyhbd.ttc，无法绘制中文图示。")
    return regular, bold


def _canvas(width: int, height: int, regular: Path, bold: Path):
    image = Image.new("RGB", (width, height), "#F3F8F5")
    draw = ImageDraw.Draw(image)

    def font(size: int, heavy: bool = False):
        return ImageFont.truetype(str(bold if heavy else regular), size)

    def label(x, y, text, size, fill=INK, heavy=False, anchor="lm"):
        draw.text((x, y), text, font=font(size, heavy), fill="#" + fill, anchor=anchor)

    def box(x0, y0, x1, y1, title, sub, color):
        draw.rounded_rectangle((x0, y0, x1, y1), radius=24, fill="#FFFFFF", outline="#" + color, width=5)
        draw.rounded_rectangle((x0, y0, x1, y0 + 16), radius=8, fill="#" + color)
        label((x0 + x1) / 2, (y0 + y1) / 2 - 22, title, 50, INK, True, "mm")
        if sub:
            label((x0 + x1) / 2, (y0 + y1) / 2 + 40, sub, 36, MUTED, False, "mm")

    def arrow(x0, y0, x1, y1):
        draw.line((x0, y0, x1, y1), fill="#" + GREEN, width=8)
        draw.polygon([(x1, y1), (x1 - 24, y1 - 17), (x1 - 24, y1 + 17)], fill="#" + GREEN)

    return image, draw, label, box, arrow


def figure_flow() -> BytesIO:
    regular, bold = _font_paths()
    image, draw, label, box, arrow = _canvas(2200, 730, regular, bold)
    label(70, 66, "从一句追问到一份可复查的实勘清单", 52, INK, True)
    steps = [
        ("01 商圈定位", "MCP / Web / 地理编码"),
        ("02 多点取样", "三业态 · POI 与入口"),
        ("03 步行矩阵", "v3/distance 步行批量测时"),
        ("04 组合求解", "预算内枚举双策略"),
        ("05 临界复核", "步行规划 2.0 + MCP 对照"),
        ("06 实勘报告", "试算 · 专属地图 · 导出"),
    ]
    for index, (title, sub) in enumerate(steps):
        col, row = index % 3, index // 3
        x0 = 70 + col * 700
        y0 = 150 + row * 270
        box(x0, y0, x0 + 610, y0 + 190, title, sub, GREEN if row == 0 else LINK)
        if col < 2:
            arrow(x0 + 618, y0 + 95, x0 + 688, y0 + 95)
    # 蛇形衔接：03 右列底部回到 04 左列顶部
    draw.line((1775, 340, 1775, 382), fill="#" + GREEN, width=8)
    draw.line((1775, 382, 375, 382), fill="#" + GREEN, width=8)
    draw.line((375, 382, 375, 402), fill="#" + GREEN, width=8)
    draw.polygon([(375, 420), (358, 398), (392, 398)], fill="#" + GREEN)
    label(1100, 682, "合成样板可完全离线复算；在线模式按请求预算调用高德服务，缺段按未知处理。", 34, MUTED, False, "mm")
    stream = BytesIO()
    image.save(stream, format="PNG")
    stream.seek(0)
    return stream


def figure_flip() -> BytesIO:
    regular, bold = _font_paths()
    image, draw, label, box, arrow = _canvas(2200, 760, regular, bold)
    label(70, 58, "一秒与一元：临界条件如何改变组合", 52, INK, True)
    limit = 419
    x0, x1 = 520, 2040
    at = lambda sec: x0 + round(sec / limit * (x1 - x0))
    rows = [
        (225, 165, 15, "165 + 15 = 180 秒（达标）", "B + C · 新增 17 条 · 月租 57,000 元", GREEN),
        (435, 165, 16, "165 + 16 = 181 秒（超限）", "B + H · 新增 16 条 · 月租 51,000 元", AMBER),
    ]
    for y, walk, wait, title, result, color in rows:
        label(70, y - 88, title, 44, color, True)
        draw.rounded_rectangle((at(0), y - 46, at(walk) - 4, y + 46), radius=10, fill="#" + GREEN)
        label((at(0) + at(walk)) / 2, y, "经店两段步行 165 秒", 36, "FFFFFF", True, "mm")
        draw.rounded_rectangle((at(walk), y - 46, at(walk + wait), y + 46), radius=10, fill="#" + color)
        label(at(walk + wait) + 22, y, f"等待 {wait} 秒", 36, color, True)
        label(at(0), y + 88, result, 40, INK, True)
    draw.line((at(180), 110, at(180), 560), fill="#" + AMBER, width=6)
    label(at(180), 604, "绕行上限 180 秒", 38, AMBER, True, "mm")
    label(1100, 700, "同租 23,000 元时 B + H 平均 36.3 秒优于 54.8 秒；C 降至 22,999 元后 B + C 以 50,999 元入选。",
          32, MUTED, False, "mm")
    stream = BytesIO()
    image.save(stream, format="PNG")
    stream.seek(0)
    return stream


class Proposal:
    def __init__(self):
        doc = self.doc = Document()
        section = doc.sections[0]
        section.page_width, section.page_height = Mm(210), Mm(297)
        section.left_margin = section.right_margin = Mm(22)
        section.top_margin, section.bottom_margin = Mm(23), Mm(22)
        section.header_distance = section.footer_distance = Mm(11)
        for grid in section._sectPr.xpath("./w:docGrid"):
            grid.getparent().remove(grid)
        doc.core_properties.title = "顺路开店_高德2026探图者大赛作品方案"
        doc.core_properties.subject = "2026 高德空间智能开发者大赛探图者计划 V2 形式 B 参赛作品方案"
        doc.core_properties.author = "顺路开店"
        doc.core_properties.created = doc.core_properties.modified = datetime.now(timezone.utc)
        doc.core_properties.comments = ""
        roles = [
            ("Normal", 11.5, BODY, False, 20.5, 0, 7),
            ("Title", 30, INK, True, 43, 0, 6),
            ("Heading 1", 18, GREEN, True, 28, 16, 10),
            ("Heading 2", 13.5, INK, True, 22, 10, 5),
            ("Heading 3", 11.5, GREEN, True, 19, 6, 3),
            ("Deck", 13, MUTED, False, 22, 0, 10),
            ("Note", 9.5, MUTED, False, 15.5, 4, 6),
            ("Caption", 9, MUTED, False, 14, 2, 8),
            ("Header", 9, MUTED, False, 15, 0, 0),
            ("Footer", 9, MUTED, False, 15, 0, 0),
        ]
        for role, size, color, bold, lead, before, after in roles:
            style = (doc.styles[role] if role in doc.styles
                     else doc.styles.add_style(role, WD_STYLE_TYPE.PARAGRAPH))
            _face(style, size, color, bold)
            for border in style.element.xpath("./w:pPr/w:pBdr"):
                border.getparent().remove(border)
            fmt = style.paragraph_format
            fmt.tab_stops.clear_all()
            fmt.line_spacing, fmt.space_before, fmt.space_after = Pt(lead), Pt(before), Pt(after)
            fmt.widow_control = True
            if role.startswith("Heading") or role == "Title":
                fmt.keep_with_next = True
        for p in (section.header.paragraphs[0], section.footer.paragraphs[0]):
            p.paragraph_format.tab_stops.add_tab_stop(Mm(WIDTH), WD_TAB_ALIGNMENT.RIGHT)
        head, foot = section.header.paragraphs[0], section.footer.paragraphs[0]
        _write(head, "顺路开店  V4", 9.5, GREEN, True)
        _write(head, "\t高德 2026 探图者大赛作品方案", 9, MUTED)
        _write(foot, "顺路开店 · 多业态多店选址智能体\t第 ", 9, MUTED)
        foot._p.append(_element("fldSimple", instr="PAGE"))
        _write(foot, " 页 / 共 ", 9, MUTED)
        foot._p.append(_element("fldSimple", instr="NUMPAGES"))
        _write(foot, " 页", 9, MUTED)

    def p(self, text: str, style: str = "Normal", *, align=None, after=None):
        paragraph = self.doc.add_paragraph(style=style)
        if align is not None:
            paragraph.alignment = align
        if after is not None:
            paragraph.paragraph_format.space_after = Pt(after)
        parts = text.split("**")
        for index, part in enumerate(parts):
            part = part.replace("`", "")
            if not part:
                continue
            run = paragraph.add_run(part)
            if index % 2:
                run.bold = True
                run.font.color.rgb = RGBColor.from_string(INK)
        return paragraph

    def chapter(self, title: str, new_page: bool = False):
        paragraph = self.p(title, "Heading 1")
        paragraph.paragraph_format.page_break_before = new_page
        return paragraph

    def h2(self, title: str):
        return self.p(title, "Heading 2")

    def note(self, text: str):
        return self.p(text, "Note")

    def bullets(self, items: list[str]):
        for item in items:
            paragraph = self.p("•  " + item)
            paragraph.paragraph_format.left_indent = Mm(4)
            paragraph.paragraph_format.first_line_indent = Mm(-3.2)
            paragraph.paragraph_format.space_after = Pt(3)

    def diagram(self, stream: BytesIO, caption: str):
        paragraph = self.doc.add_paragraph()
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        paragraph.paragraph_format.first_line_indent = Pt(0)
        paragraph.paragraph_format.keep_with_next = True
        paragraph.paragraph_format.line_spacing = 1.0
        paragraph.paragraph_format.space_before = Pt(4)
        paragraph.paragraph_format.space_after = Pt(0)
        pic = paragraph.add_run().add_picture(stream, width=Mm(WIDTH - 2))
        for side in ("distL", "distR", "distT", "distB"):
            pic._inline.set(side, "0")
        pic._inline.docPr.set("descr", caption)
        self.p(caption, "Caption", align=WD_ALIGN_PARAGRAPH.CENTER)

    def table(self, rows, widths, *, numeric=(), header=True, size=10, line=15.5, pad=4.5):
        assert sum(widths) == WIDTH, f"表格列宽合计必须为 {WIDTH}"
        table = self.doc.add_table(rows=len(rows), cols=len(widths))
        table.autofit = False
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        margins = _element("tblCellMar")
        for side in ("top", "bottom", "left", "right"):
            margins.append(_element(side, w=round(20 * (pad if side in {"top", "bottom"} else 6)), type="dxa"))
        table._tbl.tblPr.append(margins)
        for col, width in zip(table.columns, widths):
            col.width = Mm(width)
        for i, row in enumerate(rows):
            assert len(row) == len(widths)
            props = table.rows[i]._tr.get_or_add_trPr()
            props.append(_element("cantSplit"))
            if i == 0 and header:
                props.append(_element("tblHeader"))
            for j, value in enumerate(row):
                cell = table.cell(i, j)
                cell.width = Mm(widths[j])
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
                shade = INK if (i == 0 and header) else (PALE if i % 2 == 0 else "F9FBFA")
                cell._tc.get_or_add_tcPr().append(_element("shd", fill=shade))
                paragraph = cell.paragraphs[0]
                fmt = paragraph.paragraph_format
                fmt.space_before = fmt.space_after = Pt(0)
                fmt.line_spacing = Pt(line)
                fmt.keep_with_next = i == 0 and header
                paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT if j in numeric else WD_ALIGN_PARAGRAPH.LEFT
                if isinstance(value, tuple):
                    _link(paragraph, value[0], value[1], size=size)
                else:
                    color = "FFFFFF" if (i == 0 and header) else BODY
                    _write(paragraph, str(value), size, color, i == 0 and header)
        return table


def cover(doc: Proposal):
    doc.p("顺路开店", "Title")
    doc.p("基于高德地图的多业态多店选址智能体", "Deck")
    doc.p("高德 2026 探图者大赛 · 参赛作品方案", "Heading 2")
    doc.table([
        ["项目", "内容"],
        ["作品名称", "顺路开店（版本 V4，软件版本号 4.0.0）"],
        ["参赛赛事", "高德 2026 探图者大赛；现有资料中的赛事全称与阶段为「2026 高德空间智能开发者大赛 · 探图者计划 V2 形式 B 独立 AI 应用」。正式赛道、模板、篇幅与匿名要求以主办方申报页为准（待确认）。"],
        ["方案日期", "2026 年 12 月"],
        ["编制依据", "项目当前实现、README、高德接入说明、算法验证报告、V4 验收与演示记录及 2026-12-16 杭州钱江新城两次实网测试脱敏摘要。"],
        ["数据口径", "文中案例为合成演练数据；实网结果与未验证事项分别标注。所有功能与数字均可回溯到项目现有资料，未虚构客户、合作、营收或奖项。"],
    ], [32, 134], size=10, line=16, pad=5)
    doc.p("", after=4)
    doc.table([
        ["作品速览", "说明"],
        ["一句话定位", "给连锁拓店负责人一张可复查的选址路线清单：先扣除旧店已覆盖的路线，再在预算内比较新店组合，并把步行时间、现场排队与租金报价放进同一套可复算的规则中。"],
        ["核心问题", "「多等一秒，为什么要换一家店？再少一元，还会换回来吗？」——把选址从「离地铁近」推进到「顾客整段动线多花多久」。"],
        ["面向对象", "咖啡、茶饮、便利店等连锁品牌的拓店负责人与区域加盟商，以及需要复核选址依据的运营、拓展与投资人员。"],
        ["高德能力", "高德 MCP、Web 服务（地点检索与详情、周边 POI、地理编码、步行矩阵、步行路线规划 2.0）、JS API 2.0 与 Loca 2.0 图层、专属实勘地图与 URI 步行导航。"],
        ["当前状态", "三业态合成样板、双策略求解、四轮追问、九格试算、实勘记录、报告导出、高德在线分析、Windows 免安装包、单文件离线演示与容器部署均已具备；外部大模型可用性、手机端链接唤起、公开部署与真实商业效果仍待确认。"],
    ], [30, 136], size=10, line=16, pad=5)
    doc.note("阅读提示：本方案中的「条」均指合成样本中的出行情景数量，不代表真实客流、订单量、进店率或利润。"
             "合成案例、实网接口测试与尚未验证的能力在第八章分开说明。")


def chapter1(doc: Proposal):
    doc.chapter("一、项目概述与选题背景", new_page=True)
    doc.h2("1.1 作品定位")
    doc.p("**顺路开店是一款面向连锁拓店负责人的多业态多店选址智能体。**它不试图替代经营判断，"
          "而是把开店前最费时、最容易凭感觉的几个问题算清楚：在给定月租预算、可开数量和顾客愿意多走的时长上限内，"
          "应该组合哪几家候选铺位？哪一条路线最可能因排队或报价而改变结论？明天最值得先去现场核实哪几处？")
    doc.p("作品把高德地图的 POI 检索、地理编码、步行距离矩阵、详细步行路线规划、专属实勘地图与地图可视化能力串成一条闭环："
          "从商圈取样开始，到组合求解、临界路线复核，再到现场实勘记录与决策报告导出。"
          "用户既可以在完整版中接入自己的高德授权分析真实商圈，也可以直接打开离线单文件演示，用内置三套合成样板复算全部规则。")
    doc.h2("1.2 选题背景")
    doc.p("连锁品牌拓店通常从「离地铁口近不近」「单店评分高不高」开始筛选，但顾客的真实决策发生在完整动线上："
          "从地铁出口走到店铺，买完再走到写字楼、商场或小区。只看出口到店的距离，会漏掉取餐后的后半程；"
          "按单店表现各自选出前两名，又容易忽略两家新店之间、以及新店与旧店之间的重复覆盖。"
          "此外，现场排队多一秒、房东报价少一元，都可能让首选组合发生变化，而这些条件在传统表格里往往被当作静态数字。")
    doc.p("以杭州钱江新城咖啡合成样板为例：4 个地铁出口、12 个目的地、8 个候选点、3 家旧店，组成 48 对出行情景，"
          "其中 35 对满足「直达步行不超过 15 分钟」的入样条件，旧店已覆盖 7 对。月租预算 60,000 元、最多新开 2 家、"
          "绕行上限 180 秒时，共有 33 个可行非空组合。若按单店表现依次选入前两名 A 与 B，两店重复覆盖 8 条路线，"
          "合计只新增 13 条；换成 B 与 C 后，重复仅 1 条，合计新增 17 条，月租 57,000 元。")
    doc.h2("1.3 从「一个临界条件」理解选址问题")
    doc.p("在默认组合 B + C 下，江锦路 C 口经候选 C 到杭州平安金融中心的两段步行合计 388 秒，直达为 223 秒，"
          "额外步行 165 秒；在 180 秒的绕行上限内，留给排队和取餐的时间正好 15 秒。若 C 店等待变成 16 秒，"
          "额外用时达到 181 秒，这条路线不再计入；固定看 B + C 将少 1 条，而 B + H 也有 16 条且月租少 6,000 元，"
          "「覆盖优先」因此切换到 B + H。若 C 店把月租降到与 H 相同的 23,000 元，两组总租同为 51,000 元，"
          "再由平均额外耗时决定胜负（B + H 为 36.3 秒，B + C 为 54.8 秒）；再降 1 元到 22,999 元，"
          "B + C 以总月租 50,999 元重新入选。")
    doc.p("这正是本作品的切入点：**不把选址做成一次性的静态排名，而是做成可以被追问、试算、复核和带到现场的决策过程。**"
          "多等一秒与再少一元展示的是算法在给定假设下的边界，并不意味着真实顾客必然如此选择；签约前仍需要多次实测、"
          "核对入口门禁、可租状态与真实订单。")
    doc.note("口径说明：以上门店、步行用时、等待、租金与经营参数均来自合成样板；路线条数用于比较给定目标下的方案差异，"
             "不能换算成真实客流、订单量、营业额或盈利。")


def chapter2(doc: Proposal):
    doc.chapter("二、目标用户与痛点")
    doc.h2("2.1 目标用户与使用任务")
    doc.p("目标用户是咖啡、茶饮、便利店等连锁品牌的**拓店负责人、区域加盟商和拓展运营人员**。"
          "他们的典型任务不是「画一张热力图」，而是在有限预算和有限时间里做出一组可执行的取舍："
          "先看哪几家铺位、给房东的最高报价是多少、哪些路线必须实走、哪些条件一旦变化就要重算。"
          "本作品面向这些任务提供对话式参数调整、地图联动、九格试算表、实勘记录与可下载报告。")
    doc.h2("2.2 三种业态对应三类出行任务")
    doc.table([
        ["业态", "顾客任务", "起点 → 目的地", "500 米配套采样", "默认入样", "覆盖优先首选"],
        ["咖啡", "上班通勤", "地铁出口 → 写字楼", "商务园区、公交站", "35 条", "B + C，新增 17 条"],
        ["茶饮", "逛街休闲", "地铁或公交站 → 商场、影院", "餐厅、休闲娱乐", "44 条", "A + B，新增 28 条"],
        ["便利店", "回家途中", "地铁或公交站 → 住宅小区", "社区服务、快递站", "31 条", "A + B，新增 15 条"],
    ], [18, 24, 48, 30, 18, 28], numeric=(4,), size=9.5, line=15, pad=4.5)
    doc.note("数据来源：项目 README、docs/validation.md 与 docs/V4验收与演示.md 中的合成样板。"
             "三组案例起终点不同、样本各自独立，编号只在本案例内有效，不能直接比较不同业态的市场需求大小。")
    doc.h2("2.3 核心痛点与作品应对")
    doc.table([
        ["痛点", "在传统做法中的表现", "顺路开店的应对"],
        ["出发与到达不完整", "只量出口到店或店到地铁口的距离，忽略取餐后走到目的地的后半程。",
         "把「起点→门店→目的地」两段步行相加再减直达，并把店内等待计入额外用时。"],
        ["多店重复覆盖", "单店各自排名靠前，合在一起却重叠覆盖同一批出行情景。",
         "扣除旧店覆盖后，在预算内枚举新店组合；多条新店覆盖同一路线只计一次。"],
        ["临界条件难解释", "排队多一秒、报价少一元就推翻结论，但说不清是哪条路线、哪项条件导致的。",
         "给出临界路线、获得与失去的路线清单、等待与报价九格试算表，并支持撤销与重算。"],
        ["线上与现场脱节", "地图上的点位、入口与实际可租铺位不一致，实勘记录散落在微信和表格里。",
         "支持导航入口/出口切换、室内地图辅助、实勘等待与报价录入重算、专属实勘地图与报告导出。"],
        ["结论不可复查", "参数、假设和取舍过程没有留痕，难以向团队或投资方解释。",
         "报告区分实勘演练、现场录入与试算；关键能力与额度边界公开说明，双引擎与独立枚举交叉验证。"],
    ], [30, 64, 72], size=9.5, line=15, pad=4.5)
    doc.h2("2.4 价值主张")
    doc.p("对拓店负责人而言，作品的价值不是给出一句「选 B 和 C」，而是交付三样可以继续行动的东西："
          "**一张预算内的组合对比、一条最值得先实走的临界路线、一份带假设与边界的决策报告。**"
          "当现场实测与线上测算不一致时，用户可以把真实等待、报价和排除状态录入系统重新计算，"
          "而不是回到手工表格里重新拼凑。")
def chapter3(doc: Proposal):
    doc.chapter("三、总体方案与核心流程")
    doc.h2("3.1 总体架构")
    doc.p("作品采用「React + Zustand 前端、FastAPI 后端、NumPy 求解器、高德服务适配层」的分层结构。"
          "前端负责交互、方案状态与地图联动；后端负责参数校验、调用高德 MCP 与 Web 服务、批量枚举组合并返回可解释结果；"
          "地图同源页面 `/amap.html` 加载高德 JS API 2.0 与 Loca 2.0；另有一条纯浏览器路径，"
          "由 `src/browserEngine.ts` 在本地求解合成样板，并通过 `scripts/standalone.py` 打包成单文件离线 HTML。")
    doc.p("选址助手是可选增强：**语言模型只识别意图和提取参数，所有覆盖、组合、路线数与报价上限均由程序计算。**"
          "未配置模型时使用本地规则；模型解析失败时回退到规则；换商圈需要用户在页面确认。"
          "这保证了「说得清为什么」——即使不调用外部模型，常用调参和四轮追问也能完整复算。")
    doc.h2("3.2 核心流程")
    doc.bullets([
        "**商圈定位与多点取样**：未指定具体地点时，优先用高德 MCP 的 `maps_text_search` 与 `maps_search_detail` 识别商圈；"
        "失败则改用限定城市的 Web 搜索，必要时用 `v3/geocode/geo` 定位地址。随后按业态在商圈中心 1,500 米内检索地铁出口、"
        "公交站、写字楼、商场、影院、住宅小区以及候选铺位，优先采用导航入口、地铁出口和室内建筑信息。",
        "**步行矩阵**：用 `v3/distance`（`type=3` 步行）按目的地分批计算出口到楼宇、出口到店、店到楼宇的秒数；"
        "相同坐标记 0，直线超过 5 公里或缺少有效结果的路段标为未知；无有效直达时间时中止分析。",
        "**组合求解**：扣除旧店已覆盖路线，过滤关闭起点、排除点和不可负担组合，按预算与店数约束比较全部可行非空组合；"
        "覆盖优先依次比较新增路线权重总和、总月租、加权平均额外耗时，综合权衡再加入 500 米配套与竞品系数。",
        "**临界复核**：针对可能改变结论的路线，用 `v5/direction/walking` 分两段获取经店步行与直达的用时、距离、说明和折线，"
        "每段最多保留三条备选；额度允许时再用 MCP 的 `maps_direction_walking` 对首段交叉核验，差异超过 30 秒提示实走。",
        "**实勘与报告**：现场可录入等待、月租、备注和排除状态并重算；用 `maps_schema_personal_map` 生成实勘专属地图链接，"
        "失败时降级为高德 URI 步行导航；最终导出区分「实勘演练、现场录入、试算」的决策报告。",
    ])
    doc.diagram(figure_flow(),
                "图 1　总体流程与数据流。合成样板可完全离线复算；在线模式按请求预算调用高德服务，"
                "缺段和未知信息不作为确定新增。")
    doc.h2("3.3 四轮条件变化示例")
    doc.p("默认咖啡样板、覆盖优先策略下，只改动 C 店等待或租金，首选组合会按规则变化。下表是项目验收中反复使用的四轮追问，"
          "每一轮都可以在「3 分钟演示」或对话框中复现；输入「撤销」可回到上一步。")
    doc.table([
        ["输入或初始状态", "经 C 店额外用时", "覆盖优先首选", "确定新增", "组合月租"],
        ["默认方案（等待 0 秒，C 月租 29,000 元）", "165 秒", "B + C", "17 条", "57,000 元"],
        ["C 店排队 15 秒", "180 秒", "B + C", "17 条", "57,000 元"],
        ["那再多等一秒呢？", "181 秒", "B + H", "16 条", "51,000 元"],
        ["租金谈到 23,000 元", "181 秒", "B + H", "16 条", "51,000 元"],
        ["C 店月租降到 22,999 元", "181 秒", "B + C", "16 条", "50,999 元"],
    ], [62, 30, 24, 22, 28], numeric=(1, 3, 4), size=9.5, line=15.5, pad=4.5)
    doc.note("数据来源：README 与 docs/V4验收与演示.md。表内「经 C 店额外用时」只跟踪江锦路 C 口经 C 到杭州平安金融中心的路线；"
             "改变 C 店等待会影响所有经过 C 的路线；表列「组合月租」始终是整组新店的合计月租。")
    doc.diagram(figure_flip(),
                "图 2　一秒与一元的临界翻转（合成样板）。165 + 15 = 180 秒刚好达标；165 + 16 = 181 秒超出上限，"
                "覆盖优先由 B + C 切换为 B + H；同租 23,000 元时再由平均额外耗时比较，C 降至 22,999 元后重新入选。")
    doc.h2("3.4 两种策略与统一硬约束")
    doc.table([
        ["策略", "排序规则", "适用场景与边界"],
        ["覆盖优先", "依次比较确定新增路线的权重总和、总月租、加权平均额外用时；仍相同则优先店少、编号靠前的组合。",
         "回答「先把预算用在能服务最多新路线的地方」。不把配套与竞品计入得分。"],
        ["综合权衡", "在覆盖分基础上，按默认 60% / 20% / 20% 权重加入 500 米配套分与竞品距离分；每条新增路线取可覆盖它的最高点位系数。",
         "回答「如果也在意沿途配套与同业密度，首选是否变化」。系数表达决策偏好，不能解释为到店概率。"],
        ["共同硬约束", "月租预算、可开数量（0 至 4 家）、绕行上限、排除点、关闭起点、无有效直达不入样、缺失或不明路线不计确定新增。",
         "两种策略共用同一套约束与路线矩阵，便于对照差异来源。"],
    ], [24, 80, 62], size=9.5, line=15, pad=4.5)
    doc.note("综合权衡的配套与竞品取样半径为直线 500 米；任一参选点缺少某项采样时，本轮所有参选点统一舍去该项权重；"
             "若可用权重全为零，则回到覆盖优先。")


def chapter4(doc: Proposal):
    doc.chapter("四、高德地图与开放平台能力应用及必要性")
    doc.p("本章只列出项目代码与接入说明中实际调用的高德能力，并说明每项能力为何是这个选址问题所必需。"
          "在线模式以高德返回的数据为基础；离线演示只使用内置合成样本与本地规则。")
    doc.h2("4.1 开放平台能力与作品用途")
    doc.table([
        ["高德能力", "实际调用或配置", "在作品中的具体用途", "为什么必需"],
        ["MCP 接入与商圈定位", "Streamable HTTP 连接高德 MCP 端点 `mcp.amap.com/mcp`，`initialize`、`tools/list` 发现工具；`maps_text_search`、`maps_search_detail`。",
         "把用户输入的城市与商圈解析为可核验的中心坐标；拒绝同名跨城误选；MCP 失败时回退限定城市的 Web 搜索。",
         "商圈是全部取样与测算的原点；若中心不可核验，后续路线和组合都会失去意义。"],
        ["地点检索 2.0（Web）", "`v5/place/text`、`v5/place/detail`、`v5/place/around`，带城市限制、分类码、`radius`、`show_fields=navi,indoor,business`。",
         "按 POI 分类码检索地铁出入口、公交站、写字楼、商场、影院、住宅小区、候选铺位、竞品与配套；读取导航入口、出入口和室内建筑字段。",
         "选址对象必须是真实的城市地点与入口，不能靠手填坐标或静态名单；同一商圈内同类型点位相距不足 15 米时合并。"],
        ["地理编码与逆地理编码", "`v3/geocode/geo` 地址转坐标；`v3/geocode/regeo` 坐标反查行政区与地址。",
         "POI 搜索无法定位时按地址找商圈；手选位置或点位偏离时核对所在城市与行政区；区分「找错城市」与「找不到」。",
         "用户可能只给街道地址或手工落点；没有行政区校验，无法确认候选是否属于当前商圈。"],
        ["步行距离矩阵", "`v3/distance`，`type=3`，按同一终点合并多个起点，按 `origin_id` 匹配；直线 >5 公里或缺失标未知。",
         "批量得到出口到店、出口到楼宇、店到楼宇的步行秒数，构成覆盖判断的基础矩阵；最多同时核对四个目的地。",
         "直线距离无法反映过街、绕行与楼层差异；没有批量步行时间，就无法在预算内枚举组合。"],
        ["步行路线规划 2.0", "`v5/direction/walking`，请求经店两段与直达，`alternative_route=3`，`show_fields=cost,navi,polyline`，按需带 POI 标识与室内标记。",
         "对临界路线做详细复核，替换同一组起终点、门店、目的地对应的步行用时；返回三条备选、分步说明与轨迹；特定参数错误时在预算内按两端坐标兜底一次并提示核对入口。",
         "矩阵是估算，用户需要看到「怎么走、从哪个入口进」才能确认方案；只做矩阵无法解释过街、门禁与室内接驳。"],
        ["MCP 步行交叉核验与专属地图", "`maps_direction_walking` 对照首段；`maps_schema_personal_map` 生成实勘专属地图链接。",
         "首段 Web 与 MCP 用时差超过 30 秒时提醒实走；把选定点位与真实 POI 标识交给高德地图，供现场实勘；无有效链接时降级为逐点导航。",
         "不同服务对同一路段的估算可能有差异；实勘需要能把候选点带到现场的工具，而不能只停在网页截图。"],
        ["JS API 2.0", "同源 `/amap.html` 加载 `AMap.Map`（二维/三维、俯仰 50°、旋转 −15°、街区近景 17.8 级）、`Buildings`、`Scale`、`Geocoder`、`PlaceSearch`（`search`、`searchNearBy`、`searchInBounds`）、`AutoComplete`、`IndoorMap`、卫星/路网图层；`/_AMapService/` 代理安全密钥。",
         "三维街区查看候选与楼体；按关键词、周边矩形或多边形检索并过滤、排序、加入候选或观察名单；切换 POI 坐标、导航入口、导航出口；室内图辅助核对出入口；卫星与路网切换。",
         "拓店人员要在地图上确认「这扇门朝哪开、顾客从哪进」，二维点位列表无法提供入口与室内信息。"],
        ["Loca 2.0 可视化", "`ScatterLayer`、`HeatMapLayer`、`PrismLayer`、`Circle`、`PulseLinkLayer`、`PulseLineLayer`，与原生折线配合。",
         "总览显示新增覆盖，热力显示起终点权重与未覆盖缺口，价值用柱高表示单店独立新增，竞品/配套画 500 米圈，流向/差异连接起终点并对比策略，复核路线显示真实轨迹。",
         "把数字变成可读图，才能快速发现「哪条路线没覆盖、哪两家店重复、哪组方案更值得看」；Loca 失败时降级为简化图层，原生折线仍可用。"],
        ["URI API 步行导航", "按高德 URI API 生成步行导航链接，二维码在本机生成。",
         "把实勘点位拆成到店、离店分段导航，环卫与现场人员可在手机上逐点打开；专属地图不可用时作为备份。",
         "实勘发生在街区现场，需要从网页自然衔接到手机导航；链接能否唤起客户端仍取决于设备环境（待确认）。"],
    ], [23, 46, 54, 43], size=8.5, line=13.5, pad=3.5)
    doc.note("能力调用依据：server/amap.py、server/providers.py、src/amap.ts、src/amapFrame.ts、src/poi.ts、src/amapLayers.ts 与 docs/高德接入.md。"
             "高德地点与路线数据的发布使用须遵守高德开放平台服务协议；自动检索到的地点只代表核查线索，不代表铺位正在招租。")
    doc.h2("4.2 能力组合的必要性")
    doc.p("这些能力不是并列的「功能清单」，而是解决同一个问题的前后环节：**没有 POI 与入口信息，就无法建立真实的起终点网络；"
          "没有批量步行时间，就无法比较预算内组合；没有详细步行复核，就无法解释为什么某条临界路线在 165 秒与 181 秒之间翻转；"
          "没有地图与实勘工具，结论就无法被带到现场验证。**因此项目把「高德返回的数据是否足够」作为一等公民处理："
          "缺段、超出步行时间、城市不符或覆盖不明的路线都标为未知，不计入确定新增；授权失败、限流或配额耗尽时停止当前轮次，"
          "而不是用直线或合成数据冒充在线结果。")
    doc.h2("4.3 输入限制与额度边界")
    doc.bullets([
        "自有点位支持 CSV 导入（UTF-8、最多 100 KB、GCJ-02 坐标、经度在前）：已有门店最多 40 家、候选点最多 20 个；"
        "候选月租可留空按高级设置默认值处理。",
        "在线默认参数：检索半径 1,500 米（500–2,500）、出发点 4 个（1–12）、目的地 12 个（1–25）、候选点 8 个（1–20）；"
        "服务端默认每秒请求上限 3、每次分析请求上限 60 次（含握手与重试）；每进程每分钟联网业务请求默认上限 24 次。",
        "额度不足时保留已完成的查询并区分「数据缺失」与「查无结果」；任一参选点缺少某类配套/竞品样本时，全体参选点统一舍去该项权重；"
        "在线报告导出经营假设与核验清单，不持久保存原始地点或路线。",
    ])
def chapter5(doc: Proposal):
    doc.chapter("五、关键功能与技术实现")
    doc.h2("5.1 技术栈与模块职责")
    doc.table([
        ["层次", "技术或模块", "职责与关键设计"],
        ["前端交互", "React 18、Zustand、TypeScript、Vite、ECharts、Motion、qrcode、PapaParse",
         "管理当前方案、对话、试算表、实勘记录、报告与外观；读取 CSV 自有点位；在本机生成实勘二维码；构建产物由 FastAPI 同源提供。"],
        ["后端服务", "Python 3.12、FastAPI、httpx、NumPy",
         "校验参数与请求体；管理会话与密钥来源；按请求预算和 QPS 调度高德 Web 与 MCP 调用；提供分析、模拟、对话、路线复核、报告等接口。"],
        ["求解引擎", "server/engine.py（NumPy 批量比较）、src/browserEngine.ts（浏览器求解）",
         "枚举预算内组合、扣除旧店覆盖、比较双策略、计算临界路线与试算；服务端与浏览器引擎由独立枚举脚本交叉校验。"],
        ["高德适配", "server/amap.py、server/providers.py、server/profiles.py",
         "封装 Web 服务与 MCP 调用、分类码检索、步行矩阵、详细步行复核、专属地图、错误码与降级；统一处理预算、限流与未知路段。"],
        ["地图与图层", "src/amap.ts、src/amapFrame.ts、src/poi.ts、src/amapLayers.ts、src/mapScene.ts",
         "同源 iframe 加载 JS API 2.0 与 Loca 2.0；管理三维街区、建筑、室内图、检索插件与七类主题图层；切换时释放旧图层并暂停动画。"],
        ["离线演示与交付", "scripts/standalone.py、scripts/package_windows.py、Dockerfile",
         "把同一套前端、合成样本和浏览器求解器打包为单文件 HTML；提供 Windows 免安装包与单服务容器部署。"],
        ["可选对话模型", "OpenAI 兼容接口（默认通义千问兼容地址与 `qwen-plus`）",
         "仅用于识别问题类型、提取城市商圈与标量参数；不支持或解析失败时使用本地规则；组合、路线和经营结果始终由程序计算。"],
    ], [22, 52, 92], size=9.5, line=15, pad=4.5)
    doc.h2("5.2 关键功能与实现要点")
    doc.table([
        ["功能", "实现要点", "用户可见结果"],
        ["覆盖优先与综合权衡", "先扣除旧店已覆盖或覆盖不明的路线；多家新店覆盖同一路线只计一次并取最短额外用时；组合按预算、店数、绕行上限过滤后全量比较。",
         "同一份数据下给出两种首选组合、差异路线与选择理由，支持一键切换。"],
        ["临界路线与等待/报价试算", "按当前组合的路线余量与改变条件后的组合结果选出优先核实对象；九格试算表取三档等待与三档报价，在浏览器本地逐格重算，可预览、应用和撤销（会话最多保留 20 步）。",
         "看到某条路线只差几秒或某一报价只差 1 元就会换店；可把假设条件应用回方案再核对。"],
        ["对话式多轮追问", "本地规则识别门店指向、等待、报价、预算、店数与绕行上限；可选模型只提取参数和主题；缺少门店指向时先澄清；换商圈需确认。",
         "可用自然语言连续追问「C 店排队 15 秒」「那再多等一秒呢？」「租金谈到 23,000 元」，每轮实时重算并解释原因。"],
        ["实勘记录与决策报告", "已有店可记录等待（0–3600 整秒）、备注（≤160 字）与排除状态，候选点另填月租和是否可租；保存后重算已有覆盖、新增覆盖与合计覆盖。报告导出经营假设、测算和核验清单。",
         "把现场获得的等待与报价带回系统重新决策；报告区分实勘演练、现场录入与试算，可下载或打印。"],
        ["地图核验与多图层联动", "原生 JS API 负责底图、建筑、室内、检索与路线折线；Loca 负责热力、柱体、散点、脉冲连线与流向；「总览、热力、价值、竞品、配套、流向、差异」共用当前方案。",
         "在地图上逐点核对入口、500 米配套与竞品圈、未覆盖缺口和策略差异；Loca 不可用时降级但保留折线复核。"],
        ["离线单文件演示", "把合成样本、前端资源与浏览器求解器打入单个 HTML；无需联网、密钥或安装运行环境。",
         "评审与用户可在断网环境完整复算三套样板、对话、九格试算、实勘记录与报告。"],
    ], [26, 82, 58], size=9.5, line=15, pad=4.5)
    doc.h2("5.3 确定性计算与可解释性")
    doc.p("作品把「理解输入」和「算出结论」严格分开：可选模型收到的是当前输入、月租预算、新店数量、绕行上限与经营参数，"
          "程序不会把门店网络、原始地图响应或高德工具交给模型；模型不能自行回传覆盖条数、组合或报价上限。"
          "系统输出 `best`（覆盖优先）、`balanced`（综合权衡）、`context`（各点依据与有效权重）、`gap`（当前策略的未覆盖路线与补点假设），"
          "使每一次推荐都有对应的条件、权重与路线明细。")
    doc.p("在工程实现上，/api/analyze 先返回覆盖预览，再补充候选点周边的竞品与配套样本；调整预算、租金、绕行或经营参数时复用已有矩阵，"
          "移动或新增候选点、导入门店后只补发生变化或缺失的路段；新商圈会重置关站、起点权重、排除点与报价。"
          "在 8 候选点、最多开 2 家、33 个可行组合的合成场景中，完整求解中位数 4.79 毫秒、P95 为 17.03 毫秒；"
          "20 候选点、最多开 4 家、6,195 个组合时中位数 134.82 毫秒、P95 为 169.75 毫秒（本机、排除网络与渲染）。")
    doc.h2("5.4 安全、额度与降级")
    doc.p("高德与模型密钥相互独立，默认写入服务端本机文件 `data/credentials.json`（可通过 `SHUNLU_DATA_DIR` 改变目录），"
          "也可切换为浏览器 `localStorage` 缓存；接口只回传加载地图所需的 JS Key，Web 服务密钥与 JS 安全密钥不在响应中回显、不写入日志。"
          "远程部署要求同源 HTTPS 转发，经 `/_AMapService/` 代理附加安全密钥；会话 Cookie 设置 HttpOnly 与 SameSite=Strict。"
          "额度方面，高德请求按 QPS 排队并计入每次作业预算；遇到限流、配额不足或预算耗尽时停止本轮，不静默重试或切换成合成数据；"
          "详细步行复核在授权失败、限流或预算中断时不会改用坐标兜底。")
    doc.h2("5.5 测试与工程验证")
    doc.p("项目采用可重复的自动化验证：算法侧用独立枚举程序对照生产求解器，并用 Node.js 运行浏览器求解器与服务端逐组比对；"
          "接口与界面侧覆盖高德设置流程、密钥本机保存与浏览器缓存迁移/回滚、外观与点触光感、多尺寸布局、离线演示和打包校验。"
          "截至现有发布记录，项目原有 `pytest` 共 501 项（481 项应用测试 + 20 项总包检查），本方案新增 4 项文档校验测试；另有几何/地图、录屏复现与在线界面等脚本检查。"
          "所有默认检查使用合成样本与模拟接口，不需要高德或模型密钥。")


def chapter6(doc: Proposal):
    doc.chapter("六、创新点与差异化")
    doc.p("本作品的创新不在于调用某一个单点接口，而在于**把高德的空间能力组织成一套可复查的选址决策方法**。"
          "与只看直线距离、单店排名或静态热力的做法相比，差异主要体现在以下六点。")
    doc.h2("6.1 六项创新点")
    doc.bullets([
        "**从「离得近」到「完整动线多花多久」**：把起点到店、店到目的地两段步行相加减去直达，再加上店内等待，"
        "统一新旧店的覆盖判定；覆盖不明的旧店路线不计入确定新增，避免把未知当零绕行。",
        "**组合级优化而非单店排名**：在预算和店数约束内枚举全部可行组合，明确处理旧店与新店、新店与新店之间的重复覆盖。"
        "合成样板中，单店前两名合计只新增 13 条，组合优化后 B + C 新增 17 条，说明「各自最好」不等于「合起来最好」。",
        "**把现场排队与租金报价放进同一套可复算模型**：等待按秒计入所有经过该店的路线，报价按元参与月租排序；"
        "临界路线与九格试算表把「多一秒换店、少一元换回」摊开解释，并支持应用与撤销。",
        "**多源高德能力协同与证据分级**：用 MCP 定位商圈与交叉核验首段，用 Web 地点/步行服务建立矩阵，用 JS API 与 Loca 核准入口与图层，"
        "用详细步行规划修正临界路线，用专属地图和 URI 导航衔接现场；每一级证据都标注来源与缺口。",
        "**「模型理解意图、程序负责计算」的确定性智能体**：可选模型只提取参数，覆盖、组合、路线和报价均由双引擎求解；"
        "不配置模型也能用本地规则完成多轮追问；服务端与浏览器 323 组完整结果一致。",
        "**从网页到现场的闭环与离线可用**：实勘等待/报价可回填重算，报告可下载打印，专属地图与逐点导航可带到现场；"
        "同时提供无需网络和密钥的单文件离线演示，便于不同环境复核与评审。",
    ])
    doc.h2("6.2 与常见做法的对照")
    doc.table([
        ["对比维度", "只看直线半径或入口距离", "单店评分/排名依次选入", "顺路开店的组合优化"],
        ["覆盖口径", "通常只看到店距离，忽略取餐后路程；以直线或单段用时近似。",
         "逐店评估覆盖，店与店之间可能重复。", "完整动线额外用时，先扣旧店覆盖，多店重复只计一次。"],
        ["预算与约束", "多用于筛选单点，难以直接回答组合问题。",
         "较少同时处理预算、店数、绕行与排除点。", "在预算、最多 0–4 家、绕行上限和排除条件下比较全部可行组合。"],
        ["现场条件", "等待与报价通常事后另表处理，难以联动推荐。",
         "调整一个门店条件后需要手工重排。", "等待、报价、排除可录入或试算并触发重算，解释路线增减。"],
        ["可复查性", "依据分散在地图截图和表格里。",
         "排名依据固定，难以说明组合差异来源。", "给出临界路线、获得/失去路线、两策略差异、假设与未验证边界，可导出报告。"],
        ["合成对照结果", "按出口 300 米直线选 B + H，按同一 180 秒标准复核新增 16 条。",
         "依次选入 A + B，新增 13 条，重复覆盖 8 条。", "覆盖优先 B + C 新增 17 条、月租 57,000 元；综合权衡 B + H 新增 16 条、月租 51,000 元。"],
    ], [24, 40, 42, 60], size=9, line=14.5, pad=4)
    doc.note("对照结果来自 docs/validation.md 的同一组合成样板，用于说明不同选法在给定目标下的差异，"
             "不构成对任何其他方法或产品的普遍评价，也不能外推到真实城市或真实经营表现。")


def chapter7(doc: Proposal):
    doc.chapter("七、应用价值与落地推广")
    doc.h2("7.1 对用户与业务的价值")
    doc.p("**决策价值**：把预算内「选哪几家、为什么」变成可对比的组合清单，把「哪条路线最可能翻盘」变成可实走的核查顺序，"
          "把「最多能谈到多少租金」变成有条件的边界值，而不是拍脑袋的数字。"
          "在合成样板中，B + C 比 B + H 每月多付 6,000 元、多覆盖 1 条路线；在每单贡献 14 元、每月营业 30 天的假设下，"
          "两店合计日均至少多卖 15 单才能抵消租差（按相同的整数单量计划，14 单每月只贡献 5,880 元）。"
          "单店保本与组合入选是两种不同口径：按每天 150 单估算，B、C、H 的单店承租上限均为 39,000 元；"
          "但 C 要在覆盖优先组合中胜出，默认报价下上限为 32,000 元，若等待 16 秒则降至 22,999 元。")
    doc.p("**效率与协作价值**：实勘记录、等待与报价、九格试算和报告集中在同一工作台，减少在地图、表格和聊天记录之间反复搬运；"
          "报告保留假设、口径与未核实项，便于拓店、运营与投资人员在同一个事实基础上讨论。"
          "**社会与行业价值**：把本地生活服务选址中的「可验证」环节做细，强调不把合成数据包装成经营结论，"
          "有助于中小连锁以更低成本获得可解释的选址工具。需要说明的是，以上价值来自合成条件与规则推演，"
          "真实门店的客流、订单、租金与盈利仍须独立验证。")
    doc.h2("7.2 落地形态")
    doc.table([
        ["落地形态", "当前状态", "适用方式"],
        ["Windows 免安装包", "已具备。解压后进入 `Shunlu` 双击 `start.cmd`，自带 Python 与依赖，可按需接入高德与模型。",
         "适合拓店人员本机使用与离线评审，无需单独安装 Python 或 Node.js。"],
        ["单文件离线 HTML", "已具备。把同一套规则、三套合成样板、对话、试算、实勘记录与报告打入一个文件。",
         "适合无网络、无密钥环境的演示与培训；只使用本地样本，不提交密钥、不联网分析。"],
        ["源码/Docker 单服务", "已具备。FastAPI 同源提供页面、地图入口、接口与高德代理；Docker 挂载数据卷可保留本机密钥文件。",
         "适合团队部署到受控的 HTTPS 环境，接入真实高德授权与自有 CSV 点位。"],
        ["拟议的赛后试点（待确认）", "尚未实施，也无签约客户、合作或营收数据。",
         "拟与一家有明确开店计划的区域连锁合作：在同一批可租铺位上先由拓店经理独立排出实勘顺序，再查看系统建议，记录哪些候选因入口、排队或报价变化，以及无效走访次数和形成短名单的时间。"],
    ], [30, 76, 60], size=9.5, line=15, pad=4.5)
    doc.h2("7.3 推广路径（拟议与待确认）")
    doc.bullets([
        "**近期（拟议）**：在获得用户授权与真实高德配额的前提下，用真实旧店、可租铺位和实勘记录跑通完整版流程；"
        "由运营人员用可比门店订单检验「多覆盖的路线能否抵消租差」，而不是只看路线条数。",
        "**中期（待确认）**：从咖啡、茶饮、便利店扩展到其他连锁业态，需要补充对应的 POI 分类码、起终点类型、配套类别与经营参数；"
        "当前三业态之外的配置尚未验证。",
        "**规模化（待确认）**：当前应用最多比较 20 个候选点、最多新开 4 家；即使预算无限，非空组合也随点数快速增长。"
        "扩大到全城需要先改善候选取样并分区缩小范围，现有验证只覆盖给定候选集内的求解。",
        "**交付与合规（待确认）**：正式对外提供在线服务时，需按高德开放平台协议核对地图与数据发布许可、账号额度、访问控制与隐私要求；"
        "所有试点、合作与商业效果均尚未签署或验证。",
    ])
def chapter8(doc: Proposal):
    doc.chapter("八、当前完成度与已验证结果")
    doc.h2("8.1 功能完成度")
    doc.table([
        ["模块", "当前状态", "验证方式或边界"],
        ["三种业态合成样板", "已完成。咖啡、茶饮、便利店各含独立起终点、候选点、旧店与配套类别。",
         "默认咖啡样板 48 对中 35 对入样、旧店覆盖 7 对；茶饮 44 条入样、A + B 新增 28 条；便利店 31 条入样、A + B 新增 15 条。"],
        ["双策略与组合求解", "已完成。覆盖优先、综合权衡共用硬约束；支持 0–4 家新店、排除点、关闭起点与补点测算。",
         "独立枚举覆盖优先 128/128、综合权衡 256/256；双引擎 323/323 完整结果一致。"],
        ["临界路线与试算表", "已完成。提供等待/报价九格试算、预览、应用与撤销、临界路线提示。",
         "默认九格中 C 店入选 7 格；四轮追问结果可复现；11 组输入的 99 个试算格双引擎逐格一致。"],
        ["对话式追问", "已完成本地规则路径；可选外部模型仅做意图与参数提取。",
         "本地规则可完成四轮追问；外部大模型可用性尚未验证（待确认）。"],
        ["地图、图层与在线分析", "已完成 JS API 2.0、Loca 2.0 与降级路径，支持自有点位 CSV 导入与三业态在线分析。",
         "界面备选路线、室内楼层切换、二维码、故障降级等用模拟响应检查；真实高德仅完成下述两次杭州范围测试。"],
        ["实勘记录与报告", "已完成等待/报价/排除录入、重算、报告导出与实勘地图衔接。",
         "可从工作台、临界路线或报告进入；分时人次仅供页面展示，不进入模型、报告或组合评分。"],
        ["交付与部署形态", "已完成 Windows 免安装包、单文件离线演示、源码与预构建网页、操作视频、Docker 单服务说明。",
         "操作视频时长 225.16 秒；交付目录 `deliverables/V4/` 内含方案、答辩、视频与压缩包；复验脚本在 README 列出。"],
    ], [26, 68, 72], size=9, line=14.5, pad=4)
    doc.h2("8.2 算法与工程验证")
    doc.table([
        ["验证任务", "结果", "说明"],
        ["独立枚举：覆盖优先", "128 / 128 一致", "固定随机种子生成门店位置、闭站、缺失、租金、排除点、权重、预算与绕行；17 组优于单店顺选，105 组相同，6 组无正新增。"],
        ["独立枚举：综合权衡", "256 / 256 一致", "使用 6 种权重组合，35 组首选与覆盖优先不同；得分由逐条绕行与点位系数输入复核。"],
        ["等待与路线复核", "各 128 / 128 一致", "同一批样本分别对覆盖优先与综合权衡逐条复算，其中 11 组选择不同。"],
        ["双引擎对照", "323 / 323 一致", "Python 服务端与 Node.js 中的浏览器求解器核对的路线、覆盖与组合结果一致；另 11 组输入 99 格试算逐格一致。"],
        ["本机求解耗时", "中位 4.79 ms / P95 17.03 ms；20 点 4 店时中位 134.82 ms / P95 169.75 ms", "8 候选点、最多 2 家、33 个可行组合；20 候选点、最多 4 家、6,195 个组合。排除网络、模型与界面渲染，耗时随机器变化。"],
        ["自动化测试", "原有 pytest 501 项（481 应用 + 20 总包检查），另有本方案新增 4 项校验测试", "原有统计见现有发布记录；另有独立枚举、双引擎、浏览器界面、外观与打包检查脚本。"],
    ], [30, 42, 94], size=9, line=14.5, pad=4)
    doc.note("数据来源：docs/validation.md、README、docs/V4发布校验.md。各验证任务之间可能共用样本，组数不能简单相加；"
             "程序一致性验证的是给定候选集与输入下的求解正确性，不代表真实城市取样具有代表性。")
    doc.h2("8.3 高德实网验证（2026 年 12 月 16 日，杭州钱江新城）")
    doc.table([
        ["验证范围", "已观察到", "未覆盖或限制"],
        ["首轮浏览器与本机服务联动，共 31 次 Web 与 MCP 请求",
         "商圈分析使用 30 次请求，约 6.06 秒返回覆盖预览、10.23 秒完成本次分析；高德三维地图、Loca、地点检索、MCP 商圈定位均通过。",
         "第 31 次请求进入详细步行复核，因有效数据不足中止；该轮未完成原路线复核应用与实勘链接生成。"],
        ["同一商圈另选三个公开点，仅服务端补测，共 16 次请求",
         "地点检索、步行矩阵、经店两段与直达详细规划、MCP 首段对照、采用复核后重算、生成实勘链接均通过。",
         "未重跑首轮商圈分析与原路线，未重复加载 JS 地图，未在手机上唤起链接；坐标兜底分支未触发。"],
        ["合计与口径", "两次合计 47 次 Web 服务与 MCP 请求；握手与重试按实际请求计数，JS 地图会话与代理调用另计；首轮耗时仅代表该次分析。",
         "结果不证明外部语言模型可用、公开部署可访问、样本能代表真实客流或门店能够盈利。"],
    ], [38, 68, 60], size=9, line=14.5, pad=4)
    doc.h2("8.4 当前口径与未验证事项")
    doc.bullets([
        "**已记录验证**以 2026-12-16 两次杭州测试与算法复核为准；JS 地图会话、备选路线、室内切换、二维码与故障降级等交互另用模拟响应验证。",
        "**未验证**：外部大模型的实际可用性与输出稳定性、手机端实勘链接唤起、公开部署、Microsoft Office 原生排版、真实经营数据、收益提升、签约客户与商业合作（均待确认）。",
        "**版本与冻结边界**：V4.0.0 候选包冻结于 2026-12-16（对应提交 `5ecf83c` 与 `e67afca`）；此后仓库已包含密钥双模式、自有点位、实勘记录、外观设置与现场核验清单存储方式等后续改动，源码与原候选包不再逐字节一致（冻结记录见 `docs/V4发布校验.md`）。"
        "本方案依据当前实现与现有已验证资料重新整理，不代表已重新完成实网联调或申报提交。",
        "**数据与隐私**：测试凭据、线上原始地图、路线坐标与完整响应不随作品分发；公开材料使用脱敏摘要与合成样板。",
    ])


def chapter9(doc: Proposal):
    doc.chapter("九、风险与后续规划")
    doc.h2("9.1 主要风险与应对")
    doc.table([
        ["风险", "表现与影响", "当前应对与边界"],
        ["数据代表性与结论外推", "合成样本的路线条数不等于真实客流、订单、进店率或利润；不同城市、业态与时段差异大。",
         "报告与界面区分模拟演练、现场录入与试算；所有营销与经营结论须由运营与真实订单另行验证（待确认）。"],
        ["高德接口与额度", "配额不足、限流、跨城同名、缺少有效路段或详细路线失败，可能导致分析或复核中断。",
         "设置 QPS 与每次作业预算；限流/配额/授权错误立即停止；缺失路段按未知处理且不计确定新增；MCP 失败回退限定城市 Web 搜索；保留离线合成样板作为稳定演示。"],
        ["模型依赖与输出", "外部模型可能不可用、解析失败或输出不稳定；模型也不能承担事实计算。",
         "模型只提取意图与参数，不接触地图工具与门店网络；解析失败回退本地规则；覆盖、组合、报价与路线数均由程序计算；外部模型可用性待确认。"],
        ["现场信息与可租状态", "地图上的 POI 与入口不等于铺位正在招租；门禁、营业时间、楼层与入口可能变化；专属链接在手机端唤起未验证。",
         "把自动候选视为核查线索；支持在点位详情核对入口/出口、应用落点后重算、录入实勘备注与排除状态；提供逐点导航作为备份；手机唤起与实勘链接待确认。"],
        ["密钥与位置隐私", "本机文件与浏览器缓存均为明文；分享源码、录屏或压缩包时可能误带凭据或位置信息。",
         "默认本机文件权限收紧并支持原子写入；接口只回传 JS Key，不回显 Web 服务密钥与安全密钥；日志避免记录凭据与请求体；测试凭据与原始响应不进入交付包；共享电脑建议清除配置或使用浏览器缓存。"],
        ["规模与组合爆炸", "当前最多比较 20 个候选点、最多新开 4 家；全城范围候选取样与组合数会显著增加。",
         "当前只验证给定候选集内的求解；全城扩展需先改进候选取样并分区缩小范围（待确认）。"],
    ], [26, 62, 78], size=9, line=14.5, pad=4)
    doc.h2("9.2 后续规划")
    doc.table([
        ["阶段", "内容", "状态"],
        ["完善验证", "对真实高德授权下的多商圈分析、详细步行复核与手机端实勘链接进行补充验证；评估外部模型的可选增强效果。", "待确认"],
        ["试点应用（拟议）", "与一家有明确开店计划的区域连锁合作，在同一批可租铺位上对照人工排序与系统建议，记录候选变化原因、无效走访次数与形成短名单的时间。", "拟议计划，尚未实施；无签约客户或合作"],
        ["能力扩展", "按新业态补充 POI 分类码、起终点类型、配套类别与经营参数；在全城范围改进候选取样与分区求解。", "待确认"],
        ["产品化与合规", "按高德开放平台协议核对发布许可、额度与访问控制；完善远程部署、日志脱敏与共享电脑密钥管理说明。", "待确认"],
    ], [28, 100, 38], size=9.5, line=15, pad=4.5)
    doc.h2("9.3 提交前待确认清单")
    doc.table([
        ["事项", "当前状态"],
        ["赛事正式名称、赛道/组别与申报阶段", "待确认，以主办方申报页为准；现有资料使用「2026 高德空间智能开发者大赛 · 探图者计划 V2 形式 B 独立 AI 应用」。"],
        ["作品方案模板、篇幅、字号、匿名与命名要求", "除本文件名按任务要求命名外，其余格式要求待确认，以官方模板为准。"],
        ["符合性声明与签字", "项目内仅有未签署工作稿；须由本人核对最新官方模板后填写、签字并按渠道提交（待确认）。"],
        ["公开体验链接与部署", "当前未完成公开部署验证；可提供 Windows 免安装包与单文件离线 HTML 作为可运行作品（待确认）。"],
        ["数据授权与高德额度", "在线分析、步行复核与实勘链接均消耗高德额度；发布与演示前须确认账号授权、配额和平台协议（待确认）。"],
        ["真实用户与商业效果", "尚无签约客户、真实用户试点、营收或节省工时结论（待确认）。"],
    ], [56, 110], size=9.5, line=15, pad=4.5)


def appendix(doc: Proposal):
    doc.chapter("附录 A　事实来源与口径")
    doc.h2("A.1 项目资料与代码依据")
    doc.bullets([
        "产品定位、功能、接口、测试命令与部署方式：`README.md`。",
        "高德 MCP、Web 服务、JS API、Loca、URI 与密钥/额度规则：`docs/高德接入.md`；代码 `server/amap.py`、`server/providers.py`、`server/profiles.py`、`src/amap.ts`、`src/amapFrame.ts`、`src/poi.ts`、`src/amapLayers.ts`、`src/mapScene.ts`。",
        "组合求解规则、独立枚举与性能：`docs/validation.md`；代码 `server/engine.py`、`src/browserEngine.ts`。",
        "四轮追问、九格试算、三业态与实勘口径：`docs/V4验收与演示.md`；高德两轮实网摘要：`docs/verification/v4-live-summary.json`、`docs/verification/v4-walk-summary.json`。",
        "赛事材料核对、答辩边界与发布冻结记录：`docs/参赛材料说明.md`、`docs/V4答辩讲稿与评委追问.md`、`docs/V4发布校验.md`；版本号见 `package.json`。",
    ])
    doc.h2("A.2 高德开放平台官方参考")
    doc.table([
        ["能力", "官方文档"],
        ["高德 MCP 服务与工具（商圈定位、步行对照、专属地图）", ("api/mcp-server/gettingstarted", "api/mcp-server/gettingstarted")],
        ["地点检索 2.0 与地点详情", ("api/webservice/guide/api-advanced/newpoisearch", "api/webservice/guide/api-advanced/newpoisearch")],
        ["地理编码与逆地理编码", ("api/webservice/guide/api/georegeo", "api/webservice/guide/api/georegeo")],
        ["步行距离测量（v3/distance）", ("api/webservice/guide/api/direction", "api/webservice/guide/api/direction")],
        ["步行路线规划 2.0（v5/direction/walking）", ("api/webservice/guide/api/newroute", "api/webservice/guide/api/newroute")],
        ["JS API 2.0 三维地图与图层", ("api/javascript-api-v2/guide/map/3d-map", "api/javascript-api-v2/guide/map/3d-map")],
        ["JS API POI 检索与输入联想", ("api/javascript-api-v2/tutorails/search-poi", "api/javascript-api-v2/tutorails/search-poi")],
        ["Loca 2.0 数据可视化", ("api/loca-v2/api", "api/loca-v2/api")],
        ["专属地图与实勘链接说明", ("api/mcp-server/summary", "api/mcp-server/summary")],
        ["URI API 步行导航", ("api/uri-api/guide/travel/route", "api/uri-api/guide/travel/route")],
        ["高德开放平台服务协议", ("pages/terms", "pages/terms")],
    ], [78, 88], size=9.5, line=15, pad=4.5)
    doc.note("口径说明：本方案中的功能、数字、验证结果与边界均来自上述项目资料与代码；"
             "未在现有资料中确认的赛事规则、外部模型、手机端唤起、公开部署、真实用户与商业效果一律标注待确认。"
             "方案不含密钥、个人信息、真实坐标清单或原始接口响应。")


def build_document() -> Proposal:
    doc = Proposal()
    cover(doc)
    chapter1(doc)
    chapter2(doc)
    chapter3(doc)
    chapter4(doc)
    chapter5(doc)
    chapter6(doc)
    chapter7(doc)
    chapter8(doc)
    chapter9(doc)
    appendix(doc)
    return doc


def validate_docx(path: Path) -> dict:
    path = Path(path)
    if not path.is_file():
        raise ValueError(f"文档不存在：{path.name}")
    try:
        doc = Document(path)
    except Exception as error:
        raise ValueError(f"无法打开 Word 文档：{error}") from None
    body = "".join(node.text or "" for node in doc.element.body.iter(qn("w:t")))
    missing = [title for title in SECTIONS if title not in body]
    if missing:
        raise ValueError("章节缺失：" + "、".join(missing))
    positions = [body.index(title) for title in SECTIONS]
    if positions != sorted(positions):
        raise ValueError("章节顺序与方案模板不一致")
    for phrase in ["合成", "不代表", "未验证", "尚无签约客户", "待确认", "以主办方申报页为准"]:
        if phrase not in body:
            raise ValueError(f"口径声明不完整：缺少「{phrase}」")
    if body.count("待确认") < 5:
        raise ValueError("待确认事项标注不足")
    for fact in REQUIRED_FACTS:
        if fact not in body:
            raise ValueError(f"缺少关键事实或能力：{fact}")
    for token in BANNED:
        if token in body:
            raise ValueError(f"包含敏感或禁止内容：{token}")
    if re.search(r"(?<![A-Za-z])[A-Za-z]:[\\/](?!/)", body):
        raise ValueError("包含本机绝对路径，违反脱敏规则")
    if re.search(r"1[3-9]\d{9}", body):
        raise ValueError("包含疑似手机号，违反脱敏规则")
    for url in re.findall(r"https?://[^\s，。；）)<>\"']+", body):
        if not url.startswith(WEB):
            raise ValueError(f"链接不在高德官方白名单：{url}")
    links = []
    for node in doc.element.body.iter(qn("w:hyperlink")):
        rid = node.get(qn("r:id"))
        target = doc.part.rels[rid].target_ref if rid in doc.part.rels else ""
        if not target.startswith(WEB):
            raise ValueError(f"超链接不在高德官方白名单：{target}")
        links.append(target)
    tables, images = len(doc.tables), len(doc.inline_shapes)
    if tables < 8 or images < 2:
        raise ValueError(f"图表结构不完整：表格 {tables} 个、图示 {images} 个")
    characters = len(re.findall("[一-鿿]", body))
    if characters < 5000:
        raise ValueError(f"正文中文字符不足 5000：实际 {characters}")
    return dict(sections=SECTIONS.copy(), tables=tables, images=images,
                links=links, characters=characters, bytes=path.stat().st_size)


def build_docx(output: Path = DEFAULT_OUTPUT) -> Path:
    out = Path(output)
    if out.suffix.lower() != ".docx":
        raise ValueError("输出文件必须以 .docx 结尾")
    parts = {part.lower() for part in out.resolve().parts}
    if "deliverables" in parts and "v4" in parts:
        raise ValueError("不得写入或覆盖 deliverables/V4 目录下的交付物")
    out.parent.mkdir(parents=True, exist_ok=True)
    temp = out.with_name(out.name + ".tmp")
    try:
        build_document().doc.save(temp)
        validate_docx(temp)
        os.replace(temp, out)
    except Exception:
        if temp.exists():
            temp.unlink()
        raise
    return out


def preview_pdf(source: Path) -> Path:
    source = Path(source)
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    office = shutil.which("soffice") or (
        r"C:\Program Files\LibreOffice\program\soffice.exe" if Path(r"C:\Program Files\LibreOffice\program\soffice.exe").is_file() else "")
    if not office:
        raise FileNotFoundError("未找到 LibreOffice（soffice），无法生成 PDF 预览。")
    command = [office, f"-env:UserInstallation={(PREVIEW_DIR / 'office').as_uri()}", "--headless",
               "--convert-to", "pdf:writer_pdf_Export", "--outdir", str(PREVIEW_DIR), str(source)]
    subprocess.run(command, check=True, timeout=180, capture_output=True)
    pdf = PREVIEW_DIR / f"{source.stem}.pdf"
    if not pdf.is_file():
        raise RuntimeError("LibreOffice 未生成预期的 PDF 预览文件。")
    return pdf


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="输出 .docx 路径")
    parser.add_argument("--check", nargs="?", const="", default=None, help="仅校验已有文档，可附路径")
    parser.add_argument("--preview", action="store_true", help="额外用 LibreOffice 生成 PDF 预览到 .artifacts/")
    args = parser.parse_args(argv)
    try:
        if args.check is not None:
            target = Path(args.check) if args.check else args.output
            report = validate_docx(target)
            print(f"校验通过：{target}\n"
                  f"章节 {len(report['sections'])} 章 · 表格 {report['tables']} 个 · 图示 {report['images']} 个 · "
                  f"中文字符 {report['characters']} · 官方链接 {len(report['links'])} 个 · {report['bytes']:,} 字节")
            return 0
        out = build_docx(args.output)
        report = validate_docx(out)
        print(f"已生成并通过校验：{out}\n"
              f"章节 {len(report['sections'])} 章 · 表格 {report['tables']} 个 · 图示 {report['images']} 个 · "
              f"中文字符 {report['characters']} · 官方链接 {len(report['links'])} 个 · {report['bytes']:,} 字节")
        if args.preview:
            pdf = preview_pdf(out)
            print(f"PDF 预览：{pdf}")
        return 0
    except Exception as error:
        print(f"生成或校验失败：{error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

