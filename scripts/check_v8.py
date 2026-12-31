"""Exercise the selection workflow against built services and the offline file."""
import argparse
from datetime import date
from contextlib import nullcontext
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from scripts.check_v6 import serve, button, field


def widths(page, dest, name):
    for w,h in [(1440,900),(1024,768),(820,1180),(768,1024),(390,844),(320,720)]:
        page.set_viewport_size({"width":w,"height":h})
        page.evaluate("document.querySelectorAll('.v7-home,.v5-page,dialog').forEach(x=>x.scrollTo(0,0))")
        page.wait_for_timeout(90)
        overflow=page.evaluate("""() => [...document.querySelectorAll('.v7-home,.v5-page,.v8-comparison,.v8-score,.v8-step,.v8-criteria')]
          .filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.scrollWidth,e.clientWidth])""")
        assert not overflow,(name,w,overflow)
        if dest:
            dest.mkdir(parents=True,exist_ok=True)
            page.screenshot(path=dest/f'{name}-{w}.png',full_page=True)
    page.set_viewport_size({"width":1440,"height":900})


def catalog(page):
    return page.evaluate("""async () => {
      const db = await new Promise((resolve,reject) => {
        const r=indexedDB.open('shunlu-projects-v1')
        r.onsuccess=()=>resolve(r.result)
        r.onerror=()=>reject(r.error)
      })
      try {
        return await new Promise((resolve,reject)=>{
          const req=db.transaction(['projects']).objectStore('projects').getAll()
          req.onsuccess=()=>resolve(req.result.map(r=>r.value))
          req.onerror=()=>reject(req.error)
        })
      } finally { db.close() }
    }""")


def imported(browser, url, shots):
    """Exercise mobile keyboard entry, a staged file and independent district edits."""
    ctx=browser.new_context(locale='zh-CN',offline=url.startswith('file:'),reduced_motion='reduce',
      viewport={'width':390,'height':844},service_workers='block')
    page=ctx.new_page()
    page.set_default_timeout(7500)
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.goto(url)
    expect(page.locator('header.nav a.skip')).to_be_attached()
    page.keyboard.press('Tab')
    expect(page.get_by_role("link",name="跳至选址")).to_be_focused()
    page.keyboard.press('Enter')
    expect(page.locator('#main-panel')).to_be_focused()
    field(page,'开店需求').fill('   ')
    button(page,'开始智能选址').click()
    expect(field(page,'开店需求')).to_be_focused()
    expect(page.locator('.v8-prompt [role=status]')).to_contain_text('城市')
    expect(field(page,'开店需求')).to_have_attribute('aria-invalid','true')
    button(page,'填入示例').click()
    expect(page.locator('.v8-prompt [role=status]')).to_be_empty()
    expect(field(page,'开店需求')).not_to_have_attribute('aria-invalid','true')
    field(page,'开店需求').press('Enter')
    field(page,'月租预算（元）').fill('21000')
    more=page.locator('.advanced-criteria > summary')
    expect(more).to_contain_text('更多选址条件')
    expect(field(page,'备选商圈')).to_be_hidden()
    more.press('Enter')
    field(page,'备选商圈').fill('西溪，西溪商圈')
    more.press('Enter')
    expect(more).to_contain_text('西溪，西溪商圈')
    button(page,'比较商圈').click()
    expect(page.get_by_role('alert')).to_contain_text('不同的商圈')
    expect(field(page,'备选商圈')).to_be_focused()
    field(page,'备选商圈').fill('')
    button(page,'导入商圈或招租资料').click()
    dlg=page.get_by_role('dialog')
    expect(field(dlg,'目标资料').locator('option')).to_have_count(2)
    today=date.today().isoformat()
    def upload(csv):
        field(dlg,'选择数据文件').set_input_files(dict(name='比铺.csv',mimeType='text/csv',buffer=csv.encode('utf-8-sig')))
        expect(dlg).to_contain_text('已读取')
        button(dlg,'预览导入').click()
        button(dlg,'用于本次比较').click()
    header='编号,城市,区域,铺位名称,月租,出租状态,来源,资料日期\n'
    upload(header+f"A,宁波,东部,异地铺位,21000,确认在租,核实样例,{today}")
    expect(dlg.get_by_role('alert')).to_contain_text('请仅导入杭州')
    button(dlg,'取消').click()
    assert not catalog(page)
    button(page,'导入商圈或招租资料').click()
    upload(header+f'A,杭州,西溪,西门小铺,21000,确认在租,核实样例,{today}\n'
           f'B,杭州市,江南,东门小铺,23000,确认在租,核实样例,{today}')
    expect(page.locator('.v8-temp')).to_contain_text('2 条招租线索')
    button(page,'导入商圈或招租资料').click()
    field(dlg,'目标资料').select_option('markets')
    wrong='城市,范围,日期,来源,均次消费\n'+f'绍兴,越城,{today},街头访谈,16'
    field(dlg,'选择数据文件').set_input_files(dict(name='外地.csv',mimeType='text/csv',buffer=wrong.encode('utf-8-sig')))
    expect(dlg.get_by_role('alert')).to_contain_text('请仅导入杭州的商圈资料')
    expect(button(dlg,'预览导入')).to_be_disabled()
    upload('范围,日期,来源,均次消费,客流人次,统计时段\n'+f'西溪,{today},路口观察,18,305,工作日早七点')
    expect(page.locator('.v8-temp')).to_contain_text('1 条商圈数据')
    field(page,'城市').fill('宁波')
    button(page,'比较商圈').click()
    expect(page.get_by_role('alert')).to_contain_text('切换城市')
    field(page,'城市').fill('杭州')
    button(page,'比较商圈').click()
    expect(page.locator('.v8-area')).to_have_count(2)
    expect(page.locator('.v8-area').first).to_contain_text('305 人次')
    assert not catalog(page)
    button(page,'修改条件').click()
    expect(field(page,'月租预算（元）')).to_have_value('21000')
    button(page,'比较商圈').click()
    button(page,'查看西溪铺位').click()
    expect(page.locator('.v7-leads')).to_contain_text('西门小铺')
    expect(page.locator('.v7-leads')).not_to_contain_text('东门小铺')
    button(page,'加入候选').click()
    button(page,'查看 1 处候选评分').click()
    expect(page.locator('.v8-score')).to_contain_text('至少需要两处')
    button(page,'编辑铺位').click()
    field(dlg,'月租').fill('22500')
    button(dlg,'保存铺位').click()
    expect(page.locator('.v8-sites')).to_contain_text('月租超预算')
    button(page,'商圈对比').click()
    button(page,'查看江南铺位').click()
    expect(page.locator('.v7-leads')).to_contain_text('东门小铺')
    records=catalog(page)
    assert len(records)==2 and len({p['selection']['group'] for p in records})==1
    assert all(p['budget']==21000 and p['goals']==dict(cash=300000,months=18) for p in records)
    assert {p['area']:len(p['shops']) for p in records}=={'西溪':1,'江南':0}
    assert not errors,errors
    ctx.close()


