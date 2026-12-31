"""V4 one-session Hangzhou check. Default is a fully isolated synthetic exercise.

No response bodies, links, page screenshots, credentials or place data go to disk.
Use --live --max-calls 60 --prompt for one authorized, interactive test.
"""
from __future__ import annotations

import argparse
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from getpass import getpass
import json
import logging
import os
from pathlib import Path
import sys
import tempfile
from time import perf_counter
from unittest.mock import AsyncMock, patch
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))

STAGES = ("analysis", "map", "loca", "poi", "mcpCenter", "walking", "mcpWalking", "applied", "trip")
NOTES = {
    "auth": "授权校验未通过", "budget": "已到请求预算", "quota": "服务配额已耗尽",
    "rate": "触发频率限制", "config": "本机配置无效", "data": "可用数据不足",
    "network": "连接或响应异常", "browser": "浏览器未确认当前环节", "duplicate": "阻止重复请求",
    "graphics": "未确认三维渲染", "blocked": "已拦截非授权域名", "error": "页面运行异常",
}


def settings(limit):
    if type(limit) is not int or not 24 <= limit <= 60:
        raise ValueError("请指定 24 到 60 次之间的总上限。")
    # Leave room for the three walking legs, the optional MCP cross check
    # and a single handoff, including both tools/list exchanges.
    return dict(radius=1500, exits=3, offices=6, candidates=4, competitors=10, qps=3,
                maxRequests=min(44, limit - 12))


def vendor(url: str) -> bool:
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        return (parsed.scheme == "https" and parsed.username is None and parsed.port in (443, None) and
                any(host == suffix or host.endswith("." + suffix) for suffix in ("amap.com", "autonavi.com")))
    except ValueError:
        return False


@dataclass
class Receipt:
    done: set[str] = field(default_factory=set)
    notes: set[str] = field(default_factory=set)
    first: float | None = None
    total: float | None = None
    web: int = 0
    js: int = 0
    resources: int = 0
    analysis_calls: int = 0
    walk_calls: int = 0
    handoff_calls: int = 0
    stop: str | None = None

    def public(self):
        flags = {stage: stage in self.done for stage in STAGES}
        complete = (all(flags.values()) and not self.stop and 0 < self.web <= 60 and self.js > 0
                    and self.total is not None and self.first is not None and 0 < self.first <= self.total)
        notes = self.notes | ({self.stop} if self.stop else set())
        return dict(date=datetime.now(timezone(timedelta(hours=8))).date().isoformat(),
                    city="杭州", area="钱江新城", version="10.0.0", ok=complete,
                    firstSeconds=self.first, totalSeconds=self.total, webCalls=self.web,
                    jsProxyRequests=self.js, sdkRequests=self.resources, threeD="three" in self.done,
                    analysisCalls=self.analysis_calls, walkCalls=self.walk_calls, handoffCalls=self.handoff_calls,
                    notes=[NOTES[k] for k in sorted(notes) if k in NOTES], **flags)


class Halt(Exception):
    """No detail is emitted, even if browser errors contain a provider URL."""


def synthetic_client():
    import httpx
    from scripts.check_online_ui import upstream

    def fixtures(request):
        if request.url.host == "mcp.amap.com":
            rpc = json.loads(request.content)
            if rpc["method"] == "tools/list":
                names = ["maps_text_search", "maps_search_detail", "maps_direction_walking", "maps_schema_personal_map"]
                return httpx.Response(200, json={"id": rpc["id"], "result": {"tools": [{"name": k} for k in names]}})
            name = rpc["params"].get("name")
            if name in ("maps_direction_walking", "maps_schema_personal_map"):
                result = ({"route": {"paths": [{"duration": "72"}]}} if name == "maps_direction_walking" else
                          {"link": "amapuri://workInAmap/create?polymericId=synthetic-example"})
                return httpx.Response(200, json={"id": rpc["id"], "result": {"structuredContent": result}})
        if request.url.params.get("radius") == "1500":
            request = httpx.Request("GET", request.url.copy_set_param("radius", "800"))
        return upstream(request)
    return httpx.AsyncClient(transport=httpx.MockTransport(fixtures))


