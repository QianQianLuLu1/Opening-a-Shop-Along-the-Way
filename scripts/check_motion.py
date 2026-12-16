"""Motion, accessibility and race checks for the no-key UI.

Run like check_ui.py, with an optional local URL or --standalone. The HTTP
suite uses only /api/demo and /api/simulate from the server. All provider,
chat, report and streaming responses are synthetic browser fixtures.
"""
import argparse
from contextlib import contextmanager
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


# Controlled responses let us inspect each intermediate state without relying
# on network speeds. Return a late reply even after AbortSignal cancellation
# to exercise the store's stale-result guard separately from fetch itself.
FIXTURES = r"""
const localFetch = window.fetch.bind(window)
const fixture = window.fixture = {next:{demo:'boot'}, calls:{}}
window.fetch = async (url, init={}) => {
  const path = new URL(url, location.href).pathname
  if (!path.startsWith('/api/')) return localFetch(url, init)
  const key = path.slice(5)
  if (key === 'status') return Response.json({
    web:true,live:true,jsKey:'test-only',llm:false,model:'mock',
    amap:{source:'env',missing:[],revision:'demo-revision',options:{
      radius:1500,rent:25000,exits:4,offices:12,candidates:8,competitors:25,qps:3,maxRequests:60}}
  })
  const id = fixture.next[key]
  if (!id) {
    if (key === 'demo' || key === 'simulate') return localFetch(url, init)
    if (key === 'chat') {
      const {network,settings,text} = JSON.parse(init.body)
      if (text !== '只开一家') throw Error('Unexpected chat prompt')
      settings.count = 1
      const result = await localFetch('/api/simulate',{...init,body:JSON.stringify({network,settings})})
      return Response.json({text:'模拟单店',settings,result:await result.json()})
    }
    throw Error('Unexpected API request: '+key)
  }
  delete fixture.next[key]
  const call = fixture.calls[id] = {body:init.body ? JSON.parse(init.body) : null, signal:init.signal}
  if (key !== 'analyze') return new Promise(resolve => {
    call.send = (body,status) => {
      const response = Response.json(body, {status})
      const read = response.json.bind(response)
      response.json = async () => {
        const data = await read()
        call.read = true
        return data
      }
      resolve(response)
    }
  })
  const bytes = new TextEncoder()
  return new Response(new ReadableStream({start(controller) {
    const line = obj => controller.enqueue(bytes.encode(JSON.stringify(obj)+'\n'))
    call.stage = stage => line({stage})
    call.stage('模拟检索通勤入口')
    call.send = body => {
      call.replied = performance.now()
      // No newline at EOF to exercise the last partial chunk.
      controller.enqueue(bytes.encode(JSON.stringify(body)))
      controller.close()
    }
  }}))
}
"""

SDK = """
window.AMap = {
  Marker:class {},
  Geocoder:class {getAddress(point,callback){callback('complete',{info:'OK'})}},
  Map:class {
    constructor(){
      if(top.fixture.failMapOnce){ top.fixture.failMapOnce=false; throw Error('模拟地图初始化失败') }
    }
    on(event,fn){if(event==='complete') requestAnimationFrame(fn)}
    setFitView(){} setStatus(){} destroy(){}
    lngLatToContainer([lng,lat]){return {x:360+(lng-120.21)*12000,y:320-(lat-30.25)*12000}}
  }
}
window.___onAPILoaded()
"""
LOCA = """
window.Loca = {
  Container:class {destroy(){}},
  GeoJSONSource:class {},
  ScatterLayer:class {setSource(){} setStyle(){} destroy(){}}
}
"""


def hold(p, endpoint, token):
    p.evaluate("([k,id])=>fixture.next[k]=id", [endpoint, token])


def request(p, token):
    p.wait_for_function("id=>!!fixture.calls[id]?.send", arg=token)
    return p.evaluate("id=>fixture.calls[id].body", token)


def reply(p, token, body, status=200):
    p.evaluate("([id,b,s])=>fixture.calls[id].send(b,s)", [token, body, status])


