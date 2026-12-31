"""Motion, accessibility and race checks for the no-key UI.

Run with a local URL, --standalone for a fresh build, or --standalone PATH
to test a specific HTML file without changing an existing release. The HTTP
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
    publicMode:false,web:true,live:true,jsKey:'test-only',llm:false,model:'mock',
    amap:{source:'env',missing:[],revision:'demo-revision',options:{
      radius:1500,rent:25000,exits:4,offices:12,candidates:8,competitors:25,qps:3,maxRequests:60}}
  })
  const id = fixture.next[key]
  if (!id) {
    if (key === 'demo' || key === 'simulate') return localFetch(url, init)
    if (key === 'selection/intent') return Response.json({source:'rules',intent:{
      city:'杭州',district:'上城区',areas:['钱江新城'],industry:'coffee',cash:300000,count:1}})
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


def local_switch(p, trigger, target, label):
    """Display available content in the first frame, even between two rapid switches."""
    sample = trigger.evaluate("""async (el,target)=>{
        const start=performance.now()
        el.click()
        return new Promise(resolve=>requestAnimationFrame(()=>{
            const next=document.querySelector(target)
            const busy=document.querySelector('.results-skeleton,.desk-skeleton,.view-skeleton,.in-scan')
            resolve({ms:Math.round(performance.now()-start),busy:busy?.className,
              ready:!!next?.getClientRects().length})
        }))
    }""",target)
    assert sample['ready'] and not sample.get('busy'), (label,sample)
    print(label,'首帧就绪',sample['ms'],'ms')


def navigate(p, tab):
    position = {1: 1, 2: 4, 3: 5}[tab]
    p.locator(f'.top nav button:nth-child({position})').click()
    check_width(p, tab)
    expect(p.locator('.top nav [aria-current=page]')).to_have_count(1)
    expect(p.locator(f'.top nav button:nth-child({position})')).to_have_attribute('aria-current', 'page')


def dismiss(p):
    p.keyboard.press("Escape")
    expect(p.locator("dialog[open]")).to_have_count(0)


def switch_dialog_body(trigger, label):
    # A close followed by showModal() in the same frame also loses the opener.
    kept = trigger.evaluate("""async button=>{
        const d=button.closest('dialog')
        let toggled=false
        const observer=new MutationObserver(()=>{toggled=true})
        observer.observe(d,{attributes:true,attributeFilter:['open']})
        button.focus()
        button.click()
        await new Promise(requestAnimationFrame)
        observer.disconnect()
        return !toggled && d.isConnected && d.open && d.contains(document.activeElement)
    }""")
    assert kept, (label, 'Dialog lost focus or left the top layer during navigation')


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
    p.goto(url + ("&" if "?" in url else "?") + "workspace=1")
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
    # A cold import may show a skeleton. The second tab shares that loaded module.
    navigate(p, 2)
    expect(p.locator('.in-bars svg')).to_have_count(1)
    with measured(p, '合成路线', 200, '.route-workbench[open] .route-wait', '.route-workbench[open] .route-summary'):
        p.locator('[aria-label="M3-O8 经 C 的绕行证据"]').click()
        expect(p.locator('.route-workbench[open] .route-skeleton')).to_be_visible()
        expect(p.locator('.route-line')).to_have_count(1)
    expect(p.locator('dialog[open]')).to_contain_text('165 秒')
    expect(p.locator('.route-workbench .route-wait')).to_have_count(0)
    # The second leg must start at the via badge. Choosing a segment mid-trace
    # should immediately reveal that segment and preserve the interactive map.
    legs=p.locator('.route-line g polyline:last-child').evaluate_all("""nodes=>nodes.map(n=>{
       const style=getComputedStyle(n)
       return [parseFloat(style.animationDelay),parseFloat(style.animationDuration)]
    })""")
    assert len(legs)==2 and abs(sum(legs[0])-legs[1][0])<.01, legs
    via=p.locator('.step-经').evaluate("el=>parseFloat(getComputedStyle(el).animationDelay)")
    assert abs(via-legs[1][0])<.01,(via,legs)
    p.locator('.review-leg.first .review-focus').click()
    expect(p.locator('.mapview .route-key')).to_contain_text('起点至门店')
    p.wait_for_timeout(420)
    shift=p.get_by_role('button',name='收起路线复核').evaluate("""async button=>{
        const pin=document.querySelector('.pin.candidates.waypoint')
        const spot=()=>{const b=pin.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]}
        const [x,y]=spot()
        button.click()
        return new Promise(done=>requestAnimationFrame(()=>{
          const [left,top]=spot()
          done(Math.hypot(x-left,y-top))
        }))
    }""")
    assert shift<3, ('Dock collapse displaced the waypoint on the first frame',shift)
    expect(p.locator('.route-workbench.collapsed')).to_be_visible()
    p.get_by_role('button',name='展开路线复核').click()
    expect(p.locator('.review-leg.first .review-focus')).to_have_attribute('aria-pressed','true')
    dismiss(p)
    local_switch(p, p.locator('.top nav button').nth(4), '.in-buttons', '决策报告')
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
    local_switch(p, p.locator('.top nav button').first, '.workspace .stats', '返回工作台')
    settled(p, 17)


def transitions(p):
    composer=p.get_by_role("textbox", name="询问选址助手")
    composer.fill("尚未发送的草稿")
    p.get_by_role("button",name="放大地图").click()
    p.wait_for_timeout(420)
    pin=p.locator('.pin.best[data-point-id=B]')
    initial=pin.bounding_box()
    saw_navigation = False
    for tab in (2, 3, 2, 1, 3, 1):
        navigate(p, tab)
        saw_navigation |= p.get_by_role('main').evaluate('el=>el.getAnimations().length>0')
    assert saw_navigation, 'No navigation animation detected'
    settled(p, 17)
    expect(composer).to_have_value("尚未发送的草稿")
    composer.fill("")
    p.wait_for_timeout(450)
    restored=pin.bounding_box()
    assert max(abs(initial[k]-restored[k]) for k in ('x','y'))<2, (initial,restored)
    p.get_by_role("button",name="复位地图").click()
    expect(p.locator('main')).to_have_count(1)
    expect(p.locator('.pin.candidates')).to_have_count(8)
    p.locator('[data-site-id=B]').focus()
    expect(p.locator('.pin.linked[data-point-id=B]')).to_have_count(1)
    for index in (1, 0):
        choice = p.locator('.choice-tabs button').nth(index)
        result = '[data-site-id=A]' if index else '.stats'
        local_switch(p, choice, '.right-scroll:not([aria-busy=true]) '+result,
                     '候选点位' if index else '推荐组合')
        expect(choice).to_have_attribute('aria-pressed', 'true')
        expect(p.locator('.site-card')).to_have_count(8 if index else 2)
    # Interrupt the transition from the keyboard.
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
    local_switch(p, p.locator('button.in-chart-row').first,
                 '.in-contrast[aria-busy=false]', '对照组')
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
    local_switch(p, p.locator('.in-filters button').nth(1),
                 '#in-samples[aria-busy=false] .in-type-1', '路线筛选')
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
    opener.press('Enter')
    offline = p.url.startswith('file:')
    switch_dialog_body(dialog.get_by_role('button', exact=True,
        name='查看合成案例' if offline else '设置高德地图与选址助手'), '帮助进入设置')
    expect(dialog).to_have_accessible_name('演示模式与外观' if offline else '设置')
    dismiss(p)
    expect(opener).to_be_focused()
    # Interrupt a close with another opener in the same browser task.
    opener.press('Enter')
    expect(dialog).to_be_visible()
    p.evaluate("""()=>{document.querySelector('.modal-head button').click()
        queueMicrotask(()=>document.querySelector('.sample').click())}""")
    p.wait_for_timeout(240)  # outlive the old exit deadline
    expect(dialog).to_have_count(1)
    if p.url.startswith('file:'):
        expect(dialog).to_contain_text('地图采用合成案例')
        expect(dialog).to_contain_text('本机比铺和测算')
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


def feedback_continuity(p):
    """Labels, range fills and reversed dialog transitions start at the visible position."""
    area=p.locator('#trial-wait').bounding_box()
    p.mouse.move(area['x']+area['width']*.65,area['y']+area['height']/2)
    p.mouse.down()
    sample=p.locator('.time-meter').evaluate("""el=>{
        const wait=Number(document.querySelector('#trial-wait').value)
        const share=el.querySelector('b').getBoundingClientRect().width/el.getBoundingClientRect().width
        return {wait,share,needed:wait/(165+wait)}
    }""")
    p.mouse.up()
    assert sample['wait']>16 and abs(sample['share']-sample['needed'])<.008,sample
    assert p.locator('.messages').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    idle(p)
    p.locator('.change-summary button').first.click()
    settled(p,17)
    for w,h in [(1440,900),(390,844)]:
        p.set_viewport_size(dict(width=w,height=h))
        state=p.locator('.sample').evaluate("""button=>new Promise(resolve=>{
          button.click()
          function interrupt(){
            const dialog=document.querySelector('dialog[open]')
            if(!dialog)return requestAnimationFrame(interrupt)
            const move=dialog.getAnimations().find(a=>a.effect.target===dialog)
            if(move){move.pause();move.currentTime=72;move.play()}
            const position=()=>[dialog.getBoundingClientRect().top,parseFloat(getComputedStyle(dialog).opacity)]
            const before=position()
            dialog.querySelector('.modal-head button').click()
            queueMicrotask(()=>resolve({before,after:position(),inert:dialog.inert,open:dialog.open}))
          }
          requestAnimationFrame(interrupt)
        })""")
        assert state['inert'] and not state['open'],state
        assert abs(state['before'][0]-state['after'][0])<2 and abs(state['before'][1]-state['after'][1])<.02,(w,state)
        expect(p.locator('dialog.leaving')).to_have_count(0)
    p.set_viewport_size(dict(width=1440,height=900))
    print('OK pointer-aligned time meter and interrupted dialogs on desktop and mobile')


def map_interruption(p):
    """Changing the available map area must not displace a waypoint before the camera moves."""
    for width,height in ((1440,900),(390,844)):
        p.set_viewport_size(dict(width=width,height=height))
        if width<1000:
            p.locator('[data-nav=chat]').click()
        p.locator('.trace-button:visible').first.click()
        expect(p.locator('.route-workbench .route-summary')).to_be_visible()
        p.wait_for_timeout(420)
        result=p.evaluate("""async()=>{
          const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
          const center=()=>{
            const rect=document.querySelector('.pin.candidates[data-point-id=C]').getBoundingClientRect()
            return [rect.x+rect.width/2,rect.y+rect.height/2]
          }
          const shifts=[]
          async function change(name){
            const [x,y]=center()
            document.querySelector('.route-workbench [aria-label="'+name+'"]').click()
            await frame()
            const [a,b]=center()
            shifts.push(Math.hypot(a-x,b-y))
            const dock=document.querySelector('.route-workbench')
            const map=document.querySelector('.mapview')
            if(dock&&innerWidth<=1000&&Math.abs(dock.getBoundingClientRect().top-
              map.getBoundingClientRect().bottom)>2)throw Error('Gap between sheet and map')
          }
          await change('收起路线复核')
          await change('展开路线复核')
          if(innerWidth>1000)await change('收起路线复核')
          await new Promise(resolve=>setTimeout(resolve,450))
          await change('关闭')
          return shifts
        }""")
        assert max(result)<4,(width,result)
        expect(p.locator('.route-workbench')).to_have_count(0)
        p.wait_for_timeout(450)
        origin=p.locator('.pin.best[data-point-id=B]').bounding_box()
        # Intentional interruptions. An old raster transform must never survive
        # the final frame, even when the motion preference changes mid-zoom.
        p.get_by_role('button',name='放大地图').click()
        p.wait_for_function("()=>!!document.querySelector('.mapview>canvas').style.transform")
        p.emulate_media(reduced_motion='reduce')
        p.wait_for_function("()=>!document.querySelector('.mapview>canvas').style.transform")
        p.get_by_role('button',name='复位地图').click()
        reset=p.locator('.pin.best[data-point-id=B]').bounding_box()
        assert max(abs(origin[k]-reset[k]) for k in ('x','y'))<2,(width,origin,reset)
        p.emulate_media(reduced_motion='no-preference')
    p.set_viewport_size(dict(width=1440,height=900))
    p.wait_for_timeout(550)
    print('OK camera interruption, rapid dock reversal and mobile map alignment')


def map_gestures(p):
    """Cancelling a drag returns the marker without committing a location."""
    pin=p.locator('.pin.best[data-point-id=B]')
    start=pin.bounding_box()
    x,y=start['x']+start['width']/2,start['y']+start['height']/2
    for event in ('Escape','pointercancel'):
        p.mouse.move(x,y)
        p.mouse.down()
        p.mouse.move(x+48,y-32,steps=6)
        expect(p.locator('.pin-guide')).to_have_count(1)
        if event=='Escape':
            p.keyboard.press('Escape')
        else:
            pin.dispatch_event(event,{'pointerId':1,'pointerType':'mouse','bubbles':True})
        # Read the actual starting keyframe, independent of the capture rate.
        shift=pin.evaluate("""el=>el.getAnimations().flatMap(a=>{
          const first=a.effect.getKeyframes()[0].translate
          return first ? first.split(' ').map(parseFloat) : []
        })""")
        p.mouse.up()
        assert len(shift)==2 and abs(shift[0]-48)<1 and abs(shift[1]+32)<1,(event,shift)
        p.wait_for_timeout(380)
        pos=pin.bounding_box()
        assert max(abs(start[k]-pos[k]) for k in ('x','y'))<1,(event,start,pos)
        expect(p.locator('.pin-guide,.pin.is-moving,.change-summary,dialog[open]')).to_have_count(0)
    print('OK drag cancellation and geographic return')


def pinch_zoom(p):
    """A pinch keeps the map beneath the fingertips without editing a candidate."""
    p.set_viewport_size(dict(width=390,height=844))
    p.locator('[data-nav=map]').click()
    p.wait_for_timeout(460)
    device=p.context.new_cdp_session(p)
    device.send('Emulation.setTouchEmulationEnabled',{'enabled':True,'maxTouchPoints':5})
    def touch(kind,*pairs):
        device.send('Input.dispatchTouchEvent',{'type':'touch'+kind,'touchPoints':[
            {'x':pair[0],'y':pair[1],'id':i+1} for i,pair in enumerate(pairs) if pair]})
    def centers():
        return p.evaluate("""()=>['B','C'].map(id=>{
            const b=document.querySelector('[data-point-id='+id+']').getBoundingClientRect()
            return [b.x+b.width/2,b.y+b.height/2]
        })""")
    try:
        initial=centers()
        touch('Start',(100,375))
        touch('Start',(100,375),(280,375))
        for i in range(1,11):
            touch('Move',(100-3*i,375-i),(280+6*i,375-i))
        p.wait_for_timeout(90)
        zoomed=centers()
        # Scale 1.5 around (190,375) while translating to (205,365).
        for (x,y),(a,b) in zip(initial,zoomed):
            assert abs(a-(205+(x-190)*1.5))<2 and abs(b-(365+(y-375)*1.5))<2,(initial,zoomed)
        # CDP's touchEnd takes the lifted contact, keeping id 1 down.
        touch('End',None,(340,365))
        touch('Move',(84,382))
        touch('End')
        p.wait_for_timeout(160)
        moved=centers()
        for (x,y),(a,b) in zip(zoomed,moved):
            assert abs(a-x-14)<2 and abs(b-y-17)<2,(zoomed,moved)
        p.get_by_role('button',name='复位地图').click()
        p.wait_for_timeout(420)
        assert centers()==initial
        # A two-finger gesture may also start directly on a draggable point.
        x,y=initial[0]
        touch('Start',(x,y))
        touch('Move',(x+8,y+6))
        touch('Start',(x+8,y+6),(285,360))
        touch('Move',(x-8,y+12),(303,350))
        touch('End')
        p.wait_for_timeout(450)
        expect(p.locator('.pin-guide,.pin.is-moving,.change-summary,dialog[open]')).to_have_count(0)
        assert not p.locator('.mapview>canvas').evaluate('el=>el.style.transform')
        p.get_by_role('button',name='复位地图').click()
        p.wait_for_timeout(450)
        assert centers()==initial
    finally:
        device.send('Emulation.setTouchEmulationEnabled',{'enabled':False})
        device.detach()
        p.set_viewport_size(dict(width=1440,height=900))
    print('OK pinch projection, one-finger continuation and no accidental point edit')


def overlays(p):
    """Transient map and price overlays keep a single active target."""
    themes=p.locator('.topic-bar button')
    for index in (1,2,3,4,5,6,0,1):
        themes.nth(index).press('Enter')
        expect(themes.nth(index)).to_have_attribute('aria-pressed','true')
        assert p.locator('.scene-drawing:not(.map-out)').count()==int(index!=0)
    # Reverse before the previous scene has finished fading. On every frame
    # the legend, controls and live drawing must identify just one topic.
    states = p.locator('.topic-bar').evaluate("""async bar=>{
        const map=bar.closest('.mapview'), buttons=bar.querySelectorAll('button'), frames=[]
        const legend=map.querySelector('.scene-legend')
        for(const i of [2,1,2,1]){
            const button=buttons[i]
            button.focus()
            button.click()
            await new Promise(requestAnimationFrame)
            frames.push([map.dataset.topic,button===document.activeElement,
                bar.querySelectorAll('[aria-pressed=true]').length,button.getAttribute('aria-pressed'),
                legend?.isConnected && legend.getAttribute('aria-label')===button.getAttribute('aria-label')+'图例',
                map.querySelectorAll('.scene-drawing:not(.map-out)').length])
        }
        return frames
    }""")
    assert states == [[topic, True, 1, 'true', True, 1] for topic in ('value','heat','value','heat')], states
    heat=p.get_by_role('button',name='查看热力权重')
    heat.press('Enter')
    expect(p.get_by_role('button',name='关闭明细')).to_be_focused()
    p.keyboard.press('Escape')
    expect(heat).to_be_focused()
    assert p.locator('.scene-list').evaluate_all(
        "els=>els.every(el=>el.inert && el.getAttribute('aria-hidden')==='true')")
    expect(p.locator('.scene-list,.map-out')).to_have_count(0)
    themes.nth(3).press('Enter')
    center=p.locator('[aria-label=周边分析中心]')
    expect(center).to_be_visible()
    p.wait_for_timeout(340)
    option='A' if center.input_value()!='A' else 'B'
    layers=center.evaluate("""async (el,id)=>{
        el.value=id
        el.dispatchEvent(new Event('change',{bubbles:true}))
        await new Promise(requestAnimationFrame)
        return [...document.querySelectorAll('.scene-drawing:has(polygon)')].map(
          n=>n.classList.contains('map-out'))
    }""",option)
    assert sorted(layers)==[False,True],layers
    expect(p.locator('.scene-drawing.map-out')).to_have_count(0)
    expect(p.locator('.pin.radius-center')).to_have_attribute('data-point-id',option)
    themes.first.click()
    p.locator('.offer-open').first.click()
    table=p.locator('.offer-body table')
    expect(table.locator('td button')).to_have_count(9)
    for w,h in ((1440,900),(390,844),(320,640)):
        p.set_viewport_size(dict(width=w,height=h))
        for index in (8,0,4):
            table.locator('td button').nth(index).press('Enter')
        p.wait_for_timeout(390)
        errors=table.evaluate("""el=>{
          const s=getComputedStyle(el,'::after'),t=new DOMMatrix(s.transform)
          const b=el.getBoundingClientRect(),c=el.querySelector('[aria-pressed=true]').getBoundingClientRect()
          return [c.x-b.x-t.e,c.y-b.y-t.f,c.width-parseFloat(s.width),c.height-parseFloat(s.height)]
        }""")
        assert max(map(abs,errors))<1.1,(w,errors)
        check_width(p,'offer grid')
    dismiss(p)
    p.set_viewport_size(dict(width=1440,height=900))
    p.wait_for_timeout(450)
    print('OK seven analysis views, legend focus, area crossfade and quote grid at 3 widths')


def reading_positions(p):
    """Returning from a POI or a large table must not lose the reader's place."""
    p.set_viewport_size(dict(width=390,height=844))
    p.locator('[data-nav=map]').click()
    launch=p.get_by_role('button',name='探索地点')
    launch.click()
    p.get_by_role('button',name='执行地点检索').click()
    entry=p.locator('.poi-results button').last
    entry.focus()
    p.wait_for_timeout(360)
    top=p.locator('.poi-scroll').evaluate('el=>el.scrollTop')
    assert top>0
    p.keyboard.press('Enter')
    expect(p.get_by_role('button',name='返回检索列表')).to_be_focused()
    p.wait_for_timeout(310)
    p.keyboard.press('Escape')
    expect(entry).to_be_focused()
    p.wait_for_timeout(310)
    assert abs(p.locator('.poi-scroll').evaluate('el=>el.scrollTop')-top)<2
    p.keyboard.press('Escape')
    expect(launch).to_be_focused()
    navigate(p,2)
    toggle=p.locator('[aria-controls=in-samples]')
    toggle.click()
    p.wait_for_timeout(450)
    toggle.evaluate("el=>el.scrollIntoView({block:'center'})")
    y=toggle.bounding_box()['y']
    toggle.click()
    expect(p.locator('.in-traces tbody tr')).to_have_count(6)
    assert abs(toggle.bounding_box()['y']-y)<3
    p.set_viewport_size(dict(width=1440,height=900))
    navigate(p,1)
    p.get_by_role('button',name='复位地图').click()
    p.wait_for_timeout(480)
    print('OK mobile POI scroll, return focus and sample table collapse')


