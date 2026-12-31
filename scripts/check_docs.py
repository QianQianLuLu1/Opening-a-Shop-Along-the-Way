"""Check local Markdown links and packaging references without building the app."""
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

from markdown_it import MarkdownIt

from scripts.package_windows import DOCUMENTS, ROOT
from scripts.release_pages import TABLES


def check(root: Path = ROOT, documents=DOCUMENTS) -> list[str]:
    parser = MarkdownIt("commonmark").enable("table")
    errors = []
    headings = {}
    links = []
    for name in documents:
        path = root / name
        if not path.is_file():
            errors.append(f"打包清单中的文件不存在：{name}")
            continue
        tokens = parser.parse(path.read_text("utf-8-sig"))
        anchors = headings[path] = set()
        for i, token in enumerate(tokens):
            if token.type == "heading_open":
                title = tokens[i+1].content.lower()
                slug = re.sub(r"[^\w -]", "", title).replace(" ", "-")
                anchor = slug
                n = 0
                while anchor in anchors:
                    n += 1
                    anchor = f"{slug}-{n}"
                anchors.add(anchor)
            for child in token.children or ():
                if child.type in {"link_open", "image"}:
                    links.append((path, child.attrGet("href") or child.attrGet("src")))

    templates = {f"templates/{title}导入模板.csv" for title in TABLES}
    for path, href in links:
        url = urlsplit(href)
        local = unquote(url.path)
        display = unquote(href)
        # The release renders the guide offline and only ships the template directory alongside it.
        if path.name == "V10使用指南.md" and (url.scheme or url.netloc or local not in templates):
            errors.append(f"离线指南引用了未随包提供的目标：{display}")
            continue
        if url.scheme or url.netloc:
            continue
        target = (path.parent / local).resolve() if local else path
        if not target.is_relative_to(root) or not target.is_file():
            errors.append(f"{path.name} 链接无效：{display}")
        elif target.suffix.lower() == ".md":
            if target not in headings:
                errors.append(f"{path.name} 引用了未打包的文档：{display}")
            elif url.fragment and unquote(url.fragment) not in headings[target]:
                errors.append(f"{path.name} 缺少目标标题：{display}")

    for folder in (root / "scripts", root / "scripts/materials"):
        for script in folder.glob("*"):
            if script.suffix in {".py", ".mjs", ".html"} and script.is_file():
                source = script.read_text("utf-8-sig")
                for name in set(re.findall(r"docs/[\w./-]+\.md\b", source)):
                    if name not in documents:
                        errors.append(f"{script.name} 引用了清单外文档：{name}")
    return errors


if __name__ == "__main__":
    problems = check()
    if problems:
        raise SystemExit("\n".join(problems))
    print(f"{len(DOCUMENTS)} 份项目文档的本地链接、锚点和发布引用通过检查。")
