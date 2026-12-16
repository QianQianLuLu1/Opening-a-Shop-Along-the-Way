"""Assemble the V4 submission candidate, offline, using only reviewed material."""
from __future__ import annotations

import argparse
import ast
from hashlib import sha256
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.package_windows import OUTPUT, app_payload, check_credentials, files, staged_output
from scripts.portable_windows import CACHE, portable_payload
from scripts.materials.v4_reader import ENTRY, GUIDE, pages

PREFIX = "顺路开店-V4"
BUNDLE = ROOT / f"{PREFIX}-参赛候选交付包.zip"
WINDOWS = f"{PREFIX}-Windows.zip"
SOURCE = f"{PREFIX}-源码与预构建网页.zip"
DEMO = f"{PREFIX}-浏览器演示.html"
VIDEO = f"{PREFIX}-操作演示.mp4"
SRT = f"{PREFIX}-操作演示.srt"
PROPOSAL = f"{PREFIX}-作品方案"
DECK = f"{PREFIX}-决赛答辩"
DECLARATION = "符合性声明-待本人填写签署.docx"
# Deliberately pin the empty working copy. A filled or signed declaration is private.
BLANK_DIGEST = "5c619817a752d8016a47327a391ebdc62da9bae2f97d9ecb4b6a57b6b97bdaf2"
SUMS = "SHA256SUMS.txt"
INPUTS = (DEMO, WINDOWS, SOURCE, VIDEO, SRT, DECLARATION,
          PROPOSAL + ".docx", PROPOSAL + ".pdf", DECK + ".pptx", DECK + ".pdf")


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def verify_zip(data: bytes | Path, expected: dict[str, bytes], folder="Shunlu"):
    """Inspect contents without extracting files or trusting the archive's manifest."""
    with ZipFile(BytesIO(data) if isinstance(data, bytes) else data) as z:
        names = z.namelist()
        require(len(names) == len(set(n.casefold() for n in names)) and
                set(names) == {folder + "/" + k for k in expected}, "压缩包文件清单不一致。")
        for name, content in expected.items():
            f = z.getinfo(folder + "/" + name)
            require(f.file_size == len(content) and f.external_attr >> 28 != 10 and
                    z.read(f) == content, f"压缩包文件已变更或损坏。{name}")


def office_text(data: bytes, *, nested=False) -> dict[str, str]:
    """Read visible text as well as notes, comments, relationships and chart data."""
    out = {}
    with ZipFile(BytesIO(data)) as z:
        names = z.namelist()
        require(len(names) == len(set(n.casefold() for n in names)), "办公文档文件名冲突。")
        for info in z.infolist():
            name = info.filename
            path = name.casefold()
            require(not any(x in path for x in ("activex/", "vbaproject", "../", "\\", ":"))
                    and not path.startswith("/") and info.file_size < 40_000_000, "文档中含未批准的组件。")
            if info.is_dir():
                continue
            body = z.read(info)
            if path.startswith("ppt/embeddings/") and path.endswith(".xlsx") and not nested:
                office_text(body, nested=True)
                continue
            require("/embeddings/" not in path and path.endswith((".xml", ".rels", ".jpg", ".jpeg", ".png")),
                    f"文档中发现未识别的附件。{name}")
            if not path.endswith((".xml", ".rels")):
                continue
            check_credentials(name, body)
            root = ElementTree.fromstring(body)
            for rel in root:
                if rel.get("TargetMode") == "External":
                    target = urlsplit(rel.get("Target", ""))
                    require(target.scheme == "https" and target.netloc == "lbs.amap.com", "文档含非预期的外部目标。")
            text = "".join(root.itertext())
            check_credentials(name, text.encode())
            out[name] = text
    return out


def verify_story(text: str, *, proposal: bool):
    clean = "".join(text.split())
    keys = ["顺路开店", "B+C", "B+H", "22,999", "23,000", "合成", "实勘", "MCP", "31", "16"]
    if proposal:
        keys.extend(["选题背景", "项目介绍", "商业价值", "高德能力清单", "47", "323/323"])
    require(len(re.findall("[一-鿿]", clean)) >= (2400 if proposal else 540)
            and all(k in clean for k in keys), "正文缺少本轮验证、决策证据或必要章节。")
    check_credentials("作品材料", text.encode())


