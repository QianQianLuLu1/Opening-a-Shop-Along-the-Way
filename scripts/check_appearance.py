"""Exercise the real UI in Edge with synthetic data and no external requests."""
from argparse import ArgumentParser
from contextlib import nullcontext
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .check_online_ui import local_service
else:
    from check_online_ui import local_service


SIZES = [(1440, 900), (1024, 768), (820, 1180), (768, 1024), (390, 844), (320, 640),
         (320, 568), (568, 320), (844, 390)]
LEVELS = [("真实", "realistic", 8), ("自然", "natural", 16), ("柔和", "soft", 26)]
KEY = "shunlu.appearance.v1"


def check_pan(page):
    """Cross both raster edges and verify the map and markers return together."""
    canvas = page.locator(".mapview > canvas").first
    pin = page.locator('.pin.candidates[data-point-id="B"]')
    origin = pin.bounding_box()
    x, y = page.locator(".surface").evaluate("""el=>{
      const b=el.getBoundingClientRect()
      for(let top=b.top+185;top<b.bottom-200;top+=15)
        for(let left=b.left+40;left<b.right-240;left+=15)
          if(document.elementFromPoint(left,top)===el)return [Math.floor(left),Math.floor(top)]
    }""")
    canvas.evaluate("el=>window.initialPixels=el.getContext('2d').getImageData(0,0,el.width,el.height).data")
    page.mouse.move(x, y)
    page.mouse.down()
    assert not page.locator("[data-lit]").count()
    for dx, dy in [(224, 143), (159, 180), (0, 0)]:
        page.mouse.move(x + dx, y + dy, steps=8)
        page.wait_for_function("""([x,y])=>{
          const b=document.querySelector('.pin.candidates[data-point-id="B"]').getBoundingClientRect()
          return Math.abs(x-b.x)<1 && Math.abs(y-b.y)<1
        }""", arg=[origin["x"] + dx, origin["y"] + dy])
        if dx or dy:
            assert canvas.evaluate("""el=>{
              const d=el.getContext('2d').getImageData(0,0,el.width,el.height).data
              return d.some((c,i)=>i%4!==3 && Math.abs(c-initialPixels[i])>25)
            }""")
    page.mouse.up()
    assert canvas.evaluate("""el=>{
      const d=el.getContext('2d').getImageData(0,0,el.width,el.height).data
      let diff=0
      for(let i=0;i<d.length;i++)diff+=Math.abs(d[i]-initialPixels[i])
      delete window.initialPixels
      return diff/d.length<1
    }"""), "The streets did not return to their original projection"


