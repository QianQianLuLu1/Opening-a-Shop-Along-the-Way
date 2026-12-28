"""Offline UI regression for POI detail, walking anchors and remeasurement."""
import json
from unittest.mock import patch

import httpx
from playwright.sync_api import expect, sync_playwright

if __package__:
    from . import check_online_ui as fixture
    from .check_v3_map import ADAPTER, LOCA
else:
    import check_online_ui as fixture
    from check_v3_map import ADAPTER, LOCA


original = fixture.upstream


def upstream(request):
    path, q = request.url.path, request.url.params
    if path == "/v5/place/detail" and q["id"] in ("SAMPLE", "SHOP1"):
        lng = 120.002 if q["id"] == "SAMPLE" else 120.003
        return httpx.Response(200, json={"status": "1", "pois": [dict(
            id=q["id"], name="联调商铺", location=f"{lng},30",
            navi=dict(entr_location=f"{lng+.00065:.6f},30.0001", exit_location=f"{lng+.0004:.6f},30.0005"),
            business=dict(brand="转角咖啡", rating="4.8", opentime_today="08:30-19:30"))]})
    if path == "/v5/place/around" and q.get("radius") == "500" and q["location"] != "120.002000,30.000000":
        assert q["location"] == "120.002400,30.000500"
        return httpx.Response(200, json={"status": "1", "pois": []})
    return original(request)