# Observe visible indicators on animation frames, independent of Playwright polling.
# Start before the action.
# Stop at the first settled frame or the first frame exposing the new result.
SAMPLE = r"""
([busy, result, reduced]) => {
  const sample = window.measurement = {start:performance.now(),frames:0}
  const visible = el => {
    if (!el?.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false
    const b = el.getBoundingClientRect()
    return b.width>0 && b.height>0 && b.bottom>0 && b.right>0 && b.top<innerHeight && b.left<innerWidth
  }
  const tick = () => {
    const now = performance.now()
    if (visible(document.querySelector(busy))) {
      sample.first ??= now
      sample.frames++
    } else if (sample.frames) sample.end ??= now
    if ((sample.frames || reduced) && document.querySelector(result)) {
      sample.ms = sample.frames ? (sample.end ?? now) - sample.first : 0
      sample.total = now - sample.start
      return
    }
    if (now - sample.start < 4500) requestAnimationFrame(tick)
    else sample.timeout = true
  }
  requestAnimationFrame(tick)
}
"""


def idle(p):
    p.wait_for_function('selector=>!document.querySelector(selector)', arg=(
        '.task-progress, .view-skeleton, .desk-skeleton, .pending-note, .notice-feedback.kind-working, '
        '.results[aria-busy=true], .right-scroll[aria-busy=true], .in-chart[aria-busy=true], '
        '.in-contrast[aria-busy=true], #in-samples[aria-busy=true]'))


@contextmanager
def measured(p, label, minimum, busy, result):
    idle(p)
    p.evaluate(SAMPLE, [busy, result, minimum == 0])
    yield
    p.wait_for_function("()=>window.measurement?.total!==undefined || window.measurement?.timeout")
    timing = p.evaluate('window.measurement')
    assert not timing.get('timeout'), (label, busy, result, timing)
    ms, frames = timing['ms'], timing['frames']
    print(f"{label} 加载可见 {ms:.0f} ms，{frames} 帧，采样至结果 {timing['total']:.0f} ms")
    if minimum:
        # Allow for frame boundaries, first-frame opacity and browser scheduling.
        assert frames >= 3 and minimum-80 <= ms <= minimum+450, (label, timing)
    else:
        assert timing['total'] < 600, (label, timing)


def settled(p, gain, *, waiting=False):
    if not waiting:
        idle(p)
    expect(p.locator('.stats .motion-number').first).to_have_text(str(gain))
    p.wait_for_function("""()=>[...document.querySelectorAll('.motion-number')]
        .every(e=>e.textContent===e.getAttribute('aria-label'))""")


def check_width(p, action):
    # Measure immediately, while the page or mobile panel is still sliding.
    width, screen = p.evaluate('()=>[document.documentElement.scrollWidth,innerWidth]')
    assert width <= screen, (action, width, screen)


def navigate(p, tab):
    p.locator(f'.top nav button:nth-child({tab})').click()
    check_width(p, tab)
    expect(p.locator('.top nav [aria-current=page]')).to_have_count(1)
    expect(p.locator(f'.top nav button:nth-child({tab})')).to_have_attribute('aria-current', 'page')


def dismiss(p):
    p.keyboard.press("Escape")
    expect(p.locator("dialog[open]")).to_have_count(0)


def open_workspace(p, url, *, test_retry=False):
    # Observe from document creation. A locator checked only after navigation
    # would miss a placeholder inserted by the HTML and removed by React.
    p.add_init_script("""if (window === top) {
        const loading = '.startup, .boot-screen, .boot-status, .task-progress, ' +
            '[class*="skeleton"], .turn, .lucide-loader-circle'
        const seen = new Set()
        function inspect(node) {
            if (node.nodeType !== Node.ELEMENT_NODE) return
            const indicator = node.matches(loading) ? node : node.querySelector(loading)
            if (indicator) seen.add(indicator.getAttribute('class'))
        }
        const observer = new MutationObserver(records => {
            for (const record of records) {
                if (record.type === 'attributes') inspect(record.target)
                else record.addedNodes.forEach(inspect)
            }
        })
        observer.observe(document, {
            childList:true, subtree:true, attributes:true, attributeFilter:['class']
        })
        window.finishInitialCheck = () => {
            observer.disconnect()
            return [...seen]
        }
    }""")
    p.goto(url)
    if test_retry:
        request(p, 'boot')
        expect(p.locator('.workspace')).to_have_count(0)
        reply(p, 'boot', {'detail':'模拟首次加载失败'}, 503)
        failure = p.locator('.view-failure .load-failure')
        expect(failure).to_be_visible()
        expect(failure).to_contain_text('模拟首次加载失败')
        assert not failure.evaluate("""el=>el.getAnimations({subtree:true}).some(
            a=>a.playState==='running' && !(a instanceof CSSTransition))""")
        failure.get_by_role('button', name='重试', exact=True).click()
        expect(failure).to_be_hidden()
    expect(p.locator('.workspace .stats')).to_be_visible()
    indicators = p.evaluate("""()=>new Promise(resolve=>requestAnimationFrame(()=>
        requestAnimationFrame(()=>resolve(window.finishInitialCheck()))))""")
    assert not indicators, ('Unexpected initial loading UI', indicators)
    print('OK direct workspace entry' + (' after service error and retry' if test_retry else ''))


