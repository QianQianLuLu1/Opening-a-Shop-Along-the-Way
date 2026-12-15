"""Capture actual interactions in the local application and pace them to the voice track.

Requires a running build on 127.0.0.1:8000, scripts/narration.py outputs, Chromium
for Playwright, and an imageio-ffmpeg build with libass and libx264. Each UI
state is an unedited browser capture. ASS draws the pointer at recorded control
coordinates, and keeps all captions in a separate strip below the viewport.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import subprocess

import imageio_ffmpeg
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / ".artifacts"
FRAMES = ASSETS / "record"
RESULT = ROOT / "deliverables/顺路开店_操作演示.mp4"
W, H, FOOT, FPS = 1920, 980, 100, 25
LABELS = ["杭州样板", "通勤样本", "推荐点位", "方案对照", "核对绕行", "只开一家",
          "缩短绕行", "保本测算", "情景复算", "联网分析", "实勘清单", "选址结论"]


class Recorder:
    def __init__(self, page):
        self.page = page
        self.frames = []
        self.moves = []
        self.errors = []
        page.set_default_timeout(5000)
        page.on("pageerror", lambda err: self.errors.append(str(err)))

    def shot(self, t, wait=0):
        if wait:
            self.page.wait_for_timeout(wait)
        frame = round(t * FPS)
        assert not self.frames or frame > self.frames[-1][0], (frame, self.frames[-1])
        name = f"step-{len(self.frames):03}.png"
        self.page.screenshot(path=str(FRAMES / name), caret="hide")
        self.frames.append((frame, name))
        print(f"  {t:6.2f}s  {name}", flush=True)

    def point(self, t, selector, *, click=False, idx=0, pos=(.5,.5), capture=True, wait=260):
        el = self.page.locator(selector).nth(idx)
        el.wait_for(state="visible")
        bbox = el.bounding_box()
        x = round(bbox["x"] + bbox["width"] * pos[0])
        y = round(bbox["y"] + bbox["height"] * pos[1])
        assert 0 < x < W and 0 < y < H, (selector, x, y)
        self.page.mouse.move(x, y, steps=3)
        if click:
            el.click(position={"x":x - bbox["x"], "y":y - bbox["y"]})
        self.moves.append((t, x, y, click))
        if capture:
            self.shot(t + (.12 if click else 0), wait)
        return el

    def click(self, t, selector, **kw):
        return self.point(t, selector, click=True, **kw)

    def escape(self, t):
        self.page.keyboard.press("Escape")
        self.shot(t, 300)

    def scroll_end(self, t, seconds=1.6, target=None):
        panel = self.page.locator(".sl-insights")
        if not panel.evaluate("e => e.scrollHeight > e.clientHeight+5"):
            panel = self.page.locator(".insight-body")
        pos, limit = panel.evaluate("e => [e.scrollTop, e.scrollHeight-e.clientHeight]")
        assert limit > 0, "scroll container missing"
        dest = limit if target is None else min(target, limit)
        steps = round(seconds * 12)
        for i in range(1, steps+1):
            a = i / steps
            y = round(pos + (dest-pos) * a*a*(3-2*a))
            panel.evaluate("(e, y) => e.scrollTo({top:y, behavior:'instant'})", y)
            self.shot(t+seconds*a)

    def run(self, url):
        p = self.page
        config = p.request.get(url + "/api/status").json()
        if config["live"] or config["llm"]:
            raise RuntimeError("本脚本仅录制本地合成样板，请先切换到不带密钥的本地服务。")
        p.goto(url, wait_until="networkidle")
        p.locator(".selected.site-card").first.wait_for()
        assert "来福士南" in p.locator(".site-card").first.inner_text()
        self.shot(0, 350)
        self.point(3.8, ".pin.exits", idx=1)
        self.point(7.1, ".map-search")
        self.point(11.9, ".pin.stores", idx=0)
        self.click(14.8, ".choice-tabs button", idx=1)
        self.point(17.3, ".site-card", idx=2, pos=(.9,.6))
        self.click(19.4, ".choice-tabs button")
        self.point(21.9, ".sliders label", pos=(.83,.2))
        self.point(25.6, ".sliders label", idx=1, pos=(.83,.2))
        self.click(28.5, ".done")
        self.point(30.0, "dialog .d-row", pos=(.84,.6),capture=False)
        self.point(33.1, "dialog .d-row", idx=1, pos=(.84,.6),capture=False)
        self.point(36.3, "dialog .tool-line", idx=1, pos=(.41,.52),capture=False)
        self.escape(38.7)
        self.point(40.2, ".bar-labels", pos=(.16,.5))
        self.point(43.5, ".done")
        self.point(46.5, ".site-card", pos=(.7,.2))
        self.point(48.8, ".site-card", idx=1, pos=(.7,.2))
        self.point(51.3, ".stats > div", idx=1, pos=(.89,.7))
        self.point(54.1, ".stats > div", pos=(.82,.7))
        self.click(58.5, ".top nav button", idx=1, wait=740)
        p.locator(".in-bars svg").wait_for()
        self.click(61.0, ".in-chart-row", idx=0, pos=(.29,.55))
        self.click(63.2, ".in-chart-row", idx=1, pos=(.29,.55))
        self.click(65.8, ".in-chart-row", idx=2, pos=(.29,.55))
        self.point(68.4, ".in-contrast p", pos=(.96,.9))
        self.point(71.9, ".in-chart-row", idx=2, pos=(.73,.35))
        self.point(74.5, ".in-chart-row", idx=3, pos=(.89,.28))
        self.scroll_end(76.8, target=305)
        self.click(80.3, 'button[aria-label="M3-O8 经 C 的绕行证据"]')
        self.point(82.8, 'button[aria-label="M3 江锦路 C 口"]', pos=(.84,.51),capture=False)
        self.point(85.2, 'dialog .d-row', pos=(.76,.58),capture=False)
        self.point(88.6, 'button[aria-label="C 万象城西"]', pos=(.91,.59),capture=False)
        self.point(90.7, 'button[aria-label="O8 杭州平安金融中心"]', pos=(.91,.79),capture=False)
        self.point(93.2, 'dialog .notice', pos=(.91,.72),capture=False)
        self.escape(97.3)
        self.click(98.7, ".composer textarea")
        for i, word in enumerate(["如果", "今年", "只开", "一家，", "应该", "选哪里？"]):
            p.keyboard.insert_text(word)
            self.shot(99.1+i*.46)
        self.click(103.1, ".composer .send", wait=720)
        assert "11" in p.locator(".stats").inner_text()
        self.point(106.2, ".site-card", pos=(.81,.2))
        self.point(109.7, ".site-data", pos=(.42,.55))
        self.point(112.0, ".stats > div", pos=(.8,.7))
        self.click(116.4, 'button[aria-label="增加门店"]', wait=480)
        self.click(119.0, 'input[aria-label="绕行上限"]', pos=(.3,.5))
        for j in range(2):
            p.keyboard.press("ArrowLeft")
            self.point(120.45+1.3*j, 'input[aria-label="绕行上限"]', pos=(.25-.05*j,.5),capture=False)
            self.shot(120.5+1.3*j, 400)
        assert p.locator('input[aria-label="绕行上限"]').input_value() == "120"
        self.point(123.5, ".sliders label", idx=1, pos=(.55,.19))
        self.point(126.9, ".site-card", pos=(.76,.22))
        self.point(129.2, ".site-card", idx=1, pos=(.76,.22))
        self.point(132.4, ".stats > div", pos=(.8,.7))
        self.click(135.8, ".reset", wait=490)
        self.click(138.1, ".site-card")
        self.point(140.6, "dialog .fields input,dialog form input",pos=(.68,.46),capture=False)
        self.point(144.6, "dialog .d-row",idx=1,pos=(.84,.52),capture=False)
        self.escape(148.1)
        self.click(149.4, '.results .side-title button')
        self.point(150.7, 'dialog .d-row',idx=1,pos=(.18,.46),capture=False)
        self.point(152.5, 'dialog .d-row',idx=2,pos=(.18,.46),capture=False)
        self.point(154.8, 'dialog .d-row',idx=2,pos=(.8,.46),capture=False)
        self.escape(156.9)
        self.click(157.8, ".top nav button", idx=1, wait=600)
        self.scroll_end(159.1)
        self.point(162.2, '.in-events > div:has-text("C 月租上涨")', pos=(.4,.5))
        self.click(165.6, '.in-more:has-text("展开全部情景")')
        self.point(168.9, '.in-events > div:has-text("C 月租上涨")', pos=(.75,.51))
        self.point(173.6, '.in-events > div:has-text("C 月租上涨")', pos=(.12,.81))
        self.click(176.7, ".top nav button")
        self.click(178.2, ".sample")
        self.click(180.2, "dialog .quick button")
        self.click(182.7, "dialog .quick button",idx=1)
        self.click(185.4, "dialog .quick button",idx=2)
        self.point(187.9, "dialog form p",pos=(.95,.87),capture=False)
        self.point(191.5, "dialog .notice",pos=(.9,.82),capture=False)
        self.point(195.1, "dialog .case-button",pos=(.63,.62))
        self.escape(197.3)
        self.click(198.4, ".top nav button", idx=2, wait=500)
        self.point(200.7, ".in-lead", pos=(.38,.6))
        self.point(203.7, ".in-todo", pos=(.04,.41))
        self.point(206.7, ".in-todo", idx=1, pos=(.04,.41))
        self.point(210.4, ".in-todo", idx=2, pos=(.04,.41))
        self.point(213.0, ".in-todo", idx=3, pos=(.04,.41))
        with p.expect_download() as download:
            self.click(215.4, ".in-buttons .in-solid")
        assert not download.value.failure()
        self.point(218.4, ".in-doc aside section",idx=1,pos=(.94,.31))
        self.click(221.5, ".in-back")
        self.click(223.5, 'button[aria-label="地图图层"]')
        self.click(225, '.layer-menu button:has-text("新增路线")')
        self.click(226, 'button[aria-label="地图图层"]')
        self.point(228.2, ".stats > div",idx=1,pos=(.93,.7))
        self.point(231.4, ".map-search",pos=(.5,.7))
        if self.errors:
            raise RuntimeError(self.errors)
        (FRAMES / "actions.json").write_text(json.dumps([self.frames,self.moves]))


def stamp(t):
    minutes, rest = divmod(round(t*100), 6000)
    return f"0:{minutes:02}:{rest//100:02}.{rest%100:02}"


def seconds(s):
    hr, minute, secs, ms = map(int, re.split("[:,]", s))
    return hr*3600 + minute*60 + secs + ms/1000


def compose():
    timeline = json.loads((ASSETS / "timeline.json").read_text())
    duration = timeline[-1]["end"]
    frames, moves = json.loads((FRAMES / "actions.json").read_text())
    playlist = ["ffconcat version 1.0"]
    for (start, name), (stop, _) in zip(frames, frames[1:]+[[duration*FPS, None]]):
        playlist += [f"file {name}", f"duration {(stop-start)/FPS:.4f}"]
    playlist.append(f"file {frames[-1][1]}")
    (FRAMES / "capture.ffconcat").write_text("\n".join(playlist) + "\n", encoding="ascii")
    layout = [f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H+FOOT}
ScaledBorderAndShadow: yes
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Voice,Microsoft YaHei,42,&H00FFFFFF,&H00FFFFFF,&H00362317,&H00000000,0,0,0,0,100,100,1,0,1,0,0,5,0,0,0,1
Style: Title,Microsoft YaHei,25,&H00D3F6BD,&H00FFFFFF,&H00362317,&H00000000,-1,0,0,0,100,100,1,0,1,0,0,4,0,0,0,1
Style: Source,Microsoft YaHei,24,&H00DBD6BF,&H00FFFFFF,&H00362317,&H00000000,0,0,0,0,100,100,1,0,1,0,0,6,0,0,0,1
Style: Draw,Arial,24,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"""]

    def cue(start, end, text, style="Draw", layer=0):
        if end-start >= .01:
            layout.append(f"Dialogue: {layer},{stamp(start)},{stamp(end)},{style},,0,0,0,,{text}")

    row = H + FOOT//2
    captions = (ASSETS / "captions.srt").read_text(encoding="utf-8-sig").strip().split("\n\n")
    for item in captions:
        _, times, text = item.splitlines()
        start, end = map(seconds, times.split(" --> "))
        cue(start, end, rf"{{\pos({W//2},{row})\fad(60,60)}}{text}", "Voice")
    for i, (label, segment) in enumerate(zip(LABELS, timeline, strict=True), 1):
        cue(segment["start"], segment["end"], rf"{{\pos(40,{row})}}{i:02}    {label}", "Title")
    cue(0, duration, rf"{{\pos({W-40},{row})}}顺路开店   /   合成演示", "Source")
    cue(0, duration, rf"{{\move(-{W},{H},0,{H})\p1\1c&H95D747&}}m 0 0 l {W} 0 {W} 4 0 4")

    def pointer(a,b,x,y,x1,y1):
        cmd = rf"\move({x},{y},{x1},{y1})"
        cue(a,b,rf"{{{cmd}\p1\1c&H143427&\3c&HFFFFFF&\bord2\shad1}}m 0 0 l 2 28 9 22 16 35 22 32 15 19 25 18",layer=2)

    last_t, last_x, last_y = 0, 0, 0
    for t, x, y, clicked in moves:
        if last_t:
            motion = min(.61, (t-last_t)*.62)
            pointer(last_t, t-motion, last_x, last_y, last_x, last_y)
            pointer(t-motion, t, last_x, last_y, x, y)
        if clicked:
            cue(t-.08, t+.42,
                rf"{{\pos({x-21},{y-21})\p1\1c&H87DD15&\1a&H99&\bord2\3c&H5F9509&\fad(65,300)}}"
                "m 0 21 b 0 9 9 0 21 0 33 0 42 9 42 21 42 33 33 42 21 42 9 42 0 33 0 21",layer=1)
        last_t, last_x, last_y = t, x, y
    pointer(last_t, duration-1.9, last_x, last_y, last_x, last_y)
    (FRAMES / "text.ass").write_text("\n".join(layout)+"\n", encoding="utf-8-sig")
    return duration


