"""Offline Playwright regression for the production frontend and FastAPI.

Run after npm run build. All keys, place names and responses are fixtures.
"""
from contextlib import contextmanager
import json
from pathlib import Path
import sys
from unittest.mock import AsyncMock, patch

import httpx
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
with patch("dotenv.load_dotenv"):
    from server import amap, main, providers
from scripts.check_live_map import serve_locally


SDK = """
const key=new URL(document.currentScript.src).searchParams.get('key')
window.AMap={
  Marker:class {constructor({position}){if(!(position instanceof Array))throw Error('Invalid marker coordinates')}},
  Pixel:class {constructor(x,y){this.x=x;this.y=y}},
  Map:class {
    on(event,callback){if(event==='complete')requestAnimationFrame(callback)}
    setFitView(markers,immediate,padding){
      if(!(markers instanceof Array) || !(padding instanceof Array))throw Error('Invalid map arrays')
    }
    setStatus(){} destroy(){}
    lngLatToContainer([lng,lat]){return {x:210+(lng-120)*35000,y:300-(lat-30)*35000}}
  },
  Geocoder:class {
    getAddress(point,callback){
      const name='jsonp_123456'
      const script=document.createElement('script')
      const params=new URLSearchParams({key,location:point.join(','),callback:name})
      window[name]=result=>{
        delete window[name]
        script.remove()
        callback(result.info==='OK'?'complete':'error',result)
      }
      script.onerror=()=>window[name]({info:'JSONP_ERROR'})
      script.src=window._AMapSecurityConfig.serviceHost+'/v3/geocode/regeo?'+params
      document.head.appendChild(script)
    }
  }
}
window.___onAPILoaded()
"""
LOCA = """
window.Loca={Container:class {destroy(){}},GeoJSONSource:class {},
  ScatterLayer:class {setSource(){} setStyle(){} show(){} hide(){} destroy(){}}}
"""

CENTER = dict(id="CENTER", name="联调广场", cityname="杭州市", location="120,30")
SHOP = dict(id="SAMPLE", name="联调商铺", location="120.002,30")


def upstream(request):
    url = request.url
    q = url.params
    if url.host == "mcp.amap.com":
        rpc = json.loads(request.content)
        if "id" not in rpc:
            return httpx.Response(202)
        result = {
            "initialize": {"protocolVersion": "2025-06-18"},
            "tools/list": {"tools": [{"name": "maps_text_search"}, {"name": "maps_search_detail"}]},
            "tools/call": {"structuredContent": {"pois": [CENTER]} if rpc["params"].get("name") == "maps_text_search" else CENTER},
        }[rpc["method"]]
        return httpx.Response(200, json={"id": rpc["id"], "result": result})
    assert url.host == "restapi.amap.com"
    if url.path == "/v3/geocode/regeo":
        valid = q.get("jscode") == "security-" + q["key"]
        # AMap sends a JSONP callback labelled as JSON. The production proxy
        # must serve valid JSONP as a script while retaining nosniff.
        payload = json.dumps({"status": "1" if valid else "0", "info": "OK" if valid else "INVALID_USER_SCODE"})
        return httpx.Response(200, text=f"{q['callback']}({payload})",
                              headers={"content-type": "application/json;charset=utf-8"})
    if q["key"] != "web-ok":
        return httpx.Response(200, json={"status": "0", "infocode": "10001"})
    if q.get("keywords") == "配额演练":
        return httpx.Response(200, json={"status": "0", "infocode": "10003"})
    if url.path == "/v5/place/text":
        data = {"pois": [CENTER]}
    elif url.path == "/v5/place/detail":
        data = {"pois": [CENTER if q["id"] == "CENTER" else {**SHOP, "address": "联调路 42 号"}]}
    elif url.path == "/v5/place/around":
        if q["keywords"] in ("咖啡", "商务园区", "公交站"):
            assert q["radius"] == "500" and q["location"] == "120.002000,30.000000"
        else:
            assert q["radius"] == "800"
        data = {"pois": {
            "地铁站": [{"name": "联调站A口", "location": "120,30"}],
            "写字楼": [{"name": "联调大厦", "location": "120.004,30"}],
            "商业街": [SHOP],
            "咖啡": [{"id":"COFFEE1","name":"联调咖啡","location":"120.003,30","business":{"brand":"联调","rating":"4.3"}}],
            "公交站": [{"id":"BUS1","name":"广场公交站","location":"120.002,30.001"}],
            "商务园区": [{"id":"PARK1","name":"联调园区","location":"120.0025,30"}],
        }.get(q["keywords"], [])}
    elif url.path == "/v5/direction/walking":
        assert q["show_fields"]=="cost,navi,polyline"
        direct = q["origin"].startswith("120.000000,") and q["destination"].startswith("120.004000,")
        data = {"route":{"paths":[{"distance": "160" if direct else "95", "cost":{"duration":"88" if direct else "72"},
                "steps":[{"instruction":"模拟过街","navi":{"walk_type":"1"},
                "polyline":q["origin"]+";"+("120.002000,30.000100;" if direct else "")+q["destination"]}]}]}}
    elif url.path == "/v3/distance":
        data = {"results": [{"origin_id": i + 1, "duration": 72} for i, _ in enumerate(q["origins"].split("|"))]}
    else:
        raise AssertionError(url.path)
    return httpx.Response(200, json={"status": "1", **data})


