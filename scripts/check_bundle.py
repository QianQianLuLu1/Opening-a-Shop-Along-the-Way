"""Exercise the exact unzipped judge entry with no connectivity and no API keys."""
from __future__ import annotations

import argparse
from hashlib import sha256
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .materials.v4_reader import CHAPTERS, ENTRY, GUIDE
else:
    from materials.v4_reader import CHAPTERS, ENTRY, GUIDE


def smoke(folder: Path, shots: Path | None = None):
    folder = folder.resolve()
    if shots:
        shots.mkdir(exist_ok=True, parents=True)
    entry = (folder / ENTRY).as_uri()
    guide = (folder / GUIDE).as_uri()

    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="msedge", headless=True, args=[
            "--disable-background-networking", "--mute-audio", "--host-resolver-rules=MAP * ~NOTFOUND"])
        context = browser.new_context(viewport={"width": 1440, "height": 900},
                                      reduced_motion="reduce", locale="zh-CN", offline=True,
                                      service_workers="block", accept_downloads=True)
        context.set_default_timeout(6500)
        issues = []

        def inspect(page):
            page.on("console", lambda m: issues.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: issues.append(str(e)))

        def block(route):
            if urlsplit(route.request.url).scheme not in ("file", "data", "blob", "about"):
                issues.append("发现远程资源")
                route.abort()
            else:
                route.continue_()

        def fits(page):
            if not page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"):
                raise ValueError("入口或手册出现横向溢出。")

        context.on("page", inspect)
        context.route("**/*", block)
        page = context.new_page()
        try:
            page.goto(entry)
            expect(page.get_by_role("heading", level=1)).to_contain_text("换家店")
            movie = page.locator("video")
            expect(movie).to_have_js_property("videoWidth", 1920)
            info = movie.evaluate("v => [v.videoWidth,v.videoHeight,Math.round(v.duration)]")
            if info != [1920, 1080, 225]:
                raise ValueError("入口未能载入完整录屏。")
            for w, h in ((1440, 900), (1280, 720), (1024, 768), (820, 1180), (390, 844), (320, 680)):
                page.set_viewport_size({"width": w, "height": h})
                fits(page)
                expect(page.locator(".primary")).to_be_in_viewport()
                if shots:
                    page.screenshot(path=shots / f"首页-{w}.png", full_page=True)
            page.set_viewport_size({"width": 1280, "height": 800})
            # Read native media properties directly. A strict CSP disallows
            # Playwright's wait_for_function string evaluation in some Edge builds.
            for stamp in [0, 49, 73, 110, 142]:
                if stamp:
                    page.locator(f"[data-time='{stamp}']").click()
                else:
                    page.get_by_role("button", name="播放操作演示").click()
                deadline = monotonic() + 6
                while monotonic() < deadline:
                    position, playing = movie.evaluate(
                        "v => [v.currentTime, !v.seeking && v.readyState >= 2 && !v.paused]")
                    if playing and stamp < position < stamp + 4:
                        break
                    page.wait_for_timeout(45)
                else:
                    raise ValueError(f"录屏未能播放到 {stamp} 秒。")
            movie.evaluate("v=>v.pause()")
            with context.expect_page() as opened:
                page.locator(".primary").click()
            workbench = opened.value
            expect(workbench.locator(".stats")).to_contain_text("+17")
            workbench.get_by_role("button", name="比较等待与报价").click()
            expect(workbench.locator("dialog td button")).to_have_count(9)
            workbench.get_by_role("button", name="等待 16 秒，月租 23,000 元，B + H", exact=True).click()
            workbench.get_by_role("button", name="应用这组条件").click()
            expect(workbench.locator(".strategy-pair [aria-pressed=true] strong")).to_have_text("B + H")
            workbench.close()

            # Prove every download points to the member released with the ZIP.
            for link in page.locator("a[download]").all():
                name = link.get_attribute("href")
                with page.expect_download() as result:
                    link.click()
                item = result.value
                if item.suggested_filename != name or sha256(item.path().read_bytes()).digest() != sha256((folder/name).read_bytes()).digest():
                    raise ValueError("离线下载内容与原件不符。")
                item.delete()
            page.get_by_role("link", name="打开手册", exact=False).click()
            page.wait_for_url(guide + "#demo")
            for width in (1440, 390, 320):
                page.set_viewport_size({"width": width, "height": 844})
                for ident, title, *_ in CHAPTERS:
                    item = page.locator(f'nav a[href="#{ident}"]')
                    item.click()
                    expect(item).to_have_attribute("aria-current", "page")
                    expect(page.locator("article:visible")).to_have_count(1)
                    expect(page.locator("article:visible")).to_have_id(ident)
                    expect(page.locator("article:visible h1")).to_be_in_viewport()
                    fits(page)
                    if shots and ident in ("pitch", "submit", "demo"):
                        page.screenshot(path=shots / f"{title}-{width}.png")
            page.goto(guide + "#demo-哪些能力验证过")
            expect(page.locator("article#demo")).to_be_visible()
            expect(page.get_by_role("heading", name="哪些能力验证过", exact=True)).to_be_in_viewport()
            page.locator("header .brand").click()
            page.wait_for_url(entry)
            if issues:
                raise ValueError("离线页面存在错误或外部请求。" + str(len(issues)) + " 项")
        finally:
            context.close()
            browser.close()
    print("离线解压复核通过。含六种视口、视频播放与跳转、九格试算、下载及八章手册。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--shots", type=Path)
    args = parser.parse_args()
    smoke(args.folder, args.shots)