def check_declaration(text: str):
    placeholders = ("符合性声明", "顺路开店", "[参赛人姓名]", "[参赛人身份证号]", "[参赛人本人姓名]",
                    "[联系电话]", "本人签字", "＿＿＿＿年＿＿月＿＿日")
    require(all(k in text for k in placeholders) and not re.search(r"\d{10,}", text),
            "声明非空白工作稿，请勿将个人资料随作品打包。")


def documents(data: dict[str, bytes]):
    import pymupdf
    require(sha256(data[DECLARATION]).hexdigest() == BLANK_DIGEST, "声明已改动，禁止打包签署件。")
    check_declaration(office_text(data[DECLARATION])["word/document.xml"])
    proposal = office_text(data[PROPOSAL + ".docx"])
    verify_story(proposal["word/document.xml"], proposal=True)
    deck = office_text(data[DECK + ".pptx"])
    slides = [name for name in deck if re.fullmatch(r"ppt/slides/slide\d+.xml", name)]
    require(len(slides) == 9 and all(len(deck.get(f"ppt/notesSlides/notesSlide{i}.xml", "")) >= 40
                                     for i in range(1, 10)), "答辩需九页可编辑幻灯片和逐页备注。")
    verify_story("".join(deck[x] for x in slides), proposal=False)
    for name, count in ((DECK, 9), (PROPOSAL, 8)):
        with pymupdf.open(stream=data[name + ".pdf"], filetype="pdf") as doc:
            require(len(doc) == count and not doc.needs_pass and not doc.embfile_count(), "PDF 页数或附件异常。")
            require(all(page.get_text().strip() for page in doc), "发现空白 PDF 页面。")
            verify_story("".join(page.get_text() for page in doc), proposal=name == PROPOSAL)


def caption_length(raw: bytes) -> float:
    # Read the declarative narration list without invoking Windows speech synthesis.
    nodes = ast.parse((ROOT / "scripts/narration_v4.py").read_text("utf-8")).body
    chapters = ast.literal_eval(next(n.value for n in nodes if isinstance(n, ast.Assign)
                                     and getattr(n.targets[0], "id", "") == "CHAPTERS"))
    script = [line.split("|")[0] for _, _, lines in chapters for _, _, line in lines]
    rows = raw.decode("utf-8-sig").replace("\r\n", "\n").strip().split("\n\n")
    require(len(rows) == len(script) == 53, "请使用本版 53 句字幕。")
    previous = 0
    for index, (row, script_line) in enumerate(zip(rows, script), 1):
        i, times, message = row.splitlines()
        stamps = []
        for stamp in times.split(" --> "):
            h, m, s, ms = map(int, re.split("[:,]", stamp))
            stamps.append(h * 3600 + m * 60 + s + ms / 1000)
        start, end = stamps
        require(i == str(index) and message == script_line and previous <= start < end <= 300,
                "字幕和讲解稿不一致或超时。")
        previous = end
    return previous


def movie(raw: bytes, captions: bytes):
    import imageio_ffmpeg
    end = caption_length(captions)
    check_credentials("录屏元数据", raw[:10_000])
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-nostats", "-xerror",
               "-i", "pipe:0", "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"]
    result = subprocess.run(command, input=raw, capture_output=True, timeout=180)
    log = result.stderr.decode("utf-8", errors="replace")
    frames = re.search(r"frame=\s*(\d+)", log)
    require(result.returncode == 0 and frames and int(frames[1]) == round(end*25)
            and all(t in log for t in ("1920x1080", "25 fps", "Video: h264", "Audio: aac", "48000 Hz")),
            "视频应为 1080p H.264/AAC 且可完整解码，时长应与字幕一致。")


