"""Walk through the V10 project tools using only local, disposable observations."""
from datetime import date, timedelta
from playwright.sync_api import expect
from scripts.check_v6 import button, field
from scripts.check_v8 import catalog


def responsive(page, shots, name, selector):
    target = page.locator(selector)
    expect(target).to_be_visible()
    for width, height in [(320, 720), (390, 844), (1440, 900)]:
        page.set_viewport_size(dict(width=width, height=height))
        target.evaluate("el=>el.scrollIntoView({block:'start',behavior:'instant'})")
        issue = target.evaluate("""el => [el, ...document.querySelectorAll('.v5-page,.v5-dialog-body')]
          .filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+1)
          .map(e=>[e.className,e.scrollWidth,e.clientWidth])""")
        assert not issue, (name, width, issue)
        if shots and width != 320:
            page.screenshot(path=shots/f"v10-{name}-{width}.png")


def baseline(page):
    button(page, '刷新并查看').click()
    expect(page.locator('.am-figures b').first).to_have_text('3 处')
    button(page, '确认保存复查').click()
    expect(button(page, '今日已保存相同记录')).to_be_disabled()
    button(page, '收起复查').click()


def project_tools(page, shots):
    # Reopen the same area after the first quote crossed the monthly cap.
    button(page, '刷新并查看').click()
    figure = page.locator('.am-figures>div').first
    expect(figure.locator('b')).to_have_text('2 处')
    expect(figure).to_contain_text('上次 3 处')
    responsive(page, shots, 'monitor', '.area-monitor')
    button(page, '确认保存复查').click()
    expect(page.locator('.am-history summary')).to_contain_text('2 次')
    expect(page.locator('.am-no-trend')).to_contain_text('已保存 1 个复查日')
    button(page, '收起复查').click()
    button(page, '分时客流').click()
    field(page, '查看铺位采样').select_option('P01')
    expect(page.locator('.flow-coverage')).to_contain_text('已覆盖 6 / 6')
    expect(page.locator('.flow-change summary')).to_contain_text('待补足同时段采样')
    responsive(page, shots, 'flow', '.flow-coverage')

    categories=page.get_by_role('group',name='资料分类')
    button(categories, '客群画像').click()
    audience=page.get_by_role('region',name='客群与消费')
    expect(audience).to_contain_text('样本量 100 份')
    expect(audience).to_contain_text('工作日 08:00–10:00')
    expect(audience).to_contain_text('低于 ¥4')
    button(categories, '竞品调查').click()
    rivals=page.get_by_role('region',name='同款同时段对比')
    expect(rivals.get_by_role('status')).to_contain_text('价格中位数 ¥19（2 家）')
    expect(rivals.get_by_role('status')).to_contain_text('销量中位数 23 单（2 家）')
    expect(rivals.locator('tbody tr')).to_have_count(2)
    expect(rivals).not_to_contain_text('橡果手冲')
    button(categories, '商圈数据').click()
    plans=page.get_by_role('region',name='规划事项')
    for text in ['模拟街区商业项目','建设中','规划进度不计入评分','模拟公告','待核实']:
        expect(plans).to_contain_text(text)

    button(page, '开店核查').click()
    field(page, '核查铺位').select_option('P01')
    field(page, '设备采购截止日').fill('2026-01-01')
    expect(page.locator('.prep-progress')).to_contain_text('1 项逾期')
    field(page, '设备采购').check()
    expect(page.locator('.prep-progress')).to_contain_text('已完成 1 / 7')
    field(page, '核查铺位').select_option('P02')
    expect(field(page, '设备采购')).not_to_be_checked()
    field(page, '核查铺位').select_option('P01')
    expect(field(page, '设备采购')).to_be_checked()
    responsive(page, shots, 'preparation', '.prep-list')

    button(page, '经营分析').click()
    field(page, '分析铺位').select_option('P01')
    page.locator('.retail-advice>summary').click()
    field(page, '试算客单价（元）').fill('8')
    expect(page.locator('.retail-trial')).to_contain_text('无法保本')
    button(page, '重置客单价').click()
    expect(field(page, '试算客单价（元）')).to_have_value('22')
    responsive(page, shots, 'retail', '.retail-advice')
    button(page, '提前退租').click()
    expect(field(page, '退出月份')).to_have_value('6')
    field(page, '退出月份').select_option('4')
    for name in ['押金退回','预付租金退回','余货回收','设备转卖','另付违约金','清场费']:
        field(page, name).fill('0')
    field(page, '押金退回').fill('24501')
    expect(page.locator('.exit-trial [role=alert]')).to_contain_text('不能超过原押金')
    expect(button(page, '保存退租假设')).to_be_disabled()
    field(page, '押金退回').fill('20000')
    field(page, '另付违约金').fill('3000')
    button(page, '保存退租假设').click()
    expect(page.locator('.exit-trial')).to_contain_text('已保存退租假设')
    responsive(page, shots, 'exit', '.exit-trial')
    field(page, '分析铺位').select_option('P02')
    expect(field(page, '押金退回')).to_have_value('')
    field(page, '分析铺位').select_option('P01')
    expect(field(page, '押金退回')).to_have_value('20000')
    button(page, '决策报告').click()
    field(page, '规划书铺位').select_option('P01')
    button(page, '店主行动版').click()
    with page.expect_download() as export:
        button(page, '下载规划书').click()
    body = export.value.path().read_text('utf8')
    assert all(text in body for text in ['设备采购 · 已完成','第 4 月末退租','另付违约金 ¥3,000','试营业建议'])
    saved = next(p for p in catalog(page) if p['area']=='钱江新城')
    assert saved['shops'][0]['exitPlan']['depositRefund'] == 20000
    assert saved['shops'][0]['preparation']['equipment']['done']
    assert 'monitor' not in str(saved)
    button(page, '经营分析').click()
    button(page, '提前退租').click()
    button(page, '清空已保存假设').click()
    button(page, '确认清空').click()
    expect(field(page, '押金退回')).to_have_value('')
    button(page, '经营复盘').click()
    case=page.get_by_role('region',name='模拟经营案例')
    expect(case).to_contain_text('至少一个已结束经营月份')
    month=(date.today().replace(day=1)-timedelta(days=1)).strftime('%Y-%m')
    field(page, '开业月份').fill(month)
    button(page, '锁定开业预测').click()
    button(page, '录入月报').click()
    for label,value in [('经营月份',month),('总订单','3000'),('营业额','66000'),('总成本','68000')]:
        field(page, label).fill(value)
    button(page, '保存月报').click()
    expect(case).to_contain_text('开业月后补锁')
    expect(case).to_contain_text('-2,000')
    expect(case).to_contain_text('不提供案例下载')
    expect(button(case, '预览脱敏案例')).to_have_count(0)
    expect(button(case, '下载案例 Markdown')).to_have_count(0)
    button(page, '铺位对比').click()
    button(page, '刷新并查看').click()
    expect(button(page, '今日已保存相同记录')).to_be_disabled()
    expect(page.locator('.am-history summary')).to_contain_text('2 次')


