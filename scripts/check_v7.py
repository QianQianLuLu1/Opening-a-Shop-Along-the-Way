"""End to end test using a disposable local server or our offline release."""
import argparse
from contextlib import nullcontext
from pathlib import Path
from io import BytesIO
from zipfile import ZipFile, ZIP_DEFLATED
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from scripts.check_v6 import serve, button, field

def widths(page, dest, name):
    if dest:
        page.evaluate("""(name) => {
            document.querySelectorAll('button[aria-label="关闭通知"]').forEach(b=>b.click())
            const selector={mapping:'.v7-mapping',checks:'.v7-checks',listings:'.v7-leads',competition:'.v7-compare'}[name]
            if(selector) document.querySelector(selector)?.scrollIntoView({block:'start'})
        }""",name)
    for width,height in [(1440,900),(1024,768),(820,1180),(768,1024),(390,844),(320,720)]:
        page.set_viewport_size({"width":width,"height":height})
        page.wait_for_timeout(120)
        assert page.evaluate("""() => [...document.querySelectorAll('.v7-home,.v5-page,.v5-dialog-body,.v7-shell')].every(x=>x.scrollWidth <= x.clientWidth+1)"""), (width,name)
        if dest and width in (1440,390):
            dest.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=dest/f'{name}-{width}.png')
    page.set_viewport_size({"width":1440,"height":900})

def click(page,name):
    button(page,name).click()

