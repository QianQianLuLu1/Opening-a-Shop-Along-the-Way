"""Browser checks for checklist storage modes, migration and fallbacks.

Run after `npm.cmd run build`. Uses the synthetic demo and a temporary local service.
"""
from playwright.sync_api import expect, sync_playwright

if __package__:
    from .check_online_ui import local_service
else:
    from check_online_ui import local_service

MODE_KEY = "shunlu.checklist-storage.v1"
DATA_KEY = "shunlu.checklist-progress.v1"


def value(page, storage, key):
    return page.evaluate("([storage, key]) => window[storage].getItem(key)", [storage, key])


def keys(page):
    return page.evaluate("([a]) => [localStorage.getItem(a), sessionStorage.getItem(a)]", [DATA_KEY])


def to_report(page):
    expect(page.locator(".workspace .stats")).to_be_visible()
    page.locator(".top nav button[data-view=report]").click()
    expect(page.locator(".in-doc")).to_be_visible()
    expect(page.locator(".in-todo")).to_have_count(4)
    expect(page.locator(".in-storage")).to_be_visible()


def open_report(page, url):
    page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
    to_report(page)


def reload_report(page):
    page.reload()
    to_report(page)


def watch(page, errors):
    page.set_default_timeout(5000)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)


def controls(page):
    card = page.locator(".in-doc aside .in-card").first
    choice = page.locator(".in-storage")
    radios = choice.locator('button[role=radio]')
    return card, choice, radios.nth(0), radios.nth(1)


