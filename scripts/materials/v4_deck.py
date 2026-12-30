"""用 V4 同版应用和本机原稿 deliverables/顺路开店_决赛答辩.pptx 重建历史答辩材料。

需项目依赖、Playwright、Edge、PyMuPDF、LibreOffice 及带 Artifact Tool 的本地演示环境。
可用 RUNTIME_DEPS、RUNTIME_NODE、PRESENTATIONS_SKILL 和 SOFFICE 指定工具路径。
录制仅访问本机。实网结论取自 .artifacts 中的 v4-live-summary.json 和可选的 v4-walk-summary.json。
保留原稿，校样写入 .artifacts/v4-deck/。如需另存 PPTX 与 PDF，可执行
  python -X utf8 scripts/materials/v4_deck.py --output .artifacts/v4-defense
"""
from __future__ import annotations

import argparse
from hashlib import sha256
from io import BytesIO
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
DEPS = Path(os.environ.get("RUNTIME_DEPS", Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies"))
NODE = Path(os.environ.get("RUNTIME_NODE", DEPS / "node/bin/node.exe"))
OFFICE = os.environ.get("SOFFICE") or shutil.which("soffice") or "C:/Program Files/LibreOffice/program/soffice.com"
BUILD = ROOT / ".artifacts/v4-deck"
ORIGINAL = ROOT / "deliverables/顺路开店_决赛答辩.pptx"
DEST = ROOT / "deliverables/V4"
STEM = "顺路开店-V4-决赛答辩"
QUESTIONS = ["C 店排队 15 秒", "那再多等一秒呢？", "租金谈到 23,000 元", "C 店租金降到 22,999 元"]
EXPECTED = [("BC", 17, 57000), ("BC", 17, 57000), ("BH", 16, 51000),
            ("BH", 16, 51000), ("BC", 16, 50999)]


def check(condition, subject):
    if not condition:
        raise ValueError(f"V4 defense verification failed: {subject}")


def confirm_result(r, index):
    check(("".join(r["best"]["ids"]), r["best"]["gain"], r["best"]["rent"]) == EXPECTED[index],
          f"coverage recommendation {index}")
    check(r["balanced"]["ids"] == ["B", "H"] and r["balanced"]["gain"] == 16
          and r["balanced"]["rent"] == 51000 and r["balanced"]["detour"] == 36.3,
          f"balanced recommendation {index}")
    row = next(t for t in r["routes"] if t["id"] == "M3-O8")
    check(row["via"]["C"] == (165, 180, 181, 181, 181)[index] and not row["old"]
          and row["via"]["B"] > 180 and row["via"]["H"] > 180, f"critical route {index}")
    if index >= 2:
        bc = r["second"] if index < 4 else r["best"]
        check(bc["ids"] == ["B", "C"] and bc["gain"] == 16 and bc["detour"] == 54.8
              and bc["rent"] == (57000, 51000, 50999)[index - 2], "C pricing boundary")
        check(next(p["threshold"] for p in r["finance"] if p["id"] == "C") == 22999, "whole yuan cap")


def verify_examples():
    from scripts.verify_engine import _scenario, verify, verify_balanced
    from server.advisor import scenario_intent
    from server.engine import solve
    from server.profiles import defaults
    from server.sample import demo_network

    net, settings = demo_network("coffee"), defaults("coffee")
    r = solve(net, settings)
    confirm_result(r, 0)
    check((settings.limit, settings.budget, settings.count, len(net.candidates), len(net.stores),
           len(net.exits), len(net.offices), r["checked"], r["total"], r["existing"])
          == (180, 60000, 2, 8, 3, 4, 12, 33, 35, 7), "coffee assumptions")
    check((net.times["M3"]["C"], net.times["C"]["O8"], net.times["M3"]["O8"]) == (264, 124, 223),
          "walking times")
    check((r["baseline"]["ids"], r["baseline"]["gain"], r["baseline"]["rent"],
           r["baseline"]["duplicate"], r["best"]["duplicate"]) == (["A", "B"], 13, 55000, 8, 1),
          "ranking and overlap")
    single = {k: {row["id"] for row in r["routes"] if not row["old"] and not row["unknown"]
                  and row["via"][k] <= settings.limit} for k in "ABC"}
    check([len(single[k]) for k in "ABC"] == [10, 11, 7] and len(single["A"] & single["B"]) == 8
          and len(single["B"] & single["C"]) == 1, "independent set comparison")
    check((settings.price, settings.variable, settings.fixed, settings.days, settings.orders)
          == (22, 8, 24000, 30, 150) and math.ceil(6000 / (22 - 8) / 30) == 15, "unit contribution")
    finance = {p["id"]: p for p in r["finance"]}
    check([finance[k]["breakEven"] for k in "BCH"] == [124, 127, 112]
          and finance["C"]["maxRent"] == 39000 and finance["C"]["threshold"] == 32000, "break-even")
    for ids, margins in [("BC", [-4200, 21000, 46200]), ("BH", [1800, 27000, 52200])]:
        check([sum(finance[k][x] for k in ids) for x in ["conservative", "base", "optimistic"]]
              == margins, "scenario contribution")
    focus = None
    previous = None
    for index, message in enumerate(QUESTIONS, 1):
        change, focus, clarification = scenario_intent(message, settings, net, focus)
        check(focus == "C" and not clarification, f"follow-up {index}")
        settings = settings.__class__.model_validate({**settings.model_dump(), **change})
        r = solve(net, settings)
        confirm_result(r, index)
        if index == 2:
            # A fixed pair loses one route. The two overall winners instead
            # trade three previously covered routes for two new ones.
            bc, bh = (set(r[k]["covered"]) for k in ["second", "best"])
            check(previous - bc == {"M3-O8"} and not bc - previous, "fixed-pair lost route")
            check(previous - bh == {"M3-O8", "M4-O7", "M4-O8"}
                  and bh - previous == {"M1-O7", "M3-O5"} and len(bc & bh) == 14,
                  "change of winner and route identities")
        previous = set(r["best"]["covered"])
    check((round(r["context"]["coverageValue"], 4), round(r["context"]["balancedValue"], 4))
          == (13.8313, 14.9039), "balanced scores")
    cents = solve(net, settings.model_copy(update={"rents": {"C": 22999.99}}))
    check(cents["best"]["ids"] == ["B", "C"] and cents["best"]["rent"] == 50999.99,
          "cent-level and whole-yuan quote distinction")
    for industry, total, additional in (("tea", 44, 28), ("convenience", 31, 15)):
        other = solve(demo_network(industry), defaults(industry))
        check((other["total"], other["existing"], other["best"]["gain"], other["best"]["ids"])
              == (total, 7, additional, ["A", "B"]), industry)
    check(verify() == (17, 105, 6) and verify_balanced() == 35, "independent enumeration")
    check(verify(128, _scenario) == (10, 108, 10) and verify_balanced(128, _scenario) == 11,
          "independent waiting and route reviews")
    print("Confirmed synthetic cases, pricing, operating assumptions and independent enumeration.")


def capture(stage: Path):
    from playwright.sync_api import expect, sync_playwright
    from scripts.check_online_ui import local_service

    dist = stage / "dist"
    subprocess.run([NODE, ROOT / "node_modules/vite/bin/vite.js", "build", "--outDir", dist,
                    "--logLevel", "warn"], cwd=ROOT, check=True)
    with local_service() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        try:
            page = browser.new_page(viewport={"width": 1480, "height": 960}, device_scale_factor=2.5,
                                    reduced_motion="reduce", service_workers="block")
            page.set_default_timeout(12000)
            failures = []

            def intercept(route):
                url = route.request.url
                path = unquote(urlsplit(url).path)
                if url.startswith(origin + "/"):
                    if path in ("/api/demo", "/api/status", "/api/chat", "/api/simulate"):
                        return route.continue_()
                    asset = (dist / (path.lstrip("/") or "index.html")).resolve()
                    if asset.is_relative_to(dist) and asset.is_file():
                        return route.fulfill(path=asset)
                failures.append("unapproved request")
                route.abort()

            page.route("**/*", intercept)
            page.on("pageerror", lambda e: failures.append(str(e)))
            page.goto(origin)
            expect(page.locator(".sample")).to_have_text("合成演示")
            expect(page.locator(".mapview canvas[aria-label*=合成]")).to_be_visible()
            expect(page.locator(".pivot-card")).to_contain_text("C 店还可以等 15 秒")
            page.mouse.move(0, 0)
            page.evaluate("() => document.fonts.ready")
            # Both geography views are local, synthetic UI details. The output
            # contains no third-party map tiles, live POIs or stored credentials.
            frame = page.locator(".mapview").bounding_box()

            def area(name, width, height, dx=0, dy=0):
                x = frame["x"] + (frame["width"] - width) / 2 + dx
                y = frame["y"] + (frame["height"] - height) / 2 + dy
                check(frame["x"] <= x <= frame["x"] + frame["width"] - width
                      and frame["y"] <= y <= frame["y"] + frame["height"] - height, "map crop")
                page.screenshot(path=stage / name, animations="disabled",
                                clip={"x": x, "y": y, "width": width, "height": height})

            area("cover.png", 480, 510, -15, -17)
            page.get_by_role("button", name="核对路线", exact=True).click()
            expect(page.locator(".route-workbench")).to_contain_text("264 秒")
            expect(page.locator(".mapview .route-key")).to_contain_text("合成路网")
            page.mouse.move(0, 0)
            area("walk.png", 628, 472)
            page.get_by_role("button", name="关闭", exact=True).first.click()

            def ask(message):
                page.locator(".composer textarea").fill(message)
                with page.expect_response(origin + "/api/chat") as response:
                    page.locator(".send").click()
                body = response.value.json()
                expect(page.locator(".reply-text").last).to_have_text(body["text"])
                return body

            for i, message in enumerate(QUESTIONS, 1):
                confirm_result(ask(message)["result"], i)
                if i == 2:
                    card = page.locator(".pivot-feature")
                    expect(card).to_contain_text("C 店超时 1 秒")
                    page.mouse.move(0, 0)
                    card.screenshot(path=stage / "pivot.png", animations="disabled")
                    page.get_by_role("button", name="记录 C 店实勘").click()
                    field = page.locator(".field-dialog")
                    expect(field).to_contain_text("22,999 元")
                    expect(field.locator("select")).to_have_value("C")
                    expect(field.locator("input[type=number]").first).to_have_value("16")
                    expect(field.locator("input[type=number]").last).to_have_value("29000")
                    page.mouse.move(0, 0)
                    # Show the unaltered form down to the recalculated cap at
                    # projector scale. Leave the unrelated notes field outside.
                    box = field.bounding_box()
                    end = field.locator(".field-cap").bounding_box()
                    page.screenshot(path=stage / "field.png", animations="disabled",
                                    clip={"x": box["x"] + 18, "y": box["y"] + 15,
                                          "width": box["width"] - 36,
                                          "height": end["y"] + end["height"] - box["y"] - 10})
                    page.get_by_role("button", name="关闭实勘记录").click()
            # Rehearse the optional audience prompts in the accompanying notes.
            winner = page.locator(".combo-change")
            page.locator(".composer textarea").fill("撤销")
            page.locator(".send").click()
            expect(winner).to_have_text("B + H")
            expect(page.locator(".pivot-feature")).to_contain_text("等待 16 秒")
            confirm_result(ask(QUESTIONS[-1])["result"], 4)
            page.get_by_role("button", name=re.compile("^综合权衡")).first.click()
            expect(winner).to_have_text("B + H")
            page.get_by_role("button", name=re.compile("^覆盖优先")).first.click()
            expect(winner).to_have_text("B + C")
            page.get_by_role("button", name="恢复杭州示例", exact=True).click()
            expect(page.locator(".pivot-feature")).to_contain_text("等待 0 秒")
            clarification = ask(QUESTIONS[1])
            check("请说明" in clarification["text"], "clarification without a prior shop")
            confirm_result(clarification["result"], 0)
            half = ask("预算降到 3 万元")["result"]["best"]
            check((half["ids"], half["gain"], half["rent"]) == (["B"], 11, 28000), "half-budget prompt")
            page.get_by_role("button", name="演示决策过程", exact=True).first.click()
            expect(page.locator(".tour-steps")).to_be_visible()
            page.get_by_role("button", name="退出演示", exact=True).first.click()
            expect(winner).to_have_text("B")
            page.set_viewport_size({"width": 128, "height": 128})
            page.goto(origin + "/mark.svg")
            page.screenshot(path=stage / "mark.png", omit_background=True)
            check(not failures, failures)
            print("Verified all four prompts via the local app. Captured only synthetic UI.")
        finally:
            browser.close()


def inspect_package(stage: Path, pptx: Path):
    """Verify the actual save, including the structure of the speaker notes."""
    ns = {"p": "http://schemas.openxmlformats.org/presentationml/2006/main",
          "a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
    notes = json.loads((stage / "expected-notes.json").read_text(encoding="utf-8"))
    texts = []
    with ZipFile(pptx) as package:
        parts = package.namelist()
        check(package.testzip() is None, "PPTX integrity")
        check(len([p for p in parts if re.fullmatch(r"ppt/slides/slide\d+\.xml", p)]) == 9, "slide count")
        check(len(notes) == 9, "notes count")
        check(not any(b'TargetMode="External"' in package.read(n) for n in parts if n.endswith(".rels")),
              "standalone package")
        check(not any("四城".encode() in package.read(n) for n in parts if n.endswith(".xml")),
              "stale claims in imported deck")
        for i, content in enumerate(notes, 1):
            slide = ET.fromstring(package.read(f"ppt/slides/slide{i}.xml"))
            texts.append([node.text for node in slide.findall(".//a:t", ns) if node.text])
            check(bool(slide.findall(".//a:tbl", ns)) == (i in [4, 5, 6, 7, 8]), f"editable table {i}")
            note = ET.fromstring(package.read(f"ppt/notesSlides/notesSlide{i}.xml"))
            body = next(el for el in note.findall(".//p:sp", ns) if el.find(".//p:ph[@type='body']", ns) is not None)
            paras = body.findall("p:txBody/a:p", ns)
            lines = ["".join(t.text or "" for t in p.findall(".//a:t", ns)) for p in paras]
            check(lines == ["Notes", *content["cues"], "", "", "Sources", *content["sources"]],
                  f"speaker-note text {i}")
            for p, line in zip(paras, lines):
                bullet = p.find("a:pPr/a:buChar", ns)
                if line in ("Notes", "Sources"):
                    check(p.find("a:r/a:rPr[@b='1']", ns) is not None and bullet is None,
                          f"speaker-note heading {i}")
                elif line:
                    check(bullet is not None, f"speaker-note bullets {i}")
        workbooks = [name for name in parts if name.endswith(".xlsx")]
        check(len(workbooks) == 1, "one editable chart workbook")
        with ZipFile(BytesIO(package.read(workbooks[0]))) as data:
            doc = ET.fromstring(data.read("xl/worksheets/sheet1.xml"))
            cells = {n.attrib["r"]: "".join(n.itertext()) for n in doc.findall(".//{*}c")}
            check([(cells[f"A{i}"], cells[f"B{i}"]) for i in (2, 3, 4)]
                  == [("A + B", "13"), ("B + H", "16"), ("B + C", "17")], "chart data")
            check("合成" in cells["A6"], "chart data source")
    return texts


def render(stage: Path, pptx: Path, texts):
    import pymupdf

    pdf = pptx.with_suffix(".pdf")
    subprocess.run([OFFICE, "-env:UserInstallation=" + (stage / "lo").as_uri(), "--headless", "--norestore",
                    "--convert-to", 'pdf:impress_pdf_Export:{"UseLosslessCompression":{"type":"boolean","value":"true"}}',
                    "--outdir", pptx.parent, pptx], check=True, timeout=150, cwd=stage)
    with pymupdf.open(pdf) as doc:
        check(len(doc) == 9, "PDF page count")
        for i, page in enumerate(doc, 1):
            check(abs(page.rect.width / page.rect.height - 16 / 9) < 0.0001, "slide ratio")
            printed = re.sub(r"\s+", "", page.get_text())
            for span in texts[i - 1]:
                check(re.sub(r"\s+", "", span) in printed, f"slide {i} missing text: {span}")
            for word in page.get_text("words"):
                check(page.rect.contains(pymupdf.Rect(word[:4])), f"text outside page {i}")
            for img in page.get_image_info():
                box = pymupdf.Rect(img["bbox"])
                check(min(img["width"] / box.width, img["height"] / box.height) * 72 > 144,
                      f"projection resolution {i}")
            pix = page.get_pixmap(matrix=pymupdf.Matrix(1920 / page.rect.width, 1080 / page.rect.height))
            check(pix.width == 1920 and pix.height == 1080, "Full HD preview dimensions")
            pix.save(stage / f"page-{i}.png")
    return pdf


def digest(path: Path):
    return sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--output", type=Path, default=DEST,
                        help="默认写入 deliverables/V4，可覆盖同名 V4 幻灯片和 PDF")
    args = parser.parse_args()
    output = args.output.resolve()
    original_digest = digest(ORIGINAL)
    # Exclude secrets from subprocesses even on a fully configured development host.
    for key in list(os.environ):
        if key.startswith(("AMAP_", "LLM_", "VITE_")):
            os.environ.pop(key)
    os.environ["PYTHONUTF8"] = "1"
    BUILD.mkdir(exist_ok=True, parents=True)
    stage = Path(tempfile.mkdtemp(prefix="build-", dir=BUILD))
    print("Private build and checks:", stage, flush=True)
    verify_examples()
    capture(stage)
    subprocess.run([NODE, Path(__file__).with_suffix(".mjs").resolve(), stage], cwd=stage,
                   check=True, timeout=180)
    pptx = stage / "approved/v4-defense.pptx"
    texts = inspect_package(stage, pptx)
    pdf = render(stage, pptx, texts)
    check(digest(ORIGINAL) == original_digest, "V2 original unchanged")
    output.mkdir(exist_ok=True, parents=True)
    for source in [pptx, pdf]:
        target = output / (STEM + source.suffix)
        check(not target.is_symlink(), "output must be a regular file")
        shutil.copyfile(source, target)
        check(digest(source) == digest(target), "published copy")
        print(target)
    print("Verified 9 widescreen slides, 9 sets of speaker notes, 5 tables, 1 native chart and PDF text.")


if __name__ == "__main__":
    main()
