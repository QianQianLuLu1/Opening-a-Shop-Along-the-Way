"""End-to-end V10 checks. Use temporary local data and intercept external providers."""
from contextlib import nullcontext
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit
import argparse
from playwright.sync_api import sync_playwright, expect
from scripts.check_v6 import button, field, serve
from scripts.check_v8 import catalog
from scripts.check_v10 import baseline, project_tools, refresh_project, responsive

SIZES = [(1440,900),(1024,768),(820,1180),(768,1024),(390,844),(320,720)]


def visible_evidence(locator, text):
    expect(locator).to_contain_text(text)
    expect(locator).to_be_visible()
    visible=locator.evaluate("""el=>{
        const r=el.getBoundingClientRect()
        const x=r.left+r.width/2
        return r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth &&
          [r.top+2,r.top+r.height/2,r.bottom-2].every(y=>el.contains(document.elementFromPoint(x,y)))
    }""")
    assert visible, (text, locator.bounding_box(), "截图中的关键信息被遮挡或超出可视范围")


def views(page, shots, name, anchor=None):
    for width, height in SIZES:
        page.set_viewport_size(dict(width=width,height=height))
        page.evaluate("document.querySelectorAll('.v7-home,.v5-page,dialog').forEach(x=>x.scrollTo(0,0))")
        if anchor:
            page.locator(anchor).first.evaluate("x=>x.scrollIntoView({block:'start',behavior:'instant'})")
        page.wait_for_timeout(65)
        issue = page.evaluate("""() => [...document.querySelectorAll(
          '.v7-home,.v8-criteria,.advanced-criteria,.extra-fields,.v8-submit,.v8-submit button,.v9-plan,.v9-heading,.v9-choices article,.v8-area,.v9-trial,.v9-totals,.v9-ranked button,.v9-pool,.v5-page,.v5-dialog,.v5-dialog-body,.v9-feeds,.v9-itinerary,.v9-filter,.v9-scenarios')]
          .filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.scrollWidth,e.clientWidth])""")
        assert not issue,(name,width,issue)
        # These three views replace the former manual walkthrough. Check the actual
        # visible text and controls, including anything behind a sticky action bar.
        if (name,width)==("criteria",390):
            visible_evidence(page.locator(".v9-rent strong"),"26,400")
            visible_evidence(button(page,'比较商圈'),"比较商圈")
        elif (name,width)==("suggestions",1440):
            choices=page.locator(".v9-choices article")
            for i in range(3):
                visible_evidence(choices.nth(i).locator(".v9-choice-name span"),str(i+1))
                visible_evidence(choices.nth(i).locator(".v9-open"),"模拟评分")
            visible_evidence(choices.first.locator(".v9-money b").first,"21,220")
        elif (name,width)==("manual",390):
            visible_evidence(page.locator(".v9-totals .v5-loss"),"58,600")
            visible_evidence(page.locator(".v9-plan-summary>p").filter(has_text="未评估"),"未评估")
        if shots:
            shots.mkdir(parents=True,exist_ok=True)
            page.screenshot(path=shots/f"{name}-{width}.png")
    page.set_viewport_size(dict(width=1440,height=900))


