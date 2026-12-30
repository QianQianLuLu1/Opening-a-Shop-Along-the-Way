"""高德 2026 探图者大赛作品方案（DOCX）的结构、口径与安全校验。"""
from __future__ import annotations

from pathlib import Path
import re

import pytest
from docx import Document
from docx.oxml.ns import qn
from docx.shared import Mm

from scripts.materials.gaode2026_proposal import build_docx, validate_docx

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


def _text(doc) -> str:
    return "".join(node.text or "" for node in doc.element.body.iter(qn("w:t")))


def _build(tmp_path: Path) -> Path:
    return build_docx(tmp_path / "顺路开店_高德2026探图者大赛作品方案.docx")


def _mutate(source: Path, target: Path, *, replace: tuple[str, str] | None = None,
            append: str | None = None) -> Path:
    doc = Document(source)
    if replace:
        old, new = replace
        hit = False
        for p in doc.paragraphs:
            if old in p.text:
                p.text = p.text.replace(old, new)
                hit = True
                break
        assert hit, f"未找到待替换文本：{old}"
    if append:
        doc.add_paragraph(append)
    doc.save(target)
    return target


def test_build_and_validate_docx(tmp_path):
    """A 类（正常路径）：可生成、可打开、结构完整、关键事实齐全。"""
    path = _build(tmp_path)
    assert path.is_file() and path.stat().st_size > 40_000
    report = validate_docx(path)
    assert report["sections"] == SECTIONS
    assert report["tables"] >= 8
    assert report["images"] >= 2
    assert report["characters"] >= 5000

    doc = Document(path)
    body = _text(doc)
    for heading in SECTIONS:
        assert heading in body
    # 章节顺序必须与模板一致
    positions = [body.index(h) for h in SECTIONS]
    assert positions == sorted(positions)
    # 关键事实数字与能力名称
    for fact in [
        "17 条", "57,000", "51,000", "22,999", "23,000", "36.3", "54.8",
        "128/128", "256/256", "323/323", "47 次", "6.06", "10.23",
        "2026 年 12 月 16 日", "杭州钱江新城", "V4 历史参赛材料", "165", "180",
        "maps_text_search", "maps_schema_personal_map", "v3/distance",
        "v5/direction/walking", "v5/place/around", "v3/geocode/regeo",
        "PlaceSearch", "AutoComplete", "IndoorMap", "HeatMapLayer",
        "PrismLayer", "PulseLinkLayer", "Loca", "URI API",
    ]:
        assert fact in body, f"缺少关键事实或能力：{fact}"
    # Only the original V4 receipts support the historical coverage claims.
    references = set(re.findall(r"docs/[\w./-]+\.(?:md|txt|json)", body))
    assert {
        "docs/verification/v4-live-summary.json",
        "docs/verification/v4-walk-summary.json",
        "docs/verification/V4-SHA256SUMS.txt",
        "docs/validation.md",
    } <= references
    for reference in references:
        assert (Path(__file__).resolve().parents[1] / reference).is_file(), reference
    assert not re.search(r"pytest\s*(?:共\s*)?\d+\s*项", body)


def test_boundaries_formatting_and_links(tmp_path):
    """B 类（边界与口径）：数据边界、待确认、版式、字体与链接白名单。"""
    path = _build(tmp_path)
    doc = Document(path)
    body = _text(doc)

    for phrase in [
        "合成", "不代表", "不代表真实客流", "未验证", "待确认",
        "尚无签约客户", "拟议", "以主办方申报页为准",
    ]:
        assert phrase in body, f"缺少口径声明：{phrase}"

    # 合成案例、实网测试与未验证项必须分别出现
    assert body.count("待确认") >= 5
    assert "外部大模型" in body and "手机端" in body and "公开部署" in body
    prohibited_claims = [r"已签约\s*\d+\s*家", r"已获得.{0,4}奖", r"营收提升\s*\d+", r"节省工时\s*\d+"]
    for pattern in prohibited_claims:
        assert not re.search(pattern, body), f"出现未证实的效果表述：{pattern}"

    # A4 页面与微软雅黑 eastAsia 字体
    section = doc.sections[0]
    assert abs(section.page_width - Mm(210)) < Mm(0.5)
    assert abs(section.page_height - Mm(297)) < Mm(0.5)
    headings = [p for p in doc.paragraphs if p.style.name == "Heading 1"]
    assert [p.text for p in headings if p.text in SECTIONS] == SECTIONS
    fonts = {p.style.element.rPr.rFonts.get(qn("w:eastAsia"))
             for p in doc.paragraphs if p.style.name in {"Normal", "Heading 1", "Title"}}
    assert fonts == {"Microsoft YaHei"}
    # 页码字段放在页脚部件中
    footer_xml = doc.sections[0].footer.paragraphs[0]._p.xml
    assert "PAGE" in footer_xml and "NUMPAGES" in footer_xml

    # 超链接必须只指向高德官方域名
    links = report_links(doc)
    assert links, "附录应包含高德官方文档链接"
    assert all(link.startswith("https://lbs.amap.com/") for link in links)

    # 禁止敏感信息、绝对路径与未完成标记
    for banned in ["AMAP_", "webKey", "jsKey", "securityCode", "apiKey", "TODO", "sk-"]:
        assert banned not in body
    assert not re.search(r"(?i)[a-z]:[\\/]", body)
    assert not re.search(r"1[3-9]\d{9}", body)


def report_links(doc) -> list[str]:
    links = [doc.part.rels[node.get(qn("r:id"))].target_ref
             for node in doc.element.body.iter(qn("w:hyperlink"))]
    # 文内普通文本中的网址也必须合规
    text_urls = re.findall(r"https?://[^\s，。；）)<>\"']+", _text(doc))
    assert all(url.startswith("https://lbs.amap.com/") for url in text_urls)
    return links


def test_validation_rejects_invalid_documents(tmp_path):
    """C 类（异常与安全）：缺章、密钥、路径、非法链接与 TODO 必须被拒绝。"""
    good = _build(tmp_path)

    missing = _mutate(good, tmp_path / "missing.docx",
                      replace=("九、风险与后续规划", "九、风险说明"))
    with pytest.raises(ValueError, match="章节"):
        validate_docx(missing)

    secret = _mutate(good, tmp_path / "secret.docx", append="AMAP_WEB_KEY=test")
    with pytest.raises(ValueError, match="敏感|禁止|违规"):
        validate_docx(secret)

    path_leak = _mutate(good, tmp_path / "path.docx", append=r"C:\Users\someone\data")
    with pytest.raises(ValueError):
        validate_docx(path_leak)

    bad_url = _mutate(good, tmp_path / "url.docx", append="https://example.com/other")
    with pytest.raises(ValueError):
        validate_docx(bad_url)

    todo = _mutate(good, tmp_path / "todo.docx", append="TODO 待补充")
    with pytest.raises(ValueError):
        validate_docx(todo)


def test_bad_output_arguments(tmp_path):
    """C 类（异常）：非法输出后缀与受保护目录不得写入。"""
    with pytest.raises(ValueError):
        build_docx(tmp_path / "方案.txt")
    protected = Path(__file__).resolve().parents[1] / "deliverables" / "V4" / "不应生成.docx"
    with pytest.raises(ValueError):
        build_docx(protected)
    assert not (tmp_path / "方案.txt").exists()
    assert not protected.exists()