def exercise(keys, limit, live: bool) -> Receipt:
    import httpx
    from playwright.sync_api import sync_playwright, expect
    from scripts.check_live_map import serve_locally
    # Explicit credentials belong only to this session. The mock must never
    # inherit credentials silently from the development machine.
    with patch("dotenv.load_dotenv"):
        from server import main, providers, amap

    result = Receipt()
    counted = {"/api/analyze": 0, "/api/route": 0, "/api/trip": 0}
    phase = "analysis"

    async def timed_app(scope, receive, send):
        if scope["type"] != "http":
            return await main.app(scope, receive, send)
        start = perf_counter()
        path = scope["path"]

        async def timed(message):
            if path == "/api/analyze":
                payload = message.get("body", b"")
                if payload.startswith(b'{"preview":'):
                    result.first = round(perf_counter() - start, 3)
                if payload.startswith(b'{"data":'):
                    result.total = round(perf_counter() - start, 3)
            await send(message)
        await main.app(scope, receive, timed)

    with ExitStack() as stack:
        stack.enter_context(patch.multiple(main, WEB="", JS="", SECRET="", LLM=""))
        data_dir = stack.enter_context(tempfile.TemporaryDirectory())
        stack.enter_context(patch.dict("os.environ", SHUNLU_DATA_DIR=data_dir))
        main.reset_local()
        stack.callback(main.reset_local)
        if not live:
            from scripts.check_online_ui import SDK
            from scripts.check_v3_map import ADAPTER, LOCA
            from scripts.check_v4_map import NATIVE
            stack.enter_context(patch.object(amap, "_pace", AsyncMock()))
            stack.enter_context(patch.object(providers, "_client", synthetic_client))
            sdk = SDK.replace("window.___onAPILoaded()", ADAPTER.replace(
                "window.___onAPILoaded()", NATIVE + "window.___onAPILoaded()"))
        else:
            # TLS remains verified. Only the official hosts constructed by the
            # adapters are contacted. Do not follow redirects with credentials.
            stack.enter_context(patch.object(providers, "_client",
                lambda: httpx.AsyncClient(timeout=httpx.Timeout(12, connect=6), trust_env=False,
                                           follow_redirects=False)))
        audit = stack.enter_context(amap.limited_verification(limit))
        origin = stack.enter_context(serve_locally(timed_app))
        pw = stack.enter_context(sync_playwright())
        browser = pw.chromium.launch(channel="msedge", headless=True)
        stack.callback(browser.close)
        context = browser.new_context(viewport={"width": 1520, "height": 950}, service_workers="block",
                                      reduced_motion="reduce", locale="zh-CN", accept_downloads=False)
        stack.callback(context.close)
        page = context.new_page()
        page.set_default_timeout(10000)
        errors = []
        page.on("pageerror", lambda _: errors.append(True))

        def intercept(route):
            target = route.request.url
            path = urlsplit(target).path
            if target.startswith(origin + "/"):
                if path in counted:
                    if counted[path] or audit.stopped:
                        audit.halt("duplicate")
                        return route.abort()
                    if path == "/api/analyze":
                        body = route.request.post_data_json
                        if (body.get("city"), body.get("area"), body.get("industry"), body.get("source")) != (
                                "杭州", "钱江新城", "coffee", "live"):
                            audit.halt("config")
                            return route.abort()
                    counted[path] += 1
                elif path.startswith("/_AMapService/"):
                    if audit.stopped:
                        return route.abort()
                    result.js += 1
                elif path.startswith("/api/") and path not in ("/api/demo", "/api/status", "/api/simulate"):
                    return route.abort()
                return route.continue_()
            if audit.stopped:
                return route.abort()
            if not live and target.startswith("https://webapi.amap.com/"):
                result.resources += 1
                return route.fulfill(content_type="application/javascript",
                                     body="(()=>{" + LOCA + "})()" if "/loca?" in target else sdk)
            if live and vendor(target):
                result.resources += 1
                return route.continue_()
            result.notes.add("blocked")
            return route.abort()

        context.route("**/*", intercept)

        def require(condition, code="browser"):
            if not condition or audit.stopped:
                result.stop = audit.stopped or (code if code in NOTES else "data")
                raise Halt()

        def action(title):
            require(True)
            page.get_by_role("button", name=title, exact=True).first.click()

        def read(response):
            body = response.json()
            require(response.ok and not body.get("stopReason"), body.get("stopReason") or body.get("code"))
            return body

        try:
            receipt = context.request.post(origin + "/api/amap/config",
                data=dict(webKey=keys[0], jsKey=keys[1], securityCode=keys[2], options=settings(limit)))
            require(receipt.ok and receipt.json().get("live"), "config")
            receipt.dispose()
            page.goto(origin + ("&" if "?" in origin else "?") + "workspace=1")
            page.get_by_role("button", name="设置", exact=True).click()
            require(not counted["/api/analyze"], "duplicate")
            with page.expect_response(origin + "/api/analyze", timeout=125000) as response:
                action("保存并开始分析")
            events = [json.loads(line) for line in response.value.text().splitlines() if line]
            end = events[-1]
            result.analysis_calls = audit.calls
            require("data" in end, end.get("code"))
            data = end["data"]
            net, solved = data["network"], data["result"]
            require(not net.get("stopReason"), net.get("stopReason"))
            preview = next((row["preview"] for row in events if "preview" in row), None)
            tools = set(net["tools"])
            require(net["source"] == "live" and net["city"] == "杭州" and net["area"] == "钱江新城" and
                    net["industry"] == "coffee" and solved["routes"] and solved["checked"] and
                    preview and preview["result"]["best"] == solved["best"] and
                    {"Web · v5/place/around", "Web · v3/distance"} <= tools, "data")
            result.done.add("analysis")
            if {"MCP · maps_text_search", "MCP · maps_search_detail"} <= tools and not tools.intersection(
                    {"Web · v5/place/text", "Web · v3/geocode/geo"}):
                result.done.add("mcpCenter")

            phase = "map"
            expect(page.locator(".sample")).to_have_text("在线演示", timeout=35000)
            view = page.locator(".mapview")
            basemap = view.get_attribute("data-basemap")
            require(basemap in ("flat", "3d"))
            if live:
                require(page.evaluate("""()=>[...document.querySelector('.live-base iframe').contentDocument
                    .querySelectorAll('#map canvas')].some(c=>c.width>0&&c.height>0)"""), "graphics")
            result.done.add("map")
            if basemap == "3d":
                action("切换二维俯视")
                expect(view).to_have_attribute("data-basemap", "flat")
                action("切换三维视角")
                expect(view).to_have_attribute("data-basemap", "3d")
                result.done.add("three")
            else:
                result.notes.add("graphics")
            phase = "loca"
            action("需求流向")
            try:
                expect(view).to_have_attribute("data-loca", "ready", timeout=9000)
                result.done.add("loca")
            except AssertionError:
                result.notes.add("graphics")
            action("选址总览")
            phase = "poi"
            action("探索地点")
            action("执行地点检索")
            try:
                expect(page.locator(".poi-summary")).to_contain_text("PlaceSearch", timeout=13000)
                expect(page.locator(".poi-results>button").first).to_be_visible()
                result.done.add("poi")
            except AssertionError:
                result.notes.add("browser")
            action("关闭地点探索")
            phase = "walking"
            require(amap.remaining_calls(limit) >= 3, "budget")
            with page.expect_response(origin + "/api/route", timeout=55000) as detail:
                if page.locator(".pivot-card .trace-button").count():
                    page.locator(".pivot-card .trace-button").first.click()
                else:
                    action("验证实验室")
                    page.locator(".in-route").first.click()
            result.walk_calls = audit.calls - result.analysis_calls
            route = read(detail.value)
            require(len(route.get("legs", [])) == 2 and route.get("direct") and
                    all(leg["seconds"]>0 and len(leg["path"])>=2 for leg in [route["direct"], *route["legs"]])
                    and "Web · v5/direction/walking" in route["tools"], "data")
            result.done.add("walking")
            if route.get("mcpFirstLegSeconds"):
                result.done.add("mcpWalking")
            phase = "applied"
            apply = page.get_by_role("button", name="应用这次复核", exact=True)
            expect(apply).to_be_enabled()
            with page.expect_response(origin + "/api/simulate") as simulation:
                apply.click()
            review = simulation.value.request.post_data_json["settings"]["reviews"]
            recalculated = read(simulation.value)
            require(len(review) == 1 and any(review[0]["site"] in r["reviewed"] for r in recalculated["routes"]))
            expect(page.locator(".results")).to_have_attribute("aria-busy", "false")
            result.done.add("applied")
            phase = "trip"
            require(amap.remaining_calls(limit) >= 4, "budget")
            action("查看决策报告")
            with page.expect_response(origin + "/api/trip", timeout=50000) as trip:
                action("生成高德实勘地图")
            result.handoff_calls = audit.calls - result.analysis_calls - result.walk_calls
            url = read(trip.value).get("url")
            require(url and url in providers._links(url), "data")
            expect(page.locator(".in-trip a")).to_be_visible()
            require(all(count == 1 for count in counted.values()), "duplicate")
            result.done.add("trip")
            require(not errors, "error")
        except Halt:
            pass
        except Exception as exc:
            # Never format provider, Playwright or httpx exceptions in live mode.
            if not live:
                import traceback
                traceback.print_exception(exc)
            result.stop = audit.stopped or "browser"
        finally:
            result.web = audit.calls
            result.stop = audit.stopped or result.stop
            if result.stop:
                print("停止阶段", phase, NOTES.get(result.stop, "未完成"))
    return result


