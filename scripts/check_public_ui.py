"""Run with python -m scripts.check_public_ui after npm run build. No real providers."""
from playwright.sync_api import expect, sync_playwright

import start  # Load the public entry point before the shared browser fixtures.
from scripts.check_online_ui import LOCA, SDK, local_service, main, verify, verify_model_settings


def verify_public_storage(browser, origin):
    unexpected = []
    submissions = []

    def intercept(route):
        request = route.request
        url = request.url
        if url.startswith(origin + "/api/storage/"):
            unexpected.append("公开页面请求了本机密钥接口")
            return route.abort()
        if url.startswith(origin + "/"):
            if request.method == "POST" and url.endswith("/config"):
                submissions.append(request.post_data_json.get("storage"))
            return route.continue_()
        if url.startswith("https://webapi.amap.com/"):
            return route.fulfill(content_type="application/javascript", body=LOCA if "/loca?" in url else SDK)
        unexpected.append("意外的外部请求")
        route.abort()

    def visitor():
        page = browser.new_page(viewport={"width": 1280, "height": 860}, reduced_motion="reduce",
                                service_workers="block")
        page.set_default_timeout(8000)
        page.route("**/*", intercept)
        page.on("pageerror", lambda error: unexpected.append(str(error)))
        page.goto(origin + ("&" if "?" in origin else "?") + "workspace=1")
        return page

    page = visitor()
    settings = page.get_by_role("button", name="设置", exact=True)
    form = page.locator(".online-form")
    choice = page.locator(".storage-choice")
    session = choice.get_by_role("radio").first
    cache = choice.get_by_role("radio").last

    def status(tab):
        response = tab.request.get(origin + "/api/status")
        assert response.ok and response.json()["publicMode"] is True
        return response.json()

    def configure_map():
        form.get_by_label("Web 服务 Key", exact=True).fill("web-ok")
        form.get_by_label("JS API Key", exact=True).fill("js-public")
        form.get_by_label("JS 安全密钥", exact=True).fill("security-js-public")
        form.get_by_role("button", name="测试连接").click()
        expect(form.locator(".online-checks")).to_contain_text("已核验 3")

    # A workstation's older browser cache must never be submitted to the public site.
    page.evaluate("""() => {
      localStorage.setItem('shunlu.key-storage.v1','browser')
      localStorage.setItem('shunlu.amap-keys.v1',JSON.stringify({
        webKey:'legacy',jsKey:'legacy-js',securityCode:'legacy-secret'}))
    }""")
    page.reload()
    settings.click()
    expect(session).to_contain_text("仅本次会话")
    expect(session).to_have_attribute("aria-checked", "true")
    assert not submissions and not status(page)["live"]
    configure_map()
    expect(form.locator(".online-current")).to_contain_text("本次会话")
    assert not page.evaluate("Object.keys(localStorage).some(k=>k.startsWith('shunlu.public.'))")
    cache.click()
    expect(choice.locator(".storage-confirm")).to_contain_text("明文")
    choice.get_by_role("button", name="确认切换").click()
    expect(cache).to_have_attribute("aria-checked", "true")
    expect(form.locator(".online-private")).to_contain_text("重新填写")
    assert page.evaluate("localStorage.getItem('shunlu.public.amap-keys.v1')") is None
    form.get_by_role("button", name="更换密钥").click()
    configure_map()
    expect(form.locator(".online-current")).to_contain_text("浏览器缓存")
    page.get_by_role("tab", name="选址助手").click()
    assistant = page.locator(".model-form")
    assistant.get_by_label("API Key", exact=True).fill("visitor-fixture")
    assistant.get_by_role("button", name="保存配置").click()
    expect(assistant.locator(".online-current")).to_contain_text("浏览器缓存")
    before = status(page)
    assert before["llm"] and before["live"] and not before["amap"]["persisted"]

    other = visitor()
    other.get_by_role("button", name="设置", exact=True).click()
    expect(other.get_by_role("radio").first).to_have_attribute("aria-checked", "true")
    assert not status(other)["llm"] and not status(other)["live"]
    other.close()

    # Simulate losing both server sessions. A failed capability lookup must not restore keys.
    page.context.clear_cookies()
    saved = len(submissions)
    page.route(origin + "/api/status", lambda route: route.fulfill(status=503, json={}), times=1)
    page.reload()
    expect(page.locator(".online-failure")).to_contain_text("未能读取在线配置")
    assert len(submissions) == saved
    page.reload()
    settings.click()
    expect(form.locator(".online-current")).to_contain_text("浏览器缓存")
    restored = status(page)
    assert restored["jsKey"] == "js-public" and restored["llm"]
    assert submissions[saved:] == ["session", "session"] and set(submissions) == {"session"}
    session.click()
    expect(session).to_have_attribute("aria-checked", "true")
    assert not page.evaluate("Object.keys(localStorage).some(k=>k.startsWith('shunlu.public.'))")
    assert page.evaluate("localStorage.getItem('shunlu.amap-keys.v1')") is not None
    assert status(page) == restored
    page.context.clear_cookies()
    page.reload()
    settings.click()
    expect(form.locator(".online-current")).to_have_count(0)
    assert not status(page)["live"] and not status(page)["llm"]
    page.close()
    assert not unexpected, unexpected
    print("公开版双访客、会话与浏览器缓存、清除及失效恢复通过。")


if __name__ == "__main__":
    assert start.app is main.app and main.PUBLIC_MODE
    with local_service() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        verify_public_storage(browser, url)
        for check in (verify_model_settings, verify):
            check(browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce",
                                   service_workers="block"), url)
        browser.close()