def fast_actions(p, offline):
    # Isolate the first interaction sample from the initial workspace render.
    p.locator('.chat').evaluate('el=>Promise.allSettled(el.getAnimations().map(a=>a.finished))')
    box = p.locator('.composer textarea')
    box.fill('只开一家')
    with measured(p, '助手', 200, '.chat:has(.thinking) .send[aria-busy=true] .turn',
                  '.messages .reply-text'):
        box.press('Enter')
        expect(p.locator('.thinking')).to_be_visible()
    settled(p, 11)
    with measured(p, '恢复示例', 190, '.notice-feedback.kind-working:not(.leaving)',
                  '.stats > div:first-child .motion-number[aria-label="17"]'):
        p.locator('[aria-label="恢复杭州示例"]').click()
    settled(p, 17)
    with measured(p, '验证实验室', 170, '.view-skeleton', '.in-chart'):
        navigate(p, 2)
    expect(p.locator('.in-bars svg')).to_have_count(1)
    with measured(p, '合成路线', 200, '.route-workbench[open] .route-wait', '.route-workbench[open] .route-summary'):
        p.locator('[aria-label="M3-O8 经 C 的绕行证据"]').click()
        expect(p.locator('.route-workbench[open] .route-skeleton')).to_be_visible()
        expect(p.locator('.route-line')).to_have_count(1)
    expect(p.locator('dialog[open]')).to_contain_text('165 秒')
    expect(p.locator('.route-workbench .route-wait')).to_have_count(0)
    dismiss(p)
    with measured(p, '决策报告', 170, '.view-skeleton', '.in-buttons'):
        navigate(p, 3)
    for key, selector in [('导出', '.in-solid'), ('打印', 'button:first-child')]:
        button = '.in-buttons ' + selector
        if not offline:
            hold(p, 'report', key)
        with measured(p, key, 260, button+'[aria-busy=true] .turn', button+'[aria-busy=false]'):
            p.locator(button).click()
            if not offline:
                request(p, key)
                reply(p, key, {'markdown':'# 扩店决策书\n## 单店经营门槛'})
    assert '单店经营门槛' in p.evaluate('window.printedReport')
    with measured(p, '返回工作台', 170, '.desk-skeleton', '.workspace .stats'):
        navigate(p, 1)
    settled(p, 17)