def render():
    duration = compose()
    RESULT.parent.mkdir(exist_ok=True)
    args = [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "warning", "-stats_period", "8", "-stats",
            "-f", "concat", "-safe", "1", "-i", "capture.ffconcat", "-i", "../voice.wav",
            "-vf", f"fps={FPS},pad={W}:{H+FOOT}:0:0:color=0x102922,ass=text.ass",
            "-t", str(duration), "-c:v","libx264","-crf","16","-preset","veryfast","-threads","7",
            "-pix_fmt","yuv420p", "-c:a","aac", "-b:a","128k", "-ar", "44100",
            "-af","loudnorm=I=-17:TP=-1.6:LRA=9", "-movflags","+faststart", str(RESULT)]
    subprocess.run(args, cwd=FRAMES, check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8000")
    parser.add_argument("--render-only", action="store_true")
    parser.add_argument("--capture-only", action="store_true")
    args = parser.parse_args()
    FRAMES.mkdir(exist_ok=True, parents=True)
    if not args.render_only:
        with sync_playwright() as driver:
            browser = driver.chromium.launch(headless=True, executable_path=driver.chromium.executable_path)
            page = browser.new_page(viewport={"width":W,"height":H}, locale="zh-CN")
            try:
                Recorder(page).run(args.url.rstrip("/"))
            except Exception:
                page.screenshot(path=str(FRAMES/"failed.png"))
                raise
            finally:
                browser.close()
    if not args.capture_only:
        render()


if __name__ == "__main__":
    main()
