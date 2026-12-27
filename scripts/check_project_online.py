"""End-to-end checks for the project to map handoff. All providers are fixtures."""
import json
from unittest.mock import patch

import httpx
from playwright.sync_api import expect, sync_playwright

from scripts.check_initial_sites import places
from scripts.check_online_ui import SDK, LOCA, local_service, providers
from scripts.check_v5 import check


def check_link(browser, origin):
    page = browser.new_page(locale='zh-CN', reduced_motion='reduce', service_workers='block',
                            viewport={"width": 1440, "height": 900})
    page.set_default_timeout(7500)
    errors, requests, simulations = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def intercept(route):
        req = route.request
        if req.url.startswith(origin + '/'):
            if req.url == origin+'/api/analyze':
                requests.append(req.post_data_json)
                if len(requests) == 1:
                    return route.fulfill(content_type='application/x-ndjson',
                        body=json.dumps({'code':'data','error':'模拟项目首次分析失败'})+'\n')
            if req.url == origin+'/api/simulate':
                simulations.append(req.post_data_json)
            return route.continue_()
        if req.url.startswith("https://webapi.amap.com/"):
            return route.fulfill(content_type="application/javascript", body=LOCA if "/loca?" in req.url else SDK)
        errors.append('意外外部请求')
        route.abort()

    page.route('**/*', intercept)
    page.goto(origin)
    btn = lambda text: page.get_by_role('button', name=text, exact=True)
    field = lambda text: page.get_by_label(text, exact=True)
    output = page.locator('.v5-page')
    btn('项目管理').click()
    btn('新建项目').click()
    field('项目名称').fill('联调实勘')
    field('城市').fill('杭州')
    field('商圈').fill('联调广场')
    btn('下一步').click()
    field('总月租预算').fill('31000')
    field('最多开店数').fill('1')
    field('绕行上限（秒）').fill('145')
    btn('创建项目').click()
    btn('导入表格').first.click()
    content = ('编号,铺位名称,月租,高德经度,高德纬度,出租状态,装修费,设备费,加盟费,转让费,可退押金,来源,核实日期\n'
               'P01,北门铺,27000,120.002,30,确认在租,60000,30000,10000,20000,30000,内部记录,2026-10-01\n'
               'P02,南门铺,25000,120.003,30,待核实,60000,30000,10000,20000,30000,内部记录,2026-10-01\n'
               'P03,待核地块,18000,,,待核实,,,,,,内部记录,2026-10-01')
    field('上传 CSV').set_input_files({'name':'shops.csv','mimeType':'text/csv','buffer':content.encode()})
    btn('确认导入').click()
    btn('带入高德核对').click()
    form = page.locator('.online-form')
    cell = lambda text: form.get_by_label(text, exact=True)
    expect(form.locator('.own-row')).to_have_count(2)
    expect(cell('A 名称')).to_have_value('北门铺')
    expect(cell('B 月租（元）')).to_have_value('25000')
    expect(cell('用高德自动补充候选点')).not_to_be_checked()
    cell('Web 服务 Key').fill('web-ok')
    cell('JS API Key').fill('js1')
    cell('JS 安全密钥').fill('security-js1')
    form.locator('.online-toggle').click()
    cell('检索半径（米）').fill('800')
    btn('添加已有门店').click()
    cell('S1 名称').fill('西门原店')
    cell('S1 经度').fill('120.001')
    cell('S1 纬度').fill('30')
    btn('保存并开始分析').click()
    expect(output).to_contain_text('模拟项目首次分析失败')
    btn('重试地图核对').click()
    expect(cell('S1 名称')).to_have_value('西门原店')
    expect(cell('A 名称')).to_have_value('北门铺')
    btn('保存并开始分析').click()
    expect(page.locator('.sample')).to_have_text('在线演示', timeout=12000)
    assert len(requests) == 2 and requests[0] == requests[1]
    first = requests[0]
    assert [row['name'] for row in first['candidates']] == ['北门铺', '南门铺']
    assert all(s not in json.dumps(first,ensure_ascii=False) for s in ('web-ok','security-js1','联调实勘','待核地块','内部记录'))
    assert [first['settings'][k] for k in ('count','budget','limit')] == [1,31000,145], first['settings']
    assert not first['settings'].get('limits') and not first['settings'].get('business')
    btn('铺位对比').click()
    expect(output).to_contain_text('已关联 2 处地图点位')
    expect(output).to_contain_text('联调实勘')
    btn('预览推荐条件').click()
    field('仅考虑确认在租的铺位').check()
    field('最长回本期（月）').fill('10')
    btn('查看预览').click()
    expect(page.locator('.v5-preview-list')).to_contain_text('在租状态未确认')
    expect(page.locator('.v5-preview-list')).to_contain_text('未关联地图')
    assert simulations[-1]['settings']['limits']['maxPayback'] == 10
    assert simulations[-1]['settings']['business']['A']['transfer'] == 20000
    expect(output).not_to_contain_text('已应用筛选')
    btn('确认应用').click()
    expect(output).to_contain_text('1 处通过单店条件')
    btn('撤销应用').click()
    expect(output).not_to_contain_text('已应用筛选')
    btn('项目管理').click()
    with page.expect_download() as dl:
        btn('导出项目').click()
    project = dl.value.path().read_text('utf8')
    assert all(s not in project for s in ('js1','web-ok','联调大厦','联调站','"network"','"route"','"times"','"securityCode"'))
    assert len(json.loads(project)['project']['shops']) == 3
    page.reload()
    expect(output).to_contain_text('联调实勘')
    expect(output).to_contain_text('独立比铺')
    btn('决策报告').click()
    expect(output).to_contain_text('北门铺')
    expect(output).not_to_contain_text('钱江新城')
    assert len(requests) == 2 and not errors, errors
    page.close()


if __name__ == '__main__':
    with local_service() as url, patch.object(providers, '_client', lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(places))), sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        try:
            check_link(browser, url)
            check(browser, url)
        finally:
            browser.close()
    print('V5 完整版项目创建、地图关联、条件试算、撤销、离线恢复和资料隔离通过')