def network(browser, url):
    """Intercept optional providers locally to exercise consent, partial data and cancellation."""
    ctx=browser.new_context(locale='zh-CN',service_workers='block',reduced_motion='reduce')
    page=ctx.new_page()
    page.set_default_timeout(7000)
    requests=[]
    sent=[]
    held=[]
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/api/status',lambda r:r.fulfill(json={'live':True,'web':True,'publicMode':True,'model':'本地规则',
              'amap':{'revision':'v8-map','source':'session'}}))
    page.route('**/api/llm/plan-target',lambda r:r.fulfill(json={
                'enabled':True,'host':'example.org','model':'测试引擎','revision':'v8-model'}))
    def intent(route):
        body=route.request.post_data_json
        if not body.get('useModel'):
            route.abort()
            return
        sent.append((route.request.headers,body))
        route.fulfill(json={'source':'model','intent':{'city':'杭州','industry':'bakery','cash':100000,'budget':18000,'areas':['乙街']}})
    def amap(route):
        req=route.request
        requests.append((req.headers,req.post_data_json))
        if len(requests)==1:
            held.append(route)
        elif len(requests)<4:
            route.fulfill(json={'items':[dict(name='甲街',lng=120,lat=30)]})
        else:
            route.fulfill(status=429,json={'detail':'额度不足'})
    page.route('**/api/selection/intent',intent)
    page.route('**/api/amap/search',amap)
    page.goto(url)
    text='杭州卖可颂，启动资金十万元'
    field(page,'开店需求').fill(text)
    button(page,'开始智能选址').click()
    expect(page.locator('.v8-step')).to_contain_text('本机规则')
    expect(field(page,'可用资金（元）')).to_have_value('100000')
    field(page,'可用资金（元）').fill('220000')
    button(page,'模型辅助识别').click()
    expect(page.locator('.v7-consent')).to_contain_text('example.org')
    button(page,'取消').click()
    assert not sent and not requests
    button(page,'模型辅助识别').click()
    button(page,'确认发送本次需求').click()
    expect(field(page,'业态')).to_have_value('bakery')
    expect(field(page,'月租预算（元）')).to_have_value('18000')
    expect(field(page,'可用资金（元）')).to_have_value('220000')
    expect(field(page,'备选商圈')).to_be_visible()
    expect(field(page,'备选商圈')).to_have_value('乙街')
    assert len(sent)==1 and sent[0][1]==dict(text=text,useModel=True)
    assert sent[0][0]['x-selection-consent']=='once' and sent[0][0]['x-llm-revision']=='v8-model'
    field(page,'备选商圈').fill('甲街')
    page.locator('.v8-online input').check()
    with page.expect_request('**/api/amap/search'):
        button(page,'比较商圈').click()
    button(page,'取消查询').click()
    if held:
        held[0].abort()
    expect(button(page,'比较商圈')).to_be_visible()
    assert len(requests)==1, '取消未停止高德采样'
    assert not catalog(page)
    button(page,'比较商圈').click()
    expect(page.locator('.v8-step')).to_contain_text('额度不足')
    expect(page.locator('.v8-area')).to_have_count(1)
    expect(page.locator('.v8-area')).to_contain_text('尚无可核实')
    expect(page.locator('.v8-area')).to_contain_text('1 / 待核实')
    assert len(requests)==4 and all(h['x-amap-revision']=='v8-map' for h,_ in requests)
    assert all(set(d)<=set('city keywords types center radius size'.split()) for _,d in requests)
    assert not catalog(page) and not errors,errors

    # A locally intercepted data feed and POI lookup can enrich the same study.
    button(page,'修改条件').click()
    expect(field(page,'备选商圈')).to_be_visible()
    expect(field(page,'备选商圈')).to_have_value('甲街')
    field(page,'备选商圈').fill('')
    feed=[]
    def external(route):
        feed.append(route.request.post_data_json)
        row={'城市':'杭州','区域':'甲街','铺位名称':'转角面包房','编号':'A','资料日期':date.today().isoformat(),
             '月租':15000,'出租状态':'确认在租','来源':'授权资料'}
        route.fulfill(json={'count':1,'columns':list(row),'rows':[row]})
    page.route('**/api/data/query',external)
    button(page,'导入商圈或招租资料').click()
    dlg=page.get_by_role('dialog')
    button(dlg,'HTTPS 接口').click()
    field(dlg,'公网 HTTPS 接口地址').fill('https://data.example.org/sites')
    field(dlg,'访问令牌（Bearer，可选）').fill('transient-for-tests')
    dlg.locator('input[type="checkbox"]').check()
    button(dlg,'查询数据').click()
    expect(dlg).to_contain_text('已查询 1 条')
    button(dlg,'预览导入').click()
    button(dlg,'用于本次比较').click()
    assert len(feed)==1 and feed[0].get('city')=='杭州' and 'district' not in feed[0]
    assert feed[0]['token']=='transient-for-tests' and not catalog(page)
    page.unroute('**/api/amap/search',amap)
    requests.clear()
    def success(route):
        q=route.request.post_data_json
        requests.append(q)
        if q.get('center'):
            items=[dict(name='地点'+str(i),lng=q['center'][0],lat=30) for i in range(2 if q.get('types') else 3)]
        elif q['size']==1:
            items=[dict(name='甲街中心',lng=120,lat=30)]
        else:
            items=[dict(name='总部'+str(i),businessArea=name,lng=120+i/10,lat=30)
                   for i,name in enumerate(['甲街','乙街','乙街商圈','丙街','丁街'])]
        route.fulfill(json={'items':items})
    page.route('**/api/amap/search',success)
    button(page,'比较商圈').click()
    expect(page.locator('.v8-area')).to_have_count(3)
    expect(page.locator('.v8-area').first).to_contain_text('甲街中心')
    expect(page.locator('.v8-area').first).to_contain_text('1 处')
    expect(page.locator('.v8-area').last).to_contain_text('2 / 3')
    assert len(requests)==11 and all(q['city']=='杭州' for q in requests)
    assert all(q['radius']==800 and q['size']==20 for q in requests if 'center' in q)
    assert not catalog(page)
    button(page,'查看甲街铺位').click()
    expect(page.locator('.v7-leads')).to_contain_text('转角面包房')
    records=catalog(page)
    assert {p['area']:len(p.get('listings',[])) for p in records}=={'甲街':1,'乙街':0,'丙街':0}
    assert all(not p['shops'] and p['selection']['areas'][0]['stops']==2 for p in records)
    assert 'transient-for-tests' not in str(records)+page.evaluate('JSON.stringify(localStorage)')
    assert text not in str(records) and not errors,errors
    ctx.close()