def continuity(p):
    """Neither a new explanation nor a changed selection may teleport a retained card."""
    settled(p,17)
    # Observe before paint. Polling after an assertion would miss a one-frame jump.
    for seconds, ids in [(15,'BC'),(16,'BH'),(None,'BC'),(None,'BC')]:
        result = p.evaluate("""async seconds=>{
          const box=document.querySelector('.right-scroll')
          const card=box.querySelector('[data-site-id="B"]')
          const position=()=>card.getBoundingClientRect().top-box.getBoundingClientRect().top
          const before=position()
          const first=await new Promise(resolve=>{
            const observe=new MutationObserver(()=>{
              if(document.querySelector('.results[aria-busy=true]'))return
              observe.disconnect()
              resolve(position())
            })
            observe.observe(box,{childList:true,subtree:true,characterData:true})
            if(seconds===null)box.querySelector('.change-summary button').click()
            else {
              const slider=document.querySelector('#trial-wait')
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,seconds)
              slider.dispatchEvent(new Event('input',{bubbles:true}))
            }
          })
          await Promise.allSettled(box.getAnimations({subtree:true}).map(a=>a.finished))
          return {before,first,end:position(),retained:card.isConnected,
            selected:[...box.querySelectorAll('.site-card.selected')].map(b=>b.dataset.siteId).join(''),
            pins:[...document.querySelectorAll('.pin.best')].map(b=>b.dataset.pointId).sort().join('')}
        }""",seconds)
        assert result['retained'] and abs(result['first']-result['before'])<2, (seconds,result)
        assert result['selected']==result['pins']==ids,(seconds,result)
        expect(p.locator('.departing-card')).to_have_count(0)
    settled(p,17)
    print('OK 15s → 16s → undo twice, B remains anchored and selection matches map')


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


