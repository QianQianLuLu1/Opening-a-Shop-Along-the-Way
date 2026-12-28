"""V4 judging path. Never start a live analysis during an offline browser check."""
from pathlib import Path
import argparse
import re
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright


def verify(browser, url, shots=None):
    file = url.startswith("file:")
    page = browser.new_page(viewport={"width":1440,"height":900},offline=file,reduced_motion="reduce",
                            service_workers="block",locale="zh-CN")
    page.set_default_timeout(4200)
    errors, remote = [], []
    page.on("pageerror",lambda exc:errors.append(str(exc)))
    testing_failure = False
    def console(msg):
        if msg.type != "error":
            return
        # The exercise below deliberately serves one 503 to this endpoint.
        if (testing_failure and "503" in msg.text and
                urlparse(msg.location.get("url","")).path == "/api/simulate"):
            return
        errors.append(msg.text)
    page.on("console",console)
    def protect(route):
        parsed=urlparse(route.request.url)
        if parsed.scheme in ("http","https") and (file or parsed.hostname not in ("localhost","127.0.0.1")):
            remote.append(parsed.hostname)
            return route.abort()
        return route.continue_()
    page.route("**/*",protect)
    page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
    expect(page.locator(".stats")).to_contain_text("+17")
    page.wait_for_function("document.querySelector('.brand img')?.naturalWidth > 0")
    if file:
        expect(page.locator(".brand img")).to_have_attribute("src",re.compile("^data:image/"))
    button=lambda title:page.get_by_role("button",name=title,exact=True)
    def shot(name):
        if shots:
            page.wait_for_timeout(270)
            page.screenshot(path=shots/(name+".png"))
    def plan(ids,gain):
        expect(page.locator(".results")).to_have_attribute("aria-busy","false")
        expect(page.locator('.strategy-pair [aria-pressed=true] strong')).to_have_text(ids)
        expect(page.locator('.stats')).to_contain_text("+"+str(gain))
    def ask(text):
        page.get_by_label("询问选址助手").fill(text)
        button("发送").click()
        expect(button("发送")).to_be_enabled()
    shot("01-工作台")
    panel=page.locator('.pivot-card').first
    # Explicitly choosing zero keeps the old-store baseline and individual
    # candidates available while retiring the previous critical-route probe.
    def existing_only():
        expect(page.locator(".results")).to_have_attribute("aria-busy", "false")
        expect(page.locator(".opening-answer")).to_contain_text("已有门店覆盖 7")
        expect(page.locator(".bar-labels")).to_contain_text("已有 7")
        expect(page.locator(".stats")).to_contain_text("+0")
        expect(page.locator(".stats")).to_contain_text("新增月租0")
        expect(page.locator(".existing-site")).to_have_count(3)
        expect(button("减少门店")).to_be_disabled()
        expect(panel).to_have_count(0)

    ask("C 店排队 15 秒")
    expect(panel).to_contain_text("等待 15 秒")
    button("减少门店").click()
    expect(page.locator(".stepper b")).to_have_text("1 家")
    button("减少门店").click()
    existing_only()
    button("增加门店").click()
    expect(page.locator(".stepper b")).to_have_text("1 家")
    expect(panel).to_be_visible()
    button("更多条件").click()
    count = page.get_by_label("最多开店数")
    expect(count).to_have_attribute("min", "0")
    expect(count).to_have_attribute("max", "4")
    count.fill("0")
    button("应用并重算").click()
    existing_only()
    button("撤销上一步").first.click()
    expect(page.locator(".stepper b")).to_have_text("1 家")
    ask("最多开 0 家")
    existing_only()
    expect(page.locator(".reply-text").last).to_contain_text("新增月租 0 元")
    page.locator(".choice-tabs button").filter(has_text="候选点位").click()
    expect(page.locator(".site-list .site-card")).to_have_count(8)
    button("已有覆盖").click()
    existing_only()
    button("方案对比").click()
    expect(page.get_by_role("dialog")).to_contain_text("开店上限为 0 家")
    button("核对已有覆盖").click()
    expect(page.locator(".in-traces")).to_contain_text("已有店绕行")
    page.locator(".in-filters button").filter(has_text="已有覆盖").click()
    page.locator(".in-traces .in-route").first.click()
    expect(page.locator(".route-workbench")).to_be_visible()
    page.keyboard.press("Escape")
    button("查看决策报告").click()
    expect(page.locator(".in-paper")).to_contain_text("新增月租 0 元")
    with page.expect_download() as download:
        button("下载报告").click()
    exported = download.value.path().read_text("utf-8-sig")
    assert "已有门店覆盖 7" in exported and "新增月租 0 元" in exported
    assert "请核查预算" not in exported
    button("选址工作台").click()
    page.locator('.chat .side-title [aria-label="恢复杭州示例"]').click()
    plan("B + C",17)

    def compare_offers(width):
        button("比较等待与报价").click()
        dialog=page.get_by_role("dialog",name="等待与报价试算表")
        expect(dialog.locator("td button")).to_have_count(9)
        expect(dialog).to_contain_text("整元月租上限为 22,999 元")
        dialog.get_by_role("button",name="等待 16 秒，月租 23,000 元，B + H",exact=True).click()
        expect(dialog.locator(".offer-choice")).to_contain_text("36.3 秒")
        shot("报价对照-"+str(width))
        dialog.get_by_role("button",name="等待 16 秒，月租 22,999 元，B + C",exact=True).click()
        expect(dialog.locator(".offer-choice")).to_contain_text("50,999 元")
        assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        if width==1440:
            button("应用这组条件").click()
            plan("B + C",16)
            expect(page.locator(".stats")).to_contain_text("50,999")
            button("撤销上一步").first.click()
            plan("B + C",17)
        else:
            page.keyboard.press("Escape")
            expect(dialog).not_to_be_visible()
    compare_offers(1440)
    expect(panel).to_contain_text("165 秒")
    expect(panel).to_contain_text("江锦路 C 口")
    panel.get_by_role("button",name="试算等待 16 秒").click()
    plan("B + H",16)
    expect(panel).to_contain_text("181 秒")
    expect(panel).to_contain_text("22,999")
    changes=page.locator(".change-summary")
    expect(changes).to_contain_text("每月少付 6,000 元")
    changes.locator("summary").click()
    expect(changes.locator("[data-change=lost]")).to_have_count(3)
    expect(changes.locator("[data-change=gained]")).to_have_count(2)
    changes.get_by_role("button",name=re.compile("失去.*江锦路 C 口.*平安金融中心")).click()
    expect(page.locator(".route-workbench")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(".route-workbench")).not_to_be_visible()
    changes.locator("summary").click()
    shot("02-推荐变化")
    button("撤销上一步").first.click()
    plan("B + C",17)
    ask("C 店排队 15 秒")
    plan("B + C",17)
    # Undo should restore the conversational target as well as the numbers.
    ask("H 店排队 10 秒")
    ask("撤销")
    plan("B + C",17)
    expect(panel).to_contain_text("等待 15 秒")
    ask("再多等一秒呢")
    plan("B + H",16)
    expect(page.locator('.reply-text').last).to_contain_text("江锦路 C 口")
    ask("为什么换店了？")
    expect(page.locator('.reply-text').last).to_contain_text("6,000")
    ask("租金谈到 23,000 元")
    plan("B + H",16)
    expect(changes).to_contain_text("36.3 秒")
    expect(changes).to_contain_text("54.8 秒")
    ask("C 店月租降到 22999 元")
    plan("B + C",16)
    expect(page.locator(".stats")).to_contain_text("50,999")
    ask("撤销")
    plan("B + H",16)
    ask("C 店月租降到 22999.99 元")
    plan("B + C",16)
    expect(page.locator(".stats")).to_contain_text("50,999.99")
    expect(page.locator(".finance-mini")).to_contain_text("9,000.01")
    button("查看决策报告").click()
    statement=page.locator(".in-paper")
    expect(statement).to_contain_text("预算剩余 9,000.01 元")
    expect(statement).to_contain_text("整元月租上限为 22,999 元")
    button("选址工作台").click()
    ask("撤销")
    plan("B + H",16)
    page.locator('.chat .side-title [aria-label="恢复杭州示例"]').click()
    plan("B + C",17)
    panel.get_by_role("button",name="记录 C 店实勘").click()
    form=page.get_by_role("dialog",name="实勘记录")
    expect(form).to_be_visible()
    form.locator("select").select_option("H")
    form.get_by_label("等待时间（秒）").fill("12")
    form.get_by_label("月租报价（元）").fill("21999.25")
    form.get_by_label("现场备注").fill("H 店报价含物业")
    form.get_by_role("button",name="应用记录并重算").click()
    expect(form).not_to_be_visible()
    plan("B + C",17)
    panel.get_by_role("button",name="记录 C 店实勘").click()
    expect(form.get_by_label("现场备注")).to_have_value("")
    form.locator("select").select_option("H")
    expect(form.get_by_label("等待时间（秒）")).to_have_value("12")
    expect(form.get_by_label("月租报价（元）")).to_have_value("21999.25")
    expect(form.get_by_label("现场备注")).to_have_value("H 店报价含物业")
    button("关闭实勘记录").click()
    button("撤销上一步").first.click()
    plan("B + C",17)
    # Draft observation dialog changes and a cancelled review never reassign
    # the next relative instruction to a different store.
    ask("C 店排队 15 秒")
    panel.get_by_role("button",name="记录 C 店实勘").click()
    form.locator("select").select_option("H")
    form.get_by_label("等待时间（秒）").fill("10")
    form.get_by_role("button",name="应用记录并重算").click()
    plan("B + C",17)
    button("撤销上一步").first.click()
    ask("再多等一秒呢")
    plan("B + H",16)
    page.locator('.chat .side-title [aria-label="恢复杭州示例"]').click()
    plan("B + C",17)
    panel.get_by_role("button",name="记录 C 店实勘").click()
    form.get_by_label("等待时间（秒）").fill("16")
    form.get_by_label("月租报价（元）").fill("23000")
    form.get_by_label("现场备注").fill("核实南门早高峰")
    shot("03-实勘")
    form.get_by_role("button",name="应用记录并重算").click()
    plan("B + H",16)
    button("查看决策报告").click()
    expect(page.locator('.in-paper')).to_contain_text("核实南门早高峰")
    shot("04-报告")
    button("选址工作台").click()
    button("演示决策过程").first.click()
    guide=page.locator('.tour-steps:visible')
    expect(guide).to_contain_text("单店")
    expect(button("减少门店")).to_be_disabled()
    expect(page.locator(".strategy-pair button").last).to_be_disabled()
    expect(page.get_by_label("月租预算", exact=True)).to_be_disabled()
    guide.locator('[data-next]').click()
    expect(guide).to_contain_text("165 秒")
    if not file:
        # No stale lecture on a failed simulation. Retry advances exactly one step.
        testing_failure = True
        page.route("**/api/simulate",lambda r:r.fulfill(status=503,json={"detail":"模拟失败"}),times=1)
        with page.expect_response("**/api/simulate") as fault:
            guide.locator('[data-next]').click()
        assert fault.value.status == 503
        expect(guide.locator('[data-next]')).to_be_enabled()
        expect(guide).to_contain_text("165 秒")
        expect(guide.locator('[data-next]')).to_contain_text("试等 15 秒")
        testing_failure = False
    guide.locator('[data-next]').click()
    plan("B + C",17)
    expect(guide).to_contain_text("180 秒")
    guide.locator('[data-next]').click()
    plan("B + H",16)
    expect(guide).to_contain_text("6,000")
    shot("05-临界路线")
    guide.locator('[data-next]').click()
    plan("B + H",16)
    expect(guide).to_contain_text("23,000")
    guide.locator('[data-next]').click()
    plan("B + C",16)
    expect(guide).to_contain_text("22,999")
    expect(page.locator(".stats")).to_contain_text("50,999")
    guide.get_by_role("button",name="退出演示").click()
    plan("B + H",16)
    expect(button("减少门店")).to_be_enabled()
    expect(page.locator('.tour-steps')).to_have_count(0)
    page.locator('.chat .side-title [aria-label="恢复杭州示例"]').click()
    plan("B + C",17)
    for width,height in [(1024,768),(820,1180),(768,1024),(390,844),(320,680)]:
        page.set_viewport_size({"width":width,"height":height})
        page.wait_for_timeout(130)
        if width<=1000:
            page.locator('[data-nav=map]').click()
            expect(page.locator('.mobile-pivot')).to_be_visible()
            page.locator('.mobile-pivot').click()
            expect(panel).to_be_visible()
            shot("工作台-助手-"+str(width))
            if width<400:
                compare_offers(width)
            page.locator('[data-nav=map]').click()
        shot("工作台-"+str(width))
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        assert page.locator('.mapview').bounding_box()["height"]>=215
        for element in ['.top','.controls','.messages','.right-scroll','.mobile-nav']:
            if page.locator(element).first.is_visible():
                assert page.locator(element).first.evaluate("el=>el.scrollWidth<=el.clientWidth+1"),(width,element)
    assert not errors,errors
    assert not remote,remote
    page.close()
    print("PASS V4 critical route, multi-turn decision, report, tour, undo, 6 viewports")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url",nargs="?",default="http://127.0.0.1:8000/")
    parser.add_argument("--shots",type=Path)
    args=parser.parse_args()
    if args.shots:
        args.shots.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="msedge",headless=True)
        try:
            verify(browser,args.url,args.shots)
        finally:
            browser.close()