def verify(browser, origin):
    page = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce", service_workers="block")
    page.set_default_timeout(7500)
    errors, analyses = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def intercept(route):
        url = route.request.url
        if url.startswith(origin + "/"):
            if url == origin + "/api/analyze":
                analyses.append(route.request.post_data_json)
            return route.continue_()
        if url.startswith("https://webapi.amap.com/"):
            body = "(()=>{" + LOCA + "})()" if "/loca?" in url else fixture.SDK.replace("window.___onAPILoaded()", ADAPTER)
            return route.fulfill(content_type="application/javascript", body=body)
        errors.append("unexpected external request")
        route.abort()

    def click(label):
        page.get_by_role("button", name=label, exact=True).first.click()

    def details():
        click("查看地点详情")
        region = page.locator(".online-detail")
        for text in ("转角咖啡", "4.8 分", "08:30-19:30", "导航出口"):
            expect(region).to_contain_text(text)

    def choose(label, where):
        click(label)
        expect(page.locator(".poi-coordinate small")).to_contain_text(where)
        click("应用落点并重算")
        expect(page.locator(".anchor-confirm")).to_contain_text("消耗高德额度")

    def commit(button):
        with page.expect_response(origin + "/api/analyze") as response:
            click(button)
        data = json.loads(response.value.text().splitlines()[-1])["data"]
        expect(page.locator(".results")).to_have_attribute("aria-busy", "false")
        return data

    page.route("**/*", intercept)
    page.goto(origin + ("&" if "?" in origin else "?") + "workspace=1")
    page.locator(".sample").click()
    form = page.locator(".online-form")
    for label, value in [("Web 服务 Key", "web-ok"), ("JS API Key", "js-map"), ("JS 安全密钥", "security-js-map")]:
        form.get_by_label(label, exact=True).fill(value)
    form.locator(".online-toggle").click()
    form.get_by_label("检索半径（米）").fill("800")
    click("保存并开始分析")
    expect(page.locator(".sample")).to_have_text("在线演示")
    site = page.locator(".site-card.selected").first
    pin = page.locator(".mapview [data-point-id='A']")
    expect(pin).to_be_visible()
    original_x = pin.evaluate("el=>el.style.left")
    page.locator(".trace-button").first.click()
    click("应用这次复核")
    expect(page.locator(".results")).to_have_attribute("aria-busy", "false")
    site.click()
    click("记录等待与报价")
    record = page.locator(".field-dialog")
    record.get_by_label("月租报价（元）").fill("23500")
    record.get_by_label("等待时间（秒）").fill("8")
    record.get_by_label("现场备注").fill("南门实测")
    click("应用记录并重算")
    expect(site).to_contain_text("现场录入")
    site.click()
    expect(page.locator(".online-detail")).not_to_contain_text("营业时间")
    details()
    choose("导航入口", "120.002650, 30.000100")
    click("取消")
    assert len(analyses) == 1 and pin.evaluate("el=>el.style.left") == original_x

    # A failed change leaves the point and its previously reviewed route intact.
    choose("导航出口", "120.002400, 30.000500")
    page.route("**/api/analyze", lambda r: r.fulfill(status=502, json={"detail": "重新测距失败", "code": "network"}), times=1)
    click("确认并重算")
    expect(page.locator(".sample.has-warning")).to_be_visible()
    assert pin.evaluate("el=>el.style.left") == original_x
    page.locator(".trace-button").first.click()
    expect(page.get_by_role("group", name="已采用复核")).to_be_visible()
    page.keyboard.press("Escape")
    site.click()
    details()
    choose("导航出口", "120.002400, 30.000500")
    updated = commit("确认并重算")
    net, settings = updated["network"], updated["settings"]
    assert net["measured"]["A"] == "120.002400,30.000500" and net["sampled"]["A"]
    assert net["candidates"][0]["anchor"] == "exit" and net["candidates"][0]["poiId"] == "SAMPLE"
    assert settings["rents"]["A"] == 23500 and settings["waitSeconds"]["A"] == 8
    assert "A" in settings["observedSites"] and settings["fieldNotes"]["A"] == "南门实测"
    assert settings["reviews"] == []
    assert pin.evaluate("el=>el.style.left") != original_x
    with page.expect_request(origin + "/api/route") as walk:
        page.locator(".trace-button").first.click()
    dest = walk.value.post_data_json["points"][1]
    assert (dest["lng"], dest["lat"]) == (120.0024, 30.0005) and "poiId" not in dest
    click("关闭")

    def search():
        click("探索地点")
        click("执行地点检索")
        page.locator(".poi-results>button").first.click()
        details()
        for anchor, longitude in [("导航入口", 120.00365), ("POI 坐标", 120.003), ("导航出口", 120.0034)]:
            click(anchor)
            page.wait_for_function("""x=>document.querySelector('.live-base iframe').contentWindow.audit.active
                .some(it=>it.kind==='Marker' && it.options.position[0]===x)""", arg=longitude)
        expect(page.locator(".poi-coordinate small")).to_contain_text("120.003400, 30.000500")

    search()
    click("返回检索列表")
    expect(page.locator(".poi-results")).to_contain_text("4.8 分")
    click("本页筛选")
    page.get_by_label("筛选品牌").fill("转角咖啡")
    page.locator(".poi-results>button").first.click()
    expect(page.locator(".online-detail")).to_contain_text("08:30-19:30")
    expect(page.locator(".online-detail")).not_to_contain_text("查看地点详情")
    click("导航出口")
    click("加入候选")
    expect(page.locator("dialog[open]")).to_contain_text("120.003400, 30.000500")
    page.keyboard.press("Escape")
    search()
    saved = commit("加入已有店")["network"]
    assert saved["measured"]["S1"] == "120.003400,30.000500" and saved["stores"][0]["brand"] == "转角咖啡"
    page.locator(".mapview [data-point-id='S1']").press("Enter")
    details()
    choose("POI 坐标", "120.003000, 30.000000")
    restored = commit("确认并重算")["network"]
    assert restored["measured"]["S1"] == "120.003000,30.000000" and restored["stores"][0]["anchor"] == "poi"

    # Hold an already-read detail response past navigation to another result.
    # The next item must keep its own marker, rating and available anchors.
    click("探索地点")
    click("执行地点检索")
    page.locator(".poi-results>button").first.click()
    page.evaluate("""()=>{
        const original=window.fetch
        window.fetch=async (...args)=>{
            const response=await original(...args)
            if(!String(args[0]).endsWith('/api/amap/detail'))return response
            window.fetch=original
            const body=await response.text()
            await new Promise(resolve=>window.releaseDetail=resolve)
            return new Response(body)
        }
    }""")
    click("查看地点详情")
    page.wait_for_function("typeof window.releaseDetail==='function'")
    click("返回检索列表")
    click("下一页")
    expect(page.locator(".poi-results")).to_contain_text("2 店")
    page.locator(".poi-results>button").first.click()
    page.evaluate("()=>{window.releaseDetail();return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))}")
    expect(page.locator(".online-detail")).to_contain_text("4.7 分")
    expect(page.locator(".online-detail")).not_to_contain_text("转角咖啡")
    expect(page.get_by_role("button", name="导航出口", exact=True)).to_have_count(0)

    # Losing the session after selecting an anchor must not replace a valid
    # online result with the demo or drop the previous field records.
    click("关闭地点探索")
    pin.press("Enter")
    details()
    choose("POI 坐标", "120.002000, 30.000000")
    page.context.clear_cookies()
    click("确认并重算")
    expect(page.locator(".online-failure")).to_contain_text("原落点和方案已保留")
    expect(page.locator(".sample")).to_have_text("在线演示")
    page.locator(".results .choice-tabs button").last.click()
    expect(page.locator(".site-card[data-site-id='A']")).to_contain_text("现场录入")
    assert pin.evaluate("el=>el.style.left") != original_x
    assert not errors, errors
    page.close()
    print("PASS POI details, live search markers, store and candidate anchors, review invalidation and rollback")


if __name__ == "__main__":
    # Session expiration is a public-mode scenario. A local installation
    # deliberately restores its device credentials after cookie deletion.
    with patch.object(fixture.main, "PUBLIC_MODE", True), patch.object(fixture, "upstream", upstream), \
            fixture.local_service() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        try:
            verify(browser, origin)
        finally:
            browser.close()
