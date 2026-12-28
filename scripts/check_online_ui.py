"""Offline Playwright regression for the production frontend and FastAPI.

Run after npm run build. All keys, place names and responses are fixtures.
"""
from contextlib import contextmanager
import json
from pathlib import Path
import sys
import tempfile
from unittest.mock import AsyncMock, patch

import httpx
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
with patch("dotenv.load_dotenv"):
    from server import amap, amap_config, llm_transport, main, providers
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
        tempfile.TemporaryDirectory() as data_dir,
        patch.dict("os.environ", SHUNLU_DATA_DIR=data_dir),
    ):
        main.reset_local()
        try:
            with serve_locally(main.app) as origin:
                yield origin
        finally:
            main.reset_local()


def verify_model_settings(page, url):
    """Exercise the real UI, credentials session and chat against an offline model."""
    calls = []

    async def upstream_model(base, key, payload):
        assert base == "https://chat.example/v1"
        calls.append(payload["model"])
        assert "network" not in payload["messages"][1]["content"]
        return httpx.Response(200 if key == "fixture-secret" else 401, request=httpx.Request("POST", base),
                              json={"choices": [{"message": {"content": '{"count":1}'}}]})

    with patch.object(llm_transport, "post_chat", upstream_model):
        page.set_default_timeout(5000)
        page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(url + "/") else r.abort())
        page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
        settings = page.get_by_role("button", name="设置", exact=True)
        settings.click()
        expect(page.get_by_role("dialog", name="设置")).to_be_visible()
        expect(page.get_by_role("tab", name="高德地图")).to_have_attribute("aria-selected", "true")
        assistant = page.get_by_role("tab", name="选址助手")
        assistant.click()
        form = page.locator(".model-form")
        select = form.get_by_label("模型服务商")
        key = form.get_by_label("API Key", exact=True)
        base = form.get_by_label("Base URL", exact=True)
        model = form.get_by_label("模型名称", exact=True)
        probe = form.get_by_role("button", name="测试连接")
        save = form.get_by_role("button", name="保存配置")
        expect(model).to_have_value("qwen-plus")
        expect(save).to_be_disabled()
        key.fill("fixture-secret")
        expect(key).to_have_attribute("type", "password")
        form.get_by_role("button", name="显示API Key").click()
        expect(key).to_have_attribute("type", "text")
        select.select_option("deepseek")
        expect(key).to_have_value("")
        expect(model).to_have_value("deepseek-chat")
        select.select_option("openai")
        expect(base).to_have_value("https://api.openai.com/v1")
        select.select_option("custom")
        base.fill("http://localhost")
        model.fill("custom-A")
        key.fill("fixture-secret")
        probe.click()
        expect(base).to_have_attribute("aria-invalid", "true")
        base.fill("https://chat.example/v1")
        expect(key).to_have_value("")
        key.fill("incorrect")
        probe.click()
        expect(form.get_by_role("alert")).to_contain_text("API Key")
        key.fill("fixture-secret")
        probe.click()
        expect(form.get_by_role("status")).to_contain_text("连接测试通过")
        assert not page.request.get(url+"/api/status").json()["llm"]
        save.click()
        expect(form.locator(".online-current")).to_contain_text("custom-A")
        expect(key).to_have_count(0)
        assert "fixture-secret" not in page.request.get(url+"/api/status").text()
        assert not page.evaluate("document.cookie.includes('shunlu_llm') || localStorage.length || sessionStorage.length")
        page.keyboard.press("Escape")
        page.reload()
        shortcut = page.locator(".composer .model-shortcut")
        expect(shortcut).to_contain_text("custom-A")
        page.locator(".composer textarea").fill("采用小规模扩张计划")
        page.locator(".send").click()
        expect(page.locator(".count .stepper")).to_contain_text("1 家")
        assert calls == ["custom-A"]*3
        shortcut.click()
        expect(assistant).to_have_attribute("aria-selected", "true")
        form.get_by_role("button", name="更换密钥").click()
        expect(key).to_have_value("")
        form.get_by_role("button", name="清除配置", exact=True).click()
        expect(form).to_contain_text("当前使用本地分析")
        page.keyboard.press("Escape")
        expect(shortcut).to_contain_text("本地分析")
        for width in (1440, 1280, 1121, 1024, 1001, 768, 411, 391, 390, 320):
            page.set_viewport_size({"width": width, "height": 800})
            expect(settings).to_be_visible()
            assert page.locator("header.top").evaluate("(el)=>el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1"), width
            if width > 730:
                assert page.locator(".top .brand").bounding_box()["height"] < 45, width
            settings.click()
            assistant.click()
            expect(key).to_be_visible()
            assert form.evaluate("(el)=>el.scrollWidth <= el.clientWidth + 1"), width
            page.keyboard.press("Escape")
        page.set_viewport_size({"width": 1280,"height": 820})
        expect(settings.locator("span")).to_be_visible()
        shortcut.click()
        key.fill("fixture-discard")
        page.evaluate("""()=>{document.querySelector('.modal-head button').click()
            queueMicrotask(()=>document.querySelector('.model-shortcut').click())}""")
        expect(key).to_have_value("")
        page.close()
        print("设置与选址助手回归通过，已验证模型配置、测试、对话、清除与窄屏布局。")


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
    page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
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
    form.get_by_role("combobox",name="商圈或地标").fill("联调")
    form.get_by_role("listbox", name="高德地点联想").get_by_role("option").click()
    with page.expect_request(url + "/api/analyze") as request:
        start.click()
    assert request.value.post_data_json["centerPoiId"] == "CENTER"
    expect(mode).to_have_text("在线演示")
    expect(page.locator(".live-base iframe")).to_be_visible()
    # Changing only the assistant must leave the authorized map and its data in place.
    iframe = page.locator(".live-base iframe").element_handle()
    before = check_status()["amap"]
    page.get_by_role("button", name="设置", exact=True).click()
    page.get_by_role("tab", name="选址助手").click()
    model_form = page.locator(".model-form")
    model_form.get_by_label("API Key", exact=True).fill("fixture-model")
    model_form.get_by_role("button", name="保存配置").click()
    expect(model_form.locator(".online-current")).to_contain_text("qwen-plus")
    assert check_status()["amap"] == before
    model_form.get_by_role("button", name="清除配置", exact=True).click()
    expect(model_form).to_contain_text("当前使用本地分析")
    page.keyboard.press("Escape")
    expect(mode).to_have_text("在线演示")
    assert iframe.evaluate("el=>el.isConnected") and check_status()["amap"] == before
    site = page.locator(".site-card.selected")
    expect(site).to_contain_text("联调商铺")
    site.click()
    page.get_by_text("查看地点详情", exact=True).click()
    expect(page.locator(".online-detail")).to_contain_text("联调路 42 号")
    page.keyboard.press("Escape")
    mode.click()
    form.get_by_role("combobox",name="商圈或地标").fill("配额演练")
    expect(form.locator(".online-area")).to_contain_text("配额已用尽")
    expect(mode).to_have_text("在线演示")
    form.get_by_role("combobox",name="商圈或地标").blur()
    page.locator(".online-modes button").first.click()
    page.locator(".online-demo .primary").click()
    expect(mode).to_have_text("合成演示")
    expect(page.locator(".stats")).to_contain_text("+11")
    mode.click()
    # Verify the cookie-expiry path under browser storage; local storage keeps a copy otherwise.
    page.locator(".storage-choice .storage-options button[role=radio]").nth(1).click()
    page.locator(".storage-choice .storage-confirm button").first.click()
    expect(page.locator(".storage-choice .storage-options button[role=radio]").nth(1)).to_have_attribute("aria-checked", "true")
    credentials("js2")
    start.click()
    expect(mode).to_have_text("在线演示")
    assert check_status()["jsKey"] == "js2"
    page.context.clear_cookies()
    page.evaluate("()=>localStorage.clear()")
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
    form.get_by_text("清除配置", exact=True).click()
    expect(start).to_be_disabled()
    expect(web).to_have_value("")
    assert not check_status()["live"]
    assert not errors, errors
    print("在线演示浏览器回归通过。已模拟高德服务及 JS 地图，未使用真实凭据。")


