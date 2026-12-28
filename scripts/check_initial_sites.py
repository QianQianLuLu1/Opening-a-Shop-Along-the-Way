"""First-analysis imports and retries. Use a temporary loopback server and synthetic AMap only."""
import json
from pathlib import Path
import sys
from unittest.mock import patch

import httpx
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.check_online_ui import SDK, LOCA, local_service, providers, upstream


def places(request):
    query = request.url.params
    if request.url.path == "/v5/place/around":
        word = query.get("keywords")
        if word == "商业街":
            return httpx.Response(200, json={"status":"1", "pois":[
                {"id":"AUTO"+str(i), "name":f"补充商铺{i}", "location":f"120.00{i},30.001"}
                for i in range(1,8)]})
        if query.get("radius") == "500" or not word:
            return httpx.Response(200, json={"status":"1", "pois":[]})
    return upstream(request)


def verify(page, origin):
    errors, submitted = [], []
    page.set_default_timeout(6000)
    page.on("pageerror", lambda e:errors.append(str(e)))

    def intercept(route):
        url = route.request.url
        if url.startswith(origin+"/"):
            if url == origin+"/api/analyze":
                submitted.append(route.request.post_data_json)
                assert not {"jsKey","webKey","securityCode","apiKey","options"} & submitted[-1].keys()
                if len(submitted) == 1:
                    return route.fulfill(content_type="application/x-ndjson",
                        body=json.dumps({"code":"data","error":"模拟首次分析失败"})+"\n")
            if url in (origin+"/api/amap/config", origin+"/api/amap/test"):
                assert not {"stores","candidates","supplementCandidates"} & route.request.post_data_json.keys()
            return route.continue_()
        if url.startswith("https://webapi.amap.com/"):
            return route.fulfill(content_type="application/javascript", body=LOCA if "/loca?" in url else SDK)
        errors.append("意外外部请求")
        route.abort()

    page.route("**/*",intercept)
    page.goto(origin + ("&" if "?" in origin else "?") + "workspace=1")
    form = page.locator(".online-form")
    open_settings = page.get_by_role("button",name="设置",exact=True)
    start = form.get_by_role("button", name="保存并开始分析")
    def button(name):
        return form.get_by_role("button",name=name,exact=True)
    def cell(name):
        return form.get_by_label(name,exact=True)
    def credentials(secret):
        cell("Web 服务 Key").fill("web-ok")
        cell("JS API Key").fill("js1")
        cell("JS 安全密钥").fill(secret)
    def upload(kind,csv):
        section=form.locator(".own-list."+kind)
        section.locator("input[type=file]").set_input_files({
            "name":"sample.csv","mimeType":"text/csv","buffer":csv.encode("utf8")})
        return section.locator(".site-import-result")

    open_settings.click()
    credentials("incorrect")
    form.locator(".online-toggle").click()
    cell("检索半径（米）").fill("800")
    form.locator(".sites-toggle").click()
    expect(form.get_by_role("link", name="下载已有门店模板")).to_have_attribute("download","已有门店.csv")
    expect(form.get_by_role("link", name="下载候选点模板")).to_have_attribute("download","候选点.csv")
    for label, header in [("已有门店","name,lng,lat"),("候选点","name,lng,lat,rent")]:
        with page.expect_download() as download:
            form.get_by_role("link", name="下载"+label+"模板").click()
        assert download.value.path().read_text(encoding="utf-8-sig").strip()==header
    expect(upload("stores","name,lng,lat\n"+"超"*34000)).to_contain_text("100 KB")
    expect(upload("stores","name,lng,lat\n"+"店,120,30\n"*41)).to_contain_text("40 行")
    expect(upload("candidates","name,lng,lat\n"+"店,120,30\n"*21)).to_contain_text("20 行")
    expect(upload("stores","name,lng,lat\n旧店,120.001,30\n")).to_contain_text("已载入 1 行")
    expect(upload("stores","name,lng,lat\n错误,999,30\n")).to_contain_text("第 2 行")
    expect(cell("S1 名称")).to_have_value("旧店")
    expect(upload("candidates","name,lng,lat,rent\n旧店,120.0010001,30,23\n")).to_contain_text("重复")
    expect(upload("candidates","name,lng,lat,rent\n新店甲,120.002,30,0\n新店乙,120.003,30,\n")).to_contain_text("已载入 2 行")
    expect(upload("candidates","name,lng,lat,rent\n坏租金,120,30,1.111\n")).to_contain_text("两位小数")
    expect(cell("A 名称")).to_have_value("新店甲")
    button("添加候选点").click()
    expect(start).to_be_disabled()
    for key,value in (("名称","新店丙"),("经度","120.005"),("纬度","30"),("月租（元）","12345.67")):
        cell("C "+key).fill(value)
    expect(start).to_be_enabled()
    button("添加已有门店").click()
    button("删除 S2").click()
    cell("月租假设（元／店）").fill("21000")
    cell("用高德自动补充候选点").check()
    expect(form.locator(".quota-hint")).to_contain_text("21 次请求")
    for width in (390,320,1440):
        page.set_viewport_size(dict(width=width,height=850))
        assert form.evaluate("(f)=>f.scrollWidth<=f.clientWidth+1"),width
    cell("分析业态").select_option("tea")
    expect(form.locator(".own-row")).to_have_count(0)
    cell("分析业态").select_option("coffee")
    expect(cell("A 名称")).to_have_value("新店甲")
    cell("城市").fill("上海")
    expect(form.locator(".own-row")).to_have_count(0)
    cell("城市").fill("杭州")
    expect(cell("C 名称")).to_have_value("新店丙")
    assert not submitted
    start.click()
    expect(page.locator(".online-failure")).to_contain_text("模拟首次分析失败")
    request = submitted[0]
    assert request["supplementCandidates"] and "network" not in request
    assert [r["rent"] for r in request["candidates"]]==[0,21000,12345.67]
    assert request["stores"][0]["id"]=="S1"
    open_settings.click()
    expect(cell("B 名称")).to_have_value("新店乙")
    start.click()
    expect(page.locator(".online-failure")).to_contain_text("安全密钥")
    open_settings.click()
    expect(cell("C 名称")).to_have_value("新店丙")
    button("更换密钥").click()
    credentials("security-js1")
    with page.expect_response(origin+"/api/analyze") as response:
        start.click()
    net=json.loads(response.value.text().splitlines()[-1])["data"]["network"]
    assert [p["id"] for p in net["candidates"]]==list("ABCDEFGH")
    assert len(net["stores"])==1
    assert len(submitted)==3 and submitted[0]==submitted[1]==submitted[2]
    expect(page.locator(".sample")).to_have_text("在线演示")
    open_settings.click()
    form.locator(".sites-toggle").click()
    expect(form.locator(".own-row")).to_have_count(0)
    button("添加候选点").click()
    button("清空候选点").click()
    expect(form.locator(".own-row")).to_have_count(0)
    expect(upload("candidates","name,lng,lat\n单独测算,120.002,30\n")).to_contain_text("已载入 1 行")
    expect(cell("用高德自动补充候选点")).not_to_be_checked()
    with page.expect_response(origin+"/api/analyze") as response:
        start.click()
    net=json.loads(response.value.text().splitlines()[-1])["data"]["network"]
    assert not submitted[-1]["supplementCandidates"] and not submitted[-1]["stores"]
    assert [(p["name"],p["rent"]) for p in net["candidates"]]==[("单独测算",21000)]
    expect(page.locator(".results")).to_have_attribute("aria-busy","false")
    assert not errors,errors
    print("首次分析自有点位回归通过。已验证 CSV、手填、估算、隔离、补充、失败重试和成功清除。")


if __name__ == "__main__":
    with local_service() as url, patch.object(providers,"_client",lambda:httpx.AsyncClient(
            transport=httpx.MockTransport(places))), sync_playwright() as pw:
        browser=pw.chromium.launch(channel="msedge",headless=True)
        try:
            verify(browser.new_page(viewport=dict(width=1440,height=900),service_workers="block",
                                    locale="zh-CN",reduced_motion="reduce"),url)
        finally:
            browser.close()