def conversation_reading(p,seed):
    box=p.locator('.composer textarea')
    column=p.locator('.messages')
    def question(token):
        hold(p,'chat',token)
        box.fill('检查长回复')
        box.press('Enter')
        request(p,token)
    def answer(token):
        reply(p,token,{**seed,'text':'先检查入口和人流。'+'需要复核现场等待时间与客流差异。'*36})
        expect(column.locator('.reply-text').last).to_contain_text('先检查入口')
    def check_start():
        p.wait_for_function("""()=>{
            const col=document.querySelector('.messages')
            const a=Array.from(col.querySelectorAll('.assistant-name')).at(-1)
            const dy=a.getBoundingClientRect().top-col.getBoundingClientRect().top
            return dy>=0&&dy<90
        }""")
    question('read')
    answer('read')
    check_start()
    question('pause')
    expect(column.locator('.thinking')).to_be_visible()
    p.wait_for_timeout(580)
    column.evaluate("el=>el.scrollTo({top:115,behavior:'instant'})")
    p.wait_for_timeout(80)
    answer('pause')
    badge=p.locator('.unread-note')
    expect(badge).to_be_visible()
    assert abs(column.evaluate('el=>el.scrollTop')-115)<2
    badge.click()
    check_start()
    expect(badge).to_have_count(0)
    print('OK long answers, user scroll interruption and unread jump')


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
    hold(p, 'analyze', 'cancelCity')
    p.locator('.sample').click()
    p.locator('dialog .primary').click()
    request(p, 'cancelCity')
    p.locator('.sample').click()
    p.locator('dialog .online-cancel').click()
    assert p.evaluate("fixture.calls.cancelCity.signal.aborted")
    reply(p, 'cancelCity', {'data':live})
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
    replay=p.evaluate("""async()=>{
        await new Promise(requestAnimationFrame)
        return document.getAnimations().filter(a=>a.playState==='running'&&a instanceof CSSAnimation&&
          a.effect.getTiming().iterations===1).map(a=>a.animationName)
    }""")
    assert not replay,('Old entrance animations restarted',replay)
    for panel in ('chat','result','map','chat','result'):
        p.locator(f'[data-nav="{panel}"]').click()
        check_width(p, panel)
    settled(p, 17)
    expect(p.locator('.site-card.selected')).to_have_count(2)
    check_width(p,'settled')
    print('OK reduced motion, mobile panels, final visible values')


