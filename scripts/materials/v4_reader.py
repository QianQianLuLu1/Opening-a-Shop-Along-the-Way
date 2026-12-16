"""Render readable, self-contained Chinese entry and reference pages."""
from base64 import b64encode
from pathlib import Path
from urllib.parse import unquote
import re

ROOT = Path(__file__).resolve().parents[2]
TEMPLATES = Path(__file__).resolve().parent
ENTRY = "开始体验.html"
GUIDE = "随包手册.html"

# Each chapter starts from a versioned document. Skip maintainer-only steps
# that refer to non-distributed build tools, screenshots, or private assets.
CHAPTERS = [
    ("demo", "演示与验收", "V4验收与演示.md", None),
    ("pitch", "讲稿与追问", "V4答辩讲稿与评委追问.md", "核对依据与本地重建"),
    ("film", "录屏章节", "V4录屏复现.md", "在本机重新录制"),
    ("install", "Windows 启动", "Windows免安装.md", None),
    ("maps", "接入高德", "高德接入.md", None),
    ("validate", "算法验证", "validation.md", None),
    ("source", "开发指南", "README.md", None),
    ("submit", "提交核对", "参赛材料说明.md", "重建方案书"),
]


def chapter_html():
    from markdown_it import MarkdownIt
    engine = MarkdownIt("commonmark", {"html": False}).enable("table")
    sections = []
    nav = []
    lookup = {name: ident for ident, _, name, _ in CHAPTERS}
    for n, (ident, title, filename, stop) in enumerate(CHAPTERS, 1):
        base = ROOT if filename == "README.md" else ROOT / "docs"
        source = (base / filename).read_text("utf8")
        if stop:
            source = source.split("## " + stop)[0]
        source = source.replace("../deliverables/V4/", "").replace("deliverables/V4/", "")
        if ident == "source":
            source = "# 源码与开发指南\n\n## 架构与配置" + source.split("## 架构与配置", 1)[1]
        tokens = engine.parse(source)
        headers = set()
        for i, tok in enumerate(tokens):
            if tok.type == "heading_open" and tok.tag != "h1":
                slug = re.sub(r"\s+", "-", tokens[i+1].content.lower())
                anchor = f"{ident}-{slug}"
                if anchor not in headers:
                    tok.attrSet("id", anchor)
                    headers.add(anchor)
            for sub in tok.children or []:
                if sub.type != "link_open":
                    continue
                href = unquote(sub.attrGet("href"))
                if href.startswith(("http://", "https://")):
                    sub.attrSet("target", "_blank")
                    sub.attrSet("rel", "noreferrer noopener")
                    continue
                path, _, frag = href.partition("#")
                target = lookup.get(path.rsplit("/", 1)[-1])
                if target:
                    sub.attrSet("href", "#" + target + ("-" + frag if frag else ""))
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