def transitions(p):
    saw_navigation = False
    for tab in (2, 3, 2, 1, 3, 1):
        navigate(p, tab)
        saw_navigation |= p.locator('main').evaluate('el=>el.getAnimations().length>0')
    assert saw_navigation, 'No navigation animation detected'
    settled(p, 17)
    expect(p.locator('main')).to_have_count(1)
    expect(p.locator('.pin.candidates')).to_have_count(8)
    p.locator('[data-site-id=B]').focus()
    expect(p.locator('.pin.linked[data-point-id=B]')).to_have_count(1)
    for index in (1, 0):
        choice = p.locator('.choice-tabs button').nth(index)
        result = '[data-site-id=A]' if index else '.stats'
        with measured(p, '候选点位' if index else '推荐组合', 160,
                      '.right-scroll[aria-busy=true] .results-skeleton',
                      '.right-scroll:not([aria-busy=true]) '+result):
            choice.press('Enter')
        expect(choice).to_have_attribute('aria-pressed', 'true')
        expect(p.locator('.site-card')).to_have_count(8 if index else 2)
    # Interrupt a pending change rather than waiting between these choices.
    for index in (1, 0):
        p.locator('.choice-tabs button').nth(index).press('Enter')
    idle(p)
    expect(p.locator('.choice-tabs button').first).to_have_attribute('aria-pressed', 'true')
    expect(p.locator('.site-card')).to_have_count(2)
    expect(p.locator('.departing-card')).to_have_count(0)
    expect(p.locator('.site-card.selected')).to_have_count(2)
    p.locator('[aria-label="地图图层"]').click()
    flows = p.locator('.layer-menu button', has_text='新增路线')
    for _ in range(3):
        flows.press('Enter')
    expect(p.locator('.flow-line:not(.map-out)')).to_have_count(17)
    p.locator('[aria-label="地图图层"]').click()
    navigate(p, 2)
    expect(p.locator('.in-bars svg')).to_have_count(1)
    with measured(p, '对照组', 160, '.in-contrast[aria-busy=true] .in-scan',
                  '.in-contrast[aria-busy=false]'):
        p.locator('button.in-chart-row').first.press('Enter')
    expect(p.locator('button.in-chart-row').first).to_have_attribute('aria-pressed', 'true')
    for n in (1, 2):
        method = p.locator('button.in-chart-row').nth(n)
        method.press('Enter')
        expect(method).to_have_attribute('aria-pressed', 'true')
    expect(p.locator('.in-contrast[aria-busy=true], #in-samples[aria-busy=true]')).to_have_count(0)
    expand = p.locator('[aria-controls="in-samples"]')
    for _ in range(2):
        expand.press('Enter')
    expect(expand).to_have_attribute('aria-expanded', 'false')
    expect(p.locator('.in-traces tbody tr')).to_have_count(6)
    with measured(p, '路线筛选', 160, '#in-samples[aria-busy=true] .in-scan',
                  '#in-samples[aria-busy=false]'):
        p.locator('.in-filters button').nth(1).click()
    search = p.locator('.in-search input')
    search.fill('没有这条通勤路线')
    p.get_by_role('button', name='清除筛选').click()
    expect(search).to_be_focused()
    expect(p.locator('#in-samples[aria-busy=true]')).to_have_count(0)
    expect(p.locator('.in-traces tbody tr')).to_have_count(6)
    navigate(p, 1)
    settled(p, 17)
    opener = p.locator('.help')
    opener.press('Enter')
    dialog = p.locator('dialog[open]')
    expect(dialog).to_be_visible()
    assert dialog.evaluate('el=>el.contains(document.activeElement)')
    dialog.evaluate("""el=>{
        window.sawExit = false
        const obs=new MutationObserver(()=>{if(el.matches('.leaving')){
            window.sawExit=el.inert && !el.open; obs.disconnect()
        }})
        obs.observe(el,{attributes:true,attributeFilter:['class']})
    }""")
    dismiss(p)
    assert p.evaluate('window.sawExit')
    expect(p.locator('dialog.leaving')).to_have_count(0)
    expect(opener).to_be_focused()
    # Interrupt a close with another opener in the same browser task.
    opener.press('Enter')
    expect(dialog).to_be_visible()
    p.evaluate("""()=>{document.querySelector('.modal-head button').click()
        queueMicrotask(()=>document.querySelector('.sample').click())}""")
    p.wait_for_timeout(240)  # outlive the old exit deadline
    expect(dialog).to_have_count(1)
    if p.url.startswith('file:'):
        expect(dialog).to_contain_text('仅运行合成案例')
        expect(dialog.locator('input[type=password]')).to_have_count(0)
        expect(dialog.locator('.primary')).to_be_disabled()
    else:
        expect(dialog.locator('.fields input')).to_have_count(2)
        quick = dialog.locator('.quick button').nth(1)
        quick.click()
        expect(quick).to_have_attribute('aria-pressed', 'true')
        expect(dialog.locator('.fields input').last).to_have_value('科技园')
    dismiss(p)
    p.locator('.head-user').click()
    price = dialog.locator('input').first
    days = dialog.locator('input').nth(3)
    days.fill('32')
    price.fill('-1')
    dialog.locator('.primary').click()
    expect(price).to_be_focused()
    expect(dialog.locator('.field-error')).to_have_count(2)
    price.fill('17')
    expect(dialog.locator('.field-error')).to_have_count(1)
    expect(days).to_have_attribute('aria-invalid','true')
    days.fill('30')
    expect(dialog.locator('.field-error')).to_have_count(0)
    dismiss(p)
    p.locator('.input-wrap button').first.click()
    with measured(p, 'CSV 校验', 180, 'dialog[open] .csv-reading', 'dialog[open] .csv-ready'):
        dialog.locator('input[type=file]').set_input_files({
            'name':'valid.csv','mimeType':'text/csv','buffer':b'name,lng,lat\nshop,120.212,30.251\n'})
    expect(dialog.locator('.primary')).to_be_enabled()
    dialog.locator('input[type=file]').set_input_files({
        'name':'invalid.csv','mimeType':'text/csv','buffer':b'name,lng,lat\nshop,999,25\n'})
    expect(dialog.locator('[role=alert]')).to_be_visible()
    expect(dialog.locator('.primary')).to_be_disabled()
    dismiss(p)
    print('OK navigation, map linkage, chart, dialog interruption, keyboard focus, invalid CSV')