def wizard_round_trip(p):
    """Keep edits and the reading target through forward, reverse and preference changes."""
    brief = p.get_by_label('开店需求', exact=True)
    text = '杭州上城区钱江新城，想开一家咖啡店，启动资金30万元'
    brief.fill(text)
    brief.press('Enter')
    heading = p.locator('.v8-content h1')
    expect(heading).to_be_focused()
    budget = p.get_by_label('月租预算（元）', exact=True)
    budget.fill('25111')
    summary = p.locator('.v9-assumptions summary')
    summary.press('Enter')
    orders = p.get_by_label('预计日订单', exact=True)
    orders.fill('160')
    p.emulate_media(reduced_motion='reduce')
    expect(orders).to_be_focused()
    expect(orders).to_have_value('160')
    p.emulate_media(reduced_motion='no-preference')
    for _ in range(3):
        summary.press('Enter')
    expect(summary).to_be_focused()
    expect(orders).to_be_hidden()
    p.get_by_role('button', name='比较商圈', exact=True).press('Enter')
    expect(heading).to_have_text('杭州商圈对比')
    expect(heading).to_be_focused()
    expect(p.locator('.v8-progress [aria-current=step]')).to_contain_text('比较商圈')
    local_switch(p, p.get_by_role('button', name='修改条件', exact=True), '.v8-criteria', '修改条件')
    expect(heading).to_be_focused()
    expect(budget).to_have_value('25111')
    expect(orders).to_have_value('160')
    p.get_by_role('button', name='返回首页', exact=True).press('Enter')
    expect(brief).to_have_value(text)


