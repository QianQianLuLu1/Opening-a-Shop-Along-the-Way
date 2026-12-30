"""Render the historical V4 entry and an offline index of its own attachments."""
from base64 import b64encode
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
TEMPLATES = Path(__file__).resolve().parent
ENTRY = "开始体验.html"
GUIDE = "随包手册.html"

# The chapter IDs are also used by existing copies of the V4 entry page.
# Current installation and API instructions belong to their own source ZIP.
CHAPTERS = [
    ("demo", "演示与验收", """本手册对应 V4 历史参赛材料。其他版本的操作和配置请查阅对应版本的说明。

打开[离线工作台](顺路开店-V4-浏览器演示.html)，在咖啡合成样板中选择「覆盖优先」。
将 C 店的等待从 15 秒改为 16 秒，观察推荐从 B + C 变为 B + H。
再看[报价与等待的关系](#validate)。

## 哪些能力验证过

合成样板用于检查计算和交互。2026 年 12 月 16 日在杭州钱江新城另做了两次高德联调。
首轮完成分析与地图显示，详细步行复核中止。第二轮换了三个点，仅由服务端核对步行、重算和链接生成。
两轮均未验证手机端唤起、真实订单或盈利。详见[作品方案](顺路开店-V4-作品方案.pdf)。"""),
    ("pitch", "答辩材料", """[答辩幻灯片](顺路开店-V4-决赛答辩.pptx)附逐页备注。
也可直接阅读[答辩 PDF](顺路开店-V4-决赛答辩.pdf)。

[作品方案 PDF](顺路开店-V4-作品方案.pdf)列出经营假设和验证范围。
如需查看原稿，可打开[方案 DOCX](顺路开店-V4-作品方案.docx)。"""),
    ("film", "录屏章节", """[操作录屏](顺路开店-V4-操作演示.mp4)使用杭州合成样板，附[独立字幕](顺路开店-V4-操作演示.srt)。
回到[体验首页](开始体验.html)可按章节跳转。

- 00:49 核对 M3 经 C 到 O8 的步行时间
- 01:13 比较等待 15 秒与 16 秒
- 01:50 比较月租 23,000 元与 22,999 元
- 02:22 查看九格试算"""),
    ("install", "Windows 启动", """将 [V4 Windows ZIP](顺路开店-V4-Windows.zip) 完整解压到新目录。
在 Windows x64 上进入 Shunlu，双击 start.cmd。以窗口中的本机地址为准，结束时按 Ctrl+C。

只查看合成样板时可直接使用[离线工作台](顺路开店-V4-浏览器演示.html)。"""),
    ("maps", "高德联调", """[作品方案](顺路开店-V4-作品方案.pdf)第 7 至 8 页说明 V4 使用的地图能力。
[杭州联调](#demo-哪些能力验证过)记录只适用于当时的点位和授权。

离线演示不调用高德。在线分析需要联网、用户授权和相应额度。凭据请保存在用户自己的环境中。"""),
    ("validate", "算法验证", """经店额外用时等于到店和离店两段步行时间之和，减去直达时间，再加上等待。
同一条路线只计一次，旧店已覆盖或覆盖不明的路线不计入确定新增。

V4 录屏中的临界路线满足 264 + 124 − 223 = 165 秒。
以下摘自现行《组合决策复核》，用于解释同一合成样板的计算方法。复核数据仅适用于对应的测试环境。"""),
    ("source", "源码与测试", """## 架构与配置

[源码与预构建网页](顺路开店-V4-源码与预构建网页.zip)包含 React 界面、Python 服务与测试。

## 从源码启动

完整解压后，按压缩包中 Shunlu 目录的 README.md 准备依赖和启动服务。

## 测试与复核

按同版源码的说明运行测试。比较原件时，请用随包的[校验清单](SHA256SUMS.txt)。"""),
    ("submit", "声明与校验", """[未签署声明](符合性声明-待本人填写签署.docx)是 V4 随附的历史工作稿。
赛事要求和有效模板以主办方公布的信息为准。个人资料和签署件请单独保存。

[SHA-256 校验清单](SHA256SUMS.txt)列出这份交付包内其他文件的摘要。"""),
]


def chapter_html():
    from markdown_it import MarkdownIt
    engine = MarkdownIt("commonmark", {"html": False}).enable("table")
    sections = []
    nav = []
    for n, (ident, title, source) in enumerate(CHAPTERS, 1):
        if ident == "validate":
            audit = (ROOT / "docs/validation.md").read_text("utf8")
            section = re.search(r"^## [^\n]*现场等待与详细步行复核\n(.*?)(?=^## |\Z)", audit, re.M | re.S)
            if not section:
                raise ValueError("算法复核文档缺少现场等待与详细步行复核章节。")
            source += "\n\n" + section[1].strip()
        tokens = engine.parse(f"# {title}\n\n{source}")
        for i, tok in enumerate(tokens):
            if tok.type == "heading_open" and tok.tag != "h1":
                slug = re.sub(r"\s+", "-", tokens[i+1].content.lower())
                tok.attrSet("id", f"{ident}-{slug}")
        body = engine.renderer.render(tokens, engine.options, {})
        body = body.replace("<table>", '<div class="scroll" tabindex="0"><table>').replace("</table>", "</table></div>")
        nav.append(f'<a href="#{ident}"><span>{n:02}</span>{title}</a>')
        sections.append(f'<article id="{ident}" tabindex="-1">{body}<a class="back" href="开始体验.html">返回体验首页</a></article>')
    return "\n".join(nav), "\n".join(sections)


def pages() -> dict[str, bytes]:
    mark = (ROOT / "public/mark.svg").read_bytes()
    logo = mark.decode()
    icon = "data:image/svg+xml;base64," + b64encode(mark).decode()
    nav, body = chapter_html()
    output = {}
    for file, src in ((ENTRY, "v4_entry.html"), (GUIDE, "v4_guide.html")):
        raw = (TEMPLATES / src).read_text("utf8")
        page = raw.replace("{{ICON}}", icon).replace("{{LOGO}}", logo)
        page = page.replace("{{CHAPTERS}}", body).replace("{{NAV}}", nav)
        output[file] = page.encode("utf-8")
    return output