def decision_change(p):
    # Sample the displayed digits separately from the instantly committed label.
    with measured(p, '条件复算', 170, 'body:has(.results[aria-busy=true]) .pending-note:not(.leaving)',
                  '.stats > div:first-child .motion-number[aria-label="14"]'):
        p.evaluate("""()=>{
            const node=document.querySelector('.stats .motion-number')
            window.values=[]
            window.measureDigits=new MutationObserver(()=>values.push(node.textContent))
            measureDigits.observe(node,{subtree:true,childList:true,characterData:true})
            const slider=document.querySelector('[aria-label="绕行上限"]')
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,120)
            slider.dispatchEvent(new Event('input',{bubbles:true}))
        }""")
    settled(p,14)
    expect(p.locator('.plan-pair')).to_have_text('B+C → A+H')
    expect(p.locator('.sample-diff')).to_have_text('−3 条')
    expect(p.locator('.pin.best[data-point-id=A]')).to_have_count(1)
    expect(p.locator('.pin.best[data-point-id=H]')).to_have_count(1)
    expect(p.locator('.departing-card')).to_have_count(0)
    displayed=p.evaluate('()=>{measureDigits.disconnect();return values}')
    assert '16' in displayed or '15' in displayed,displayed
    with measured(p, '重置参数', 200, '.reset[aria-busy=true] .turn',
                  '.stats > div:first-child .motion-number[aria-label="17"]'):
        p.locator('.reset').click()
    settled(p,17)
    expect(p.locator('.pin.best')).to_have_count(2)
    print('OK animated gain 17 -> 14, A + H linked to map, reset and exit cleanup')


def feedback(p, seed):
    slider = p.locator('[aria-label="绕行上限"]')
    progress = p.locator('.task-progress')
    send = p.locator('.send')
    hold(p, 'simulate', 'old')
    slider.press('ArrowLeft')
    assert request(p, 'old')['settings']['limit'] == 150
    expect(p.locator('.pending-note')).to_be_visible()
    expect(progress).to_be_visible()
    expect(send).to_be_disabled()
    expect(send).not_to_have_attribute('aria-busy', 'true')
    settled(p, 17, waiting=True)
    slider.press('ArrowLeft')
    settled(p, 14)
    assert p.evaluate("fixture.calls.old.signal.aborted")
    reply(p, 'old', seed['result'])
    expect(slider).to_have_value('120')
    expect(p.locator('.pending-note')).to_have_count(0)
    expect(progress).to_be_hidden()
    settled(p, 14)
    hold(p, 'simulate', 'fail')
    slider.press('ArrowRight')
    request(p, 'fail')
    expect(slider).to_have_value('150')
    reply(p, 'fail', {'detail':'模拟复算失败'}, 503)
    expect(p.locator('.notice-feedback.kind-error')).to_contain_text('模拟复算失败')
    expect(slider).to_have_value('120')
    settled(p, 14)
    p.locator('.reset').click()
    settled(p, 17)
    expect(p.locator('.notice-feedback.kind-success')).to_be_visible()

    box = p.locator('.composer textarea')
    hold(p, 'chat', 'chat')
    box.fill('只开一家')
    box.press('Enter')
    request(p, 'chat')
    expect(p.locator('.thinking')).to_be_visible()
    expect(send).to_have_attribute('aria-busy', 'true')
    box.fill('正在编辑的追问')
    box.press('Enter')
    expect(box).to_have_value('正在编辑的追问')
    reply(p, 'chat', {'detail':'模拟对话失败'}, 503)
    expect(p.locator('.reply-error')).to_contain_text('模拟对话失败')
    expect(send).not_to_have_attribute('aria-busy', 'true')
    hold(p, 'chat', 'retry')
    p.locator('.retry').click()
    assert request(p, 'retry')['text'] == '只开一家'
    hold(p, 'demo', 'restore')
    p.locator('[aria-label="恢复杭州示例"]').click()
    request(p, 'restore')
    expect(send).to_be_disabled()
    expect(send).not_to_have_attribute('aria-busy', 'true')
    expect(progress).to_be_visible()
    assert p.evaluate("fixture.calls.retry.signal.aborted")
    reply(p, 'retry', {**seed, 'text':'过期回复'})
    reply(p, 'restore', seed)
    expect(send).to_be_enabled()
    expect(progress).to_be_hidden()
    expect(p.locator('.messages')).not_to_contain_text('过期回复')
    expect(p.locator('.thinking')).to_have_count(0)

    # A request can outlive the chat panel on a phone.
    p.set_viewport_size({'width':390,'height':844})
    p.locator('[data-nav=chat]').click()
    hold(p, 'chat', 'mobile')
    box.fill('检查方案')
    box.press('Enter')
    request(p, 'mobile')
    p.locator('[data-nav=result]').click()
    expect(p.locator('.pending-note')).to_contain_text('助手')
    reply(p, 'mobile', {**seed,'text':'已检查方案'})
    expect(p.locator('.notice-feedback.kind-success')).to_contain_text('助手已回复')
    p.locator('[data-nav=chat]').click()
    expect(p.locator('.messages')).to_contain_text('已检查方案')
    p.set_viewport_size({'width':1440,'height':900})

    navigate(p, 3)
    download = p.locator('.in-buttons .in-solid')
    hold(p, 'report', 'abandoned')
    download.click()
    request(p, 'abandoned')
    expect(download).to_have_attribute('aria-busy', 'true')
    expect(progress).to_be_visible()
    navigate(p, 2)
    p.wait_for_function("()=>fixture.calls.abandoned.signal.aborted")
    expect(progress).to_be_hidden()
    navigate(p, 3)
    hold(p, 'report', 'download')
    download.click()
    request(p, 'download')
    reply(p, 'abandoned', {'markdown':'过期的报告'})
    expect(download).to_have_attribute('aria-busy', 'true')
    expect(download).to_be_disabled()
    reply(p, 'download', {'detail':'模拟导出失败'}, 503)
    expect(p.locator('.in-alert[role=alert]')).to_contain_text('未能生成报告')
    expect(download).to_be_enabled()
    expect(progress).to_be_hidden()
    # The body has been read, but its download must still be cancellable while
    # the minimum presentation time is running. Check for stray downloads at exit.
    hold(p, 'report', 'received')
    download.click()
    request(p, 'received')
    reply(p, 'received', {'markdown':'已收到但不应下载的报告'})
    p.wait_for_function("()=>fixture.calls.received.read")
    expect(download).to_have_attribute('aria-busy', 'true')
    navigate(p, 1)
    p.wait_for_function("()=>fixture.calls.received.signal.aborted")
    settled(p, 17)
    print('OK simulation race, rollback, chat retry/reset, cancelled and failed downloads')