def main_cli():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="仅此参数允许杭州单次联网验收")
    parser.add_argument("--max-calls", type=int, help="联网模式必须显式设置上限，最多 60")
    parser.add_argument("--prompt", action="store_true", help="在本机终端隐藏输入三项测试凭据")
    parser.add_argument("--summary", type=Path, default=ROOT/".artifacts/v5-live-summary.json")
    args=parser.parse_args()
    if not (ROOT/"dist/index.html").exists() or 'content="10.0.0"' not in (ROOT/"dist/index.html").read_text("utf8"):
        parser.error("请先构建 V10 网页。")
    if args.live:
        try:
            settings(args.max_calls)
        except ValueError as error:
            parser.error(str(error))
        if args.summary.exists():
            parser.error("已存在联调摘要，已阻止重复验收。")
        if args.prompt:
            if not sys.stdin.isatty():
                parser.error("隐藏输入需要交互式终端。")
            keys = tuple(getpass(name+"（隐藏输入）").strip() for name in ("Web 服务", "JS API", "JS 安全码"))
        else:
            keys = tuple(os.environ.get(k, "").strip()
                         for k in ("AMAP_WEB_KEY", "AMAP_JS_KEY", "AMAP_JS_SECURITY_CODE"))
        if not all(keys) or len(set(keys))!=3:
            parser.error("需要三项不同的高德测试凭据。")
    else:
        keys=("web-ok", "js-map", "security-js-map")
    try:
        outcome=exercise(keys, args.max_calls if args.live else 60, args.live)
    except Exception:
        if not args.live:
            raise
        print("未完成验收，未输出响应或凭据。请核查本地构建及浏览器环境。")
        return 1
    data=outcome.public()
    if args.live:
        args.summary.parent.mkdir(exist_ok=True, parents=True)
        with args.summary.open("x",encoding="utf8") as output:
            json.dump(data,output,ensure_ascii=False,indent=2)
        print("杭州单次实网联调")
    else:
        print("纯模拟，未联网，不生成实测摘要")
    print(json.dumps(data,ensure_ascii=False))
    return 0 if data["ok"] else 1


if __name__=="__main__":
    logging.disable(logging.CRITICAL)
    raise SystemExit(main_cli())
