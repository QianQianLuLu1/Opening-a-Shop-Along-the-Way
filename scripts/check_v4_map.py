"""Offline browser checks for the interactive V4 review and field handoff.

Normal app code runs in Edge. The local service replaces its HTTP transport,
and the browser intercepts every off-origin request, including the JS SDK.
No account, location permission or installed map app is needed.
"""
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .check_online_ui import SDK, local_service
    from .check_v3_map import ADAPTER, LOCA
else:
    from check_online_ui import SDK, local_service
    from check_v3_map import ADAPTER, LOCA


NATIVE = r"""
A.LabelsLayer=class {
  constructor(options){this.options=options;this.kind='LabelsLayer'}
  add(rows){ensure(rows instanceof Array,'label array');s.labelCount=rows.length}
  clear(){s.labelCount=0}
}
A.LabelMarker=class {
  constructor({position}){pair(position)}
}
A.plugin=(names,done)=>{s.plugins=names;done()}
A.IndoorMap=class {
  constructor(options){this.options=options;this.kind='IndoorMap';this.events={}}
  on(event,handler){this.events[event]=handler}
  off(event,handler){if(this.events[event]===handler)delete this.events[event]}
  showIndoorMap(...args){
    s.indoor=args
    s.deliver=(event,building)=>{
      this.selected=building
      this.events[event]?.()
    }
  }
  getSelectedBuilding(){return this.selected}
  hide(){s.indoorHidden=true}
}
A.Map.prototype.zoomIn=()=>{s.zoomed=(s.zoomed||0)+1}
// Simulate fitting the three anchors on a narrow review map. No tile data.
A.Map.prototype.lngLatToContainer=([lng,lat])=>({
  x:innerWidth/2+(lng-120.002)*35000,y:innerHeight/2-(lat-30)*35000
})
"""


def walk_fixture(points):
    a, shop, b = [[p["lng"], p["lat"]] for p in points]
    crossing = [120.001, 30.0004]

    def leg(coords, seconds, label, instruction):
        return dict(path=coords, seconds=seconds, meters=95, checks=[label],
                    segments=[dict(path=coords, seconds=seconds, meters=95, label=label, instruction=instruction)])

    first = leg([a, crossing, shop], 130, "人行横道", "过街前观察信号灯")
    first["alternatives"] = [leg([a, [120.001, 29.999], shop], 150, "过街天桥", "沿天桥直行")]
    second = leg([shop, b], 160, "阶梯", "向东走下台阶")
    direct = leg([a, b], 90, "斜坡", "沿路直行")
    return dict(path=[a, crossing, shop, b], legs=[first, second], direct=direct, seconds=290, meters=190,
                steps=["过街前观察信号灯", "向东走下台阶"], warnings=[], tools=["Web · v5/direction/walking"])