def long_wait(p):
    progress = p.locator('.task-progress')
    working = p.locator('.notice-feedback.kind-working')
    moving = """()=>document.querySelector('.task-progress')?.getAnimations({subtree:true})
        .some(a=>a.playState==='running' && a.effect.getComputedTiming().duration>1)"""
    expect(progress).to_be_visible()
    expect(working).to_contain_text('模拟检索通勤入口')
    expect(p.locator('.send')).to_be_disabled()
    expect(p.locator('.send')).not_to_have_attribute('aria-busy', 'true')
    p.wait_for_function(moving)
    # Outlast the old five-cycle spinners before changing the motion preference.
    p.wait_for_timeout(6200)
    expect(progress).to_be_visible()
    assert p.evaluate(moving), 'Long-running analysis lost its activity indicator'
    p.emulate_media(reduced_motion='reduce')
    p.wait_for_function("""()=>document.getAnimations().every(a=>
        a.playState!=='running' || a.effect.getComputedTiming().duration<=1)""")
    expect(progress).to_be_visible()
    p.evaluate("fixture.calls.live.stage('模拟计算步行路径')")
    expect(working).to_contain_text('模拟计算步行路径')
    p.emulate_media(reduced_motion='no-preference')
    p.wait_for_function(moving)
    print('OK sustained progress and live reduced-motion changes')


def mock_trip(p):
    navigate(p, 3)
    trip = p.locator('.in-trip button')
    hold(p, 'trip', 'tripError')
    trip.click()
    points = request(p, 'tripError')['points']
    expect(trip).to_have_attribute('aria-busy', 'true')
    expect(trip).to_be_disabled()
    reply(p, 'tripError', {'detail':'模拟实勘地图失败'}, 503)
    expect(p.locator('.in-trip [role=alert]')).to_be_visible()
    hold(p, 'trip', 'tripRetry')
    url = 'amapuri://workInAmap/create?polymericId=mock-trip'
    with measured(p, '实勘地图', 240, '.in-trip button[aria-busy=true] .turn',
                  f'.in-trip a[href="{url}"]'):
        trip.click()
        assert request(p, 'tripRetry')['points'] == points
        reply(p, 'tripRetry', {'url':url})
    expect(p.locator('.in-trip a')).to_have_attribute('href', url)
    navigate(p, 1)
    print('OK mocked trip error, retry and link without opening a provider')


