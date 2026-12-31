"""End-to-end checks for the project to map handoff. All providers are fixtures."""
import json
from unittest.mock import patch

import httpx
from playwright.sync_api import expect, sync_playwright

from scripts.check_initial_sites import places
from scripts.check_online_ui import SDK, LOCA, local_service, providers, llm_transport
from scripts.check_v5 import check


def check_map_return(page):
    """Switch away and back during navigation without restarting the authorized SDK."""
    frame = page.locator('.live-base[aria-busy=false] iframe')
    expect(frame).to_be_visible()
    expect(page.locator('.notice-feedback[role=status]:not(.leaving)')).to_contain_text('在线演示')
    expect(page.locator('.notice-feedback.kind-working:not(.leaving)')).to_have_count(0)
    state = frame.evaluate("""async frame=>{
        const original=frame.contentDocument
        const visit=async view=>{
            document.querySelector('.top nav [data-view='+view+']').click()
            await new Promise(requestAnimationFrame)
            return document.querySelector('.top nav [aria-current=page]')?.dataset.view
        }
        const properties=await visit('properties')
        const hidden=!!document.querySelector('.workspace[hidden]')
        const desk=await visit('desk')
        return {properties,hidden,desk,retained:!!original && frame.contentDocument===original &&
            frame===document.querySelector('.workspace:not([hidden]) .live-base[aria-busy=false] iframe')}
    }""")
    assert state == dict(properties='properties', hidden=True, desk='desk', retained=True), state
    expect(page.locator('.live-base iframe')).to_have_count(1)
    expect(page.locator('.sample.connected')).to_have_text('在线演示')
    expect(page.locator('.task-progress,.map-scan,.online-failure')).to_have_count(0)


def check_link(browser, origin, custom=False):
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
    page.goto(origin + ("&" if "?" in origin else "?") + "workspace=1")
    btn = lambda text: page.get_by_role('button', name=text, exact=True)
    field = lambda text: page.get_by_label(text, exact=True)
    output = page.locator('.v5-page')
    btn('项目管理').click()
    btn('新建项目').click()
    field('项目名称').fill('联调实勘')
    field('城市').fill('杭州')
    field('商圈').fill('联调广场')
    if custom:
        btn('自定义业态').click()
        field('业态名称').fill('宠物护理')
        field('竞品关键词').fill('宠物店')
        field('周边配套一').select_option(label='诊所')
        field('覆盖权重').fill('45')
        field('竞争权重').fill('35')
    btn('下一步').click()
    if custom:
        field('预计日订单').fill('164')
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
    if form.get_by_role('button',name='更换密钥').count():
        form.get_by_role('button',name='更换密钥').click()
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
    if not custom:
        page.emulate_media(reduced_motion='no-preference')
    btn('保存并开始分析').click()
    expect(page.locator('.sample')).to_have_text('在线演示', timeout=12000)
    if not custom:
        check_map_return(page)
        page.emulate_media(reduced_motion='reduce')
    assert len(requests) == 2 and requests[0] == requests[1]
    first = requests[0]
    assert [row['name'] for row in first['candidates']] == ['北门铺', '南门铺']
    assert all(s not in json.dumps(first,ensure_ascii=False) for s in ('web-ok','security-js1','联调实勘','待核地块','内部记录'))
    assert [first['settings'][k] for k in ('count','budget','limit')] == [1,31000,145], first['settings']
    assert not first['settings'].get('limits') and not first['settings'].get('business')
    if custom:
        assert first['customProfile']['name']=='宠物护理'
        assert first['customProfile']['amenities']==['诊所','公交站']
        assert first['settings']['orders']==164
        assert first['settings']['priorities']==dict(coverage=45,amenities=20,competition=35)
        expect(page.locator('.brief-line').first).to_contain_text('宠物护理')
    else:
        assert not first.get('customProfile')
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
    if custom:
        assert json.loads(project)['project']['customProfile']==first['customProfile']
        btn('关闭窗口').click()
        btn('预览推荐条件').click()
        page.locator('.v5-dialog').get_by_role('button',name='盈利优先',exact=True).click()
        field('确认经营假设').check()
        btn('查看预览').click()
        expect(page.locator('.v5-dialog .earning-summary')).to_be_visible()
        assert simulations[-1]['network']['customProfile']==first['customProfile']
        assert simulations[-1]['settings']['business']['A']['projection']['loss']==0
        assert '内部记录' not in json.dumps(simulations[-1],ensure_ascii=False)
        btn('确认应用').click()
        output.get_by_role('button',name='经营参数',exact=True).click()
        field('竞品关键词').fill('宠物美容')
        btn('保存参数').click()
        expect(output).to_contain_text('独立比铺')
        expect(output).not_to_contain_text('已关联 2 处地图点位')
    page.reload()
    expect(output).to_contain_text('联调实勘')
    expect(output).to_contain_text('独立比铺')
    btn('决策报告').click()
    expect(output).to_contain_text('北门铺')
    expect(output).not_to_contain_text('钱江新城')
    if custom:
        check_photo(page,origin)
    assert len(requests) == 2 and not errors, errors
    page.close()


def check_photo(page,origin):
    """The browser compresses locally and our actual API sends a single in-memory JPEG."""
    received=[]
    async def capture(base,key,payload):
        assert base=="https://photos.example.org/v1" and key=="synthetic-test-key"
        content=payload["messages"][1]["content"]
        assert len(content)==2 and content[1]["image_url"]["url"].startswith("data:image/jpeg;base64,/9j/")
        assert not any(s in json.dumps(payload,ensure_ascii=False) for s in ("联调实勘","北门铺","内部记录"))
        received.append(payload["model"])
        answer=dict(visibility="照片不足",sign="待核查",obstructions="树木",access="看不清",
                    frontage="无法判断",retake="从正面补拍")
        return httpx.Response(200,json={"choices":[{"message":{"content":json.dumps(answer)}}]})
    with patch.object(llm_transport,"post_chat",capture):
        current=page.request.get(origin+"/api/status").json()["llmConfig"]
        response=page.request.post(origin+"/api/llm/config",headers={"X-LLM-Revision":current["revision"]},
            data=dict(apiKey="synthetic-test-key",baseUrl="https://photos.example.org/v1",model="local-test",storage="browser"))
        assert response.ok
        btn=lambda text: page.get_by_role("button",name=text,exact=True)
        btn("铺位对比").click()
        btn("实勘与报价").click()
        page.get_by_label("添加并核查照片").set_input_files(dict(name="test.png",mimeType="image/png",buffer=page.screenshot()))
        btn("AI 辅助核查").click()
        expect(page.locator(".photo-consent")).to_contain_text("photos.example.org")
        assert not received
        btn("确认发送这张照片").click()
        expect(page.get_by_label("补拍与核实建议",exact=True)).to_have_value("从正面补拍")
        assert received==["local-test"]
        btn("已核对，采用记录").click()
        expect(page.locator(".photo-note")).to_contain_text("从正面补拍")


if __name__ == '__main__':
    with local_service() as url, patch.object(providers, '_client', lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(places))), sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        try:
            check_link(browser, url)
            check_link(browser, url, custom=True)
            check(browser, url)
        finally:
            browser.close()
    print('项目创建、自定义业态、地图关联、条件试算、撤销、离线恢复、单张照片与资料隔离通过')