def verify_key_storage(page, url):
    errors = []
    page.set_default_timeout(8000)

    def intercept(route):
        target = route.request.url
        if target.startswith(url + "/"):
            return route.continue_()
        if target.startswith("https://webapi.amap.com/"):
            return route.fulfill(content_type="application/javascript", body=LOCA if "/loca?" in target else SDK)
        errors.append("意外的外部请求")
        route.abort()

    def sdk_route(route):
        target = route.request.url
        if target.startswith(url + "/"):
            return route.continue_()
        if target.startswith("https://webapi.amap.com/"):
            return route.fulfill(content_type="application/javascript", body=LOCA if "/loca?" in target else SDK)
        route.abort()

    page.route("**/*", intercept)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
    settings = page.get_by_role("button", name="设置", exact=True)
    settings.click()
    expect(page.get_by_role("dialog", name="设置")).to_be_visible()
    tab_amap = page.get_by_role("tab", name="高德地图")
    tab_model = page.get_by_role("tab", name="选址助手")
    expect(tab_amap).to_have_attribute("aria-selected", "true")
    form = page.locator(".online-form")
    choice = page.locator(".storage-choice")
    local_radio = choice.locator(".storage-options button[role=radio]").nth(0)
    browser_radio = choice.locator(".storage-options button[role=radio]").nth(1)

    form.get_by_label("Web 服务 Key", exact=True).fill("web-ok")
    form.get_by_label("JS API Key", exact=True).fill("js-storage")
    form.get_by_label("JS 安全密钥", exact=True).fill("security-js-storage")
    form.get_by_role("button", name="测试连接").click()
    expect(form.locator(".online-checks")).to_contain_text("已核验 3")
    expect(choice).to_be_visible()
    expect(choice).to_contain_text("密钥保存方式")
    expect(local_radio).to_contain_text("本机保存")
    expect(browser_radio).to_contain_text("浏览器缓存")
    expect(local_radio).to_have_attribute("aria-checked", "true")
    expect(browser_radio).to_have_attribute("aria-checked", "false")
    assert page.evaluate("""()=>Object.keys(localStorage).every(k=>
        k!=='shunlu.key-storage.v1'&&!k.startsWith('shunlu.amap-keys')&&!k.startsWith('shunlu.llm-keys'))""")
    assert page.request.get(url + "/api/status").json()["amap"]["persisted"] is True

    page.keyboard.press("Escape")
    page.reload()
    settings.click()
    expect(form.locator(".online-current")).to_contain_text("本机已保存")
    expect(local_radio).to_have_attribute("aria-checked", "true")

    browser = page.context.browser
    second = browser.new_context(viewport={"width": 1280, "height": 900}, reduced_motion="reduce", service_workers="block")
    try:
        other = second.new_page()
        other.route("**/*", sdk_route)
        other.goto(url + ("&" if "?" in url else "?") + "workspace=1")
        other.get_by_role("button", name="设置", exact=True).click()
        expect(other.locator(".online-form .online-current")).to_contain_text("本机已保存")
        expect(other.locator(".online-form .primary")).to_be_enabled()
        expect(other.locator(".storage-choice .storage-options button[role=radio]").first).to_have_attribute("aria-checked", "true")
        other.close()
    finally:
        second.close()

    tab_model.click()
    model_form = page.locator(".model-form")
    model_form.get_by_label("Base URL", exact=True).fill("https://chat.example/v1")
    model_form.get_by_label("模型名称", exact=True).fill("custom-A")
    model_form.get_by_label("API Key", exact=True).fill("fixture-secret")
    model_form.get_by_role("button", name="保存配置").click()
    expect(model_form.locator(".online-current")).to_contain_text("custom-A")
    expect(model_form.locator(".online-current")).to_contain_text("本机已保存")
    expect(choice.locator(".storage-options button[role=radio]").first).to_have_attribute("aria-checked", "true")
    tab_amap.click()
    expect(form.locator(".online-current")).to_contain_text("本机已保存")
    tab_model.click()
    model_form.get_by_role("button", name="清除配置", exact=True).click()
    expect(model_form).to_contain_text("当前使用本地分析")
    status = page.request.get(url + "/api/status").json()
    assert status["amap"]["persisted"] is True and status["llmConfig"]["persisted"] is False
    tab_amap.click()
    expect(form.locator(".online-current")).to_contain_text("本机已保存")

    browser_radio.click()
    confirm = choice.locator(".storage-confirm")
    expect(confirm).to_be_visible()
    expect(confirm).to_contain_text("明文保存在当前浏览器的本地存储中")
    confirm.get_by_role("button", name="取消").click()
    expect(confirm).to_have_count(0)
    expect(local_radio).to_have_attribute("aria-checked", "true")
    browser_radio.click()
    choice.locator(".storage-confirm button").first.click()
    expect(browser_radio).to_have_attribute("aria-checked", "true")
    expect(form.locator(".online-current")).to_contain_text("浏览器缓存")
    assert page.evaluate("()=>localStorage.getItem('shunlu.key-storage.v1')") == "browser"
    stored_amap = page.evaluate("()=>JSON.parse(localStorage.getItem('shunlu.amap-keys.v1'))")
    assert stored_amap["webKey"] == "web-ok" and stored_amap["jsKey"] == "js-storage"
    assert page.request.get(url + "/api/status").json()["amap"]["persisted"] is False

    main.sessions = amap_config.Sessions()
    main.model_sessions = amap_config.Sessions()
    main.reset_local()
    page.keyboard.press("Escape")
    page.reload()
    settings.click()
    expect(form.locator(".online-current")).to_contain_text("浏览器缓存")
    restored = page.request.get(url + "/api/status").json()
    assert restored["amap"]["source"] == "session" and restored["amap"]["persisted"] is False and restored["live"]
    expect(choice.locator(".storage-options button[role=radio]").nth(1)).to_have_attribute("aria-checked", "true")

    third = browser.new_context(viewport={"width": 1280, "height": 900}, reduced_motion="reduce", service_workers="block")
    try:
        fresh = third.new_page()
        fresh.route("**/*", sdk_route)
        fresh.goto(url + ("&" if "?" in url else "?") + "workspace=1")
        assert fresh.request.get(url + "/api/status").json()["live"] is False
        fresh.get_by_role("button", name="设置", exact=True).click()
        expect(fresh.locator(".online-form .online-current")).to_have_count(0)
        expect(fresh.locator(".storage-choice")).to_have_count(0)
        fresh.close()
    finally:
        third.close()

    state = {"fail": True}

    def fail_mode(route):
        if state["fail"]:
            state["fail"] = False
            return route.fulfill(status=503, json={"code": "storage",
                                                   "detail": "无法写入本机密钥文件，请检查目录权限后重试。"})
        return route.continue_()

    page.route(url + "/api/storage/mode", fail_mode)
    local_radio.click()
    expect(choice.locator(".notice[role=alert]")).to_contain_text("无法写入本机密钥文件")
    expect(browser_radio).to_have_attribute("aria-checked", "true")
    expect(local_radio).to_have_attribute("aria-checked", "false")
    assert page.evaluate("()=>localStorage.getItem('shunlu.key-storage.v1')") == "browser"
    assert page.request.get(url + "/api/status").json()["amap"]["persisted"] is False
    page.unroute(url + "/api/storage/mode", fail_mode)
    local_radio.click()
    expect(local_radio).to_have_attribute("aria-checked", "true")
    expect(form.locator(".online-current")).to_contain_text("本机已保存")
    assert page.evaluate("()=>localStorage.getItem('shunlu.key-storage.v1')") is None
    assert page.evaluate("()=>localStorage.getItem('shunlu.amap-keys.v1')") is None
    assert page.evaluate("()=>localStorage.getItem('shunlu.llm-keys.v1')") is None
    assert page.request.get(url + "/api/status").json()["amap"]["persisted"] is True

    fourth = browser.new_context(viewport={"width": 1280, "height": 900}, reduced_motion="reduce", service_workers="block")
    try:
        local_page = fourth.new_page()
        local_page.route("**/*", sdk_route)
        local_page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
        local_page.get_by_role("button", name="设置", exact=True).click()
        expect(local_page.locator(".online-form .online-current")).to_contain_text("本机已保存")
        expect(local_page.locator(".online-form .primary")).to_be_enabled()
        local_page.close()
    finally:
        fourth.close()

    form.get_by_role("button", name="清除配置", exact=True).click()
    cleared = page.request.get(url + "/api/status").json()
    assert cleared["live"] is False and cleared["amap"]["persisted"] is False
    expect(page.locator(".storage-choice")).to_have_count(0)

    blocked = browser.new_context(viewport={"width": 1024, "height": 800}, reduced_motion="reduce", service_workers="block")
    try:
        blocked.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new DOMException('blocked','SecurityError')}});")
        blocked_page = blocked.new_page()
        blocked_page.route("**/*", sdk_route)
        blocked_page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
        blocked_page.get_by_role("button", name="设置", exact=True).click()
        blocked_form = blocked_page.locator(".online-form")
        blocked_form.get_by_label("Web 服务 Key", exact=True).fill("web-ok")
        blocked_form.get_by_label("JS API Key", exact=True).fill("js-blocked")
        blocked_form.get_by_label("JS 安全密钥", exact=True).fill("security-js-blocked")
        blocked_form.get_by_role("button", name="测试连接").click()
        expect(blocked_form.locator(".online-checks")).to_contain_text("已核验 3")
        blocked_choice = blocked_page.locator(".storage-choice")
        expect(blocked_choice).to_be_visible()
        expect(blocked_choice).to_contain_text("当前浏览器禁用了本地存储，仅可使用本机保存。")
        expect(blocked_choice.locator(".storage-options button[role=radio]").nth(1)).to_be_disabled()
        expect(blocked_choice.locator(".storage-options button[role=radio]").first).to_have_attribute("aria-checked", "true")
        blocked.request.delete(url + "/api/amap/config")
        blocked_page.close()
    finally:
        blocked.close()

    assert not errors, errors
    print("密钥保存方式回归通过：默认本机保存、跨浏览器恢复、双方向迁移、失败回滚、清除与禁用本地存储均已验证。")


if __name__ == "__main__":
    if not (ROOT / "dist" / "amap.html").is_file():
        raise SystemExit("请先运行 npm run build。")
    with local_service() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        verify_model_settings(browser.new_page(viewport={"width":1440, "height":900}, reduced_motion="reduce", service_workers="block"), origin)
        verify(browser.new_page(viewport={"width":1440, "height":900}, reduced_motion="reduce", service_workers="block"), origin)
        verify_key_storage(browser.new_page(viewport={"width":1440, "height":900}, reduced_motion="reduce", service_workers="block"), origin)
        browser.close()
