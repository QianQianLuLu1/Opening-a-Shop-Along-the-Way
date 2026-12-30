"""复核 V4 历史演示录像，或用同版应用的合成样板重新录制。

在 Windows 上安装项目和 requirements-release.txt 中的依赖，另需 Edge 和 pywin32。
只检查 deliverables/V4 中的 MP4 与 SRT 时使用 --verify-only，无需构建前端。

重录需要 V4 对应的前后端、微软雅黑、Microsoft Huihui 中文语音和支持
libass、libx264、AAC 的 FFmpeg。在同版项目根目录依次执行
  npx.cmd --offline vite build --outDir .artifacts/v4-video/dist
  python -X utf8 scripts/record_v4.py --rehearse
  python -X utf8 scripts/record_v4.py
预演仅检查操作路径。完整录制和 --render-only 在校验通过后会替换同名 MP4、SRT。
录屏使用本机临时服务，中间文件和检查记录保存在 .artifacts/v4-video/。
"""
from __future__ import annotations

import argparse
import base64
from contextlib import contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import time
import wave
from unittest.mock import patch
from urllib.parse import urlsplit

import imageio_ffmpeg
import numpy as np
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

WORK = ROOT / ".artifacts" / "v4-video"
DIST = WORK / "dist"
FRAMES = WORK / "frames"
OUTPUT = ROOT / "deliverables" / "V4" / "顺路开店-V4-操作演示.mp4"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
W, H, BAR, SCALE, FPS = 1920, 980, 100, 1.25, 25
VIEWPORT = dict(width=int(W / SCALE), height=int(H / SCALE))
LAUNCH = ["--force-device-scale-factor=1.25", "--disable-background-networking",
          "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]
NOTE = "早高峰复测南门通行和取餐等待"
LOCAL_APIS = {"/api/demo", "/api/status", "/api/chat", "/api/simulate", "/api/report"}


def write_json(name, item):
    (WORK / name).write_text(json.dumps(item, ensure_ascii=False, indent=2), encoding="utf-8")


def read_json(name):
    return json.loads((WORK / name).read_text(encoding="utf-8"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@contextmanager
def offline_desk():
    """Use the project's real solver and report, without loading .env or any provider."""
    if not (DIST / "index.html").is_file():
        raise RuntimeError("缺少 V4 录屏构建，请参阅 python scripts/record_v4.py --help。")
    clean = {k: v for k, v in os.environ.items() if not k.startswith(("AMAP_", "LLM_", "VITE_"))}
    with patch.dict(os.environ, clean, clear=True):
        from scripts.check_online_ui import main, local_service
        routes = main.app.router.routes
        original = list(routes)
        routes[:] = [r for r in routes if getattr(r, "name", None) != "workbench"]
        main.app.mount("/", main.StaticFiles(directory=DIST, html=True), name="workbench")
        try:
            with local_service() as url, patch("httpx.AsyncClient.send", side_effect=RuntimeError("仅限本地样板")):
                assert not any([main.WEB, main.JS, main.SECRET, main.LLM])
                yield url
        finally:
            routes[:] = original


class Recorder:
    def __init__(self, page, origin, timeline, rehearse):
        self.page, self.origin, self.timeline = page, origin, timeline
        self.dry = rehearse
        self.frames = {}
        self.moves, self.clicks, self.actions, self.calls, self.errors = [], [], [], [], []
        self.xy = (0, 0)
        self.el = page.locator
        self.cd = page.context.new_cdp_session(page)
        page.set_default_timeout(4000)
        page.on("pageerror", lambda e: self.errors.append(str(e)))
        page.route("**/*", self.guard)

    def guard(self, route):
        url = route.request.url
        path = urlsplit(url).path
        if (not url.startswith(self.origin + "/") or path.startswith("/_AMapService/")
                or path.startswith("/api/") and path not in LOCAL_APIS):
            self.errors.append("发现许可范围以外的请求，已拦截。")
            return route.abort()
        if path.startswith("/api/"):
            self.calls.append(path)
        route.continue_()

    def receive(self, data):
        self.cd.send("Page.screencastFrameAck", {"sessionId": data["sessionId"]})
        timestamp = data["metadata"]["timestamp"] - self.start
        frame = max(0, round(timestamp * FPS))
        if frame >= round(self.timeline["duration"] * FPS):
            return
        # Store at most one lossless native browser frame for each output tick.
        # Chromium emits frames on changes, so static screens need just one PNG.
        if not self.frames:
            frame = 0
        if frame in self.frames:
            return
        raw = base64.b64decode(data["data"])
        if struct.unpack(">II", raw[16:24]) != (W, H):
            self.errors.append("浏览器输出尺寸异常")
            return
        name = f"view-{frame:05}.png"
        (FRAMES / name).write_bytes(raw)
        self.frames[frame] = name

    def now(self):
        return time.time() - self.start

    def cue(self, key, offset=0, end=False):
        return self.timeline["cues"][key]["end" if end else "start"] + offset

    def until(self, target):
        remaining = target - self.now()
        if self.dry:
            return
        if remaining > 0:
            self.page.wait_for_timeout(remaining * 1000)
        if self.now() - target > .45:
            raise RuntimeError(f"操作延迟超过 450 毫秒，位置 {target:.2f} 秒")

    def button(self, title):
        return self.page.get_by_role("button", name=title, exact=True).first

    def towards(self, target, node, pos=(.5, .5), *, click=False):
        """Move the real mouse on a gently curved path and log its screen coordinates."""
        if target - self.now() > 1.05:
            self.until(target - 1.05)
        if isinstance(node, str):
            node = self.el(node).first
        node.wait_for(state="visible")
        box = node.bounding_box()
        x = round(box["x"] + box["width"] * pos[0])
        y = round(box["y"] + box["height"] * pos[1])
        if not (0 <= x < VIEWPORT["width"] and 0 <= y < VIEWPORT["height"]):
            raise ValueError((str(node), x, y))
        a, b = self.xy
        dx, dy = x - a, y - b
        length = math.hypot(dx, dy)
        motion = min(.9, .27 + length / 1700)
        arrival = target - (.085 if click else 0)
        start = max(self.now(), arrival - motion)
        if self.moves and not self.dry:
            self.until(start)
            self.moves.append((self.now(), a, b))
            while arrival - self.now() > .027:
                self.page.wait_for_timeout(21)
                phase = min(1, (self.now() - start) / (arrival - start))
                ease = phase * phase * (3 - 2 * phase)
                arc = .035 * math.sin(math.pi * ease)
                cx, cy = round(a + dx * ease - dy * arc), round(b + dy * ease + dx * arc)
                self.page.mouse.move(cx, cy)
                self.moves.append((self.now(), cx, cy))
        self.until(arrival)
        self.page.mouse.move(x, y)
        self.xy = x, y
        self.moves.append((self.now(), x, y))
        if click:
            self.until(target)
            assert node.evaluate("(e, [x,y])=>e.contains(document.elementFromPoint(x,y))", [x, y]), str(node)
            self.clicks.append((self.now(), x, y))
            self.page.mouse.down()
            self.page.wait_for_timeout(55)
            self.page.mouse.up()
            if self.dry:
                self.page.wait_for_timeout(645)

    def click(self, target, node, pos=(.5, .5)):
        self.towards(target, node, pos, click=True)

    def scroll(self, target, selector, bottom):
        self.until(target)
        self.el(selector).first.evaluate(
            "(e,down)=>e.scrollTo({top:down?e.scrollHeight:0,behavior:'smooth'})", bottom)
        self.page.wait_for_timeout(960 if bottom else 910)

    def type_text(self, start, stop, chunks):
        for i, chunk in enumerate(chunks):
            self.until(start + (stop - start) * i / max(1, len(chunks) - 1))
            self.page.keyboard.insert_text(chunk)

    def ask(self, key, chunks):
        start, end = self.cue(key), self.cue(key, end=True)
        self.click(start + .08, ".composer textarea", (.22, .45))
        self.type_text(start + .42, end - .88, chunks)
        expect(self.el(".composer textarea")).to_have_value("".join(chunks))
        self.click(end - .19, ".composer .send")
        expect(self.button("发送")).to_be_enabled()
        expect(self.el(".user-bubble").last).to_have_text("".join(chunks))

    def verify(self, name, pair="B + C", gain=17, has=""):
        expect(self.el(".results")).to_have_attribute("aria-busy", "false")
        expect(self.el(".strategy-pair [aria-pressed=true] strong")).to_have_text(pair)
        expect(self.el(".stats")).to_contain_text("+" + str(gain))
        if has:
            expect(self.el(".change-summary")).to_contain_text(has)
        state = {"stage": name, "at": round(self.now(), 3), "pair": pair, "gain": gain}
        if self.el(".reply-text").count():
            state["response"] = self.el(".reply-text").last.inner_text()
        self.actions.append(state)
        print(f"{self.now():6.2f}s  {name}: {pair} +{gain}  {len(self.frames)} frames", flush=True)

    def run(self):
        self.page.goto(self.origin, wait_until="networkidle")
        expect(self.el(".sample")).to_have_text("合成演示")
        expect(self.el(".composer .model-shortcut")).to_contain_text("本地分析")
        self.page.wait_for_timeout(1300)
        self.start = time.time()
        if not self.dry:
            # Frame names are reused. A stopped capture must never be rendered
            # with a manifest from a previous run, even for the same script.
            write_json("capture.json", {"frames": [], "timeline_sha256": ""})
            self.cd.on("Page.screencastFrame", self.receive)
            self.cd.send("Page.startScreencast", {"format": "png", "everyNthFrame": 1})
        try:
            self.story()
            self.until(self.timeline["duration"])
        finally:
            if not self.dry:
                self.cd.send("Page.stopScreencast")
                self.cd.remove_listener("Page.screencastFrame", self.receive)
        assert not self.errors, self.errors
        assert self.calls.count("/api/chat") == 4 and self.calls.count("/api/report") == 1
        if not self.dry:
            assert 0 in self.frames and len(self.frames) > 200
            write_json("capture.json", {"frames": sorted(self.frames.items()), "moves": self.moves,
                       "clicks": self.clicks, "stages": self.actions, "local_requests": self.calls,
                       "timeline_sha256": digest(WORK / "timeline.json")})

    def story(self):
        t, pt, click, button = self.cue, self.towards, self.click, self.button
        self.verify("咖啡")
        pt(t("hook", 1.15), ".pivot-card h3", (.79, .66))
        pt(t("demo", .93), ".map-search", (.76, .68))
        click(t("goal", .15), ".choice-tabs button:nth-child(2)")
        pt(t("goal", 2.04), ".site-card[data-site-id=B]", (.88, .25))
        click(t("goal", 3.08), ".choice-tabs button:first-child")
        pt(t("time", .1), ".sliders label:first-of-type", (.83, .24))
        pt(t("time", 2.08), ".sliders label:last-of-type", (.84, .24))
        click(t("sample", -.22), ".done")
        expect(self.el("dialog.modal")).to_contain_text("35 条")
        rows = self.el("dialog .d-row")
        pt(t("sample", 1.44), rows.nth(0), (.79, .51))
        pt(t("sample", 3.45), rows.nth(1), (.84, .52))
        pt(t("old", .63), rows.nth(2), (.67, .54))
        pt(t("old", 1.85), rows.nth(3), (.82, .56))
        self.scroll(t("old", 2.16), "dialog.modal", True)
        click(t("rank", -.57), "dialog.modal .primary")
        expect(self.el(".in-bars svg")).to_be_visible()
        expect(self.el(".in-contrast")).to_contain_text("8 条变为 1 条")
        comparison = self.el(".in-chart-row")
        pt(t("rank", .96), comparison.nth(2), (.25, .63))
        pt(t("duplicate", 1.33), ".in-contrast p", (.60, .50))
        pt(t("duplicate", 3.72), comparison.nth(2), (.85, .76))
        pt(t("pair", 1.42), comparison.last, (.24, .67))
        pt(t("pair", 3.10), ".in-contrast p", (.81, .42))
        pt(t("difference", .58), comparison.last, (.90, .75))
        pt(t("difference", 2.95), ".in-contrast p", (.21, .93))
        click(t("filter", .43), ".in-rating button")
        row = button("M3-O8 经 C 的绕行证据")
        self.until(t("filter", 1.62))
        pt(t("filter", 2.7), row.locator("xpath=ancestor::tr"), (.18, .64))
        click(t("walk", -.61), row, (.81, .55))
        math_row = self.el(".review-math")
        expect(math_row).to_contain_text("264 ＋ 124 − 223 ＝ 165 秒")
        pt(t("walk", .96), ".pin[aria-label^='M3 ']", (.88, .8))
        pt(t("walk", 2.92), ".pin[aria-label^='O8 ']", (.9, .73))
        click(t("direct", .15), ".review-leg.direct button", (.64, .54))
        click(t("first", .19), ".review-leg.first button", (.64, .54))
        click(t("second", .08), ".review-leg.second button", (.64, .54))
        click(t("math", -.06), button("显示整条路线"))
        pt(t("math", 1.71), math_row, (.28, .9))
        pt(t("math", 4.31), math_row, (.60, .86))
        pt(t("left", .36), ".route-summary", (.71, .55))
        click(t("ask15", -.78), ".route-workbench button[aria-label=关闭]")
        self.ask("ask15", ["C 店", "排队", " 15", " 秒"])
        self.verify("等待 15 秒")
        self.scroll(t("edge", .07), ".messages", False)
        expect(self.el(".pivot-card").first).to_contain_text("180 秒")
        pt(t("edge", 1.65), ".pivot-formula", (.77, .67))
        pt(t("still", .43), ".strategy-pair [aria-pressed=true]", (.79, .49))
        self.ask("ask16", ["那", "再多", "等", "一秒", "呢？"])
        self.verify("等待 16 秒", "B + H", 16, "每月少付 6,000 元")
        expect(self.el(".reply-text").last).to_contain_text("181 秒")
        pt(t("follow", 1.31), self.el(".reply-text").last, (.20, .12))
        pt(t("replaced", .91), ".pin[aria-label^='H ']", (.90, .84))
        pt(t("saving", .59), ".strategy-pair [aria-pressed=true]", (.74, .60))
        pt(t("saving", 3.42), ".change-summary p", (.82, .82))
        click(t("lost", .13), ".change-summary summary", (.55, .51))
        changes = self.el(".change-summary")
        expect(changes.locator("[data-change=lost]")).to_have_count(3)
        expect(changes.locator("[data-change=gained]")).to_have_count(2)
        pt(t("lost", 2.04), "[data-change=gained]", (.78, .6))
        lost = changes.locator("[data-change=lost]").filter(has_text="江锦路 C 口").filter(has_text="平安金融中心")
        click(t("over", -.36), lost, (.83, .51))
        expect(self.el(".route-summary")).to_contain_text("超出 1 秒")
        pt(t("over", 1.04), ".route-summary", (.36, .54))
        pt(t("over", 3.54), ".route-summary", (.75, .56))
        click(t("ask23", -.87), ".route-workbench button[aria-label=关闭]")
        self.ask("ask23", ["租金", "谈到", " 23", ",000", " 元"])
        self.verify("同租比较", "B + H", 16, "51,000 元")
        for phrase in ("36.3 秒", "54.8 秒"):
            expect(changes).to_contain_text(phrase)
        pt(t("tie", 1), ".stats > div:last-child", (.55, .84))
        pt(t("average", .83), ".change-summary p", (.86, .51))
        pt(t("short", 1.28), ".change-summary p", (.37, .91))
        pt(t("short", 3.78), ".change-summary p", (.8, .91))
        self.ask("ask22", ["C 店", "租金", "降到", " 22", ",999", " 元"])
        self.verify("再降一元", "B + C", 16, "每月少付 1 元")
        expect(self.el(".stats")).to_contain_text("50,999")
        pt(t("return", .76), ".pin[aria-label^='C ']", (.87, .76))
        pt(t("return", 2.62), ".stats > div:last-child", (.63, .89))
        pt(t("notback", .88), ".stats > div:first-child", (.54, .69))
        self.scroll(t("notback", 1.27), ".messages", False)
        pt(t("notback", 3.01), ".pivot-formula", (.78, .71))
        click(t("grid", .08), button("比较等待与报价"))
        offer = self.el(".offer-dialog")
        expect(offer.locator("td button")).to_have_count(9)
        expect(offer.locator(".offer-key")).to_contain_text("7 / 9")
        for cue, offset, cell, evidence in [
            ("grid", 2.22, "等待 15 秒，月租 23,000 元，B + C", "51,000"),
            ("vertical", .73, "等待 16 秒，月租 23,000 元，B + H", "36.3 秒"),
            ("horizontal", .72, "等待 16 秒，月租 22,999 元，B + C", "50,999"),
        ]:
            click(t(cue, offset), button(cell), (.78, .63))
            expect(button(cell)).to_have_attribute("aria-pressed", "true")
            expect(offer.locator(".offer-choice")).to_contain_text(evidence)
        pt(t("sensitivity", .58), ".offer-foot", (.80, .83))
        click(t("inspect", -.79), offer.get_by_role("button", name="关闭", exact=True))
        expect(offer).not_to_be_visible()
        self.verify("九格试算", "B + C", 16)
        click(t("inspect", .43), button("记录 C 店实勘"))
        form = self.el("dialog.field-dialog")
        expect(form.get_by_label("等待时间（秒）")).to_have_value("16")
        expect(form.get_by_label("月租报价（元）")).to_have_value("22999")
        pt(t("inspect", 1.52), form.locator("select"), (.64, .53))
        pt(t("form", .12), form.get_by_label("等待时间（秒）"), (.5, .57))
        pt(t("form", .92), form.get_by_label("月租报价（元）"), (.53, .57))
        click(t("form", 1.76), form.locator("textarea"), (.22, .30))
        self.type_text(t("form", 2.01), t("limit", -.27), ["早高峰", "复测", "南门", "通行", "和取餐", "等待"])
        expect(form.locator("textarea")).to_have_value(NOTE)
        pt(t("limit", 1.09), ".field-cap", (.69, .70))
        click(t("rerun", .20), button("应用记录并重算"))
        expect(form).not_to_be_visible()
        self.verify("应用实勘演练", "B + C", 16)
        pt(t("rerun", 1.76), ".done", (.91, .71))
        click(t("report", -.25), button("查看决策报告"))
        expect(self.el(".in-paper")).to_contain_text(NOTE)
        pt(t("report", 1.18), ".in-lead", (.48, .69))
        pt(t("report", 2.94), self.el(".in-paper > p").filter(has_text="备选组合"), (.48, .7))
        pt(t("check", 1.0), ".in-todo", (.08, .58))
        pt(t("check", 2.33), self.el(".in-todo").nth(2), (.08, .69))
        pt(t("check", 3.27), self.el(".in-todo").last, (.08, .69))
        self.scroll(t("record", -.13), ".sl-insights", True)
        pt(t("record", 1.57), ".audit-notes p:last-of-type", (.73, .68))
        pt(t("record", 2.83), ".audit-notes p small", (.28, .72))
        self.scroll(t("download", -1.13), ".sl-insights", False)
        with self.page.expect_download() as download:
            click(t("download", .61), ".in-buttons .in-solid")
        assert not download.value.failure()
        report = download.value.path().read_text(encoding="utf-8")
        assert NOTE in report and "50,999" in report
        click(t("tea", -.92), button("选址工作台"))
        click(t("tea", .21), button("茶饮"))
        self.verify("茶饮", "A + B", 28)
        pt(t("tea", 2.17), ".brief-line", (.71, .58))
        click(t("store", -.07), button("便利店"))
        self.verify("便利店", "A + B", 15)
        pt(t("store", 1.85), ".pivot-ends", (.47, .74))
        click(t("cases", 1.72), button("咖啡"))
        self.verify("返回咖啡")
        click(t("offline", .23), button("设置"))
        expect(self.page.get_by_role("tab", name="高德地图")).to_have_attribute("aria-selected", "true")
        inputs = self.el(".online-form input")
        for i in range(3):
            expect(inputs.nth(i)).to_have_value("")
        expect(self.el(".online-form .primary")).to_be_disabled()
        pt(t("offline", 2.04), ".online-missing", (.67, .62))
        pt(t("amap", 1.02), inputs.nth(4), (.39, .68))
        click(t("web", -.45), button("关闭"))
        click(t("web", .41), ".trace-button", (.67, .54))
        expect(math_row).to_be_visible()
        pt(t("web", 2.14), ".review-leg.direct", (.65, .44))
        pt(t("meaning", .69), ".review-math", (.63, .68))
        pt(t("meaning", 2.72), ".route-summary", (.71, .54))
        click(t("end", -.57), ".route-workbench button[aria-label=关闭]")
        pt(t("end", .94), ".pivot-card h3", (.82, .71))
        pt(t("end", 2.71), ".pin[aria-label^='C ']", (.99, .90))
        self.verify("结束")


def capture(timeline, dry=False):
    FRAMES.mkdir(parents=True, exist_ok=True)
    with offline_desk() as origin, sync_playwright() as driver:
        browser = driver.chromium.launch(headless=True, channel="msedge", args=LAUNCH)
        page = browser.new_page(viewport=VIEWPORT, device_scale_factor=SCALE, service_workers="block",
                                locale="zh-CN", accept_downloads=True)
        try:
            Recorder(page, origin, timeline, dry).run()
        except Exception:
            page.screenshot(path=WORK / "debug.png")
            raise
        finally:
            browser.close()


def ass_time(seconds):
    mins, rest = divmod(round(seconds * 100), 6000)
    return f"0:{mins:02}:{rest // 100:02}.{rest % 100:02}"


def compose(timeline, recording):
    duration = timeline["duration"]
    frames = recording["frames"]
    playlist = ["ffconcat version 1.0"]
    for (first, file), (last, _) in zip(frames, frames[1:] + [[round(duration * FPS), None]]):
        playlist += [f"file frames/{file}", f"duration {(last - first) / FPS:.4f}"]
    playlist.append("file frames/" + frames[-1][1])
    (WORK / "capture.ffconcat").write_text("\n".join(playlist) + "\n", encoding="ascii")
    meta = [";FFMETADATA1", "title=顺路开店 V4 · 多等一秒，为什么换一家店？",
            "comment=杭州钱江新城合成样板 | 本地操作录屏 | 离线合成旁白"]
    lines = [f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H + BAR}
ScaledBorderAndShadow: yes
WrapStyle: 2
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Microsoft YaHei,44,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H00000000,0,0,0,0,100,100,1,0,1,0,0,5,0,0,0,1
Style: Chapter,Microsoft YaHei,31,&H00D9F4DB,&H00FFFFFF,&H00FFFFFF,&H00000000,-1,0,0,0,100,100,1,0,1,0,0,4,0,0,0,1
Style: Credit,Microsoft YaHei,26,&H00D6E4C2,&H00FFFFFF,&H00FFFFFF,&H00000000,0,0,0,0,100,100,0,0,1,0,0,6,0,0,0,1
Style: Draw,Arial,24,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H60000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"""]

    def cue(start, end, body, style="Draw", layer=0):
        if round(end * 100) > round(start * 100):
            lines.append(f"Dialogue: {layer},{ass_time(start)},{ass_time(end)},{style},,0,0,0,,{body}")

    mid = H + BAR // 2 + 2
    chapters = timeline["chapters"]
    for i, item in enumerate(chapters):
        a, b = item["start"], chapters[i + 1]["start"] if i + 1 < len(chapters) else duration
        meta.extend(["[CHAPTER]", "TIMEBASE=1/1000", f"START={round(a * 1000)}",
                     f"END={round(b * 1000)}", "title=" + item["title"]])
        cue(a, b, rf"{{\pos(42,{mid})\1c&HAAE96A&}}{i + 1:02}", "Chapter")
        cue(a, b, rf"{{\pos(99,{mid})}}" + item["title"], "Chapter")
    cue(0, duration, rf"{{\pos({W - 42},{mid})}}顺路开店 V4   /   杭州合成样板", "Credit")
    cue(0, duration, rf"{{\pos(84,{mid-11})\p1\1c&H758859&}}m 0 0 l 2 0 2 22 0 22")
    cue(0, duration, rf"{{\move(-{W},{H},0,{H})\p1\1c&HAAE96A&}}m 0 0 l {W} 0 {W} 4 0 4")
    for item in timeline["cues"].values():
        cue(item["show"], item["hide"], rf"{{\pos({W // 2},{mid})}}" + item["text"], "Caption")
    pointer = r"\p1\1c&H312414&\bord2.1\3c&HFFFFFF&\shad1.4}m 0 0 l 1 29 9 22 16 36 22 33 15 19 26 19"
    moves = recording["moves"]
    for (a, x, y), (b, u, v) in zip(moves, moves[1:] + [[duration - 1.5, *moves[-1][1:]]]):
        x, y, u, v = (round(k * SCALE) for k in (x, y, u, v))
        cue(a, b, rf"{{\move({x},{y},{u},{v})" + pointer, layer=2)
    for t, x, y in recording["clicks"]:
        x, y = round(x * SCALE), round(y * SCALE)
        cue(t - .05, t + .43, rf"{{\an5\pos({x},{y})\p1\1c&H98EC30&\1a&HAA&\bord2\3c&H657C00&"
            r"\fscx55\fscy55\t(0,400,\fscx145\fscy145)\fad(40,315)}"
            "m 0 20 b 0 9 9 0 20 0 31 0 40 9 40 20 40 31 31 40 20 40 9 40 0 31 0 20", layer=1)
    (WORK / "film.ass").write_text("\n".join(lines) + "\n", encoding="utf-8-sig")
    (WORK / "chapters.txt").write_text("\n".join(meta) + "\n", encoding="utf-8")


def filters():
    return (f"fps={FPS},pad={W}:{H + BAR}:0:0:color=0x0A302D,ass=film.ass,"
            "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,"
            "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709")


def render():
    timeline, recording = read_json("timeline.json"), read_json("capture.json")
    if not recording.get("frames"):
        raise ValueError("上次录屏没有完成，请重新录制。")
    if digest(WORK / "timeline.json") != recording["timeline_sha256"]:
        raise ValueError("旁白时间轴已变更，请重新录屏。")
    compose(timeline, recording)
    command = [FFMPEG, "-y", "-hide_banner", "-loglevel", "warning", "-stats", "-stats_period", "10",
               "-f", "concat", "-safe", "1", "-i", "capture.ffconcat", "-i", "voice.wav",
               "-f", "ffmetadata", "-i", "chapters.txt", "-map", "0:v:0", "-map", "1:a:0",
               "-map_metadata", "2", "-map_chapters", "2", "-vf", filters(), "-t", str(timeline["duration"]),
               "-c:v", "libx264", "-crf", "16", "-preset", "veryfast", "-threads", "7",
               "-maxrate", "12M", "-bufsize", "24M", "-pix_fmt", "yuv420p", "-profile:v", "high",
               "-level:v", "4.1", "-g", str(FPS * 2), "-colorspace", "bt709", "-color_primaries", "bt709",
               "-color_trc", "bt709", "-af", "loudnorm=I=-17:TP=-1.8:LRA=8", "-ar", "48000",
               "-c:a", "aac", "-b:a", "128k", "-metadata:s:a:0", "language=zho",
               "-movflags", "+faststart", "movie.mp4"]
    subprocess.run(command, cwd=WORK, check=True)


def check_subtitles(subtitles):
    """Validate the distributed pair even when the raw recording is absent."""
    from scripts.narration_v4 import CHAPTERS

    def secs(stamp):
        h, m, s, ms = map(int, re.split("[:,]", stamp))
        return h * 3600 + m * 60 + s + ms / 1000

    rows = subtitles.read_text(encoding="utf-8-sig").strip().split("\n\n")
    expected = [(name, line.split("|")[0]) for _, _, lines in CHAPTERS for name, _, line in lines]
    cues, previous = {}, 0
    for i, (row, (name, text)) in enumerate(zip(rows, expected, strict=True), 1):
        index, times, title = row.splitlines()
        start, end = map(secs, times.split(" --> "))
        assert int(index) == i and title == text and previous <= start < end <= 300
        assert end - start > 1 and start - previous < 1
        cues[name] = (start, end)
        previous = end
    return cues, previous


def check_voice(path, cues):
    from scripts.narration_v4 import RATE

    # Verify that every cue has audible speech. At export time compare the AAC
    # waveform to the exact reference at each offset, including the last line.
    audio = subprocess.run(
        [FFMPEG, "-loglevel", "error", "-i", str(path), "-map", "0:a:0",
         "-ac", "1", "-ar", str(RATE), "-f", "s16le", "pipe:1"],
        check=True, stdout=subprocess.PIPE,
    ).stdout
    samples = np.frombuffer(audio, dtype="<i2")
    reference = None
    if path == WORK / "movie.mp4":
        with wave.open(str(WORK / "voice.wav")) as stream:
            reference = np.frombuffer(stream.readframes(stream.getnframes()), dtype="<i2")
        assert abs(len(samples) - len(reference)) < RATE * .05
    scores = []
    for name, (start, end) in cues.items():
        a, b = round(start * RATE), min(len(samples), round(end * RATE))
        if reference is not None:
            b = min(b, len(reference))
        assert np.std(samples[a:b]) > 300, name
        if reference is not None:
            score = np.corrcoef(samples[a:b], reference[a:b])[0, 1]
            assert score > .90, (name, score)
            scores.append(score)
    return {"minimum_voice_correlation": round(min(scores), 4)} if scores else {}


def audit(path, subtitles):
    """Decode the whole movie, test seeks in Edge and retain review frames locally."""
    cues, total = check_subtitles(subtitles)
    with path.open("rb") as movie:
        header = movie.read(1024 * 1024)
    assert b"moov" in header and header.index(b"moov") < header.index(b"mdat")
    assert not any(s in header for s in (b":\\Users\\", b"127.0.0.1", b"http://localhost"))
    print("正在完整解码音视频并检查响度。", flush=True)
    test = subprocess.run(
        [FFMPEG, "-hide_banner", "-nostats", "-xerror", "-i", str(path),
         "-map", "0:v:0", "-map", "0:a:0", "-vf", "blackdetect=d=0.3",
         "-af", "loudnorm=print_format=json", "-f", "null", "-"],
        stderr=subprocess.PIPE, check=True,
    )
    log = test.stderr.decode("utf-8", errors="replace")
    frames = int(re.search(r"frame=\s*(\d+)", log)[1])
    loudness = float(re.search(r'"input_i"\s*:\s*"(-?[\d.]+)"', log)[1])
    peak = float(re.search(r'"input_tp"\s*:\s*"(-?[\d.]+)"', log)[1])
    assert (frames == round(total * FPS) and "black_start" not in log
            and "Video: h264" in log and "yuv420p" in log and "Audio: aac" in log
            and "48000 Hz" in log and "25 fps" in log), log[-1200:]
    assert -19 < loudness < -15 and peak < -.5, (loudness, peak)
    voice = check_voice(path, cues)
    keyframes = ["hook", "sample", "duplicate", "walk", "first", "math", "edge", "saving",
                 "lost", "over", "short", "return", "grid", "vertical", "horizontal",
                 "limit", "check", "record", "download",
                 "tea", "store", "offline", "meaning", "end"]
    stills = WORK / "qa"
    stills.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="msedge", headless=True,
                                         args=["--disable-background-networking", "--mute-audio"])
        try:
            page = browser.new_page(viewport={"width": W, "height": H + BAR}, offline=True,
                                    service_workers="block", locale="zh-CN")
            page.goto(path.resolve().as_uri())
            page.wait_for_function("document.querySelector('video')?.readyState >= 2", timeout=15000)
            info = page.evaluate("""async () => {
                const v = document.querySelector('video')
                v.controls = false
                v.muted = true
                v.currentTime = 0
                await v.play()
                return {width:v.videoWidth, height:v.videoHeight, duration:v.duration}
            }""")
            page.wait_for_function("document.querySelector('video').currentTime > 0.42", timeout=4000)
            page.evaluate("document.querySelector('video').pause()")
            assert info["width"] == W and info["height"] == H + BAR and abs(info["duration"] - total) < .08
            for name in keyframes:
                start, end = cues[name]
                target = start * .38 + end * .62
                page.evaluate("""t => new Promise((resolve,reject) => {
                    const v = document.querySelector('video')
                    const timer = setTimeout(()=>reject(new Error('seek timeout')),5000)
                    v.addEventListener('seeked', () => {
                        clearTimeout(timer)
                        if(v.error||Math.abs(v.currentTime-t)>.12) reject(new Error('seek error'))
                        else requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))
                    },{once:true})
                    v.currentTime = t
                })""", target)
                page.screenshot(path=stills / f"{name}.png")
        finally:
            browser.close()
    info.update({"frames": frames, "video": "H.264 / yuv420p", "fps": FPS, "audio": "AAC 48 kHz",
                 "loudness_lufs": loudness, "true_peak_dbtp": peak, "edge_seeks": len(keyframes),
                 "cues": len(cues), "bytes": path.stat().st_size, "sha256": digest(path), **voice})
    write_json("audit.json", info)
    print(json.dumps(info, ensure_ascii=False), flush=True)


def publish():
    movie = WORK / "movie.mp4"
    captions = WORK / "captions.srt"
    audit(movie, captions)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(captions, OUTPUT.with_suffix(".srt"))
    shutil.copyfile(movie, OUTPUT)
    assert digest(OUTPUT) == digest(movie) and digest(OUTPUT.with_suffix(".srt")) == digest(captions)
    print("操作视频及同步字幕已通过检查，写入 deliverables/V4。")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--rehearse", action="store_true", help="仅快速检查演示路径")
    action.add_argument("--capture-only", action="store_true", help="生成旁白并录制，暂不编码")
    action.add_argument("--render-only", action="store_true", help="复用已录制的帧和旁白，重新编码并检查")
    action.add_argument("--verify-only", action="store_true", help="检查已有 MP4 和 SRT")
    args = parser.parse_args()
    if args.verify_only:
        audit(OUTPUT, OUTPUT.with_suffix(".srt"))
        return
    if not args.render_only:
        from scripts.narration_v4 import build_voice

        capture(build_voice(), dry=args.rehearse)
    if not (args.capture_only or args.rehearse):
        render()
        publish()


if __name__ == "__main__":
    main()