def mock_live(p, seed):
    live = {**seed, 'network':{**seed['network'], 'source':'live',
                              'tools':['Web · v5/place/around','Web · v3/distance']}}
    hold(p, 'analyze', 'abandoned')
    p.locator('.sample').click()
    p.locator('dialog .primary').click()
    request(p, 'abandoned')
    p.locator('.sample').click()
    p.locator('dialog .online-cancel').click()
    assert p.evaluate("fixture.calls.abandoned.signal.aborted")
    reply(p, 'abandoned', {'data':live})
    settled(p, 17)
    expect(p.locator('.live-base')).to_have_count(0)
    p.evaluate("fixture.failMapOnce=true")
    hold(p, 'analyze', 'fast')
    p.locator('.sample').click()
    with measured(p, '商圈分析', 320, '.right-scroll[aria-busy=true] .results-skeleton',
                  '.results[aria-busy=false] .stats'):
        p.locator('dialog .primary').click()
        assert request(p, 'fast')['source'] == 'live'
        reply(p, 'fast', {'data':live})
        expect(p.locator('.map-scan[data-operation=city]')).to_be_visible()
    settled(p, 17)
    expect(p.locator('.online-failure')).to_contain_text('合成演示')
    expect(p.locator('.sample.connected')).to_have_count(0)
    expect(p.locator('.live-base')).to_have_count(0)
    hold(p, 'analyze', 'live')
    p.locator('.sample').click()
    p.locator('dialog .primary').click()
    assert request(p, 'live')['source'] == 'live'
    long_wait(p)
    reply(p, 'live', {'data':live})
    elapsed = p.wait_for_function("""()=>document.querySelector('.sample.connected') &&
        performance.now()-fixture.calls.live.replied""").json_value()
    print(f'长请求返回至结果 {elapsed:.0f} ms')
    assert elapsed < 400, elapsed
    expect(p.locator('.sample.connected')).to_be_visible()
    expect(p.locator('.live-base iframe')).to_be_visible()
    frame = p.locator('.live-base iframe').element_handle()
    expect(p.locator('.pin.candidates')).to_have_count(8)
    expect(p.locator('.task-progress')).to_be_hidden()
    for token in ('cancel', 'error', 'walk'):
        navigate(p, 2)
        hold(p, 'route', token)
        p.locator('[aria-label="M3-O8 经 C 的绕行证据"]').click()
        points = request(p, token)['points']
        assert frame.evaluate("node => node === document.querySelector('.live-base iframe')")
        expect(p.locator('.route-workbench .route-wait')).to_be_visible()
        # Only send generic routing anchors. Check the selected walk by
        # coordinate, with no branch names, quotations or field notes.
        assert [pt['id'] for pt in points] == ['start','site','end']
        expected={pt["id"]:(pt["lng"],pt["lat"]) for group in ("exits","candidates","offices")
                  for pt in seed["network"][group]}
        assert [(pt['lng'],pt['lat']) for pt in points]==[expected[k] for k in ('M3','C','O8')]
        assert all(set(pt) <= {'id','name','lat','lng','poiId','indoor'} for pt in points)
        evidence = {'seconds':712,'meters':888,'steps':['模拟第一段','模拟第二段'],
                    'warnings':[],'tools':['mock'],'path':[[pt['lng'],pt['lat']] for pt in points]}
        if token=='cancel':
            dismiss(p)
            assert p.evaluate("fixture.calls.cancel.signal.aborted")
            reply(p, token, evidence)
            expect(p.locator('.route-line')).to_have_count(0)
        elif token=='error':
            reply(p, token, {'detail':'模拟路线失败'}, 503)
            expect(p.locator('.route-workbench [role=alert]')).to_contain_text('模拟路线失败')
            expect(p.locator('.route-line')).to_have_count(0)
            hold(p, 'route', 'recheck')
            p.get_by_role('button', name='重新复核', exact=True).click()
            assert request(p, 'recheck')['points'] == points
            expect(p.locator('.route-workbench .route-wait')).to_be_visible()
            reply(p, 'recheck', evidence)
            expect(p.locator('.route-workbench')).to_contain_text('888 米')
            expect(p.locator('.route-line polyline')).to_have_count(4)
            dismiss(p)
        else:
            reply(p, token, evidence)
            expect(p.locator('.route-workbench')).to_contain_text('888 米')
            expect(p.locator('.route-line polyline')).to_have_count(4)
            dismiss(p)
    mock_trip(p)
    # Temporary failures keep a verified result. A real authorization error
    # from the same stream must clear the live map and restore the sample.
    for code in ('rate', 'auth'):
        hold(p, 'analyze', code)
        p.locator('.sample').click()
        p.locator('dialog .primary').click()
        request(p, code)
        reply(p, code, {'code':code, 'error':'模拟请求失败'})
        expect(p.locator('.online-failure')).to_contain_text('在线结果未刷新' if code=='rate' else '已返回合成演示')
        expect(p.locator('.sample.connected')).to_have_count(1 if code=='rate' else 0)
    p.locator('[aria-label="恢复杭州示例"]').click()
    expect(p.locator('.sample')).to_contain_text('合成演示')
    print('OK mocked NDJSON progress, SDK overlays, route cancellation/retry/geometry')


