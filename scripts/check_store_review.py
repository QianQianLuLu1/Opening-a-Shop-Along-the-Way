"""Exercise existing-store records against a local workspace or a standalone HTML file."""
import argparse
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def verify(browser, url):
    origin = urlsplit(url)
    offline = origin.scheme == "file"
    if not offline and origin.hostname not in {"127.0.0.1", "localhost"}:
        raise ValueError("请使用本机应用或离线文件。")
    page = browser.new_page(viewport={"width": 1440, "height": 900}, offline=offline,
                            service_workers="block", locale="zh-CN", reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)

    def protect(route):
        target = urlsplit(route.request.url)
        if target.scheme in ("http", "https") and (offline or target.netloc != origin.netloc):
            errors.append("外部请求")
            return route.abort()
        return route.continue_()

    page.route("**/*", protect)
    page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
    form = page.get_by_role("dialog", name="实勘记录")
    store = form.locator("select")
    wait = form.get_by_label("等待时间（秒）")
    note = form.get_by_label("现场备注")
    quote = form.get_by_label("月租报价（元）")
    save = form.get_by_role("button", name="应用记录并重算")
    changes = page.locator(".change-summary")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def coverage(existing, selection, gained):
        expect(page.locator(".results")).to_have_attribute("aria-busy", "false")
        expect(page.locator(".bar-labels")).to_contain_text(f"已有 {existing}")
        expect(page.locator(".strategy-pair [aria-pressed=true] strong")).to_have_text(selection)
        expect(page.locator(".stats")).to_contain_text(f"+{gained}")

    def check_store(site):
        expect(store).to_have_value(site)
        expect(quote).to_have_count(0)
        expect(form.locator(".field-cap, .gate-check, input[type=checkbox]")).to_have_count(0)
        expect(note).to_have_attribute("maxlength", "160")

    coverage(7, "B + C", 17)
    page.locator('.pin.stores[data-point-id="S3"]').press("Enter")
    button("记录等待与备注").click()
    check_store("S3")
    expect(store.locator('optgroup[label="已有门店"] option')).to_have_count(3)
    store.select_option("C")
    quote.fill("23000")
    form.get_by_role("checkbox").check()
    store.select_option("S3")
    check_store("S3")
    for value in ("-1", "0.5", "3601", "0", "3600"):
        wait.fill(value)
        assert wait.evaluate("el=>el.checkValidity()") == (value in {"0", "3600"})
    wait.fill("180")
    note.fill("江锦路店早高峰")
    if not offline:
        page.route("**/api/simulate", lambda route: route.fulfill(status=503, json={"detail": "模拟失败"}), times=1)
        save.click()
        expect(form.get_by_role("alert")).to_contain_text("复算失败")
        expect(wait).to_have_value("180")
        expect(note).to_have_value("江锦路店早高峰")
        expect(changes).to_have_count(0)
        with page.expect_request("**/api/simulate") as event:
            save.click()
        settings = event.value.post_data_json["settings"]
        assert settings["waitSeconds"] == {"S3": 180} and settings["observedSites"] == ["S3"]
        assert not settings["rents"] and not settings["exclude"] and not settings["closed"]
    else:
        save.click()
    expect(form).not_to_be_visible()
    coverage(7, "B + C", 17)

    # Changing the dropdown and cancelling must not move the chat focus away from S3.
    button("记录 C 店实勘").click()
    store.select_option("S1")
    wait.fill("15")
    button("取消").click()
    page.get_by_label("询问选址助手").fill("再多等一秒")
    button("发送").click()
    coverage(3, "A + C", 19)
    delta = "已有店覆盖 7 → 3 条，新增覆盖 17 → 19 条，合计覆盖 24 → 22 条"
    expect(changes).to_contain_text(delta)
    expect(page.locator(".reply-text").last).to_contain_text(delta)
    button("查看决策报告").click()
    entry = page.locator(".audit-notes p").filter(has=page.locator("b", has_text="S3 店"))
    expect(entry).to_contain_text("试算")
    expect(entry).to_contain_text("等待 181 秒")
    expect(entry).not_to_contain_text("月租")
    expect(page.locator(".in-paper")).to_contain_text(delta)
    button("返回工作台").click()
    changes.get_by_role("button", name="撤销上一步").click()
    coverage(7, "B + C", 17)
    button("查看决策报告").click()
    expect(entry).to_contain_text("实勘演练")
    expect(entry).to_contain_text("等待 180 秒")
    expect(entry).to_contain_text("江锦路店早高峰")
    with page.expect_download() as download:
        button("下载报告").click()
    text = download.value.path().read_text(encoding="utf-8-sig")
    line = next(line for line in text.splitlines() if line.startswith("- S3 店"))
    assert "实勘演练" in line and "等待 180 秒" in line and "江锦路店早高峰" in line and "月租" not in line
    button("编辑 S3 店实勘").click()
    check_store("S3")
    expect(wait).to_have_value("180")
    expect(note).to_have_value("江锦路店早高峰")
    page.keyboard.press("Escape")
    page.set_viewport_size({"width": 320, "height": 680})
    button("已有门店实勘").click()
    check_store("S1")
    assert form.evaluate("el=>el.scrollWidth <= el.clientWidth + 1")
    button("关闭实勘记录").click()
    if not offline:
        # A missing store-to-office leg must stay unknown after recording a wait.
        page.set_viewport_size({"width": 1440, "height": 900})
        api = origin._replace(path="/api/", query="", fragment="").geturl()
        demo = page.request.get(api + "demo").json()
        net = demo["network"]
        for group, site in (("exits", "M3"), ("offices", "O8"), ("stores", "S1"), ("candidates", "C")):
            net[group] = [point for point in net[group] if point["id"] == site]
        net["times"]["M3"]["S1"] = 200
        net["times"]["S1"]["O8"] = None
        result = page.request.post(api + "simulate", data={"network": net, "settings": demo["settings"]})
        assert result.ok, result.status
        demo["result"] = result.json()
        assert demo["result"]["inspections"][0]["site"] == "S1"
        page.route("**/api/demo", lambda route: route.fulfill(json=demo), times=1)
        page.reload()
        button("记录 S1 店实勘").click()
        check_store("S1")
        expect(page.locator(".pivot-card .offer-open")).to_have_count(0)
        button("取消").click()
        button("核对路线").click()
        page.locator(".route-workbench").get_by_role("button", name="记录等待与备注").click()
        check_store("S1")
        wait.fill("10")
        with page.expect_response("**/api/simulate") as event:
            save.click()
        expect(form).not_to_be_visible()
        assert event.value.json()["gap"]["unknown"] == 1
        expect(page.locator(".pivot-card")).to_contain_text("到店用时待核实")
    assert not errors, errors
    page.close()
    print("已有门店实勘、重算、试算、撤销与报告验证通过。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://127.0.0.1:8000/")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        try:
            verify(browser, args.url)
        finally:
            browser.close()