def refresh_project(page, shots):
    dialog = page.get_by_role('dialog')
    def upload(data):
        field(dialog, '选择数据文件').set_input_files(dict(
            name='更新.csv', mimeType='text/csv', buffer=data.encode('utf-8-sig')))
        button(dialog, '预览导入').click()
        expect(dialog.locator('.source-changes')).to_be_visible()

    today = date.today()
    old = today - timedelta(days=1)
    button(page, '商铺招租').click()
    header = '编号,城市,区域,铺位名称,月租,出租状态,资料日期,来源\n'
    button(page, '表格与接口导入').click()
    upload(header+f'Q100,杭州,钱江新城,街角测试铺,19000,确认在租,{old},物业样本\n')
    expect(dialog.locator('.source-changes input')).to_be_checked()
    button(dialog, '确认写入').click()
    lead = page.locator('.v7-lead').filter(has_text='街角测试铺')
    expect(lead).to_contain_text('19,000')
    button(lead, '加入候选').click()
    expect(button(lead, '更新候选报价')).to_be_visible()
    button(page, '表格与接口导入').click()
    upload(header+f'Q100,杭州,钱江新城,街角测试铺,17900,确认在租,{today},物业样本\n'
           +f'Q101,宁波,市中心,异地测试铺,16000,确认在租,{today},物业样本\n')
    row = dialog.locator('[data-kind=decrease] input')
    expect(row).not_to_be_checked()
    expect(dialog.locator('[data-kind=invalid] input')).to_be_disabled()
    expect(button(dialog, '确认写入')).to_be_disabled()
    row.check()
    responsive(page, shots, 'refresh', '.source-changes')
    button(dialog, '确认写入').click()
    expect(lead).to_contain_text('17,900')
    expect(page.locator('.v7-leads')).not_to_contain_text('异地测试铺')
    button(page, '综合评分').click()
    expect(page.locator('.v8-detail .site-decision')).to_contain_text('先复核招租变化')
    expect(page.locator('.v8-detail .site-decision')).to_contain_text('17,900')
    expect(page.locator('.v8-detail .v8-stats').first).to_contain_text('19,000')
    button(page, '商铺招租').click()
    page.once('dialog', lambda d: d.accept())
    button(lead, '更新候选报价').click()
    button(page, '综合评分').click()
    expect(page.locator('.v8-detail .v8-stats').first).to_contain_text('17,900')
    expect(page.locator('.v8-detail .site-decision')).not_to_contain_text('先复核招租变化')

    button(page, '分时客流').click()
    sid = 'Q100'
    field(page, '查看铺位采样').select_option(sid)
    button(page, '核对客流表' if page.url.startswith('file:') else '更新授权客流').click()
    upload('类型,编号,城市,日期,时段,人次,来源\n'
           +f'铺位,{sid},杭州,{today},08:00,0,人工记录\n'
           +f'铺位,{sid},杭州,{today},08:00,0,人工记录\n'
           +f'铺位,{sid},杭州,{today},12:00,34,人工记录\n'
           +f'铺位,{sid},杭州,{today},12:05,30,人工记录\n')
    expect(dialog.locator('[data-kind=conflict]')).to_have_count(2)
    expect(dialog.locator('[data-kind=duplicate] input')).to_be_disabled()
    expect(dialog.locator('.source-changes h3')).to_contain_text('已选 1 / 4')
    button(dialog, '确认写入').click()
    expect(page.locator('.flow-coverage')).to_contain_text('已覆盖 1 / 6')
    expect(page.locator('.flow-coverage td b')).to_have_text('0 人次')
    button(page, '补录已观察的时段').click()
    expect(field(dialog, '选择铺位')).to_have_value(sid)
    field(dialog, '采样日期').fill((today+timedelta(days=1)).isoformat())
    field(dialog, '人次').fill('35')
    button(dialog, '保存客流').click()
    expect(dialog).to_contain_text('采样日期晚于今天')
    button(dialog, '取消').click()
    assert len(catalog(page)[0]['flow'])==1

    # Keep the same real-project fixture for the spreadsheet and mocked HTTP paths.
    online = not page.url.startswith('file:')
    button(page.get_by_role('group',name='资料分类'), '客群画像').click()
    field(page, '查看铺位画像').select_option(sid)
    update = button(page, '更新授权客群' if online else '核对客群表')
    update.click()
    header = '编号,城市,商圈,日期,来源,统计时段,样本量,均次消费\n'
    upload(header+f'{sid},杭州,钱江新城,{old},旧调查,周末午间,35,17\n')
    expect(dialog.locator('[data-kind=add] input')).to_be_checked()
    button(dialog, '确认写入').click()
    audience = page.get_by_role('region', name='客群与消费')
    expect(audience).to_contain_text('样本量 35 份')
    update.click()
    if online:
        sent = []
        def query(route):
            sent.append(route.request.post_data_json)
            row = dict(编号=sid,城市='杭州',商圈='钱江新城',日期=today.isoformat(),来源='新调查',均次消费=21)
            route.fulfill(json={'count':2,'columns':list(row),'rows':[row,{**row,'商圈':'湖滨'}]})
        page.route('**/api/data/query', query)
        button(dialog, 'HTTPS 接口').click()
        url = 'https://customer.example.org/summary'
        field(dialog, '公网 HTTPS 接口地址').fill(url)
        field(dialog, '模板名称').fill('周度调查')
        button(dialog, '保存模板').click()
        field(dialog, '提醒周期（天）').fill('7')
        button(dialog, '绑定到当前项目').click()
        expect(dialog).to_contain_text('已保存本机提醒')
        button(dialog, '取消').click()
        reminder = page.get_by_role('group', name='客群更新')
        expect(reminder).to_contain_text('待首次查询')
        button(reminder, '核对接口并更新').click()
        expect(field(dialog, '公网 HTTPS 接口地址')).to_have_value(url)
        expect(field(dialog, '提醒周期（天）')).to_have_value('7')
        assert not sent
        token = field(dialog, '访问令牌（Bearer，可选）')
        token.fill('transient-audience-token')
        button(dialog, '查询数据').click()
        expect(dialog).to_contain_text('未写入项目')
        assert len(sent)==1 and sent[0]['token']=='transient-audience-token'
        expect(token).to_have_value('')
        button(dialog, '预览导入').click()
    else:
        upload(header+f'{sid},杭州,钱江新城,{today},新调查,,,21\n'
                      +f'{sid},杭州,湖滨,{today},不匹配,,,21\n')
    expect(dialog.locator('[data-kind=invalid] input')).to_be_disabled()
    row = dialog.locator('[data-kind=update] input')
    expect(row).not_to_be_checked()
    expect(button(dialog,'确认写入')).to_be_disabled()
    assert catalog(page)[0]['audience'][0]['source']=='旧调查'
    row.check()
    button(dialog, '确认写入').click()
    expect(audience).to_contain_text('新调查')
    expect(audience).to_contain_text('样本量待补充')
    expect(audience).not_to_contain_text('周末午间')
    if online:
        expect(reminder).to_contain_text('下次提醒 '+(today+timedelta(days=7)).isoformat())
        expect(reminder).to_contain_text('上次确认写入 '+today.isoformat())
        assert len(sent)==1
        assert 'transient-audience-token' not in str(catalog(page))+page.evaluate("JSON.stringify(localStorage)")
        assert 'customer.example.org' not in str(catalog(page))
