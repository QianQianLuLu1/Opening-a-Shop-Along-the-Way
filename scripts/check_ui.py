"""A browser smoke test for a local no-key service or the standalone file.

Requires Playwright with Edge or bundled Chromium. Uses only synthetic data.
"""
import argparse
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

if __package__:
    from .check_motion import measured, open_workspace
else:
    from check_motion import measured, open_workspace

def verify(browser,url):
    file=url.startswith("file:")
    p=browser.new_page(viewport={'width':1440,'height':900},offline=file,reduced_motion='no-preference')
    p.set_default_timeout(4000)
    errors=[]
    p.on("pageerror",lambda exc:errors.append(str(exc)))
    p.on("console",lambda m:errors.append(m.text) if m.type=="error" else None)
    open_workspace(p, url)
    click=lambda sel:p.locator(sel).first.click()
    close=lambda:p.keyboard.press("Escape")
    def wait_ready():
        # Wait for the committed state, not a moving preview or an outgoing pane.
        p.wait_for_function("""()=>!document.querySelector(
            '.view-skeleton, .desk-skeleton, .task-progress, .departing-card, '+
            '.results[aria-busy=true], .pin[aria-busy=true], .in-chart[aria-busy=true], '+
            '.right-scroll[aria-busy=true], #in-samples[aria-busy=true]')""")
    def wait_stats(value):
        wait_ready()
        expect(p.locator(".stats")).to_contain_text(value)
        p.wait_for_function("""()=>[...document.querySelectorAll('.motion-number')]
            .every(node=>node.textContent===node.getAttribute('aria-label'))""")
    def ask(q):
        p.locator('.composer textarea').fill(q)
        click('.send')
        expect(p.locator('.send')).to_be_enabled()
    wait_stats("+17")
    click(".sample")
    expect(p.locator('dialog .primary')).to_be_disabled()
    close()
    ask("只开一家")
    wait_stats("+11")
    click(".reset")
    wait_stats("+17")
    ask("C点月租上涨20%")
    wait_stats("+16")
    click(".reset")
    wait_stats("+17")
    if not file:
        ask("想换到深圳南山科技园")
        expect(p.locator('dialog .fields input').last).to_have_value('南山科技园')
        close()
    click('[aria-label="地图图层"]')
    p.get_by_text('新增路线',exact=True).click()
    click('[aria-label="地图图层"]')
    expect(p.locator('.map-overlay polyline')).to_have_count(17)
    limit=p.locator('[aria-label="绕行上限"]')
    limit.press('ArrowLeft')
    limit.press('ArrowLeft')
    wait_stats("+14")
    click(".reset")
    wait_stats("+17")
    click('nav button[data-view=lab]')
    wait_ready()
    click('button[aria-label="M3-O8 经 C 的绕行证据"]')
    expect(p.locator('.route-workbench[open] .route-summary')).to_contain_text('165 秒')
    close()
    click('.site-card.selected')
    p.locator('dialog input').fill("89000")
    click('dialog .primary')
    wait_ready()
    expect(p.locator('.site-list')).not_to_contain_text('来福士南')
    click('.reset')
    wait_stats("+17")
    click('button[aria-label="框选对比"]')
    b=p.locator('.mapview').bounding_box()
    x,y,w,h=[b[key] for key in ('x','y','width','height')]
    p.mouse.move(x+w*.17,y+h*.2)
    p.mouse.down()
    p.mouse.move(x+w*.8,y+h*.82,steps=6)
    p.mouse.up()
    expect(p.locator('dialog')).to_contain_text('框选了')
    close()
    a=p.locator('button[aria-label="A 市民中心东"]')
    ab=a.bounding_box()
    p.mouse.move(ab['x']+15,ab['y']+15)
    p.mouse.down()
    p.mouse.move(ab['x']+100,ab['y']+70,steps=8)
    with measured(p,'拖动点位',220,'.pin.map-wait .pin-spinner','.results[aria-busy=false]'):
        p.mouse.up()
        expect(p.locator('.map-scan[data-operation=move]')).to_be_visible()
    wait_ready()
    expect(a).to_have_attribute('aria-busy','false')
    assert a.bounding_box()['x']>ab['x']+60, "position did not update"
    click('button[aria-label="添加点位"]')
    p.mouse.click(x+w*.26,y+h*.29)
    expect(p.locator('dialog')).to_contain_text("新增候选点")
    with measured(p,'新增点位',220,'.drop-preview.map-wait .pin-spinner','.results[aria-busy=false]'):
        click('dialog .primary')
        expect(p.locator('.map-scan[data-operation=add]')).to_be_visible()
    wait_ready()
    expect(p.locator('.pin.candidates')).to_have_count(9)
    click('.input-wrap button')
    p.locator('input[type=file]').set_input_files(dict(name="demo.csv",mimeType="text/csv",buffer="name,lng,lat\n首店,120.212,30.251\n".encode()))
    expect(p.locator('dialog[open] .csv-ready')).to_contain_text('已校验 1 家门店')
    with measured(p,'导入门店复算',220,'.map-scan[data-operation=import]:not(.map-out)',
                  '.results[aria-busy=false]'):
        click('dialog[open] .primary')
    wait_ready()
    expect(p.locator('.pin.stores')).to_have_count(1)
    click('nav button[data-view=report]')
    wait_ready()
    click('.in-todo')
    with p.expect_download() as d:
        click('.in-solid')
    assert "单店经营门槛" in Path(d.value.path()).read_text("utf8")
    click('.in-back')
    wait_ready()
    click('.chat .side-title button')
    expect(p.locator('.pin.stores')).to_have_count(3)
    wait_stats("+17")
    for w,h in [(1440,900),(1024,768),(820,1180),(768,1024),(390,844),(320,680)]:
        p.set_viewport_size(dict(width=w,height=h))
        for i in (1,2,3):
            click('nav button[data-view='+('desk','lab','report')[i-1]+']')
            assert p.evaluate("document.documentElement.scrollWidth<=window.innerWidth"),(w,i,'transition')
            wait_ready()
            expect(p.locator(['.workspace .mapview','.in-chart','.in-buttons'][i-1])).to_have_count(1)
            assert p.evaluate("document.documentElement.scrollWidth<=window.innerWidth"),(w,i)
            if i==1 and w<1001:
                for panel in ['result','chat','map']:
                    click('[data-nav="'+panel+'"]')
                    assert p.locator("main.tab-"+panel).is_visible()
        print('OK',w,h)
    assert not errors,errors
    p.close()
    print("浏览器验收完成",url)

if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument('url',nargs='?',default='http://127.0.0.1:8000/')
    ap.add_argument('--standalone',action='store_true')
    opts=ap.parse_args()
    with sync_playwright() as pw:
        b=pw.chromium.launch(channel="msedge",headless=True)
        if opts.standalone:
            verify(b,(Path(__file__).resolve().parents[1]/'deliverables/V10/顺路开店-V10-浏览器演示.html').as_uri())
        else:
            verify(b,opts.url)
        b.close()