def accessibility(p):
    p.emulate_media(reduced_motion='reduce')
    p.locator('.composer textarea').fill('只开一家')
    with measured(p, '减少动态效果下的助手', 0, '.thinking',
                  '.stats > div:first-child .motion-number[aria-label="11"]'):
        p.locator('.send').click()
    settled(p, 11)
    p.locator('.reset').click()
    settled(p, 17)
    p.locator('.help').press('Enter')
    expect(p.locator('dialog[open]')).to_be_visible()
    dismiss(p)
    expect(p.locator('.leaving')).to_have_count(0)
    p.set_viewport_size({'width':390,'height':844})
    for panel in ('result','chat','map'):
        nav = p.locator(f'[data-nav="{panel}"]')
        nav.click()
        expect(nav).to_have_attribute('aria-pressed','true')
        expect(p.locator('main.tab-'+panel)).to_be_visible()
        assert p.evaluate("""()=>document.getAnimations().every(a=>
            a.playState!=='running' || a.effect.getComputedTiming().duration<=1)""")
    p.emulate_media(reduced_motion='no-preference')
    for panel in ('chat','result','map','chat','result'):
        p.locator(f'[data-nav="{panel}"]').click()
        check_width(p, panel)
    settled(p, 17)
    expect(p.locator('.site-card.selected')).to_have_count(2)
    check_width(p,'settled')
    print('OK reduced motion, mobile panels, final visible values')


def verify(browser, url):
    offline = url.startswith('file:')
    p = browser.new_page(viewport={'width':1440,'height':900},offline=offline,
                         reduced_motion='no-preference')
    p.set_default_timeout(5000)
    errors = []
    p.on('pageerror', lambda exc: errors.append(str(exc)))
    p.on('console', lambda msg: errors.append(msg.text) if msg.type=='error' else None)
    downloads = []
    p.on('download', lambda download: downloads.append(download))
    if not offline:
        p.add_init_script(FIXTURES)
        p.route('https://webapi.amap.com/**', lambda r: r.fulfill(
            content_type='application/javascript',body=LOCA if '/loca?' in r.request.url else SDK))
    open_workspace(p, url, test_retry=not offline)
    settled(p, 17)
    # Keep the actual print document and replace only its native print dialog.
    p.evaluate("""()=>{
        const append = document.body.appendChild
        document.body.appendChild = function(node) {
            const result = append.call(this,node)
            if (node instanceof HTMLIFrameElement && node.title==='打印选址决策书') {
                delete this.appendChild
                node.contentWindow.print = () => {
                    window.printedReport = node.contentDocument.body.textContent
                    node.contentWindow.dispatchEvent(new Event('afterprint'))
                }
            }
            return result
        }
    }""")
    fast_actions(p, offline)
    assert len(downloads)==1 and '单店经营门槛' in Path(downloads[0].path()).read_text('utf8')
    transitions(p)
    decision_change(p)
    if not offline:
        seed = p.evaluate("async()=> (await fetch('/api/demo')).json()")
        feedback(p, seed)
        mock_live(p, seed)
    accessibility(p)
    assert len(downloads)==1, 'A cancelled report triggered a second download'
    assert not errors, errors
    p.close()
    print("动效验收完成",url)


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('url',nargs='?',default='http://127.0.0.1:8000/')
    ap.add_argument('--standalone',action='store_true')
    opts=ap.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge',headless=True)
        standalone=Path(__file__).resolve().parents[1]/'deliverables/V4/顺路开店-V4-浏览器演示.html'
        verify(browser, standalone.as_uri() if opts.standalone else opts.url)
        browser.close()