def verify(browser, url):
    errors = []
    context = browser.new_context(viewport=dict(width=1440, height=900), reduced_motion="reduce",
                                  service_workers="block", locale="zh-CN")
    try:
        page = context.new_page()
        watch(page, errors)
        open_report(page, url)
        card, choice, browser_radio, local_radio = controls(page)
        todos = page.locator(".in-todo")

        # Default: browser session mode, clear explanation, no premature writes.
        expect(browser_radio).to_have_attribute("aria-checked", "true")
        expect(local_radio).to_have_attribute("aria-checked", "false")
        expect(choice).to_contain_text("数据仅保存在当前浏览器会话缓存中")
        expect(choice).to_contain_text("更换设备需手动迁移")
        expect(choice).to_contain_text("切换存储方式时会立即迁移当前勾选进度")
        expect(card).not_to_contain_text("勾选进度仅保留在当前页面")
        assert keys(page) == [None, None]
        assert value(page, "localStorage", MODE_KEY) is None

        # Browser session storage writes, updates and removes without touching localStorage.
        todos.nth(0).click()
        expect(todos.nth(0)).to_have_attribute("aria-checked", "true")
        expect(card.locator(".in-title small")).to_contain_text("1 / 4")
        assert value(page, "sessionStorage", DATA_KEY) == "[0]"
        assert value(page, "localStorage", DATA_KEY) is None
        todos.nth(2).click()
        assert value(page, "sessionStorage", DATA_KEY) == "[0,2]"
        todos.nth(2).click()
        assert value(page, "sessionStorage", DATA_KEY) == "[0]"
        expect(card.locator(".in-title small")).to_contain_text("1 / 4")

        # Same tab reload keeps session progress and default mode.
        reload_report(page)
        card, choice, browser_radio, local_radio = controls(page)
        todos = page.locator(".in-todo")
        expect(browser_radio).to_have_attribute("aria-checked", "true")
        expect(todos.nth(0)).to_have_attribute("aria-checked", "true")
        expect(card.locator(".in-title small")).to_contain_text("1 / 4")

        # Switching to local persists immediately and clears the session copy.
        local_radio.click()
        expect(local_radio).to_have_attribute("aria-checked", "true")
        expect(browser_radio).to_have_attribute("aria-checked", "false")
        expect(choice).to_contain_text("当前为本机持久化存储")
        expect(todos.nth(0)).to_have_attribute("aria-checked", "true")
        assert value(page, "localStorage", MODE_KEY) == "local"
        assert value(page, "localStorage", DATA_KEY) == "[0]"
        assert value(page, "sessionStorage", DATA_KEY) is None
        expect(choice.locator('[role=alert]')).to_have_count(0)
        todos.nth(1).click()
        assert value(page, "localStorage", DATA_KEY) == "[0,1]"
        expect(card.locator(".in-title small")).to_contain_text("2 / 4")

        # Reload and a new tab in the same profile keep local progress and mode.
        reload_report(page)
        card, choice, browser_radio, local_radio = controls(page)
        todos = page.locator(".in-todo")
        expect(local_radio).to_have_attribute("aria-checked", "true")
        expect(todos.nth(0)).to_have_attribute("aria-checked", "true")
        expect(todos.nth(1)).to_have_attribute("aria-checked", "true")
        page.close()
        page = context.new_page()
        watch(page, errors)
        open_report(page, url)
        card, choice, browser_radio, local_radio = controls(page)
        todos = page.locator(".in-todo")
        expect(local_radio).to_have_attribute("aria-checked", "true")
        expect(todos.nth(0)).to_have_attribute("aria-checked", "true")
        expect(todos.nth(1)).to_have_attribute("aria-checked", "true")
        assert value(page, "localStorage", DATA_KEY) == "[0,1]"

        # Switching back moves progress to sessionStorage and remembers the mode.
        browser_radio.click()
        expect(browser_radio).to_have_attribute("aria-checked", "true")
        expect(local_radio).to_have_attribute("aria-checked", "false")
        expect(choice).to_contain_text("当前为浏览器缓存存储")
        assert value(page, "localStorage", MODE_KEY) == "browser"
        assert value(page, "sessionStorage", DATA_KEY) == "[0,1]"
        assert value(page, "localStorage", DATA_KEY) is None
        expect(todos.nth(0)).to_have_attribute("aria-checked", "true")
        expect(todos.nth(1)).to_have_attribute("aria-checked", "true")
        page.close()
        page = context.new_page()
        watch(page, errors)
        open_report(page, url)
        card, choice, browser_radio, local_radio = controls(page)
        todos = page.locator(".in-todo")
        expect(browser_radio).to_have_attribute("aria-checked", "true")
        expect(todos.nth(0)).to_have_attribute("aria-checked", "false")
        expect(card.locator(".in-title small")).to_contain_text("0 / 4")
        assert keys(page) == [None, None]

        # A failed switch keeps the old mode and current progress, then retries cleanly.
        todos.nth(0).click()
        assert value(page, "sessionStorage", DATA_KEY) == "[0]"
        page.evaluate("""key => {
          const original = Storage.prototype.setItem
          window.__restoreChecklistStorage = () => { Storage.prototype.setItem = original }
          Storage.prototype.setItem = function (name, text) {
            if (name === key && this === window.localStorage)
              throw new DOMException('quota', 'QuotaExceededError')
            return original.call(this, name, text)
          }
        }""", DATA_KEY)
        local_radio.click()
        expect(browser_radio).to_have_attribute("aria-checked", "true")
        expect(local_radio).to_have_attribute("aria-checked", "false")
        expect(choice.locator('[role=alert]')).to_contain_text("切换")
        assert value(page, "localStorage", MODE_KEY) == "browser"
        assert value(page, "localStorage", DATA_KEY) is None
        assert value(page, "sessionStorage", DATA_KEY) == "[0]"
        expect(todos.nth(0)).to_have_attribute("aria-checked", "true")
        page.evaluate("() => window.__restoreChecklistStorage()")
        local_radio.click()
        expect(local_radio).to_have_attribute("aria-checked", "true")
        assert value(page, "localStorage", MODE_KEY) == "local"
        assert value(page, "localStorage", DATA_KEY) == "[0]"
        assert value(page, "sessionStorage", DATA_KEY) is None

        # Corrupt or invalid stored progress recovers without crashing.
        for corrupt in ("{", "[0,99,'x',0]", "[0,0]"):
            page.evaluate("([key, text]) => localStorage.setItem(key, text)", [DATA_KEY, corrupt])
            reload_report(page)
            card, choice, browser_radio, local_radio = controls(page)
            expect(card.locator(".in-title small")).to_contain_text("0 / 4")
            assert value(page, "localStorage", DATA_KEY) is None, corrupt

        # Responsive check for the report card at desktop and narrow widths.
        for width, height in ((1440, 900), (1024, 768), (390, 844), (320, 640)):
            page.set_viewport_size(dict(width=width, height=height))
            expect(page.locator(".in-storage")).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), width
            assert page.locator(".in-storage").evaluate("el => el.scrollWidth <= el.clientWidth + 1"), width
        page.close()

        # localStorage unavailable: local option disabled, browser cache still works.
        context2 = browser.new_context(viewport=dict(width=1280, height=900), reduced_motion="reduce",
                                       service_workers="block", locale="zh-CN")
        try:
            blocked = context2.new_page()
            blocked.add_init_script(
                "Object.defineProperty(window, 'localStorage', "
                "{get(){throw new DOMException('blocked', 'SecurityError')}})")
            watch(blocked, errors)
            open_report(blocked, url)
            card, choice, browser_radio, local_radio = controls(blocked)
            expect(browser_radio).to_have_attribute("aria-checked", "true")
            expect(local_radio).to_be_disabled()
            expect(choice).to_contain_text("本机持久化")
            blocked.locator(".in-todo").nth(0).click()
            expect(blocked.locator(".in-todo").nth(0)).to_have_attribute("aria-checked", "true")
            assert value(blocked, "sessionStorage", DATA_KEY) == "[0]"
            blocked.close()
        finally:
            context2.close()

        # Both storages unavailable: options disabled, in-memory toggling still works.
        context3 = browser.new_context(viewport=dict(width=1280, height=900), reduced_motion="reduce",
                                       service_workers="block", locale="zh-CN")
        try:
            blocked = context3.new_page()
            blocked.add_init_script("""
                Object.defineProperty(window, 'localStorage',
                    {get(){throw new DOMException('blocked', 'SecurityError')}})
                Object.defineProperty(window, 'sessionStorage',
                    {get(){throw new DOMException('blocked', 'SecurityError')}})
            """)
            watch(blocked, errors)
            open_report(blocked, url)
            card, choice, browser_radio, local_radio = controls(blocked)
            expect(browser_radio).to_be_disabled()
            expect(local_radio).to_be_disabled()
            expect(choice).to_contain_text("仅保留在当前页面")
            blocked.locator(".in-todo").nth(0).click()
            expect(blocked.locator(".in-todo").nth(0)).to_have_attribute("aria-checked", "true")
            expect(card.locator(".in-title small")).to_contain_text("1 / 4")
            blocked.close()
        finally:
            context3.close()

        assert not errors, errors
        print("PASS checklist storage: modes, migration, persistence, failures and fallbacks")
    finally:
        context.close()


if __name__ == "__main__":
    with local_service() as origin, sync_playwright() as pw:
        edge = pw.chromium.launch(channel="msedge", headless=True)
        try:
            verify(edge, origin)
        finally:
            edge.close()