def sources(page,dest):
    click(page,'商圈数据')
    click(page,'导入城市参考')
    expect(page.locator('.market-panel')).to_contain_text('11,936,010')
    click(page,'数据来源管理')
    dialog=page.get_by_role('dialog')
    file=BytesIO()
    with ZipFile(file,'w',ZIP_DEFLATED) as archive:
        archive.writestr('xl/styles.xml','<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/><xf numFmtId="20"/></cellXfs></styleSheet>')
        archive.writestr('xl/sharedStrings.xml','<sst><si><t>物业</t></si></sst>')
        archive.writestr('xl/workbook.xml','<workbook xmlns:r="rel"><sheets><sheet r:id="rId1"/></sheets></workbook>')
        archive.writestr('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
        archive.writestr('xl/worksheets/sheet1.xml','<worksheet><sheetData><row>'+''.join(
            f'<c r="{c}1" t="inlineStr"><is><t>{v}</t></is></c>' for c,v in zip("ABCDE",["地段","日期","来源","夜间","统计时段"]))+
            '</row><row><c r="A2" t="inlineStr"><is><t>西街</t></is></c><c r="B2" s="1"><v>46023</v></c>'
            '<c r="C2" t="s"><v>0</v></c><c r="D2" s="2"><v>0.15</v></c><c r="E2" s="3"><v>0.8125</v></c></row></sheetData></worksheet>')
    field(dialog,'选择数据文件').set_input_files(dict(name="样本.xlsx",mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer=file.getvalue()))
    field(dialog,'地段 对应字段').select_option('scope')
    click(dialog,'添加自定义指标')
    field(dialog,'指标名称 1').fill('夜间活跃度')
    field(dialog,'指标单位 1').fill('%')
    field(dialog,'夜间 对应字段').select_option('@夜间活跃度')
    field(dialog,'模板名称').fill("物业月报")
    click(dialog,'保存模板')
    click(dialog,'预览导入')
    preview=dialog.locator('.v5-scroll tbody')
    expect(dialog.locator('.v5-scroll thead')).to_contain_text('范围 · 地段')
    expect(preview).to_contain_text('2026-01-01')
    expect(preview).to_contain_text('19:30')
    expect(preview.locator('td').nth(3)).to_have_text('15')
    widths(page,dest,'mapping')
    click(dialog,'确认写入')
    expect(page.locator('.market-panel')).to_contain_text('夜间活跃度')
    click(page,'商铺招租')
    click(page,'录入招租线索')
    for key,v in [('铺位名称','东街 2 号'),('月租','28000'),('来源','房东公告')]:
        field(dialog,key).fill(v)
    click(dialog,'保存线索')
    widths(page,dest,'listings')
    click(page,'加入候选')
    click(page,'铺位资料')
    expect(page.locator('.v5-ledger')).to_contain_text('东街 2 号')

def navigation(browser,url,dest):
    ctx=browser.new_context(locale="zh-CN",reduced_motion="reduce",offline=url.startswith('file:'),
                            viewport={"width":1440,"height":900})
    page=ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(url+'?workspace=1')
    expect(page.locator('.stats')).to_contain_text('+17')
    field(page,'询问选址助手').fill('待补充的问题')
    page.locator('button.brand').click()
    expect(button(page,'寻找商铺')).to_be_visible()
    field(page,'每月租金').press('ArrowRight')
    expect(page.locator('.v7-try-math')).to_contain_text('29,500')
    click(page,'进入工作台')
    expect(field(page,'询问选址助手')).to_have_value('待补充的问题')
    page.locator('button.brand').click()
    click(page,'体验示例')
    click(page,'退出演示')
    expect(page.locator('.stats')).to_contain_text('+17')
    click(page,'铺位对比')
    click(page,'开店核查')
    field(page,'核查铺位').select_option('C')
    field(page,'房屋用途').select_option('failed')
    field(page,'房屋用途核查依据').fill('等待物业复核')
    click(page,'保存核查')
    click(page,'选址工作台')
    page.locator('.choice-tabs button').last.click()
    card=page.locator('.site-card[data-site-id="C"]')
    expect(card).to_contain_text('已排除')
    click(page,'决策报告')
    field(page,'规划书铺位').select_option('C')
    click(page,'店主行动版')
    expect(page.locator('.v7-document')).to_contain_text('暂缓签约')
    expect(page.locator('.v7-document')).to_contain_text('等待物业复核')
    widths(page,dest,'map-report')
    page.reload()
    click(page,'开店核查')
    field(page,'核查铺位').select_option('C')
    expect(field(page,'房屋用途')).to_have_value('failed')
    field(page,'房屋用途').select_option('passed')
    click(page,'保存核查')
    click(page,'选址工作台')
    expect(page.locator('.strategy-pair [aria-pressed=true] strong')).to_have_text('B + C')
    page.locator('.choice-tabs button').last.click()
    expect(card).to_contain_text('单店新增')
    page.locator('button.brand').click()
    click(page,'寻找商铺')
    for k,v in [('项目名称','招租资料核对'),('城市','杭州'),('商圈','江滨')]:
        field(page,k).fill(v)
    click(page,'下一步')
    click(page,'创建项目')
    expect(page.locator('.v7-leads')).to_contain_text('0 / 0 条')
    if not url.startswith('file:'):
        connection(page)
    assert not errors,errors
    ctx.close()

def connection(page):
    # Intercept all table requests. No credentials or data leave this context.
    requests=[]
    row={'街区':'街口','名称':'公告测试铺','月租':30500,'资料日期':'2026-10-20','来源':'核对用样本'}
    def reply(route):
        data=route.request.post_data_json
        requests.append(data)
        response={'columns':list(row),'count':1}
        if route.request.url.endswith('/query'):
            response['rows']=[row]
        route.fulfill(json=response)
    page.route('**/api/data/*',reply)
    click(page,'表格与接口导入')
    dlg=page.get_by_role('dialog')
    click(dlg,'HTTPS 接口')
    field(dlg,'公网 HTTPS 接口地址').fill('https://data.example.org/items')
    field(dlg,'访问令牌（Bearer，可选）').fill('sample-test-only')
    dlg.locator('input[type="checkbox"]').check()
    click(dlg,'测试连接')
    expect(dlg).to_contain_text('连接成功')
    assert button(dlg,'预览导入').is_disabled()
    click(dlg,'查询数据')
    expect(dlg).to_contain_text('已查询 1 条')
    field(dlg,'街区 对应字段').select_option('district')
    field(dlg,'模板名称').fill('公告资料')
    click(dlg,'保存模板')
    assert 'sample-test-only' not in page.evaluate('JSON.stringify(localStorage)')
    click(dlg,'预览导入')
    expect(page.locator('.v7-leads')).to_contain_text('0 / 0 条')
    click(dlg,'确认写入')
    expect(page.locator('.v7-leads')).to_contain_text('公告测试铺')
    assert len(requests)==2 and all(x['city']=='杭州' and x['district']=='江滨' and x['token']=='sample-test-only' for x in requests)
    click(page,'表格与接口导入')
    field(dlg,'使用本机模板').select_option('公告资料')
    expect(field(dlg,'访问令牌（Bearer，可选）')).to_have_value('')
    click(dlg,'取消')
    click(page,'铺位资料')
    expect(page.get_by_text('添加第一处候选铺位')).to_be_visible()

def verify_consent(page):
    sent=[]
    def send(route):
        sent.append((route.request.headers,route.request.post_data_json))
        route.fulfill(json={'focus':'核对客群需求。','action':'现场核实经营时段。'})
    page.route('**/api/llm/plan-target',lambda r:r.fulfill(json={
        'enabled':True,'host':'model.example.org','model':'tester','revision':'v7-test'}))
    page.route('**/api/llm/plan',send)
    click(page,'AI 优化建议')
    expect(page.locator('.v7-consent')).to_contain_text('model.example.org')
    click(page,'取消')
    assert not sent
    click(page,'AI 优化建议')
    click(page,'确认发送本次摘要')
    expect(page.locator('.v7-document')).to_contain_text('核对客群需求')
    assert len(sent)==1
    headers,summary=sent[0]
    assert headers['x-plan-consent']=='once' and headers['x-llm-revision']=='v7-test'
    assert summary==dict(edition='partner',industry='coffee',checks='pending',profit='positive',
                         traffic='sampled',lease='unknown',funding='ready',competition='recorded'),summary
    expect(page.locator('.v7-document')).to_contain_text('27,000')
    click(page,'移除 AI 建议')
    expect(page.locator('.v7-document')).not_to_contain_text('核对客群需求')

def verify_print(page,mode):
    # Capture the native print document before the system dialog can open.
    page.evaluate("""() => {
        window.printRecord=null
        const append=document.body.appendChild
        document.body.appendChild=function(el){
            const item=append.call(this,el)
            if(el.tagName==='IFRAME'&&el.title==='打印选址决策书'){
               document.body.appendChild=append
               el.contentWindow.print=()=>{
                   const doc=el.contentDocument
                   window.printRecord=[doc.title,doc.body.textContent,doc.querySelectorAll('table').length]
                   el.contentWindow.onafterprint?.()
               }
            }
            return item
        }
    }""")
    click(page,'打印规划书 / PDF')
    page.wait_for_function('Boolean(window.printRecord)')
    title,body,tables=page.evaluate('window.printRecord')
    assert mode in title and '27,000' in body and '早间拿铁' in body
    assert '铺位综合评分' in body and '现场核实清单' in body
    assert tables==(2 if mode=='店主行动版' else 3)
    assert ('备选方案对照' in body)==(mode=='合伙人决策版')
    assert '209,000' in body and '订单达成率' in body

def run(browser,url,dest):
    ctx=browser.new_context(locale="zh-CN",reduced_motion="reduce",offline=url.startswith('file:'))
    page=ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(url)
    expect(button(page,'寻找商铺')).to_be_visible()
    widths(page,dest,'start')
    click(page,'对比已有铺位')
    for key,v in [('项目名称','江畔开店'),('城市','杭州'),('商圈','钱江新城')]:
        field(page,key).fill(v)
    click(page,'下一步')
    click(page,'创建项目')
    click(page,'添加铺位')
    for key,v in [('铺位名称','西门沿街铺'),('月租','29000'),('装修费','60000'),('设备费','30000'),
                  ('加盟费','10000'),('转让费','20000'),('可退押金','30000')]:
        field(page,key).fill(v)
    page.get_by_text('完整开店资金 · 备货与周转',exact=True).click()
    for key,v in [('首批进货','10000'),('预付租金','29000'),('开业推广','0'),('周转储备','20000')]:
        field(page,key).fill(v)
    click(page,'保存铺位')
    click(page,'经营分析')
    click(page,'保本转化率')
    field(page,'全天门前客流').fill('2000')
    field(page,'日均外卖单量').fill('27')
    expect(page.locator('.v7-result')).to_contain_text('5%')
    click(page,'保存转化率参数')
    click(page,'租金谈判')
    field(page,'目标月结余').fill('12000')
    field(page,'谈租回本期限').fill('12')
    expect(page.locator('.v7-result')).to_contain_text('27,000')
    click(page,'保存谈租目标')
    widths(page,dest,'rent')
    click(page,'铺位对比')
    click(page,'开店核查')
    field(page,'排烟与油烟处理').select_option('failed')
    field(page,'排烟与油烟处理核查依据').fill('没有专用烟道')
    click(page,'铺位资料')
    click(page,'开店核查')
    expect(field(page,'排烟与油烟处理核查依据')).to_have_value('没有专用烟道')
    click(page,'保存核查')
    expect(page.locator('.v7-checks')).to_contain_text('已排除')
    widths(page,dest,'checks')
    page.reload()
    click(page,'开店核查')
    expect(field(page,'排烟与油烟处理')).to_have_value('failed')
    # A failed opening check must suppress the rent offer, including in the download.
    click(page,'决策报告')
    field(page,'规划书铺位').select_option('P01')
    click(page,'店主行动版')
    expect(page.locator('.v7-document')).to_contain_text('暂缓谈租')
    with page.expect_download() as blocked:
        click(page,'下载规划书')
    blocked_text=blocked.value.path().read_text('utf8')
    assert '暂缓谈租' in blocked_text and '没有专用烟道' in blocked_text and '27,000' not in blocked_text
    click(page,'铺位对比')
    click(page,'开店核查')
    if url.startswith("file:"):
        # Offline files have no companion phone service. Resolve the same check locally.
        field(page,'排烟与油烟处理').select_option('passed')
        field(page,'排烟与油烟处理核查依据').fill('物业已确认改造方案')
        click(page,'保存核查')
        page.reload()
        click(page,'开店核查')
        expect(field(page,'排烟与油烟处理')).to_have_value('passed')
    else:
        fieldpage=ctx.new_page()
        fieldpage.set_viewport_size({"width":390,"height":844})
        fieldpage.goto(url+'?field=1')
        click(fieldpage,'开店核查')
        expect(field(fieldpage,'排烟与油烟处理')).to_have_value('failed')
        if dest:
            fieldpage.screenshot(path=dest/'field-390.png')
        field(fieldpage,'排烟与油烟处理').select_option('passed')
        field(fieldpage,'排烟与油烟处理核查依据').fill('物业已确认改造方案')
        fieldpage.locator('.field-page').evaluate('el=>el.scrollTo(0,0)')
        expect(button(fieldpage,'保存核查')).to_be_in_viewport()
        click(fieldpage,'现场记录')
        fieldpage.reload()
        click(fieldpage,'开店核查')
        expect(field(fieldpage,'排烟与油烟处理核查依据')).to_have_value('物业已确认改造方案')
        click(fieldpage,'保存核查')
        expect(fieldpage.get_by_text('已保存开店核查',exact=False).first).to_be_visible()
        fieldpage.close()
        page.reload()
        click(page,'开店核查')
        expect(field(page,'排烟与油烟处理')).to_have_value('passed')
    click(page,'竞品调查')
    click(page,'记录竞品')
    dlg=page.get_by_role('dialog')
    for name,v in [('竞品名称','江边咖啡'),('品牌','江边'),('价格','28'),('评分（0–5）','4.5'),('排队人数','3'),
                   ('主推产品','早间拿铁'),('评价摘要','出杯快'),('营业时间','08:00-20:00')]:
        field(dlg,name).fill(v)
    click(dlg,'保存竞品')
    # A lone product quote cannot establish a like-for-like comparison or
    # serve as a substitute for an average order value.
    comparison=page.locator('.v7-compare')
    expect(comparison).to_contain_text('同款同时段对比')
    expect(comparison).to_contain_text('暂无可比样本')
    expect(comparison).not_to_contain_text('低于 ¥6')
    widths(page,dest,'competition')
    sources(page,dest)
    click(page,'决策报告')
    field(page,'规划书铺位').select_option('P01')
    for mode in ('店主行动版','合伙人决策版'):
        click(page,mode)
        expect(page.locator('.v7-document')).to_contain_text(mode)
        with page.expect_download() as data:
            click(page,'下载规划书')
        text=data.value.path().read_text('utf8')
        assert mode in text
        assert '27,000' in text and '早间拿铁' in text and '出杯快' in text
        verify_print(page,mode)
    widths(page,dest,'partner')
    if url.startswith('file:'):
        assert button(page,'AI 优化建议').count()==0
    else:
        click(page,'AI 优化建议')
        expect(page.locator('.v7-planner')).to_contain_text('未配置')
        verify_consent(page)
    assert not errors,errors
    ctx.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--shots',type=Path)
    source=parser.add_mutually_exclusive_group()
    source.add_argument('--offline',type=Path)
    source.add_argument('--url')
    args=parser.parse_args()
    if args.url:
        address=urlsplit(args.url)
        if address.scheme!='http' or address.hostname!='127.0.0.1' or address.path!='/':
            parser.error('仅支持本机隔离测试服务')
    target=args.offline.resolve().as_uri() if args.offline else args.url
    with (nullcontext(target) if target else serve()) as url, sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge')
        navigation(browser,url,args.shots)
        run(browser,url,args.shots)
        browser.close()
    print('V7 browser checks passed')
