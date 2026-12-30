"""用 V4 同版源码和合成样板重建历史方案。不会调用外部服务。

准备项目依赖、requirements-release.txt、lxml、微软雅黑和支持 --experimental-strip-types 的 Node.js。
导出 PDF 另需 pypdf 和 LibreOffice。只生成可编辑方案时可执行
  python -X utf8 scripts/materials/v4_docs.py --proposal-only --docx-only --output .artifacts/v4-proposal
两份脱敏摘要默认从 .artifacts 读取。缺少两份时省略实网结果，只提供一份或版本不符时停止。
重新生成的材料仅供复核。请使用 --output 区分输出目录与历史原件。
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from zipfile import ZipFile

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.shared import Mm, Pt, RGBColor
from lxml import etree
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from scripts.verify_browser_engine import examples, main as verify_browser
from scripts.verify_engine import _scenario, verify, verify_balanced
from server.advisor import scenario_intent
from server.engine import solve
from server.profiles import defaults
from server.sample import demo_network


OUTPUT = ROOT / "deliverables" / "V4"
BUILD = ROOT / ".artifacts" / "v4-docs"
TEMPLATE = Path(__file__).parent / ".build" / "declaration.docx"
TEMPLATE_SHA = "e8b72f4706779b3d8cc15d08d39b197ec0d7edb3055abdceddf64bde49d88c59"
SUMMARY = ROOT / ".artifacts" / "v4-live-summary.json"
WALK_SUMMARY = ROOT / ".artifacts" / "v4-walk-summary.json"
PROPOSAL = "顺路开店-V4-作品方案"
UNSIGNED = "符合性声明-待本人填写签署.docx"
GREEN, INK, BODY, MUTED = "057458", "10362F", "223D37", "4F6860"
AMBER, LINK, MINT, PALE = "9B5216", "136087", "DCF4E9", "EFF5F2"
FONT, WIDTH = "Microsoft YaHei", 166
WEB = "https://lbs.amap.com/"
MESSAGES = ["初始条件，未计等待", "C 店排队 15 秒", "那再多等一秒呢？",
            "租金谈到 23,000 元", "C 店租金降到 22,999 元"]


def case_data():
    """Fail closed if exhibits, walkthrough or business assumptions have drifted."""
    n, s = demo_network("coffee"), defaults("coffee")
    baseline = solve(n, s)
    cases = [baseline]
    alt, focus = s, None
    for message, (wait, rent) in zip(MESSAGES[1:], [(15, 29000), (16, 29000), (16, 23000), (16, 22999)], strict=True):
        change, focus, clarification = scenario_intent(message, alt, n, focus)
        alt = s.__class__.model_validate({**alt.model_dump(), **change})
        assert focus == "C" and not clarification
        assert (alt.waitSeconds["C"], alt.rents.get("C", 29000)) == (wait, rent)
        cases.append(solve(n, alt))
    assert [(v["best"]["ids"], v["best"]["gain"], v["best"]["rent"]) for v in cases] == [
        (["B", "C"], 17, 57000), (["B", "C"], 17, 57000), (["B", "H"], 16, 51000),
        (["B", "H"], 16, 51000), (["B", "C"], 16, 50999)]
    assert (s.price, s.variable, s.fixed, s.orders, s.days, s.limit, s.count, s.budget) == (
        22, 8, 24000, 150, 30, 180, 2, 60000)
    assert (baseline["checked"], baseline["total"], baseline["existing"]) == (33, 35, 7)
    assert (len(n.exits), len(n.offices), len(n.candidates), len(n.stores)) == (4, 12, 8, 3)
    assert [row["ids"] for row in baseline["singles"][:2]] == [["B"], ["A"]]
    assert baseline["baseline"]["gain"] == 13 and baseline["baseline"]["duplicate"] == 8
    assert baseline["best"]["duplicate"] == 1 and baseline["best"]["detour"] == 56.6
    assert baseline["balanced"]["ids"] == ["B", "H"] and baseline["balanced"]["detour"] == 36.3
    assert baseline["baseline"]["ids"] == ["A", "B"] and baseline["baseline"]["rent"] == 55000
    assert baseline["context"]["coverageValue"] == 14.561128 and baseline["context"]["balancedValue"] == 14.903928
    assert [(m["ids"], m["gain"]) for m in baseline["methods"]] == [
        (["B", "H"], 16), (["A", "B"], 13), (["B", "C"], 17)]
    assert len(baseline["gap"]["missed"]) == 11
    assert baseline["gap"]["options"][0] == dict(id="H", covered=["M1-O7", "M3-O5"], weight=2.0,
                                                 rent=23000.0, extraBudget=20000.0, extraSlots=1)
    for sector, total, gain in [("tea", 44, 28), ("convenience", 31, 15)]:
        item = solve(demo_network(sector), defaults(sector))
        assert (item["total"], item["existing"], item["best"]["ids"], item["best"]["gain"]) == (
            total, 7, ["A", "B"], gain)
    check = baseline["inspections"][0]
    times = n.times["M3"]["O8"], n.times["M3"]["C"], n.times["C"]["O8"]
    assert times == (223, 264, 124)
    assert (check["routeId"], check["site"], check["walk"], check["testWait"]) == ("M3-O8", "C", 165, 16)
    assert check["after"] == cases[2]["best"]
    assert cases[3]["best"]["detour"] == 36.3
    assert (cases[3]["second"]["ids"], cases[3]["second"]["detour"]) == (["B", "C"], 54.8)
    covered = [set(case["best"]["covered"]) for case in cases]
    assert [(len(new - old), len(old - new)) for old, new in zip(covered, covered[1:])] == [
        (0, 0), (2, 3), (0, 0), (2, 2)]
    assert "M3-O8" in covered[1] - covered[2] and "M3-O8" not in covered[4]
    finance = {row["id"]: row for row in baseline["finance"]}
    assert [finance[k]["breakEven"] for k in "BCH"] == [124, 127, 112]
    assert all(finance[k]["maxRent"] == 39000 for k in "BCH")
    for pair, margins in [("BC", [-4200, 21000, 46200]), ("BH", [1800, 27000, 52200])]:
        assert [sum(finance[k][scenario] for k in pair)
                for scenario in ("conservative", "base", "optimistic")] == margins
    assert finance["C"]["threshold"] == 32000
    assert next(p for p in cases[2]["finance"] if p["id"] == "C")["threshold"] == 22999
    grid = []
    for wait in (0, 15, 16):
        for quote in (22999, 23000, 29000):
            settings = s.model_copy(update={"waitSeconds": {"C": wait}, "rents": {"C": quote}})
            grid.append(solve(n, settings)["best"]["ids"])
    assert grid == [["B", "C"]] * 7 + [["B", "H"]] * 2
    assert (verify(), verify_balanced()) == ((17, 105, 6), 35)
    assert (verify(128, _scenario), verify_balanced(128, _scenario)) == ((10, 108, 10), 11)
    assert sum(1 for _ in examples()) == 323
    verify_browser()
    return baseline, cases, times, finance


def _receipt(path: Path, expected: dict) -> dict:
    """Only the two reviewed V4 records are eligible for this edition."""
    def unique(items):
        obj = dict(items)
        if len(obj) != len(items):
            raise ValueError("Duplicate field in anonymous check.")
        return obj

    data = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)
    # Compare JSON types as well as values. Python otherwise treats 1 and True as equal.
    if json.dumps(data, sort_keys=True) != json.dumps(expected, sort_keys=True):
        raise ValueError("Anonymous check differs from the reviewed 2026-12-16 record.")
    return data


def live_check(path: Path, walk_path: Path) -> tuple[str, str, str] | None:
    """Keep the browser run and service-only follow-up separate. Never publish provider payloads."""
    if not path.exists() and not walk_path.exists():
        return None
    if not path.is_file() or not walk_path.is_file():
        raise ValueError("Provide both anonymous V4 records or neither.")
    identity = dict(date="2026-12-16", city="杭州", area="钱江新城", poi=True)
    first = _receipt(path, dict(
        **identity, version="4.0.0", ok=False, firstSeconds=6.062, totalSeconds=10.226,
        webCalls=31, jsProxyRequests=3, sdkRequests=17, threeD=True,
        analysisCalls=30, walkCalls=1, handoffCalls=0, notes=["已拦截非授权域名", "可用数据不足"],
        analysis=True, map=True, loca=True, mcpCenter=True, walking=False,
        mcpWalking=False, applied=False, trip=False))
    second = _receipt(walk_path, dict(
        **identity, mode="one-service-only-triple", ok=True, webCalls=16, stage="end",
        stopReason=None, walkingDiagnostics=[], matrix=True, walking=True, mcpWalking=True,
        trip=True, applied=True, fallbackLegs=0, cumulativeCalls=47))
    if json.loads((ROOT / "package.json").read_text("utf-8"))["version"] != first["version"]:
        raise ValueError("Online evidence must match this release.")
    assert first["analysisCalls"] + first["walkCalls"] + first["handoffCalls"] == first["webCalls"]
    total = first["webCalls"] + second["webCalls"]
    assert total == second["cumulativeCalls"]
    return (
        f"**首轮联调（{first['webCalls']} 次请求）。**商圈分析用 {first['analysisCalls']} 次请求，"
        f"服务端 {first['firstSeconds']:.2f} 秒给出首份方案，{first['totalSeconds']:.2f} 秒完成分析。"
        "MCP 定位、三维地图、Loca 和地点检索通过。首条详细步行复核发出 1 次请求后未能完成。",
        f"**服务端补测（{second['webCalls']} 次请求）。**另选同商圈三个公开地点，直达与经店两段步行规划、"
        "MCP 首段对照、采用复核后重算和实勘链接生成均通过。",
        f"两次合计 {total} 次 Web 与 MCP 请求，握手与重试均计数。JS 地图的一次会话另计。"
        "本次未测试手机唤起和外部语言模型。"
    )


def make_form(template: Path, output: Path):
    """Patch just the non-personal slots. Preserve the legal text and every other package part."""
    if output.exists():
        print("Existing unsigned form preserved")
        return
    if not template.is_file() or sha256(template.read_bytes()).hexdigest() != TEMPLATE_SHA:
        print("未找到已核对的空白模板或模板已变化。跳过声明，可用 --template 指定同版官方空白原件。")
        return
    summary = ("顺路开店是一款面向连锁拓店负责人的多店选址智能体。它基于高德地图步行导航，先扣除旧店已覆盖的路线，"
               "再枚举预算内的新店组合，计算经店后的额外用时，并支持对排队时长与租金报价做交叉试算。"
               "对话即可调整条件，现场实勘记录可回填重算，输出可复查的选址路线清单。"
               "大模型只负责理解意图，覆盖与组合均由服务端、浏览器双引擎确定性求解，结果逐条可解释、可核验。")
    assert len(summary) <= 200
    with ZipFile(template) as original:
        xml = etree.fromstring(original.read("word/document.xml"))
        body = xml.find(qn("w:body"))
        paragraphs = body.findall(qn("w:p"))

        def node(p):
            (value,) = p.iter(qn("w:t"))
            return value

        for pos, token, value in [(5, "千舆作品/AI 作品", "AI 作品"), (6, "请填写你的作品名称", "顺路开店"),
                                  (7, "[简要描述作品能力与价值]", summary)]:
            text = node(paragraphs[pos])
            assert text.text.count(token) == 1
            text.text = text.text.replace(token, value)
        # The template packs the final pledge, liability heading and signature into
        # one numbered line. Reuse its heading/body styles for readable line breaks.
        last = node(paragraphs[13])
        pledge, liability = last.text.split(" 三、责任条款 ")
        clause, sign = liability.split(" 承诺人（本人签字）")
        signature, signing_date = sign.split(" 日期：")
        last.text = pledge
        for index, text, before in [(2, "三、责任条款", 260), (9, clause, 80),
                                    (9, "承诺人（本人签字）" + signature, 920), (9, "日期：" + signing_date, 140)]:
            p = deepcopy(paragraphs[index])
            node(p).text = text
            props = p.find(qn("w:pPr"))
            spacing = props.find(qn("w:spacing"))
            if spacing is None:
                spacing = etree.SubElement(props, qn("w:spacing"))
            spacing.set(qn("w:before"), str(before))
            spacing.set(qn("w:beforeAutospacing"), "0")
            if before == 920:
                etree.SubElement(props, qn("w:keepNext"))
            paragraphs[14].addprevious(p)
        with ZipFile(output, "x") as rewritten:
            for info in original.infolist():
                part = (etree.tostring(xml, encoding="UTF-8", xml_declaration=True, standalone=True)
                        if info.filename == "word/document.xml" else original.read(info))
                rewritten.writestr(info, part)
    compact = lambda doc: re.sub(r"\s", "", "".join(p.text for p in Document(doc).paragraphs[8:]))
    assert compact(template) == compact(output)


def element(tag: str, **attrs):
    obj = OxmlElement("w:" + tag)
    for key, value in attrs.items():
        obj.set(qn("w:" + key), str(value))
    return obj


def face(obj, size: float, color: str, bold=False):
    obj.font.name = FONT
    fonts = obj._element.get_or_add_rPr().rFonts
    for attr in list(fonts.attrib):
        if "theme" in attr.lower():
            del fonts.attrib[attr]
    fonts.set(qn("w:eastAsia"), FONT)
    obj.font.size = Pt(size)
    obj.font.color.rgb = RGBColor.from_string(color)
    obj.font.bold = bold


def write(p, text, size, color=BODY, bold=False):
    run = p.add_run(text)
    face(run, size, color, bold)
    return run


def reference(p, title: str, path: str, size=10.5):
    rel = p.part.relate_to(WEB + path, RT.HYPERLINK, is_external=True)
    item = element("hyperlink")
    item.set(qn("r:id"), rel)
    run = write(p, title, size, LINK, True)
    run.font.underline = True
    item.append(run._r)
    p._p.append(item)


def figure(kind, values):
    """Render two quantitative exhibits from solver output. No map tiles or screenshots."""
    width, height = 2200, (672 if kind == "coverage" else 525)
    canvas = Image.new("RGB", (width, height), "#F3F8F5")
    draw = ImageDraw.Draw(canvas)
    fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"

    def label(x, y, text, size=50, fill=INK, bold=False, anchor="lm"):
        font = ImageFont.truetype(str(fonts / ("msyhbd.ttc" if bold else "msyh.ttc")), size)
        draw.text((x, y), text, font=font, fill="#" + fill, anchor=anchor)

    if kind == "coverage":
        old, total = values["existing"], values["total"]
        colors = ["526F68", "098463", "CFDDD7"]
        for x, title, fill in zip((62, 640, 1128), ("旧店已覆盖", "新店新增", "仍未覆盖"), colors):
            draw.rounded_rectangle((x, 66, x + 45, 111), radius=7, fill="#" + fill)
            label(x + 72, 87, title, size=48)
        label(2130, 87, "新增条数", size=48, anchor="rm")
        for index, key in enumerate(["baseline", "best", "balanced"]):
            plan = values[key]
            y = 235 + index * 155
            label(62, y, " + ".join(plan["ids"]), 60, bold=True)
            for k in range(total):
                x = 320 + k * 45
                fill = colors[0 if k < old else 1 if k < old + plan["gain"] else 2]
                draw.rounded_rectangle((x, y - 41, x + 36, y + 41), radius=6, fill="#" + fill)
            label(2130, y, str(plan["gain"]), 69, fill=GREEN, bold=True, anchor="rm")
    else:
        direct, first, second = values
        limit = direct + 180
        x, end = 320, 1950
        at = lambda sec: x + round(sec / limit * (end - x))
        label(62, 140, "直达", 58, bold=True)
        label(62, 322, "经 C 店", 58, bold=True)
        for y, start, stop, title, color in [(140, 0, direct, f"{direct} 秒", "536F69"),
                                              (322, 0, first, f"起点至店  {first} 秒", "07644F"),
                                              (322, first, first + second, f"店至终点  {second} 秒", "108367")]:
            draw.rectangle((at(start), y - 52, at(stop) - 4, y + 52), fill="#" + color)
            label((at(start) + at(stop)) / 2, y, title, 49, fill="FFFFFF", bold=True, anchor="mm")
        label(end - 40, 140, f"最多 {limit} 秒", fill=AMBER, bold=True, anchor="rm")
        draw.rectangle((at(first + second), 270, end, 374), fill="#DF913D")
        draw.line((end + 5, 70, end + 5, 384), fill="#" + AMBER, width=6)
        label(end + 5, 448, f"余量 {limit - first - second} 秒", fill=AMBER, bold=True, anchor="rm")
        label(x, 448, f"两段步行合计 {first + second} 秒", fill=GREEN, bold=True)
    stream = BytesIO()
    canvas.save(stream, format="PNG")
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
        doc.core_properties.title = "顺路开店 V4 多业态选址智能体"
        doc.core_properties.subject = "2026 高德空间智能开发者大赛探图者计划 V2 申报形式 B 作品方案"
        doc.core_properties.author = "顺路开店"
        doc.core_properties.created = doc.core_properties.modified = datetime.now(timezone.utc)
        doc.core_properties.comments = ""
        roles = [
            ("Normal", 11.5, BODY, False, 20.5, 0, 7),
            ("Title", 33, INK, True, 47, 0, 1),
            ("Heading 1", 11, GREEN, True, 19, 0, 6),
            ("Heading 2", 21, INK, True, 33, 0, 11),
            ("Heading 3", 13.5, GREEN, True, 23, 9, 5),
            ("Section label", 11, GREEN, True, 19, 0, 6),
            ("Deck", 14, INK, True, 24, 0, 8),
            ("Note", 10, MUTED, False, 17, 5, 6),
            ("Header", 9, MUTED, False, 15, 0, 0),
            ("Footer", 9, MUTED, False, 15, 0, 0),
        ]
        for role, size, color, bold, lead, before, after in roles:
            style = (doc.styles[role] if role in doc.styles
                     else doc.styles.add_style(role, WD_STYLE_TYPE.PARAGRAPH))
            face(style, size, color, bold)
            for border in style.element.xpath("./w:pPr/w:pBdr"):
                border.getparent().remove(border)
            fmt = style.paragraph_format
            fmt.tab_stops.clear_all()
            fmt.line_spacing, fmt.space_before, fmt.space_after = Pt(lead), Pt(before), Pt(after)
            fmt.widow_control = True
            if role.startswith("Heading") or role in {"Section label", "Title"}:
                fmt.keep_with_next = True
        for p in (section.header.paragraphs[0], section.footer.paragraphs[0]):
            p.paragraph_format.tab_stops.add_tab_stop(Mm(WIDTH), WD_TAB_ALIGNMENT.RIGHT)
        head, foot = section.header.paragraphs[0], section.footer.paragraphs[0]
        write(head, "顺路开店    V4", 9.5, GREEN, True)
        write(head, "\t2026 高德空间智能开发者大赛", 9, MUTED)
        write(foot, "探图者计划     V2 形式 B 作品方案     独立 AI 应用\t", 9, MUTED)
        foot._p.append(element("fldSimple", instr="PAGE"))
        write(foot, "   /   ", 9, MUTED)
        foot._p.append(element("fldSimple", instr="NUMPAGES"))

    def p(self, text, style="Normal", *, before=None, after=None):
        p = self.doc.add_paragraph(style=style)
        if before is not None:
            p.paragraph_format.space_before = Pt(before)
        if after is not None:
            p.paragraph_format.space_after = Pt(after)
        parts = text.split("**")
        for i, part in enumerate(parts):
            if not part:
                continue
            run = p.add_run(part)
            if i % 2:
                run.bold = True
                run.font.color.rgb = RGBColor.from_string(INK)
        return p

    def page(self, chapter, title, *, continuation=False, first=False):
        p = self.p(chapter, "Section label" if continuation else "Heading 1")
        p.paragraph_format.page_break_before = not first
        self.p(title, "Heading 2")

    def h(self, title):
        self.p(title, "Heading 3")

    def note(self, text):
        return self.p(text, "Note")

    def diagram(self, kind, values, description):
        p = self.doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.first_line_indent = Pt(0)
        p.paragraph_format.keep_with_next = True
        p.paragraph_format.line_spacing = 1.0
        p.paragraph_format.space_before = Pt(4)
        p.paragraph_format.space_after = Pt(0)
        pic = p.add_run().add_picture(figure(kind, values), width=Mm(WIDTH - .25))
        for side in ("distL", "distR", "distT", "distB"):
            pic._inline.set(side, "0")
        pic._inline.docPr.set("descr", description)
        self.note(description)

    def competition_equation(self):
        """A native, editable Word fraction for the competition coefficient."""
        p = self.doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.line_spacing = 1.05
        p.paragraph_format.keep_with_next = True
        eq = etree.SubElement(p._p, qn("m:oMath"))

        def math_text(parent, value):
            run = etree.SubElement(parent, qn("m:r"))
            etree.SubElement(run, qn("m:t")).text = value

        math_text(eq, "r=")
        fraction = etree.SubElement(eq, qn("m:f"))
        math_text(etree.SubElement(fraction, qn("m:num")), "500")
        math_text(etree.SubElement(fraction, qn("m:den")), "500+D")

    def table(self, rows, widths, *, numeric=(), emphasis=(), size=10.5, line=16.5, pad=5):
        assert sum(widths) == WIDTH
        tb = self.doc.add_table(rows=len(rows), cols=len(widths))
        tb.autofit = False
        tb.alignment = WD_TABLE_ALIGNMENT.CENTER
        margins = element("tblCellMar")
        for side in ("top", "bottom", "left", "right"):
            margins.append(element(side, w=round(20 * (pad if side in {"top", "bottom"} else 6)), type="dxa"))
        tb._tbl.tblPr.append(margins)
        for col, width in zip(tb.columns, widths):
            col.width = Mm(width)
        for i, row in enumerate(rows):
            assert len(row) == len(widths)
            props = tb.rows[i]._tr.get_or_add_trPr()
            props.append(element("cantSplit"))
            if not i:
                props.append(element("tblHeader"))
            for j, value in enumerate(row):
                cell = tb.cell(i, j)
                cell.width = Mm(widths[j])
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
                shade = INK if not i else MINT if i in emphasis else (PALE if i % 2 else "F9FBFA")
                cell._tc.get_or_add_tcPr().append(element("shd", fill=shade))
                p = cell.paragraphs[0]
                fmt = p.paragraph_format
                fmt.space_before = fmt.space_after = Pt(0)
                fmt.line_spacing = Pt(line)
                fmt.keep_with_next = not i
                p.alignment = WD_ALIGN_PARAGRAPH.RIGHT if j in numeric else WD_ALIGN_PARAGRAPH.LEFT
                if isinstance(value, tuple):
                    reference(p, *value, size=size)
                else:
                    color = "FFFFFF" if not i else GREEN if i in emphasis else BODY
                    write(p, str(value), size, color, not i or not j or i in emphasis)


def background(doc, result):
    doc.p("顺路开店", "Title")
    doc.p("基于高德地图的多业态选址智能体", "Deck", after=17)
    doc.page("01    选题背景", "同一条上班路，值得付两份租金吗？", first=True)
    doc.p("假设品牌在杭州钱江新城已有三家咖啡店。拓店经理手上有八处候选铺位，"
          "月租预算共 6 万元，最多再开两家。顾客上班时愿意为买咖啡多花 3 分钟。先去看哪两间铺？")
    doc.p("如果只量店到地铁口的距离，街对面的店很容易入选。可对赶着打卡的人来说，"
          "真正要算的是过街、买咖啡再走到公司，一共比平时多花多久。")
    doc.p("在这组合成案例中，按单店表现先选 B 再选 A，两店重复覆盖 8 条路线。"
          "**把 A 换成 C，每月多付 2,000 元，重复路线降到 1 条，净增 4 条。**"
          "如果更看重租金和沿途配套，B 与 H 也值得一起考察。")
    doc.diagram("coverage", result,
                "图 1　每格代表一条起终点路线，按类别排列。三种方案都先扣除旧店覆盖的 7 条，"
                "其余路线按能否在 180 秒内完成额外步行和等待划分。")
    doc.h("先查 C 店的等待时间")
    doc.p("B 与 C 能新增 17 条路线，B 与 H 能新增 16 条。两组相差 6,000 元月租。"
          "决定这笔钱是否值得花，先看从江锦路站去办公楼的一条路线。"
          "**这条路线只留了 15 秒给 C 店排队和取餐。**")
    doc.note("案例口径　以上门店、出行时间、报价与经营条件均为合成演练数据。"
             "路线条数衡量可服务的出行情景，不代表实际客流、订单量或收入。")


def walkthrough(doc, cases, times):
    doc.page("02    项目介绍", "多等一秒，为什么会换一家店？")
    doc.p("从江锦路 C 口（M3）去杭州平安金融中心（O8），直达需要 223 秒。"
          "经万象城西候选店（C）步行共需 388 秒。旧店没有覆盖这条路，B 与 H 也覆盖不到。")
    doc.diagram("time", times,
                "图 2　合成样本 M3 至 O8。两段步行比直达多用 165 秒。若把等待也计入 180 秒的上限，"
                "留给排队、取餐的时间合计只有 15 秒。")
    doc.h("四轮追问，逐次只改一个条件")
    rows = [["输入或初始状态", "经 C 多用", "选中组合", "新增路线", "总月租（元）"]]
    for text, result in zip(MESSAGES, cases, strict=True):
        plan = result["best"]
        elapsed = next(v["via"]["C"] for v in result["routes"] if v["id"] == "M3-O8")
        rows.append([text, f"{elapsed:.0f} 秒", " + ".join(plan["ids"]), f'{plan["gain"]} 条', f'{plan["rent"]:,.0f}'])
    doc.table(rows, [58, 24, 25, 25, 34], numeric=(1, 3, 4), emphasis=(3, 5), pad=6.5)
    doc.note("用咖啡样板的「覆盖优先」策略。等待计入经过 C 店的每条路线。调到 16 秒后，"
             "展开「获得 2 条，失去 3 条」，可在地图上逐条核对。")
    doc.h("23,000 元和 22,999 元差在哪里")
    doc.p("系统按当前条件重算两组，指出哪一项决定了排序。等待 16 秒时，两组都新增 16 条。"
          "若 C 与 H 同报 23,000 元，B 与 H 平均多用 36.3 秒，比 B 与 C 的 54.8 秒短。"
          "**C 再降 1 元，B 与 C 就凭租金胜出。**此时获得和失去的路线各 2 条。")
    doc.note("输入「撤销」可恢复 23,000 元的报价，等待仍为 16 秒。当前会话最多可撤销 20 步条件修改。"
             "也可以打开「3 分钟演示」，逐步查看这两次换店。")


def architecture(doc):
    doc.page("02    项目介绍", "从一句追问到一份实勘清单", continuation=True)
    doc.p("“再多等一秒”指的是哪家店？如果上一轮已点名 C，智能体会把该店等待从 15 秒调到 16 秒。"
          "如果还没有指定门店，它会先追问，保留原方案。")
    doc.h("系统架构与数据流")
    doc.table([
        ["环节", "处理过程", "交给下一步的内容"],
        ["理解问题", "本地规则识别门店、报价和等待。可选语言模型提取参数与问题类型。",
         "校验后的参数。换商圈先请用户确认。模型不可用时沿用本地规则。"],
        ["定位与采样", "FastAPI 调用高德服务核准商圈，按业态选取起终点和候选位置。",
         "分方向的步行时间表。用户未提供旧店时按无旧店计算。"],
        ["求解与复核", "NumPy 比较预算内的组合，逐店试算等待变化对首选方案的影响。",
         "先返回覆盖方案，再补周边样本。调整点位后复用未变化的路径。"],
        ["看图与决策", "React 联动地图、报价和现场记录。用同一份数据解释两轮选择差异。",
         "可携带的实勘链接与决策报告。纯浏览器演示可独立复算合成案例。"],
    ], [29, 71, 66], pad=5)
    doc.note("可选模型接收用户输入和部分经营参数。服务端不会把门店网络或地图工具交给模型，"
             "所有组合、路线数和报价上限均由求解器计算。")
    doc.h("三种业态各自回答一类出行问题")
    doc.table([
        ["业态", "从哪里出发", "去哪里", "入样", "首选", "新增"],
        ["咖啡", "地铁出口", "办公楼", "35 条", "B + C", "17 条"],
        ["茶饮", "地铁口或公交站", "商场或影院", "44 条", "A + B", "28 条"],
        ["便利店", "地铁口或公交站", "住宅小区", "31 条", "A + B", "15 条"],
    ], [21, 39, 39, 22, 23, 22], numeric=(3, 5))
    doc.note("三组独立合成样板均按预算 6 万元、最多两店、额外 180 秒复算，各扣除 7 条旧店覆盖。"
             "编号只在各自案例内有效。各业态起终点不同，不能直接比较市场需求。")
    doc.h("线上换成真实地标后")
    doc.p("默认在商圈中心 1,500 米内按城市与分类码取样。出口按站轮取，目的地与自动候选按方位轮取，"
          "同类点位相距不足 15 米时合并。商业入口只供实勘参考，是否招租、能否经营和实际租金都要另行确认。")


def method(doc, result):
    doc.page("02    项目介绍", "一条路线只计一次，缺失路径留待核实", continuation=True)
    doc.p("四个出口、十二个目的地组成 48 对出行。只保留直达步行不超过 15 分钟的 35 对。"
          "八个候选点最多选两处，在月租 6 万元以内，共有 33 个非空组合可比。")
    doc.h("覆盖优先的计算规则")
    doc.table([
        ["步骤", "条件与处理"],
        ["算额外耗时", "从起点到店、再从店到终点，两段相加减去直达耗时，再加店内等待。"
         "额外耗时小于或等于上限即覆盖。新旧店使用同一标准。"],
        ["剔除疑点", "经店步行比直达少 1 秒以内按零绕行处理。少得更多、缺段或详细复核的直达时间超过 15 分钟，将这条经店路径标为未知。"],
        ["扣除旧店", "旧店已覆盖或其覆盖情况未明，均不算确定新增。多家新店覆盖同一路线，只计一次，取最短的额外耗时。"],
        ["比较组合", "剔除关闭的起点和排除点，按预算与店数筛选。依次比新增路线权重总和、总租金、加权平均额外耗时。仍相同则优先店少、编号靠前的组合。新增权重为零时暂缓。"],
    ], [33, 133], pad=5)
    doc.h("综合权衡怎样改变选择")
    doc.p("覆盖、配套、竞争默认各占 60%、20%、20%。覆盖分为 1，配套分是 500 米内已找到的目标类别占比。"
          "竞争分记为 r。对圈内每个竞品，用 500 米减去它到候选点的距离，再把差值相加得到 D。")
    doc.competition_equation()
    doc.p("若仅有两家竞品，分别距店 200 米和 400 米，D 为 400 米，竞争分约为 0.556。")
    context = result["context"]
    doc.p("取三项加权平均作为点位系数。每条确定新增路线取可覆盖它的最高系数，乘以出口权重后汇总。"
          f"**B 与 C 得 {context['coverageValue']:.4f} 分，B 与 H 得 {context['balancedValue']:.4f} 分。**"
          "选择后者少覆盖 1 条，平均额外耗时由 56.6 秒降到 36.3 秒。")
    doc.note("配套与竞品使用直线半径，距离四舍五入到米。任一参选点的某项检索未完成，"
             "本轮所有参选点都舍去该项权重。可用权重全为零时回到覆盖优先。")
    doc.p("**换个选法试试。**按距出口 300 米直线半径选 B 与 H，按出口到店步行 4 分钟选 A 与 B。"
          "再按同一 180 秒绕行标准复核，前者新增 16 条，后者新增 13 条。")


def economics(doc, finance):
    doc.page("03    商业价值", "为多覆盖一条路线，愿意多付多少租金？")
    doc.p("B 与 C 比 B 与 H 每月多付 6,000 元。若每单留下 14 元、每月营业 30 天，"
          "**两店合计平均每天至少多卖 15 单，才能抵消租金差额。**"
          "现有路线数据无法证明这 15 单会发生，拓店经理应把它交给运营团队验证。")
    doc.h("先算单店能否承担报价")
    rows = [["点位", "月租（元）", "保本日单量", "日均 150 单时月结余（元）"]]
    for site, title in [("B", "来福士南"), ("C", "万象城西"), ("H", "江锦路西")]:
        item = finance[site]
        rows.append([f"{site}    {title}", f"{item['rent']:,.0f}", f"{item['breakEven']} 单", f"{item['base']:,.0f}"])
    doc.table(rows, [36, 35, 35, 60], numeric=(1, 2, 3))
    doc.note("咖啡样板的经营假设为每单收入 22 元、变动成本 8 元，每店每月另有固定支出 24,000 元。"
             "保本日单量等于月租与固定支出之和除以 420，结果向上取整。420 为单均贡献乘营业天数。")
    doc.h("把两家店的订单假设一起调低两成")
    doc.p("下面按每店相同日单量，计算两店合计月结余。日均降至 120 单，"
          "B 与 C 的结余转负，B 与 H 仍有 1,800 元余量。可据此决定先去谈哪一处。")
    rows = [["两店组合", "每店 120 单／日", "每店 150 单／日", "每店 180 单／日"]]
    for pair in ("BC", "BH"):
        totals = [sum(finance[k][scenario] for k in pair) for scenario in ("conservative", "base", "optimistic")]
        rows.append([" + ".join(pair)] + [f"{value:,.0f} 元" for value in totals])
    doc.table(rows, [30, 45, 45, 46], numeric=(1, 2, 3))
    doc.note("以上为合成条件下的简化收支测算，未单列装修投入、税费及新旧店之间的订单转移。"
             "单均贡献不为正时，增加销量也无法按此模型保本。")
    doc.h("谈 C 店时要分清两种上限")
    doc.p("**单店承租上限为 39,000 元。**按每天 150 单估算，月贡献 63,000 元，扣除固定支出即为单店保本时能承担的租金。")
    doc.p("**组合入选的整元上限随等待变化。**不计等待，B 已占用 28,000 元，C 最多可报 32,000 元。"
          "若要等 16 秒，C 的上限降到 22,999 元。即使单店可以保本，品牌仍有更省租金的选择。")
    doc.note("在初始样板打开「等待与报价试算表」。本机用三档等待和三档报价复算，C 在 9 格中入选 7 格。"
             "可选一格应用或撤销。入选格数不代表开店成功率。")


def validation(doc):
    doc.page("03    商业价值", "哪些现场证据会推翻这份建议？", continuation=True)
    doc.p("在咖啡样板中，B 与 C 仍有 11 条路线未覆盖。保留两店再加 H 只能补 2 条，"
          "还要多批 2 万元月租预算和一个名额。与其先申请扩张，团队可以先核实 C 的入口和等待。")
    doc.h("拟议的赛后试点")
    doc.table([
        ["谁来核实", "怎样采集", "什么情况下重新决策"],
        ["拓店经理", "用真实旧店和可租铺位替换自动候选，核实楼层、营业时段、报价及租赁限制。",
         "入口变动就移点并补算路径。无法租用则排除。保留报价日期与依据。"],
        ["实勘人员", "选三个工作日同时段同向实走。分记直达、经店两段和取餐等待。",
         "等待落在分界两侧就分别试算。门禁或绕行与规划冲突时，先核对入口，必要时暂缓。"],
        ["运营人员", "各起点按早、中、晚各 15 分钟汇总单向经过人次，未测留空，测得无人填零。",
         "分时人次仅在本页显示，不参与评分。另用可比门店订单检验能否抵消租差。"],
    ], [28, 71, 67])
    doc.note("在「实勘与报价」填写等待、月租和备注，可排除不可租的点并重算。报告区分实勘演练、现场录入和试算。"
             "实走计时供核查，参与复核的详细步行秒数来自用户确认的高德路线。")
    doc.h("怎样复核计算结果")
    doc.p("用固定种子生成合成网络，改变闭站、缺段、预算、租金和出口权重。"
          "参考程序逐个枚举可行组合，与批量求解结果对照。另将同一批测试输入分别交给服务端与浏览器引擎。")
    doc.table([
        ["验证任务", "结果一致", "进一步观察"],
        ["覆盖优先", "128 / 128", "17 组优于单店顺选，105 组相同，6 组无正新增。"],
        ["综合权衡", "256 / 256", "用六组权重复核，35 组改变了首选组合。"],
        ["等待与路线复核", "各 128 / 128", "两种策略分开复算，11 组的选择不同。"],
        ["双引擎对照", "323 / 323", "Python 与 TypeScript 输出的路网和求解结果一致。"],
    ], [38, 30, 98], numeric=(1,), size=10.25)
    doc.note("前三项使用独立枚举，综合权衡以逐条绕行和点位系数为输入。双引擎对照在 Node.js 中运行浏览器算法。"
             "各项有共用样本，组数不累加。程序一致性无法验证取样代表性和订单假设。")


def provider_catalog(doc):
    doc.page("04    高德能力清单", "高德服务如何支持选址与复核")
    doc.p("线上模式先查位置，再批量计算步行时间。只为待复核的路线请求详细规划。"
          "蓝色链接指向高德开放平台文档，下一页列出地图交互与实勘交接。")
    mcp = "api/mcp-server/summary"
    place = "api/webservice/guide/api-advanced/newpoisearch"
    doc.table([
        ["公开能力", "接口与作品中的用途"],
        [("MCP 接入", "api/mcp-server/gettingstarted"),
         "通过 Streamable HTTP 初始化会话，调用 tools/list 确认工具可用。"
         "区分本轮调用与已用过的历史工具。"],
        [("商圈定位", mcp),
         "maps_text_search 与 maps_search_detail 检索并核对商圈。"
         "指定地点 ID 时直接走 Web 详情，避免同名跨城误选。"],
        [("地点检索 2.0", place),
         "v5/place/text、around、polygon 支持关键词、周边与多边形找点。"
         "自动取样按同城、类别和位置筛选，取首屏结果。"],
        [("地点详情", place),
         "v5/place/detail 核查名称、地址、营业信息、导航入口和室内字段。"
         "按返回内容选择站口、入口或地点坐标，缺失时提示复核。"],
        [("地理编码", "api/webservice/guide/api/georegeo"),
         "v3/geocode/geo 在检索未定位时按地址找商圈。"
         "v3/geocode/regeo 用坐标核对所在地。"],
        [("批量距离", "api/webservice/guide/api/direction"),
         "v3/distance 采用步行类型 3，同一终点合并多起点请求。按起点编号匹配秒数，"
         "直线超过 5 公里或缺失的路段留待核实。"],
        [("步行规划 2.0", "api/webservice/guide/api/newroute"),
         "v5/direction/walking 分别规划经店两段和直达。带上可用的地点 ID 与室内标记，"
         "每段请求最多三条路线，解析道路、过街提示、分步耗时和轨迹。"],
        [("首段交叉核验", mcp),
         "额度允许时调用 maps_direction_walking 对照首段。与 Web 结果相差超过 30 秒则建议实走。"
         "首段对照不会替换其余路段。"],
    ], [38, 128], size=10.5, line=16.5, pad=5.5)
    doc.h("怎样处理不完整的结果")
    doc.p("每个候选点在 500 米内按类查询，单次默认最多取 25 个竞品或 10 个配套样本。"
          "各点结果合并去重，截断会提示。额度不足时保留已完成的查询，区分数据缺失和查无结果。")
    doc.p("优先规划经店两段和直达路线，余量足够再做首段对照。某段缺少有效路径或遇到特定路线参数错误时，"
          "若有余量，仅对该段按两端坐标再规划一次，并提示核对入口。"
          "**授权失败或因限流、配额、请求预算中断时，停止本轮复核，不改用坐标重试。**")
    p = doc.note("自动取样使用")
    reference(p, "高德 POI 分类码表", "api/webservice/download", 10)
    write(p, "。例如地铁出入口为 150501，写字楼为 120201，便利店为 060200。", 10, MUTED)


def map_catalog(doc, check):
    doc.page("04    高德能力清单", "在地图上核准入口，把路线带到现场", continuation=True)
    doc.table([
        ["原生能力", "用户操作与结果"],
        [("JS API 2.0", "api/javascript-api-v2/guide/map/3d-map"),
         "用 Map 进行二维或三维浏览，Scale 显示比例尺。开启 Buildings 查看楼体，切换卫星与路网图层核准道路。"],
        [("地点插件", "api/javascript-api-v2/tutorails/search-poi"),
         "AutoComplete 在同城补全地址。PlaceSearch 按关键词、周边或圈定范围查找，Geocoder 反查地址。"],
        [("图层与标注", "api/javascript-api-v2/guide/layers/official-layers"),
         "Marker 标点，LabelsLayer 与 LabelMarker 避让重叠标签。"
         "用 Circle、Polygon 和 Polyline 标示半径、范围、直达与经店轨迹。"],
        ["室内地图", "地点详情有场馆标识时按需加载 IndoorMap，尝试定位到指定楼层或店铺。"
         "无数据或不支持时保留室外地图，现场核对实际入口。"],
        [("Loca 2.0", "api/loca-v2/api"),
         "HeatMapLayer、PrismLayer 和 ScatterLayer 展示热力、柱体与散点。"
         "PulseLinkLayer 连接出行情景，PulseLineLayer 沿规划路径标方向。"],
        [("专属实勘地图", "api/mcp-server/summary"),
         "maps_schema_personal_map 把选定点位交给高德地图。"
         "仅传名称、坐标与可用的高德地点 ID，不将本地编号当成地点 ID。"],
        [("分段步行导航", "api/uri-api/guide/travel/route"),
         "按高德 URI API 生成步行链接，支持分别打开到店和离店路线。"
         "二维码在本机生成。"],
    ], [38, 128], pad=5)
    doc.h("详细规划何时改变分数")
    doc.p("点选道路步骤可高亮路段。确认采用后，直达和经店两段一起更新该路线的绕行量。"
          "三点中任一点移位，原复核失效。情景连线不代表步行轨迹。")
    if check:
        doc.h("杭州钱江新城实测　2026 年 12 月 16 日")
        doc.p(check[0], after=4)
        doc.p(check[1], after=4)
        p = doc.note(check[2] + "地图数据使用与发布须遵循")
    else:
        doc.h("本版在线验证范围")
        doc.p("本版随附可离线复算的合成样板。在线模式需分别配置 Web 服务和 JS 地图授权，"
              "再依次检查商圈定位、地点搜索、步行复核和专属地图。本文未计入本版实网结果。")
        p = doc.note("生成链接不能证明手机端已唤起。地图数据使用与发布须遵循")
    reference(p, "高德开放平台服务协议", "pages/terms", 10)
    write(p, "。", 10, MUTED)


def validate_body(content: str, check: tuple[str, str, str] | None):
    text = re.sub(r"\s+", "", content)
    required = ["选题背景", "项目介绍", "商业价值", "高德能力清单", "等待与报价试算表", "323/323"]
    required += ([re.sub(r"\s+|\*\*", "", part) for part in check] if check
                 else ["本文未计入本版实网结果"])
    if (len(re.findall("[一-鿿]", text)) < 2400 or any(part not in text for part in required)
            or re.search(r"(?i)[a-f0-9]{32}|AMAP_\w+|(?:webKey|jsKey|securityCode|api_key)|"
                         r"1[3-9]\d{9}|[a-z]:[\\/]|(?:https?|amapuri)://", text)):
        raise ValueError("Proposal text is incomplete or contains unexpected private data.")


def validate_docx(path: Path, check: tuple[str, str, str] | None) -> list[str]:
    doc = Document(path)
    validate_body("".join(t.text or "" for t in doc.element.body.iter(qn("w:t"))), check)
    links = [doc.part.rels[node.get(qn("r:id"))].target_ref
             for node in doc.element.body.iter(qn("w:hyperlink"))]
    if (len(links) != 16 or not all(re.fullmatch(r"https://lbs\.amap\.com/[a-z0-9/-]+", link)
                                    for link in links)):
        raise ValueError("Review the proposal's official reference links.")
    return links


def emit_pdf(source: Path, renderer: Path | None, links: list[str],
             check: tuple[str, str, str] | None) -> Path:
    """Render in the build directory so an invalid export never replaces a good PDF."""
    from pypdf import PdfReader

    out = BUILD / "proposal"
    out.mkdir(parents=True, exist_ok=True)
    dep = Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies"
    env = os.environ.copy()
    extras = [dep / "native/poppler/Library/bin", Path("C:/Program Files/LibreOffice/program")]
    env["PATH"] = os.pathsep.join([str(p) for p in extras if p.is_dir()] + [env.get("PATH", "")])
    env["PYTHONUTF8"] = "1"
    pdf = out / f"{source.stem}.pdf"
    if renderer:
        command = [sys.executable, "-X", "utf8", str(renderer), str(source), "--output_dir", str(out),
                   "--dpi", "100", "--emit_pdf"]
    else:
        office = shutil.which("soffice", path=env["PATH"])
        if not office:
            raise FileNotFoundError("LibreOffice is required. Use --docx-only to rebuild only the editable Word file.")
        command = [office, f"-env:UserInstallation={(BUILD / 'office').as_uri()}", "--headless", "--convert-to",
                   "pdf:writer_pdf_Export", "--outdir", str(out), str(source)]
    subprocess.run(command, check=True, env=env)
    if not pdf.is_file() or pdf.stat().st_mtime_ns < source.stat().st_mtime_ns:
        raise RuntimeError("The renderer did not produce a new proposal PDF.")
    reader = PdfReader(pdf)
    pages = [re.sub(r"\s+", "", p.extract_text()) for p in reader.pages]
    anchors = ["值得付两份租金吗", "为什么会换一家店", "一份实勘清单", "缺失路径留待核实",
               "愿意多付多少租金", "推翻这份建议", "高德服务如何支持选址", "把路线带到现场"]
    if len(pages) != len(anchors) or not all(
            title in page and f"独立AI应用{index}/8" in page
            for index, (title, page) in enumerate(zip(anchors, pages), 1)):
        raise ValueError(f"Review pagination in {out}. Found {len(pages)} pages.")
    validate_body("".join(pages), check)
    targets = [item.get_object()["/A"]["/URI"] for page in reader.pages for item in page.get("/Annots", [])]
    if sorted(targets) != sorted(links):
        raise ValueError("Reference links changed during PDF export.")
    return pdf


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--output", type=Path, default=OUTPUT, help="默认将方案写入 deliverables/V4，可覆盖同名方案")
    parser.add_argument("--summary", type=Path, default=SUMMARY, help="V4 首轮记录，可用 docs/verification/v4-live-summary.json")
    parser.add_argument("--walk-summary", type=Path, default=WALK_SUMMARY, help="V4 补测记录，可用 docs/verification/v4-walk-summary.json")
    parser.add_argument("--template", type=Path, default=TEMPLATE, help="同版官方空白模板，默认使用 scripts/materials/.build/declaration.docx")
    parser.add_argument("--proposal-only", action="store_true", help="跳过未签署声明的生成")
    parser.add_argument("--renderer", type=Path, help="可选的本机 render_docx.py 路径，需安装 Poppler")
    parser.add_argument("--docx-only", action="store_true", help="只生成 Word 文档，不更新 PDF")
    args = parser.parse_args()
    if not __debug__:
        parser.error("Run without -O to keep the numerical checks enabled.")
    check = live_check(args.summary, args.walk_summary)
    print("Reporting two separate anonymous online checks" if check else "No live results included")
    result, cases, times, finance = case_data()
    doc = Proposal()
    background(doc, result)
    walkthrough(doc, cases, times)
    architecture(doc)
    method(doc, result)
    economics(doc, finance)
    validation(doc)
    provider_catalog(doc)
    map_catalog(doc, check)
    source = BUILD / f"{PROPOSAL}.docx"
    source.parent.mkdir(parents=True, exist_ok=True)
    doc.doc.save(source)
    links = validate_docx(source, check)
    pdf = None if args.docx_only else emit_pdf(source, args.renderer, links, check)
    args.output.mkdir(parents=True, exist_ok=True)
    for artifact in (source, pdf):
        if artifact and artifact.resolve() != (args.output / artifact.name).resolve():
            shutil.copy2(artifact, args.output / artifact.name)
    if not args.proposal_only:
        make_form(args.template, args.output / UNSIGNED)
    print("Validated synthetic cases and built", args.output)


if __name__ == "__main__":
    main()