def project_transitions(p):
    """Exercise the selection flow with motion enabled, including a wrapped tab strip."""
    p.set_viewport_size(dict(width=1440,height=900))
    p.locator('.top .brand').press('Enter')
    opener=p.locator('.v7-home').get_by_role('button',name='项目管理',exact=True)
    opener.press('Enter')
    dialog=p.locator('dialog.v5-dialog[open]')
    create=dialog.get_by_role('button',name='新建项目',exact=True)
    switch_dialog_body(create, '项目管理进入新建项目')
    expect(dialog).to_have_accessible_name('新建选址项目')
    assert dialog.evaluate("""async d=>{
        d.querySelector('.v5-cap button').click()
        await Promise.resolve()
        return !d.open && d.inert
    }""")
    expect(opener).to_be_focused()
    expect(p.locator('dialog.v5-dialog')).to_have_count(0)

    wizard_round_trip(p)
    p.get_by_role('button',name='体验杭州三商圈',exact=True).press('Enter')
    expect(p.locator('.v9-choices article')).to_have_count(3)
    p.locator('.v9-choices .v9-open').first.press('Enter')
    expect(p.locator('.v8-detail')).to_contain_text('江畔办公楼北门')
    switched=p.locator('.v8-sites').evaluate("""async list=>{
        const frame=()=>new Promise(requestAnimationFrame)
        const active=list.querySelector('[aria-pressed=true]')
        const other=list.querySelector('[aria-pressed=false]')
        const matches=button=>document.querySelector('.v8-detail h2').textContent===
            button.querySelector('.v8-row-title b').textContent
        other.focus()
        other.click()
        await frame()
        const detail=document.querySelector('.v8-detail-wrap')
        const moving=detail.getAnimations({subtree:true}).some(a=>a.playState==='running')
        const changed=matches(other) && document.activeElement===other
        active.focus()
        active.click()
        await frame()
        return moving && changed && matches(active) && document.activeElement===active
    }""")
    assert switched, 'The active shop and animated score detail must agree on the first frame'
    p.set_viewport_size(dict(width=390,height=844))
    tabs=p.locator('.v8-tabs[data-surface=segments]')
    for name,target in [('开店核查','.v7-checks'),('综合评分','.v8-detail'),('开店核查','.v7-checks')]:
        local_switch(p, tabs.get_by_role('button',name=name,exact=True), target, name)
    expect(tabs.locator('[aria-pressed=true]')).to_have_text('开店核查')
    offsets=tabs.evaluate("""async bar=>{
        await new Promise(requestAnimationFrame)
        await Promise.allSettled(bar.getAnimations({subtree:true})
          .filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished))
        const button=bar.querySelector('[aria-pressed=true]')
        const s=getComputedStyle(bar,'::before'),m=new DOMMatrix(s.transform)
        return [m.e-button.offsetLeft,m.f-button.offsetTop,
          m.a*parseFloat(s.width)-button.offsetWidth,parseFloat(s.height)-button.offsetHeight]
    }""")
    assert max(map(abs,offsets))<1.1, ('Wrapped category indicator',offsets)
    check_width(p,'wrapped project categories')
    tabs.get_by_role('button',name='综合评分',exact=True).press('Enter')
    p.get_by_role('button',name='多店组合试算',exact=True).press('Enter')
    expect(p.locator('.v9-trial')).to_contain_text('3 个商圈')
    for name in ('使用最新数据重新比较','查看首次比较','使用最新数据重新比较'):
        p.get_by_role('button',name=name,exact=True).press('Enter')
    p.emulate_media(reduced_motion='reduce')
    expect(p.locator('.v9-modes [aria-pressed=true]')).to_have_text('使用最新数据重新比较')
    expect(p.locator('.v9-modes [aria-pressed=true]')).to_be_focused()
    expect(p.locator('.v8-area .v9-delta')).to_have_count(3)
    expect(p.locator('.v9-trial')).to_have_count(0)
    assert p.locator('.v5-page').evaluate("""el=>el.getAnimations({subtree:true}).every(a=>
        a.playState!=='running'||a.effect.getComputedTiming().duration<=1)""")
    p.locator('.v5-crumb button').press('Enter')
    expect(dialog).to_be_visible()
    p.keyboard.press('Escape')
    assert p.evaluate("""async()=>{
        await new Promise(requestAnimationFrame)
        return !document.querySelector('dialog.v5-dialog')
    }""")
    print('OK project dialog focus, interrupted categories and live reduced motion in area comparison')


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
    map_interruption(p)
    map_gestures(p)
    pinch_zoom(p)
    overlays(p)
    feedback_continuity(p)
    reading_positions(p)
    continuity(p)
    decision_change(p)
    if not offline:
        seed = p.evaluate("async()=> (await fetch('/api/demo')).json()")
        feedback(p, seed)
        conversation_reading(p, seed)
        mock_live(p, seed)
    accessibility(p)
    project_transitions(p)
    assert len(downloads)==1, 'A cancelled report triggered a second download'
    assert not errors, errors
    p.close()
    print("动效验收完成",url)


@contextmanager
def motion_target(url, standalone):
    if standalone is None:
        yield url
    elif standalone:
        yield Path(standalone).resolve(strict=True).as_uri()
    else:
        # Never run the current motion contract against an older judging package.
        from tempfile import TemporaryDirectory
        if __package__:
            from .standalone import render
        else:
            from standalone import render
        with TemporaryDirectory() as folder:
            page = Path(folder) / 'motion.html'
            page.write_bytes(render())
            yield page.as_uri()


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('url',nargs='?',default='http://127.0.0.1:8000/')
    ap.add_argument('--standalone', nargs='?', const='', metavar='HTML',
                    help='Build a temporary offline page or test the specified local HTML file')
    opts=ap.parse_args()
    with motion_target(opts.url, opts.standalone) as target, sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge',headless=True)
        try:
            verify(browser, target)
        finally:
            browser.close()