class LinkInventory(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.links = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key == "id":
                require(value not in self.ids, "阅读页面有重复锚点。")
                self.ids.add(value)
            if key in ("src", "href", "poster"):
                self.links.append((tag, key, value))


def check_links(rendered: dict[str, bytes]):
    indices = {}
    for name, content in rendered.items():
        check_credentials(name, content)
        doc = LinkInventory()
        doc.feed(content.decode("utf8"))
        indices[name] = doc
    listed = set()
    for name, doc in indices.items():
        for tag, key, raw in doc.links:
            url = urlsplit(raw)
            if url.scheme == "data" and tag == "link" and raw.startswith("data:image/svg+xml;base64,"):
                continue
            if tag == "a" and key == "href" and name == GUIDE and url.scheme in ("http", "https"):
                continue  # Explicit references in the manual, never fetched when opening either file.
            path = unquote(url.path) or name
            require(not url.scheme and not url.netloc and not url.query and
                    path in {*INPUTS, ENTRY, GUIDE, SUMS}, "入口含未打包文件或外部资源。")
            if url.fragment and path in indices:
                require(unquote(url.fragment) in indices[path].ids, f"未找到手册章节。{url.fragment}")
            listed.add(path)
    require(set(INPUTS).issubset(listed), "入口遗漏交付材料。")


def manifest(data: dict[str, bytes]) -> bytes:
    return "".join(f"{sha256(content).hexdigest()}  {name}\n"
                   for name, content in sorted(data.items())).encode("utf8")


def prepare(folder: Path) -> dict[str, bytes]:
    from scripts.standalone import render
    data = {}
    for name in INPUTS:
        p = folder / name
        require(p.is_file() and not p.is_symlink() and p.resolve().parent == folder.resolve(),
                "缺少指定材料或路径异常。" + name)
        data[name] = p.read_bytes()
    expected = app_payload(files(None))
    verify_zip(data[SOURCE], expected)
    portable = portable_payload(expected, CACHE, ROOT / ".artifacts" / "wheels", fetch=False)
    verify_zip(data[WINDOWS], portable)
    del portable
    require(data[DEMO] == render(), "独立 HTML 与当前源码不符，请重新构建。")
    print("两份 ZIP、内置运行时和独立网页与当前构建一致。", flush=True)
    documents(data)
    movie(data[VIDEO], data[SRT])
    rendered = pages()
    check_links(rendered)
    data.update(rendered)
    data[SUMS] = manifest(data)
    return data


def write_bundle(path: Path, data: dict[str, bytes]):
    with ZipFile(path, "x") as z:
        for name, raw in sorted(data.items()):
            entry = ZipInfo(PREFIX + "/" + name)
            method = ZIP_STORED if name.endswith((".zip", ".mp4")) else ZIP_DEFLATED
            z.writestr(entry, raw, compress_type=method, compresslevel=6 if method == ZIP_DEFLATED else None)
    verify_zip(path, data, PREFIX)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=OUTPUT)
    parser.add_argument("--output", type=Path, default=BUNDLE)
    parser.add_argument("--check", action="store_true", help="检查原件，不写入文件")
    parser.add_argument("--verify", type=Path, help="复核现有总包和目录，所有文件逐个比对")
    args = parser.parse_args()
    data = prepare(args.directory)
    if args.verify:
        verify_zip(args.verify, data, PREFIX)
        for name in (ENTRY, GUIDE, SUMS):
            require((args.directory/name).read_bytes() == data[name], "本地入口或校验清单已变更。")
        print("所有交付文件已逐项核对。")
        return
    if args.check:
        print("方案、声明、答辩、视频、字幕、目录和手册通过检查。")
        return
    require(args.output.suffix.casefold() == ".zip", "输出文件必须使用 ZIP 扩展名。")
    for name in (ENTRY, GUIDE, SUMS):
        path = args.directory / name
        require(not path.is_symlink() and (not path.exists() or path.read_bytes() == data[name]),
                "目录已有不同版本，请在新目录生成。" + name)
    with staged_output(args.output) as stage:
        write_bundle(stage, data)
        from scripts.check_bundle import smoke
        with tempfile.TemporaryDirectory(prefix="顺路 开店候选包 ") as dest:
            with ZipFile(stage) as z:
                z.extractall(dest)  # verify_zip has already checked every name and byte.
            smoke(Path(dest) / PREFIX)
    for name in (ENTRY, GUIDE, SUMS):
        file = args.directory / name
        if not file.exists():
            with staged_output(file) as stage:
                stage.write_bytes(data[name])
    print(args.output, f"{args.output.stat().st_size/1e6:.2f} MB", sha256(args.output.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