def verify(browser, url):
    offline = url.startswith("file:")
    context = browser.new_context(viewport=dict(width=1440, height=900), has_touch=True, offline=offline,
                                  locale="zh-CN", service_workers="block")
    page = context.new_page()
    errors, api = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def intercept(route):
        target = urlsplit(route.request.url)
        if target.scheme in ("https", "http") and (offline or target.netloc != urlsplit(url).netloc):
            errors.append("unexpected remote request")
            return route.abort()
        if target.path.startswith("/api/"):
            api.append(target.path)
        route.continue_()

    page.route("**/*", intercept)
    page.set_default_timeout(5000)
    devtools = page.context.new_cdp_session(page)
    root, bar = page.locator("html"), page.locator(".topic-bar")
    light = page.get_by_role("switch", name="点触光感")
    override = page.get_by_role("switch", name="启用通透材质")
    lit = page.locator("[data-lit]")

    def media(opaque=False, reduced=False, contrast=False):
        devtools.send("Emulation.setEmulatedMedia", {"features": [
            dict(name="prefers-reduced-transparency", value="reduce" if opaque else "no-preference"),
            dict(name="prefers-reduced-motion", value="reduce" if reduced else "no-preference"),
            dict(name="forced-colors", value="active" if contrast else "none")
        ]})

    def settings():
        page.locator(".sample" if offline else ".settings-trigger").click()
        if not offline:
            first = page.get_by_role("tab", name="高德地图")
            last = page.get_by_role("tab", name="外观")
            first.press("ArrowLeft")
            expect(last).to_be_focused()
            last.press("Home")
            expect(first).to_be_focused()
            first.press("End")
            expect(last).to_have_attribute("aria-selected", "true")
        expect(light).to_be_visible()

    def dismiss():
        page.keyboard.press("Escape")
        expect(page.locator("dialog")).to_have_count(0)

    media()
    page.goto(url + ("&" if "?" in url else "?") + "workspace=1")
    expect(root).to_have_attribute("data-material", "natural")
    expect(root).to_have_attribute("data-touch-light", "on")
    expect(bar).to_have_css("backdrop-filter", "blur(16px) saturate(1.35)")
    assert page.evaluate("!localStorage.length && !sessionStorage.length")
    requests = api.copy()
    settings()
    expect(override).to_have_count(0)
    if not offline:
        # Tab changes preserve unsaved input only within the current dialog.
        maps = page.get_by_role("tab", name="高德地图")
        appearance = page.get_by_role("tab", name="外观")
        draft = page.locator(".online-secret input").first
        maps.click()
        draft.fill("test-draft")
        appearance.click()
        expect(draft).to_have_count(0)
        maps.click()
        expect(draft).to_have_value("test-draft")
        appearance.click()
    for label, key, radius in LEVELS:
        radio = page.get_by_role("radio", name=label)
        radio.check()
        expect(radio).to_be_checked()
        expect(root).to_have_attribute("data-material", key)
        page.wait_for_function("""r=>['.topic-bar','.preview-layers','dialog[open]'].every(selector=>
            getComputedStyle(document.querySelector(selector)).backdropFilter.startsWith('blur('+r+'px)'))""", arg=radius)
    page.locator(".preview-layers button").first.click()
    assert page.locator("dialog[open] .preview-layers button").first.evaluate(
        "el=>el.hasAttribute('data-lit') && getComputedStyle(el,'::after').zIndex==='-1'")
    expect(page.locator(".material-preview")).to_have_attribute("data-heat", "false")
    expect(page.locator(".mapview")).to_have_attribute("data-topic", "overview")
    light.click()
    expect(lit).to_have_count(0)
    dismiss()
    assert api == requests, "Display preferences triggered a service request"
    assert page.evaluate("Object.keys(localStorage)") == [KEY]
    assert page.evaluate("key=>Object.keys(JSON.parse(localStorage.getItem(key))).sort()", KEY) == [
        "allowTransparency", "material", "touchLight"]
    if not offline:
        page.locator(".settings-trigger").click()
        expect(draft).to_have_value("")
        dismiss()
        peer = page.context.new_page()
        peer.route("**/*", intercept)
        peer.goto(url + ("&" if "?" in url else "?") + "workspace=1")
        expect(peer.locator("html")).to_have_attribute("data-material", "soft")
        peer.evaluate("key=>localStorage.removeItem(key)", KEY)
        expect(root).to_have_attribute("data-material", "natural")
        peer.evaluate("""key=>localStorage.setItem(key,JSON.stringify({material:'soft',touchLight:false}))""", KEY)
        expect(root).to_have_attribute("data-touch-light", "off")
        peer.close()

    page.reload()
    expect(root).to_have_attribute("data-material", "soft")
    expect(root).to_have_attribute("data-touch-light", "off")
    heat = page.get_by_role("button", name="需求热力", exact=True)
    heat.tap()
    expect(lit).to_have_count(0)
    settings()
    light.click()
    dismiss()
    # A touch on the icon must be relative to the button, not the SVG child.
    heat.tap(position={"x": 14, "y": 12})
    assert heat.evaluate("""el=>{
      const css=getComputedStyle(el,'::after'), b=el.getBoundingClientRect()
      return el.hasAttribute('data-lit') && css.pointerEvents==='none' && css.animationName==='contact-light'
        && Math.abs(parseFloat(css.getPropertyValue('--light-x'))/100*b.width-14)<2
        && Math.abs(parseFloat(css.getPropertyValue('--light-y'))/100*b.height-12)<2
    }""")
    heat.press("Enter")
    assert heat.evaluate("el=>el.style.getPropertyValue('--light-x')==='50%'")
    expect(lit).to_have_count(0)
    # Rapid taps supersede the previous pulse, including cancelled pointer sequences.
    page.evaluate("""()=>{for(const el of document.querySelectorAll('.topic-bar button'))
      el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,isPrimary:true,button:0,pointerType:'pen'}))}""")
    assert lit.count() == 1
    bar.dispatch_event("pointercancel")
    expect(lit).to_have_count(0)
    check_pan(page)
    page.get_by_role("button", name="合成立体街区").click()
    page.get_by_role("button", name="放大地图").click()
    expect(lit).to_have_count(0)
    page.wait_for_timeout(100)
    check_pan(page)
    page.get_by_role("button", name="复位地图").click()
    expect(lit).to_have_count(0)
    for selector in [".sliders input", ".wait-adjust button:disabled", ".pin.candidates"]:
        control = page.locator(selector).first
        expect(control).to_be_visible()
        control.hover()
        page.mouse.down()
        assert not lit.count(), selector
        page.mouse.up()
    expect(page.get_by_role("dialog", name="候选点详情")).to_be_visible()
    dismiss()
    heat.hover()
    page.mouse.down(button="right")
    assert not lit.count()
    page.mouse.up(button="right")

    media(opaque=True)
    expect(bar).to_have_css("backdrop-filter", "none")
    settings()
    override.click()
    expect(bar).to_have_css("backdrop-filter", "blur(26px) saturate(1.15)")
    media(opaque=True, contrast=True)
    expect(bar).to_have_css("backdrop-filter", "none")
    media(reduced=True)
    expect(bar).to_have_css("backdrop-filter", "blur(26px) saturate(1.15)")
    page.get_by_role("radio", name="自然").check()
    assert lit.count() == 0
    dismiss()
    for width, height in SIZES:
        page.set_viewport_size(dict(width=width, height=height))
        page.locator(".topic-bar button").first.tap()
        page.wait_for_function("""()=>{
          const pins=document.querySelectorAll('.pin.candidates.best')
          const controls=document.querySelectorAll('.topic-bar button,.map-zoom button,.map-tools button')
          return pins.length===2 && controls.length>7 && [...pins,...controls].every(el=>{
            const b=el.getBoundingClientRect()
            return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
          })
        }""")
        assert page.locator(".mapview").evaluate("el=>el.clientHeight>=215"), (width, height)
        assert page.locator(".top,.controls").evaluate_all(
            "els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)"), (width, height)
        heat.tap()
        if page.locator(".mapview[data-short]").count():
            page.get_by_role("button", name="展开图例").tap()
            page.locator(".scene-legend .legend-title button").tap()
            page.get_by_role("button", name="关闭明细").tap()
            page.get_by_role("button", name="收起图例").tap()
        settings()
        dialog = page.locator("dialog[open]")
        assert dialog.evaluate("""d=>d.scrollWidth<=d.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth
          && d.getBoundingClientRect().top>=-1 && d.getBoundingClientRect().bottom<=innerHeight+1"""), width
        assert page.locator(".material-levels label").count() == 3
        dismiss()
        assert page.evaluate("""()=>document.getAnimations().every(a=>a.playState!=='running'||
              a.effect.getComputedTiming().duration<=1)"""), width

    # Malformed preferences and browsers with no persistent storage remain usable.
    page.evaluate("key=>localStorage.setItem(key,'{')", KEY)
    page.reload()
    expect(root).to_have_attribute("data-material", "natural")
    page.add_init_script("""const supports=CSS.supports.bind(CSS)
      CSS.supports=(...args)=>!args[0].includes('backdrop-filter') && supports(...args)""")
    page.add_init_script("""Object.defineProperty(window,'localStorage',{get(){throw new DOMException('blocked')}})""")
    page.reload()
    settings()
    expect(bar).to_have_css("backdrop-filter", "none")
    expect(page.locator(".appearance-settings p")).to_contain_text("不支持背景模糊")
    page.get_by_role("radio", name="真实").check()
    expect(root).to_have_attribute("data-material", "realistic")
    dismiss()
    assert not errors, errors
    context.close()
    print("PASS appearance, real pointer / keyboard, all presets, storage and accessibility,", len(SIZES), "sizes",
          "offline" if offline else "local")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--standalone", type=Path, help="Check this self-contained HTML file offline")
    args = parser.parse_args()
    source = nullcontext(args.standalone.resolve().as_uri()) if args.standalone else local_service()
    with source as origin, sync_playwright() as pw:
        edge = pw.chromium.launch(channel="msedge", headless=True)
        try:
            verify(edge, origin)
        finally:
            edge.close()