def session(browser,url):
    ctx=browser.new_context(locale="zh-CN",reduced_motion="reduce",service_workers="block",offline=url.startswith("file:"),
                            viewport=dict(width=1440,height=900))
    page=ctx.new_page()
    page.set_default_timeout(7500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('request',lambda r:errors.append("unexpected network "+r.url[:90])
            if url.startswith('file:') and r.url.startswith(('http:','https:')) else None)
    return ctx,page,errors


def retrieve(page,name,dest=None):
    with page.expect_download() as download:
        button(page,name).click()
    if dest:
        dest.parent.mkdir(parents=True,exist_ok=True)
        download.value.save_as(dest)
    return download.value.path().read_text("utf8")


def demo(browser,url,shots,samples):
    ctx,page,errors=session(browser,url)
    page.goto(url)
    button(page,'团队拓店').click()
    team=page.get_by_role('dialog',name='团队拓店')
    expect(team).to_contain_text('本机还没有项目')
    button(team,'回首页创建选址组').click()
    button(page,"体验杭州三商圈").click()
    expect(page.locator(".v9-choices article")).to_have_count(3)
    expect(page.locator(".v9-choices article").first).to_contain_text("21,220")
    expect(page.locator(".v9-choices article").first.locator('.site-downside')).to_contain_text('7,276')
    assert not catalog(page)
    report=retrieve(page,"下载考察清单",samples/"杭州模拟看铺清单.md" if samples else None)
    assert "模拟" in report and "江畔办公楼北门" in report and "15 分钟" in report
    assert "考察排序 · 盈利优先" in report
    views(page,shots,"suggestions")
    visit=page.get_by_role('group',name='考察排序')
    names=page.locator('.v9-choice-name h3')
    expect(button(visit,'盈利优先')).to_have_attribute('aria-pressed','true')
    expect(names.last).to_have_text('写字楼西门')
    button(visit,'回本优先').click()
    expect(names.last).to_have_text('步行街南口')
    button(visit,'低风险优先').click()
    expect(page.locator('.v9-plan .priority-rule')).to_contain_text('订单少 20%')
    expect(names.last).to_have_text('写字楼西门')
    assert not catalog(page)
    page.locator('.v9-choices article').first.locator('button').click()
    expect(page.locator(".v8-detail")).to_contain_text("江畔办公楼北门")
    expect(page.locator(".v8-detail .site-downside")).to_contain_text('7,276')
    button(page,'多店组合试算').click()
    expect(page.locator(".v9-trial")).to_contain_text("3 个商圈")
    sorting=page.get_by_role('group',name='自动组合排序')
    expect(button(sorting,'低风险优先')).to_have_attribute('aria-pressed','true')
    assert all(p['selection']['priority']=='downside' for p in catalog(page))
    button(sorting,'盈利优先').click()
    field(page,'最多开店数').fill("2")
    field(page,'总月租上限（元）').fill("55000")
    field(page,'总可用资金（元）').fill("385000")
    button(page,'自动组合').click()
    expect(page.locator(".v9-ranked button")).to_have_count(5)
    expect(page.locator(".v9-plan-summary")).to_contain_text('2 家试算')
    assert all(p["count"]==1 and p["budget"]==30000 for p in catalog(page))
    views(page,shots,"auto",".v8-saved")
    field(page,'总可用资金（元）').fill("300000")
    button(page,'自动组合').click()
    button(page,'清空已选').click()
    field(page,'钱江新城 江畔办公楼北门').check()
    field(page,'武林广场 剧院侧街').check()
    summary=page.locator(".v9-plan-summary")
    for label,metric in [('回本优先','回本 '),('低风险优先','订单少 20% 后')]:
        button(sorting,label).click()
        expect(page.locator('.v9-ranked button').first).to_contain_text(metric)
        expect(field(page,'钱江新城 江畔办公楼北门')).to_be_checked()
        expect(field(page,'武林广场 剧院侧街')).to_be_checked()
        expect(summary).to_contain_text('58,600')
    expect(summary.locator('.site-downside')).to_contain_text('10,852')
    for text in ['44,300','358,600','36,640','204,000','5.57','58,600','未评估','未通过试算条件']:
        expect(summary).to_contain_text(text)
    data=retrieve(page,"下载组合报告",samples/"杭州模拟双店资金缺口.md" if samples else None)
    assert all(x in data for x in ["58,600","5.57","未评估","模拟","钱江新城","武林广场"])
    assert '自动组合排序 · 低风险优先' in data
    views(page,shots,"manual",".v9-plan-summary")
    button(sorting,'盈利优先').click()
    field(page,'总可用资金（元）').fill("400000")
    button(page,'自动组合').click()
    data=retrieve(page,"下载组合报告",samples/"杭州模拟多店组合.md" if samples else None)
    assert "符合本次试算条件" in data and "模拟" in data
    field(page,'组合回本目标（月）').fill('1')
    page.locator('.v9-trial-settings input[type=checkbox]').check()
    button(page,'自动组合').click()
    expect(page.locator('.v9-ranked')).to_contain_text("暂无满足条件")
    button(page,'恢复项目条件').click()
    expect(field(page,'总月租上限（元）')).to_have_value('30000')
    expect(button(sorting,'低风险优先')).to_have_attribute('aria-pressed','true')
    button(page,"查看首次比较").click()
    expect(page.locator(".v8-area").first).to_contain_text("24,500")
    button(page,'综合评分').click()
    page.locator('.v9-scenarios summary').click()
    expect(page.locator('.v9-scenarios')).to_contain_text("120%")
    baseline(page)
    button(page,"编辑铺位").click()
    dialog=page.get_by_role('dialog')
    field(dialog,'月租').fill('32500')
    button(dialog,'保存铺位').click()
    expect(page.locator('.v8-sites')).to_contain_text("月租超预算")
    button(page,'商圈对比').click()
    button(page,'使用最新数据重新比较').click()
    expect(page.locator('.v8-area').first).to_contain_text("武林广场")
    expect(page.locator('.v8-area.current .v9-delta')).to_contain_text('3 处 → 2 处')
    page.locator('.v9-evidence summary').first.click()
    expect(page.locator('.v9-evidence').first).to_contain_text("工作日")
    expect(page.locator('.v9-evidence').first).to_contain_text("周末")
    txt=retrieve(page,"下载复查报告",samples/"杭州模拟商圈复查.md" if samples else None)
    assert '首次' in txt and '最新' in txt and '3 处 → 2 处' in txt and "模拟" in txt
    assert all(x in txt for x in ['本项目的规划事项','模拟街区商业项目','建设中','模拟公告（待核实）'])
    views(page,shots,"refresh",".v8-saved")
    button(page,'查看首次比较').click()
    expect(page.locator(".v8-area").first).to_contain_text("钱江新城")
    expect(page.locator(".v8-area").first).to_contain_text("24,500")
    assert all(p['selection']['areas'][0]['rent']==24500 for p in catalog(page))
    project_tools(page, shots)
    button(page,'项目管理').click()
    button(page.get_by_role('dialog'),'团队拓店').click()
    field(team,'筛选商圈').select_option('武林广场')
    expect(field(team,'选择本机项目').locator('option')).to_have_count(1)
    expect(team).to_contain_text('本机已备 3 / 3 个商圈')
    responsive(page,shots,'team','.team-expansion')
    button(team,'多店组合试算').click()
    expect(page.locator('.v9-trial')).to_contain_text('3 个商圈的 12 处候选')
    # The selected district has two comparable fortnights, unlike the first project.
    button(page,'分时客流').click()
    expect(page.locator('.flow-change summary')).to_contain_text('有 6 个时段可比')
    expect(page.locator('.flow-change-grid .flow-period strong')).to_have_count(6)
    assert not errors,errors
    ctx.close()

def notice(browser,url,shots):
    ctx,page,errors=session(browser,url)
    page.goto(url)
    text="杭州上城区钱江新城，想开一家咖啡店，面积40至80平米，启动资金30万元，18个月回本"
    field(page,'开店需求').fill(text)
    button(page,'开始智能选址').click()
    more=page.locator('.advanced-criteria > summary')
    expect(field(page,'区县')).to_be_visible()
    for name,value in [('城市','杭州'),('区县','上城区'),('备选商圈','钱江新城'),('最小面积（㎡）','40'),
                        ('最大面积（㎡）','80'),('月租预算（元）','26400')]:
        expect(field(page,name)).to_have_value(value)
    for w,h in [(320,720),(1440,900)]:
        page.set_viewport_size(dict(width=w,height=h))
        expect(button(page,'比较商圈')).to_be_in_viewport()
    # A suggested rent belongs to the chosen industry. Do not reuse it across industries.
    field(page,'业态').select_option('')
    advisor=page.get_by_role('region',name='开店顾问')
    expect(advisor.locator('.ia-table[data-trial=false] li')).to_have_count(8)
    expect(advisor.locator('.ia-table')).not_to_contain_text('每日保本')
    responsive(page,shots,'industry','.industry-advisor')
    if url.startswith('file:'):
        expect(button(advisor,'让模型解读')).to_have_count(0)
    button(advisor,'选择咖啡店').click()
    expect(field(page,'业态')).to_have_value('coffee')
    expect(field(page,'备选商圈')).to_have_value('钱江新城')
    expect(field(page,'月租预算（元）')).to_have_value('26400')
    field(page,'单店一次性投入（元）').fill('270000.01')
    expect(field(page,'月租预算（元）')).to_have_value("23999.99")
    field(page,'单店一次性投入（元）').fill('180000')
    field(page,'开店数量').fill("2")
    expect(field(page,'月租预算（元）')).to_have_value("52800")
    field(page,'月租预算（元）').fill("25111")
    field(page,'开店数量').fill("1")
    expect(field(page,'月租预算（元）')).to_have_value("25111")
    page.locator(".v9-rent button").click()
    page.locator('.v9-rent summary').click()
    field(page,'预计日订单').fill('160')
    expect(field(page,'月租预算（元）')).to_have_value('29760')
    field(page,'预计日订单').fill('150')
    expect(field(page,'月租预算（元）')).to_have_value("26400")
    page.locator('.v9-rent summary').click()
    page.locator('.v9-rent input[type=checkbox]').check()
    views(page,shots,"criteria")
    page.set_viewport_size(dict(width=320,height=720))
    more.press('Enter')
    for item in ['上城区','钱江新城','40–80 ㎡','180,000']:
        expect(more).to_contain_text(item)
    expect(field(page,'最大面积（㎡）')).to_be_hidden()
    more.press('Enter')
    field(page,'最小面积（㎡）').fill('0')
    more.click()
    button(page,"比较商圈").click()
    expect(field(page,'最小面积（㎡）')).to_be_focused()
    field(page,'最小面积（㎡）').fill('90')
    more.click()
    button(page,"比较商圈").click()
    expect(page.get_by_role("alert")).to_contain_text("最大面积")
    expect(field(page,'最大面积（㎡）')).to_be_focused()
    expect(field(page,'最大面积（㎡）')).to_be_in_viewport()
    field(page,'最小面积（㎡）').fill('40')
    more.click()
    page.set_viewport_size(dict(width=1440,height=900))
    button(page,"比较商圈").click()
    expect(page.locator('.v9-plan')).to_contain_text("先去哪里找铺")
    if url.startswith('file:'):
        expect(page.locator('.v9-links a')).to_have_count(0)
    else:
        expect(page.locator('.v9-links')).to_contain_text("全国公共资源交易平台")
        expect(page.locator('.v9-links')).to_contain_text("杭州产权交易所")
    expect(page.locator('.v9-walks')).to_contain_text("钱江新城")
    views(page,shots,"survey")
    button(page,"补充报价或粘贴招租公告").click()
    dialog=page.get_by_role("dialog")
    today=date.today().isoformat()
    raw=('标题：云谷沿街商铺出租\n地址：西溪路12号一楼；出租面积：55.8㎡，年租金 24万元，转让费2.6万，押一付三，租期3年。'
         f'发布日期：{today}，来源：模拟物业来函，联系电话：13900001111，https://example.org/detail/33?token=private')
    dialog.locator('textarea').fill(raw)
    button(dialog,"提取公告字段").click()
    for name,value in [('月租','20000'),('区域','钱江新城'),('面积','55.8'),('转让费','26000'),('租期月数','36'),
                        ('资料日期',today),('出租状态','unknown'),('原始链接','')]:
        expect(field(dialog,name)).to_have_value(value)
    views(page,shots,"notice")
    dialog.locator('textarea').fill(raw+'，变更')
    button(dialog,'用于本次比较').click()
    expect(dialog.get_by_role("alert")).to_contain_text("原文已更改")
    button(dialog,"提取公告字段").click()
    button(dialog,'用于本次比较').click()
    button(page,"比较商圈").click()
    expect(page.locator('.v9-plan')).to_contain_text("出租状态待核实")
    expect(page.locator('.v9-choices')).to_have_count(0)
    assert not catalog(page)
    button(page,"修改条件").click()
    expect(more).to_contain_text("40–80 ㎡")
    expect(field(page,'单店一次性投入（元）')).to_be_hidden()
    page.locator('.v9-staged summary').click()
    button(page,'核对 云谷沿街商铺出租').click()
    expect(field(dialog,'月租')).to_have_value('20000')
    expect(field(dialog,'出租状态')).to_have_value('unknown')
    field(dialog,'出租状态').select_option("available")
    button(dialog,'用于本次比较').click()
    button(page,'比较商圈').click()
    expect(page.locator('.v9-choices article')).to_have_count(1)
    expect(page.locator('.v9-choices')).to_contain_text('9.47')
    expect(page.locator('.v9-choices')).to_contain_text('云谷沿街商铺')
    assert not catalog(page)
    button(page,"加入候选并查看").click()
    expect(page.locator('.v8-score')).to_contain_text('预估投入')
    expect(page.locator('.v8-score')).to_contain_text('9.47')
    expect(page.locator('.v9-filter input')).to_be_checked()
    data=catalog(page)
    assert len(data)==1 and data[0]['shops'][0]['transfer']==26000
    assert data[0]['selection']['investment']==180000 and data[0]['goals']['strictPayback']
    stored=str(data)+page.evaluate("JSON.stringify(localStorage)")
    assert all(x not in stored for x in [text,'13900001111','token=private',raw])
    button(page,'编辑铺位').click()
    field(dialog,'月租').fill('30000')
    button(dialog,'保存铺位').click()
    expect(page.locator('.v9-filter')).to_contain_text('超期 1 处')
    expect(page.locator('.v8-sites')).to_have_count(0)
    page.locator(".v9-filter input").uncheck()
    expect(page.locator(".v8-review")).to_contain_text("回本慢于")
    refresh_project(page, shots)
    assert not errors,errors
    ctx.close()

def industry_consent(page):
    sent=[]
    def explain(route):
        sent.append(route.request)
        route.fulfill(json={'focus':'先复核各店型的客单价','action':'现场核对同类商品价格'})

    page.route('**/api/llm/plan-target',lambda r:r.fulfill(json={
        'enabled':True,'host':'model.example.org','model':'mock-industry','revision':'test-revision'}))
    page.route('**/api/llm/industry-advice',explain)
    advisor=page.get_by_role('region',name='开店顾问')
    toggle=button(advisor,'还没想好开什么店')
    toggle.click()
    rows=advisor.locator('.ia-table[data-trial=true] li')
    expect(rows).to_have_count(8)
    expect(rows.filter(has_text='咖啡店')).to_contain_text('6,400')
    before=rows.all_text_contents()
    button(advisor,'让模型解读').click()
    expect(advisor.locator('.ia-preview')).to_contain_text('model.example.org')
    expect(advisor.locator('.ia-preview li')).to_have_count(8)
    button(advisor,'取消').click()
    expect(advisor.locator('.ia-preview')).to_have_count(0)
    button(advisor,'让模型解读').click()
    confirm=button(advisor,'确认发送本次摘要')
    expect(confirm).to_be_visible()
    assert not sent
    confirm.click()
    expect(advisor.locator('.ia-preview')).to_contain_text('现场核对同类商品价格')
    assert len(sent)==1 and sent[0].method=='POST'
    assert sent[0].headers['x-industry-consent']=='once' and sent[0].headers['x-llm-revision']=='test-revision'
    # No raw brief, location, prices, feed credentials or free-form fields may leave this form.
    digest=sent[0].post_data_json
    assert set(digest)=={'rent','funding','candidates'} and digest['rent']=='entered' and digest['funding']=='unknown'
    items=digest['candidates']
    assert len(items)==8 and {x['industry'] for x in items}=={
        'coffee','tea','convenience','restaurant','fastfood','bakery','pharmacy','fruit'}
    assert all(set(x)=={'industry','quotes','downside'} and x['quotes']=='missing' and x['downside']=='positive' for x in items)
    assert rows.all_text_contents()==before
    toggle.click()

def feeds(browser,url,shots):
    ctx,page,errors=session(browser,url)
    sent=[]
    maps=[]
    paused=[]
    stop=False
    today=date.today().isoformat()

    def feed(route):
        body=route.request.post_data_json
        sent.append(body)
        if stop:
            paused.append(route)
            return
        if 'missing.' in body["url"]:
            route.fulfill(status=503,json={"detail":"internal provider failed"})
            return
        if 'market.' in body["url"]:
            rows=[dict(城市='杭州',范围='钱江新城',日期=today,来源='模拟调查',居民人数=1500,客流人次=315,统计时段='周六早上')]
        else:
            row=dict(城市='杭州市',区域='钱江新城',编号='B',铺位名称='测试商铺',月租=17800,面积=60,出租状态='确认在租',资料日期=today,来源='模拟物业')
            rows=[row,{**row,'城市':'宁波','铺位名称':'不在本市'},row]
        route.fulfill(json={"columns":list(rows[0]),"rows":rows,"count":len(rows)})

    def amap(route):
        q=route.request.post_data_json
        maps.append(q)
        if not q.get("center"):
            place='参考中心'
        elif q.get('types'):
            place="测试公交起点"
        elif q.get('keywords')=='写字楼':
            place="测试步行终点"
        else:
            place="测试同业"
        route.fulfill(json={"items":[dict(name=place,lat=30,lng=120+0.001*len(maps),district='上城区')]})

    page.route('**/api/status',lambda r:r.fulfill(json={'live':True,'web':True,'publicMode':True,'model':'本机规则',
               'amap':{'revision':'v9-map','source':'session'}}))
    page.route('**/api/data/query',feed)
    page.route('**/api/amap/search',amap)
    page.goto(url)
    field(page,'开店需求').fill("杭州上城区钱江新城开咖啡店，月租2万元，预算30万")
    button(page,"开始智能选址").click()
    dialog=page.get_by_role('dialog')
    for key,title,kind in [('shops','物业样例','listings'),('missing','暂离线','listings'),('market','商圈样例','markets')]:
        button(page,'导入商圈或招租资料').click()
        field(dialog,'目标资料').select_option(kind)
        button(dialog,'HTTPS 接口').click()
        field(dialog,'公网 HTTPS 接口地址').fill(f'https://{key}.example.org/news')
        field(dialog,'模板名称').fill(title)
        dialog.locator("input[type=checkbox]").check()
        button(dialog,'保存模板').click()
        expect(dialog).to_contain_text("未保存令牌")
        button(dialog,'取消').click()
    checkboxes=page.locator('.v9-feeds input[type=checkbox]')
    expect(checkboxes).to_have_count(3)
    assert not sent and not maps
    for c in checkboxes.all():
        c.check()
    field(page,'物业样例 访问令牌（可选）').fill('temporary-shop-key')
    page.locator('.v8-online input').check()
    industry_consent(page)
    views(page,shots,"sources",".v9-feeds")
    assert not sent and not maps
    button(page,"比较商圈").click()
    expect(page.locator('.v9-choices')).to_contain_text("测试商铺")
    expect(page.locator('.v8-step')).to_contain_text("暂离线 未能导入")
    expect(page.locator('.v8-step')).not_to_contain_text("internal provider")
    expect(page.locator('.v8-step')).not_to_contain_text("不在本市")
    expect(page.locator('.v8-area')).to_contain_text("315 人次")
    expect(page.locator('.v8-area')).to_contain_text("1 处")
    assert len(sent)==3 and len(maps)==4
    assert all(body["city"]=="杭州" and body['district']=='上城区' for body in sent)
    assert all(body["token"]==("temporary-shop-key" if "shops." in body["url"] else "") for body in sent)
    assert 'temporary-shop-key' not in str(maps)
    page.locator('.v9-itinerary summary').click()
    expect(page.locator('.v9-walks')).to_contain_text("测试公交起点 → 测试步行终点")
    link=page.locator('.v9-walks a').get_attribute('href')
    assert urlsplit(link).hostname=='uri.amap.com' and 'mode=walk' in link
    assert not catalog(page)
    button(page,"修改条件").click()
    expect(page.locator('.v9-feeds input[type=password]')).to_have_count(0)
    stop=True
    checkboxes.nth(0).check()
    checkboxes.nth(1).check()
    with page.expect_request('**/api/data/query'):
        button(page,"比较商圈").click()
    button(page,'取消查询').click()
    for r in paused:
        r.abort()
    expect(button(page,'比较商圈')).to_be_enabled()
    assert len(sent)==4 and len(maps)==4 and not catalog(page)
    stop=False
    checkboxes.last.check()
    button(page,'比较商圈').click()
    button(page,'加入候选并查看').click()
    expect(page.locator('.v8-score')).to_contain_text('测试商铺')
    saved=str(catalog(page))+page.evaluate("JSON.stringify(localStorage)")
    assert all(x not in saved for x in ['temporary-shop-key','测试公交起点','测试步行终点','不在本市'])
    assert not errors,errors
    ctx.close()


def review_report(browser, shots):
    """Use the browser's virtual clock to check the review deadline in seconds."""
    from contextlib import redirect_stdout
    from io import StringIO
    from tempfile import TemporaryDirectory
    from shutil import copyfile
    from scripts import acceptance

    with TemporaryDirectory(prefix="shunlu-report-") as tmp:
        folder=Path(tmp)
        (folder/"shots").mkdir()
        for _,name,_ in acceptance.REVIEW:
            copyfile(shots/name,folder/"shots"/name)
        results=[acceptance.Result("wizard","浏览器自动核验","passed",1,0)]
        with redirect_stdout(StringIO()):
            assert acceptance.write_report(folder, results, False)==0
        initial=(folder/"result.json").read_bytes()
        ctx=browser.new_context(offline=True,locale="zh-CN",viewport={"width":390,"height":844})
        page=ctx.new_page()
        page.set_default_timeout(3500)
        page.clock.install()
        page.goto((folder/"index.html").as_uri())
        expect(page.locator("figure img")).to_have_count(3)
        assert page.evaluate("Array.from(document.images).every(i=>i.complete && i.naturalWidth>0)")
        expect(page.locator("h1")).to_have_text("自动验收通过")
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        expect(page.locator("[role=timer]")).to_be_empty()
        button(page,"开始限时抽查").click()
        for title,_,seconds in acceptance.REVIEW:
            expect(page.locator("[role=timer]")).to_contain_text(title)
            expect(page.locator("figure[aria-current=true]")).to_have_count(1)
            page.clock.fast_forward(seconds*1000)
        expect(page.locator("[role=timer]")).to_contain_text("抽查时间已到")
        expect(page.locator("figure[aria-current=true]")).to_have_count(0)
        assert initial==(folder/"result.json").read_bytes()
        ctx.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--shots',type=Path)
    parser.add_argument('--samples',type=Path)
    source=parser.add_mutually_exclusive_group()
    source.add_argument('--offline',type=Path)
    source.add_argument('--url')
    args=parser.parse_args()
    if args.url and (urlsplit(args.url).hostname!='127.0.0.1' or urlsplit(args.url).scheme!='http'):
        parser.error('仅支持本机隔离测试服务')
    target=args.offline.resolve().as_uri() if args.offline else args.url
    with (nullcontext(target) if target else serve()) as url, sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge')
        demo(browser,url,args.shots,args.samples)
        print("V10 portfolio, snapshots and reports passed")
        notice(browser,url,args.shots)
        print("V10 guidance, notice import, strict payback and privacy passed")
        if not url.startswith('file:'):
            feeds(browser,url,args.shots)
            print("V10 selected sources, isolated failure, cancellation and map fixtures passed")
        if args.shots:
            review_report(browser, args.shots)
            print("Review evidence, automatic deadline and read-only results passed")
        browser.close()
    print("V10 browser checks passed")