@contextmanager
def local_service():
    with (
        patch.multiple(main, WEB="", JS="", SECRET="", LLM=""),
        patch.dict("os.environ", AMAP_MAX_REQUESTS="60", MAX_REMOTE_CALLS_PER_MINUTE="24"),
        patch.object(amap, "_pace", AsyncMock()),
        patch.object(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream))),
    ):
        with serve_locally(main.app) as origin:
            yield origin


def verify(page, url):
    errors = []
    page.set_default_timeout(6000)

    def intercept(route):
        target = route.request.url
        if target.startswith(url + "/"):
            return route.continue_()
        if target.startswith("https://webapi.amap.com/"):
            return route.fulfill(content_type="application/javascript", body=LOCA if "/loca?" in target else SDK)
        errors.append("意外的外部请求")
        route.abort()

    page.route("**/*", intercept)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route(url + "/api/status", lambda route: route.fulfill(status=503, json={}), times=1)
    page.goto(url)
    mode = page.locator(".sample")
    form = page.locator(".online-form")
    start = form.locator(".primary")
    test = form.locator(".online-actions .secondary")
    web = form.get_by_label("Web 服务 Key", exact=True)

    def credentials(js, web_key="web-ok", secret=None):
        if not web.is_visible():
            form.get_by_text("更换密钥", exact=True).click()
        web.fill(web_key)
        form.get_by_label("JS API Key", exact=True).fill(js)
        form.get_by_label("JS 安全密钥", exact=True).fill(secret or "security-" + js)

    def check_status():
        response = page.request.get(url + "/api/status")
        assert "web-ok" not in response.text() and "security-js" not in response.text()
        return response.json()

    def test_js_connection():
        with page.expect_response(url + "/_AMapService/v3/geocode/regeo?*") as response:
            test.click()
        proxy = response.value
        assert proxy.ok and proxy.request.resource_type == "script"
        assert proxy.headers["x-content-type-options"] == "nosniff"
        assert proxy.headers["content-type"].split(";")[0] in {"application/javascript", "text/javascript"}

    expect(mode).to_have_text("合成演示")
    expect(page.locator(".online-failure")).to_contain_text("未能读取在线配置")
    page.get_by_role("button", name="关闭通知").click()
    page.locator(".composer textarea").fill("只开一家")
    page.locator(".send").click()
    expect(page.locator(".stats")).to_contain_text("+11")
    mode.click()
    expect(start).to_be_disabled()
    expect(form.locator(".online-missing")).to_contain_text("JS 安全密钥")
    credentials("js1", web_key="web-wrong")
    test.click()
    expect(form.get_by_role("alert")).to_contain_text("10001")
    expect(web).to_have_attribute("aria-invalid","true")
    credentials("js1", secret="wrong")
    test_js_connection()
    expect(form.get_by_role("alert")).to_contain_text("安全密钥校验失败")
    expect(form.get_by_label("JS 安全密钥", exact=True)).to_have_attribute("aria-invalid","true")
    expect(mode).to_have_text("合成演示")
    credentials("js1")
    form.locator(".online-toggle").click()
    form.get_by_label("检索半径（米）").fill("800")
    test_js_connection()
    expect(form.locator(".online-checks")).to_contain_text("已核验 3")
    assert check_status()["amap"]["options"]["radius"] == 800
    assert not page.evaluate("document.cookie.includes('shunlu_amap') || Object.keys(localStorage).length || Object.keys(sessionStorage).length")
    expect(web).to_have_count(0)
    form.get_by_role("combobox").fill("联调")
    form.get_by_role("option").click()
    with page.expect_request(url + "/api/analyze") as request:
        start.click()
    assert request.value.post_data_json["centerPoiId"] == "CENTER"
    expect(mode).to_have_text("在线演示")
    expect(page.locator(".live-base iframe")).to_be_visible()
    site = page.locator(".site-card.selected")
    expect(site).to_contain_text("联调商铺")
    site.click()
    page.get_by_text("查看地点详情", exact=True).click()
    expect(page.locator(".online-detail")).to_contain_text("联调路 42 号")
    page.keyboard.press("Escape")
    mode.click()
    form.get_by_role("combobox").fill("配额演练")
    expect(form.locator(".online-area")).to_contain_text("配额已用尽")
    expect(mode).to_have_text("在线演示")
    form.get_by_role("combobox").blur()
    page.locator(".online-modes button").first.click()
    page.locator(".online-demo .primary").click()
    expect(mode).to_have_text("合成演示")
    expect(page.locator(".stats")).to_contain_text("+11")
    mode.click()
    credentials("js2")
    start.click()
    expect(mode).to_have_text("在线演示")
    assert check_status()["jsKey"] == "js2"
    page.context.clear_cookies()
    site.click()
    page.get_by_text("查看地点详情", exact=True).click()
    expect(mode).to_have_text("合成演示")
    expect(page.locator(".stats")).to_contain_text("+11")
    expect(page.locator(".sample.has-warning")).to_be_visible()
    mode.click()
    expect(form.get_by_role("alert")).to_contain_text("过期")
    credentials("js3")
    test.click()
    expect(form.locator(".online-checks")).to_contain_text("已核验 3")
    form.get_by_text("清除会话配置", exact=True).click()
    expect(start).to_be_disabled()
    expect(web).to_have_value("")
    assert not check_status()["live"]
    assert not errors, errors
    print("在线演示浏览器回归通过。已模拟高德服务及 JS 地图，未使用真实凭据。")


if __name__ == "__main__":
    if not (ROOT / "dist" / "amap.html").is_file():
        raise SystemExit("请先运行 npm run build。")
    with local_service() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        verify(browser.new_page(viewport={"width":1440, "height":900}, reduced_motion="reduce", service_workers="block"), origin)
        browser.close()