def verify(browser, origin):
    page = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce",
                            service_workers="block")
    page.set_default_timeout(6000)
    errors = []
    calls = []
    route_requests = []
    trips = []
    direct_seconds = 90
    page.on("pageerror", lambda error: errors.append(str(error)))

    def intercept(r):
        url = r.request.url
        path = urlsplit(url).path
        if url.startswith(origin + "/"):
            if path in ("/api/route", "/api/trip", "/api/amap/detail"):
                calls.append(path)
            if path == "/api/route":
                route_requests.append(r.request.post_data_json)
                result = walk_fixture(r.request.post_data_json["points"])
                if direct_seconds == "unavailable":
                    return r.fulfill(status=502, json={"code": "network", "detail": "步行路线暂不可用"})
                if direct_seconds is None:
                    result["direct"] = None
                else:
                    result["direct"]["seconds"] = direct_seconds
                return r.fulfill(json=result)
            if path == "/api/amap/detail":
                return r.fulfill(json={"name": "联调商铺", "city": "杭州", "district": "上城",
                                       "address": "联调街", "category": "商铺",
                                       "indoor": {"cpid": "SAMPLE_MALL", "floor": 2, "truefloor": "F2"}})
            if path == "/api/trip":
                trips.append(r.request.post_data_json["points"])
                if len(trips) == 1:
                    return r.fulfill(json={"url": "https://amap.com.invalid/unsafe"})
                return r.fulfill(json={"url": "amapuri://workInAmap/create?polymericId=mock-trip"})
            return r.continue_()
        if url.startswith("https://webapi.amap.com/"):
            if "/loca?" in url:
                return r.fulfill(content_type="application/javascript", body="(()=>{" + LOCA + "})()")
            hook = "window.___onAPILoaded()"
            script = SDK.replace(hook, ADAPTER.replace(hook, NATIVE + hook))
            return r.fulfill(content_type="application/javascript", body=script)
        errors.append("unexpected external request")
        return r.abort()

    def click(name):
        page.get_by_role("button", name=name, exact=True).first.click()

    def audit(check):
        return page.evaluate("()=>{const a=document.querySelector('.live-base iframe').contentWindow.audit;"
                             "return " + check + "}")

    def check_layout():
        assert page.evaluate("""()=>{
            const map=document.querySelector('.mapview').getBoundingClientRect()
            const panel=document.querySelector('.route-workbench')
            const review=panel.getBoundingClientRect()
            const root=document.documentElement
            const floating=innerWidth>1000&&panel.classList.contains('collapsed')
            return (floating?review.height<=56&&review.width<=320:review.right<=map.left+2||review.top>=map.bottom-2) &&
                map.height>=160 && review.height>=42 && root.scrollWidth<=innerWidth &&
                !document.querySelector('dialog:modal')
        }""")

    page.route("**/*", intercept)
    page.goto(origin + ("&" if "?" in origin else "?") + "workspace=1")
    page.locator("nav button[data-view=lab]").first.click()
    click("M3-O8 经 C 的绕行证据")
    review = page.locator(".route-workbench")
    expect(review).to_be_visible()
    expect(review.locator(".route-summary")).to_contain_text("165 秒")
    expect(review.locator(".review-math")).to_contain_text("264 ＋ 124 − 223 ＝ 165")
    expect(review.locator(".review-trial")).to_contain_text("B + C → B + H")
    expect(review.locator("a[href*='amap.com']")).to_have_count(0)
    expect(review.locator(".field-links")).to_have_count(0)
    for w, h in [(1440, 900), (768, 900), (390, 844), (320, 640)]:
        page.set_viewport_size({"width": w, "height": h})
        check_layout()
        original = page.locator(".mapview").bounding_box()
        click("收起路线复核")
        check_layout()
        expanded = page.locator(".mapview").bounding_box()
        assert expanded["width"] > original["width"] or expanded["height"] > original["height"]
        click("放大地图")
        click("展开路线复核")
    assert not calls
    review.locator(".review-trial").click()
    expect(page.locator(".pivot-card")).to_contain_text("B + H")
    page.locator(".mobile-nav [data-nav=result]").click()
    click("撤销上一步")
    page.locator(".mobile-nav [data-nav=map]").click()
    expect(review).to_have_count(0)
    click("演示决策过程")
    expect(page.locator(".tour-main")).to_be_visible()
    page.locator(".mobile-nav [data-nav=map]").click()
    expect(page.get_by_role("button", name="添加点位", exact=True)).to_be_disabled()
    expect(page.locator(".mapview [data-point-id='C']")).to_be_disabled()
    click("放大地图")
    click("复位地图")
    click("探索地点")
    click("执行地点检索")
    page.locator(".poi-results>button").first.click()
    for action in ("加入候选", "加入已有店", "加入观察"):
        expect(page.get_by_role("button", name=action, exact=True)).to_be_disabled()
    click("关闭地点探索")
    page.locator(".mobile-nav [data-nav=chat]").click()
    click("看关键路线")
    click("在地图核对直达和经店路线")
    expect(review).to_be_visible()
    expect(review.locator(".review-trial")).to_have_count(0)
    expect(review.locator(".review-edit")).to_have_count(0)
    click("继续决策演示")
    expect(page.locator(".tour-main")).to_contain_text("哪条路决定了第二家店")
    click("退出演示")
    expect(page.get_by_role("button", name="添加点位", exact=True)).to_be_enabled()
    expect(page.locator(".mapview [data-point-id='C']")).to_be_enabled()
    assert not calls
    page.set_viewport_size({"width": 1440, "height": 900})
    page.locator(".sample").click()
    form = page.locator(".online-form")
    for label, value in [("Web 服务 Key", "web-ok"), ("JS API Key", "js-map"), ("JS 安全密钥", "security-js-map")]:
        form.get_by_label(label, exact=True).fill(value)
    form.locator(".online-toggle").click()
    form.get_by_label("检索半径（米）").fill("800")
    form.locator(".primary").click()
    expect(page.locator(".sample")).to_have_text("在线演示")
    expect(page.locator(".mapview")).to_have_attribute("data-loca", "ready")
    assert "IndoorMap" not in audit("a.calls") and not calls
    assert audit("a.labelCount") >= 1
    def enter_indoor():
        page.locator(".site-card.selected").first.click()
        click("查看地点详情")
        click("查看室内地图")
        expect(page.locator(".indoor-card")).to_be_visible()
        expect(page.locator(".mapview")).to_have_attribute("data-indoor", "loading")

    def expect_outdoor():
        expect(page.locator(".indoor-card")).to_have_count(0, timeout=11000)
        expect(page.locator(".mapview")).to_have_attribute("data-basemap", "3d")
        expect(page.locator(".mapview [data-point-id='A']")).to_be_visible()
        expect(page.locator(".topic-bar")).to_be_visible()
        assert audit("a.pitch===50 && a.rotation===-15 && a.labelCount>0")
        assert "IndoorMap" not in audit("a.active.map(x=>x.kind)")

    enter_indoor()
    # Dispatch or a completion without the requested building and floor is not proof.
    audit("a.deliver('complete',null)")
    audit("a.deliver('complete',{id:'OTHER',selectedFloor:2})")
    audit("a.deliver('complete',{id:'SAMPLE_MALL',selectedFloor:1})")
    expect(page.locator(".mapview")).to_have_attribute("data-indoor", "loading")
    audit("a.deliver('complete',{id:'SAMPLE_MALL',selectedFloor:2})")
    expect(page.locator(".mapview")).to_have_attribute("data-indoor", "ready")
    expect(page.locator(".indoor-card")).to_contain_text("F2")
    assert audit("a.indoor.slice(0,2)") == ["SAMPLE_MALL", 2]
    click("退出室内地图")
    expect_outdoor()
    enter_indoor()
    audit("a.deliver('error')")
    expect_outdoor()
    expect(page.get_by_text("室内图未能确认", exact=False).first).to_be_visible()
    enter_indoor()
    # No callback at all, including when the SDK never reports an error.
    expect_outdoor()
    audit("a.deliver('complete',{id:'SAMPLE_MALL',selectedFloor:2})")
    expect_outdoor()
    click("需求流向")
    page.locator(".scene-legend .legend-title button").click()
    page.locator(".scene-list>button").first.click()
    expect(review).to_contain_text("200 秒")
    expect(review).to_contain_text("人行横道")
    assert calls.count("/api/route") == 1
    assert route_requests[0]["compareDirect"] is True
    assert route_requests[0]["points"][1]["poiId"] == "SAMPLE"
    assert [p["name"] for p in route_requests[0]["points"]] == ["起点", "门店", "终点"]
    assert all(set(point) <= {"id", "name", "lng", "lat", "poiId", "indoor"}
               for point in route_requests[0]["points"]), "Do not submit rent or POI metadata to the route service"
    assert audit("a.active.filter(x=>x.kind==='Polyline').length") == 3
    click("放大地图")
    assert audit("a.zoomed") == 1
    review.locator(".review-check").first.click()
    assert audit("a.active.some(x=>x.options.zIndex===156)")
    click("显示整条路线")
    expect(review.locator(".review-check").first).to_have_attribute("aria-pressed", "false")
    assert audit("a.active.filter(x=>x.kind==='Polyline').length") == 3
    review.locator(".review-alternative").first.click()
    expect(review.get_by_role("button", name="应用这次复核")).to_be_disabled()
    click("显示整条路线")
    expect(review.get_by_role("button", name="应用这次复核")).to_be_enabled()
    assert not trips
    review.locator(".walk-links summary").click()
    hrefs = review.locator(".walk-pair a").evaluate_all("els=>els.map(e=>e.href)")
    assert len(hrefs) == 2
    first, second = [parse_qs(urlsplit(href).query) for href in hrefs]
    assert first["to"] == second["from"]
    assert all(q["mode"] == ["walk"] and "via" not in q and q["src"] and "key" not in q for q in (first, second))
    page.set_viewport_size({"width": 320, "height": 640})
    click("显示第 1 段步行二维码")
    expect(review.locator(".field-qr img")).to_be_in_viewport(ratio=0.99)
    assert review.locator(".field-qr img").get_attribute("src").startswith("data:image/png;base64,")
    click("生成高德实勘地图")
    expect(review.locator(".in-trip [role=alert]")).to_be_visible()
    expect(review.locator("a[href*='unsafe']")).to_have_count(0)
    assert all("rent" not in p for p in trips[0])
    click("生成高德实勘地图")
    expect(review.locator(".in-trip a")).to_have_attribute("href", "amapuri://workInAmap/create?polymericId=mock-trip")
    assert len(trips) == 2
    check_layout()
    page.keyboard.press("Escape")
    expect(review).to_have_count(0)
    expect(page.locator(".field-qr")).to_have_count(0)
    page.set_viewport_size({"width": 1440, "height": 900})
    page.locator("nav button[data-view=report]").first.click()
    expect(page.locator(".field-links")).to_be_visible()
    expect(page.locator(".field-qr")).to_have_count(0)
    assert len(trips) == 2
    page.locator("nav button[data-view=desk]").first.click()
    page.locator(".trace-button").first.click()
    expect(review).to_contain_text("200 秒")
    expect(page.locator(".stats")).to_contain_text("+1")
    with page.expect_response(origin + "/api/simulate") as simulation:
        click("应用这次复核")
    assert simulation.value.request.post_data_json["settings"]["reviews"] == [dict(
        exit="M1", site="A", office="O1", first=130, second=160, direct=90,
        coords="120.000000,30.000000|120.002000,30.000000|120.004000,30.000000")]
    assert simulation.value.json()["best"]["gain"] == 0
    expect(page.locator(".stats")).to_contain_text("+0")
    # Reopening a signed review is read-only. Keep the three baselines separate
    # through a failed refresh, a partial response and a successful new preview.
    page.locator(".trace-button").first.click()
    expect(review).to_have_attribute("aria-busy", "false")
    assert calls.count("/api/route") == 2, "Opening a saved review made an extra paid request"
    matrix = review.get_by_role("group", name="原始步行矩阵")
    saved = review.get_by_role("group", name="已采用复核")
    preview = review.get_by_role("group", name="本次预览")
    expect(matrix).to_contain_text("72 ＋ 72 − 72 ＝ 72")
    expect(saved).to_contain_text("130 ＋ 160 − 90 ＝ 200")
    expect(preview).to_have_count(0)
    expect(review.locator(".route-summary")).to_contain_text("已采用")
    expect(review.locator(".route-summary")).to_contain_text("200 秒")
    expect(review.locator(".review-apply")).to_have_count(0)
    assert audit("a.active.every(x=>x.kind!=='Polyline')")
    page.set_viewport_size({"width": 320, "height": 640})
    check_layout()
    expect(page.locator(".mapview .pin.waypoint")).to_have_count(3)
    expect(page.locator(".mapview .route-key")).to_contain_text("仅显示三处点位")
    expect(review.get_by_role("button", name="刷新高德路线")).to_be_in_viewport(ratio=0.99)
    direct_seconds = "unavailable"
    click("刷新高德路线")
    expect(review.locator(".review-error")).to_contain_text("步行路线暂不可用")
    expect(review.locator(".review-error")).to_be_in_viewport(ratio=0.99)
    assert calls.count("/api/route") == 3
    expect(saved).to_contain_text("130 ＋ 160 − 90 ＝ 200")
    expect(preview).to_have_count(0)
    expect(review.locator(".route-summary")).to_contain_text("200 秒")
    direct_seconds = None
    click("刷新高德路线")
    expect(preview).to_contain_text("缺少直达规划")
    expect(preview.locator(".review-math")).to_have_count(0)
    expect(review.locator(".route-summary")).to_contain_text("200 秒")
    expect(review.locator(".review-apply")).to_be_disabled()
    assert calls.count("/api/route") == 4
    direct_seconds = 130
    click("刷新高德路线")
    expect(preview).to_contain_text("130 ＋ 160 − 130 ＝ 160")
    expect(saved).to_contain_text("130 ＋ 160 − 90 ＝ 200")
    expect(matrix).to_contain_text("72 ＋ 72 − 72 ＝ 72")
    expect(review.locator(".route-summary")).to_contain_text("160 秒")
    expect(review.locator(".route-summary")).to_be_in_viewport(ratio=0.99)
    expect(page.locator(".mapview .route-key")).to_contain_text("经店路径")
    expect(review.locator(".review-apply")).to_be_enabled()
    assert calls.count("/api/route") == 5
    check_layout()
    assert review.locator(".review-scroll").evaluate("el=>el.scrollWidth<=el.clientWidth")
    page.keyboard.press("Escape")
    page.set_viewport_size({"width": 1440, "height": 900})
    expect(page.locator(".stats")).to_contain_text("+0")
    page.locator(".trace-button").first.click()
    expect(saved).to_contain_text("130 ＋ 160 − 90 ＝ 200")
    expect(preview).to_have_count(0)
    page.keyboard.press("Escape")
    click("撤销上一步")
    expect(page.locator(".stats")).to_contain_text("+1")
    assert calls.count("/api/route") == 5 and len(trips) == 2
    for direct_seconds, hint in [(None, "缺少直达规划"), (310, "经店比直达更快"), (901, "直达超过 15 分钟")]:
        page.locator(".trace-button").first.click()
        expect(review).to_contain_text(hint)
        expect(review.get_by_role("button", name="应用这次复核")).to_be_disabled()
        page.keyboard.press("Escape")
        expect(review).to_have_count(0)
    expect(page.locator(".stats")).to_contain_text("+1")
    assert not audit("a.errors") and not errors, errors
    page.close()
    print("PASS V4 responsive route review, tour, step focus, alternatives, apply + undo, indoor, QR and walking handoff")


if __name__ == "__main__":
    with local_service() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        try:
            verify(browser, origin)
        finally:
            browser.close()