def run(browser, url, shots):
    ctx=browser.new_context(locale='zh-CN',offline=url.startswith("file:"),reduced_motion='reduce',viewport={"width":1440,"height":900})
    page=ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.set_default_timeout(6000)
    page.goto(url)
    expect(button(page,'开始智能选址')).to_be_visible()
    widths(page,shots,'home')
    field(page,'开店需求').fill('我有30万元，想在杭州开一家咖啡店，希望一年半回本。')
    button(page,'开始智能选址').click()
    expect(field(page,'城市')).to_have_value('杭州')
    expect(field(page,'业态')).to_have_value('coffee')
    expect(field(page,'可用资金（元）')).to_have_value('300000')
    expect(field(page,'目标回本期（月）')).to_have_value('18')
    expect(field(page,'开店数量')).to_have_value('1')
    expect(page.locator('.v8-fields :is(input,select)')).to_have_count(6)
    expect(field(page,'备选商圈')).to_be_hidden()
    widths(page,shots,'criteria')
    page.locator('.advanced-criteria > summary').click()
    field(page,'备选商圈').fill('西溪，武林广场，钱江新城')
    button(page,'比较商圈').click()
    expect(page.locator('.v8-area')).to_have_count(3)
    expect(page.locator('.v8-comparison')).to_contain_text('尚无可核实')
    widths(page,shots,'local')
    button(page,'查看西溪铺位').click()
    expect(page.locator('.v7-leads')).to_contain_text('尚未收集')
    page.locator('button.brand').click()
    button(page,'体验杭州三商圈').click()
    expect(page.locator('.v8-area')).to_have_count(3)
    widths(page,shots,'areas')
    button(page,'查看钱江新城铺位').click()
    expect(page.locator('.v8-score')).to_contain_text('江畔办公楼北门')
    expect(page.locator('.v8-sites button').first).to_contain_text('85 / 100')
    expect(page.locator('.v8-diff')).to_contain_text('与地铁口沿街铺相比')
    widths(page,shots,'scores')
    page.locator('.v8-sites button').last.click()
    expect(page.locator('.v8-review')).to_contain_text('已出租')
    expect(page.locator('.v8-diff')).to_have_count(0)
    page.locator('.v8-sites button').first.click()
    button(page,'竞品调查').click()
    expect(page.locator('.v8-distance b')).to_have_text(['1 家','1 家','1 家'])
    expect(page.locator('.v5-endnote')).to_contain_text('不含真实地图点位')
    widths(page,shots,'rivals')
    button(page,'商圈对比').click()
    button(page,'查看湖滨铺位').click()
    expect(page.locator('.v8-score')).to_contain_text('步行街南口')
    page.reload()
    expect(page.locator('.v8-score')).to_contain_text('湖边街角')
    button(page,'决策报告').click()
    button(page,'合伙人决策版').click()
    report=page.locator('.v7-document')
    expect(report).to_contain_text('商圈对比')
    expect(report).to_contain_text('铺位综合评分')
    with page.expect_download() as data:
        button(page,'下载规划书').click()
    text=data.value.path().read_text('utf8')
    assert all(v in text for v in ('钱江新城','湖滨','武林广场','步行便利度','核实','合成','相比','已记录距离的竞品样本'))
    widths(page,shots,'report')
    assert not errors,errors
    ctx.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--shots',type=Path)
    source=parser.add_mutually_exclusive_group()
    source.add_argument('--offline',type=Path)
    source.add_argument('--url')
    args=parser.parse_args()
    if args.url and (urlsplit(args.url).hostname!='127.0.0.1' or urlsplit(args.url).scheme!='http'):
        parser.error('仅支持本机隔离测试服务')
    target=args.offline.resolve().as_uri() if args.offline else args.url
    with (nullcontext(target) if target else serve()) as url, sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge')
        run(browser,url,args.shots)
        imported(browser,url,args.shots)
        if not url.startswith('file:'):
            network(browser,url)
        browser.close()
    print('V8 browser checks passed')
