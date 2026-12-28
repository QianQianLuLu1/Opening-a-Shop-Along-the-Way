"""Optional live browser check. Reads local defaults and never saves page content."""
from contextlib import contextmanager
import json
import logging
from pathlib import Path
import socket
import sys
import threading
import time

import uvicorn


@contextmanager
def serve_locally(app):
    """Bind on loopback for one test and always stop the temporary server."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", access_log=False))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 8
            while not server.started:
                if not thread.is_alive() or time.monotonic() >= deadline:
                    raise RuntimeError("本地测试服务启动失败")
                time.sleep(.02)
            yield "http://127.0.0.1:" + str(sock.getsockname()[1])
        finally:
            server.should_exit = True
            thread.join(5)


def check_workspace(page, stage):
    """The same browser assertions run on the SDK fixture and with real defaults."""
    from playwright.sync_api import expect

    def click(name):
        page.get_by_role("button", name=name, exact=True).first.click()

    stage("JS API 2.0 与三维底图")
    view = page.locator(".mapview")
    expect(view).to_have_attribute("data-basemap", "3d")
    frame = page.frame_locator(".live-base iframe")
    expect(frame.locator("#map")).to_be_visible()
    page.wait_for_function("""() => {
        const w=document.querySelector('.live-base iframe')?.contentWindow
        return !!(w?.AMap?.PlaceSearch && w.AMap.AutoComplete && w.AMap.Geocoder && w.Loca?.Container)
    }""")
    click("街区近景")
    click("切换二维俯视")
    expect(view).to_have_attribute("data-basemap", "flat")
    click("切换三维视角")
    expect(view).to_have_attribute("data-basemap", "3d")
    for name, topic in (("需求热力", "heat"), ("点位价值", "value"), ("竞品分布", "rivals"),
                        ("周边配套", "amenities"), ("需求流向", "flow"), ("方案差异", "delta")):
        stage("Loca · " + name)
        click(name)
        expect(view).to_have_attribute("data-topic", topic)
        expect(view).to_have_attribute("data-loca", "ready")
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())) )")
        expect(view).to_have_attribute("data-loca", "ready")
    click("选址总览")
    stage("原生地点检索")
    click("探索地点")
    click("执行地点检索")
    expect(page.locator(".poi-summary")).to_contain_text("PlaceSearch", timeout=20000)
    expect(page.locator(".poi-results>button").first).to_be_visible()
    click("关闭地点探索")


def run() -> int:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from server import main

    if not all(value.strip() for value in (main.WEB, main.JS, main.SECRET)):
        print("跳过浏览器联网验收。三项高德默认凭据未配齐，未启动浏览器或发起请求。")
        return 2
    if not (main.ROOT / "dist/amap.html").is_file():
        print("未发现已构建的高德地图页面，请先运行 npm run build。")
        return 1
    phase = "本地服务与 Edge 启动"

    def stage(value):
        nonlocal phase
        phase = value

    try:
        from playwright.sync_api import expect, sync_playwright

        with serve_locally(main.app) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", headless=True)
            try:
                page = browser.new_page(viewport={"width":1440, "height":900}, reduced_motion="reduce",
                                        service_workers="block")
                page.set_default_timeout(20000)
                errors = []
                page.on("pageerror", lambda _:errors.append(True))
                page.goto(origin + ("&" if "?" in origin else "?") + "workspace=1")
                mode = page.locator(".sample")
                mode.click()
                stage("杭州钱江新城在线分析")
                form = page.locator(".online-form")
                expect(form.locator(".online-current")).to_be_visible()
                with page.expect_response(origin + "/api/analyze", timeout=120000) as response:
                    form.locator(".primary").click()
                expect(mode).to_have_text("在线演示", timeout=140000)
                events = [json.loads(line) for line in response.value.text().splitlines() if line]
                data = events[-1]["data"]
                if (data["network"]["source"] != "live" or not data["result"]["routes"]
                        or not any("preview" in event for event in events)):
                    raise ValueError("分析结果不完整")
                check_workspace(page, stage)
                stage("地图画布与页面异常")
                if errors or not page.evaluate("""() => {
                    const w=document.querySelector('.live-base iframe').contentWindow
                    return [...w.document.querySelectorAll('#map canvas')].some(c=>c.width>0&&c.height>0)
                }"""):
                    raise ValueError("地图渲染检查未通过")
            finally:
                browser.close()
    except Exception:
        # Browser errors may include scripts, credentials or upstream URLs.
        print(f"浏览器联网验收未通过。检查阶段为「{phase}」。请核对构建、Edge、Playwright、WebGL、网络与授权。")
        return 1
    print("通过杭州钱江新城浏览器联网检查。已验证在线分析、三维/俯视切换、主题图层状态与 JS 地点检索。")
    return 0


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    raise SystemExit(run())
