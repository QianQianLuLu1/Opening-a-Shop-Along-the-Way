"""Exercise the built site on an isolated loopback server without live AMap or account data."""
import argparse
from contextlib import contextmanager, nullcontext
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import os
import sys
import urllib.request
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def serve():
    with tempfile.TemporaryDirectory() as directory:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        url = f"http://127.0.0.1:{port}/"
        process = subprocess.Popen([sys.executable, "-m", "uvicorn", "server.main:app", "--port", str(port),
                                    "--host", "127.0.0.1", "--log-level", "warning"], cwd=ROOT,
                                   env={**os.environ, "SHUNLU_DATA_DIR": directory, "SHUNLU_PUBLIC": "1"})
        try:
            for _ in range(120):
                try:
                    with urllib.request.urlopen(url, timeout=1):
                        break
                except OSError:
                    if process.poll() is not None:
                        raise RuntimeError("site exited")
                    time.sleep(.15)
            else:
                raise RuntimeError("site did not start")
            yield url
        finally:
            process.terminate()
            process.wait(10)


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def field(page, name):
    return page.get_by_label(name, exact=True)


def widths(page, shots, label):
    for width, height in [(1440, 900), (1024, 768), (820, 1180), (768, 1024), (390, 844), (320, 720)]:
        page.set_viewport_size(dict(width=width, height=height))
        page.evaluate("() => document.querySelectorAll('.field-page,.v5-page,.v5-dialog-body').forEach(x=>x.scrollTo(0,0))")
        page.wait_for_timeout(140)
        assert page.evaluate("""() => [...document.querySelectorAll('.field-page,.v5-page,.v5-dialog-body')].every(x=>x.scrollWidth <= x.clientWidth+1)"""), (label, width)
        if shots:
            shots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=shots / f"{label}-{width}.png")
    page.set_viewport_size(dict(width=390, height=844))


def check_phone(browser, url, shots):
    ctx = browser.new_context(viewport={"width":390, "height":844}, locale="zh-CN", reduced_motion="reduce")
    page = ctx.new_page()
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.clock.install(time="2026-09-18T02:10:00Z")
    page.goto(url)
    expect(button(page,"项目管理")).to_be_visible()
    page.evaluate("async () => { await navigator.serviceWorker.ready }")
    ctx.set_offline(True)
    page.goto(url)
    expect(page.get_by_role("heading",name="手机实勘",exact=True)).to_be_visible()
    ctx.set_offline(False)
    page.goto(url+"?field=1")
    expect(page.get_by_role("heading", name="手机实勘", exact=True)).to_be_visible()
    expect(page.get_by_text("可离线使用", exact=True)).to_be_visible()
    button(page,"新建实勘项目").click()
    for name, value in [("项目名称","外业核对"),("城市","杭州"),("商圈","江滨"),("铺位名称","西门")]:
        field(page,name).fill(value)
    button(page,"创建并采集").click()
    button(page,"开始计数").click()
    button(page,"增加 1 人").click()
    button(page,"增加 1 人").click()
    button(page,"减少 1 人").click()
    expect(page.locator(".field-count")).to_contain_text("1")
    # Keyboard repeats do not wait for the pressed control's animation to finish.
    page.emulate_media(reduced_motion="no-preference")
    for action,total in [("增加 1 人","4"),("减少 1 人","1")]:
        for _ in range(3):
            button(page,action).press("Enter")
        expect(page.locator(".field-count strong")).to_have_text(total)
    button(page,"现场记录").press("Enter")
    button(page,"客流计数").press("Enter")
    page.emulate_media(reduced_motion="reduce")
    expect(page.locator(".field-count strong")).to_have_text("1")
    expect(button(page,"保存客流")).to_be_disabled()
    assert page.locator(".field-page").evaluate("""el=>el.getAnimations({subtree:true}).every(a=>
        a.playState!=='running'||a.effect.getComputedTiming().duration<=1)""")
    page.wait_for_timeout(450)
    ctx.set_offline(True)
    page.reload()
    expect(page.locator(".field-count")).to_contain_text("1")
    widths(page,shots,"手机采集")
    page.once("dialog", lambda dialog: dialog.dismiss())
    button(page,"录入完整时段").click()
    expect(page.locator(".field-count")).to_contain_text("1")
    page.once("dialog", lambda dialog: dialog.accept())
    button(page,"录入完整时段").click()
    expect(field(page,"实测人次")).to_have_value("")
    field(page,"采样日期").fill("2026-09-17")
    field(page,"开始时间").fill("08:00")
    field(page,"实测人次").fill("0")
    button(page,"保存客流").click()
    expect(page.get_by_role("status").last).to_contain_text("已保存")
    # Accelerate the wall clock in the browser. A timed result cannot be saved early.
    button(page,"开始计数").click()
    button(page,"增加 1 人").click()
    expect(button(page,"保存客流")).to_be_disabled()
    page.clock.fast_forward(901000)
    button(page,"保存客流").click()
    expect(page.get_by_role("status").last).to_contain_text("已保存 1 人次")
    button(page,"现场记录").click()
    button(page,"排队计时").click()
    page.clock.fast_forward(16500)
    button(page,"结束计时").click()
    assert int(field(page,"排队秒数").input_value())>=16
    field(page,"实勘备注").fill("东侧近公交站")
    field(page,"现场月租").fill("29000")
    field(page,"现场联系人").fill("内部接洽")
    field(page,"现场联系方式").fill("专用号码")
    button(page,"获取位置").click()
    expect(page.get_by_text("定位不可用",exact=False).first).to_be_visible()
    photo = page.screenshot()
    field(page,"拍照或添加照片").set_input_files(dict(name="test.png", mimeType="image/png", buffer=photo))
    expect(page.locator(".field-photos img")).to_have_count(1)
    button(page,"保存实勘").click()
    expect(page.get_by_role("status").last).to_contain_text("已保存")
    button(page,"竞品调查").click()
    field(page,"竞品名称").fill("街角样店")
    field(page,"排队人数").fill("0")
    field(page,"价格").fill("16")
    button(page,"保存竞品").click()
    expect(page.get_by_role("status").last).to_contain_text("已保存")
    page.reload()
    button(page,"实勘包").click()
    field(page,"包含照片").check()
    with page.expect_download() as dl:
        button(page,"导出实勘包").click()
    data=dl.value.path().read_bytes()
    assert "内部接洽".encode() not in data and "东侧近公交站".encode() in data
    # Reopening the site should return to the most recently selected project.
    button(page,"外业核对").click()
    button(page,"新建实勘项目").click()
    for name, value in [("项目名称","临时选址"),("城市","杭州"),("商圈","江滨"),("铺位名称","北门")]:
        field(page,name).fill(value)
    button(page,"创建并采集").click()
    button(page,"临时选址").click()
    button(page,"外业核对 · 1 处").click()
    expect(button(page,"外业核对")).to_be_visible()
    page.reload()
    expect(button(page,"外业核对")).to_be_visible()
    ctx.set_offline(False)
    page.goto(url)
    expect(page.get_by_role("heading",name="铺位对比",exact=True)).to_be_visible()
    button(page,"实勘与报价").click()
    expect(page.locator(".v5-page")).to_contain_text("东侧近公交站")
    expect(page.locator(".v5-page")).to_contain_text("内部接洽")
    expect(page.locator(".v5-page img").first).to_be_visible()
    if shots:
        page.set_viewport_size(dict(width=1280,height=840))
        page.screenshot(path=shots/"实勘与报价-1280.png")
    button(page,"竞品调查").click()
    expect(page.locator(".v5-page")).to_contain_text("街角样店")
    if shots:
        page.screenshot(path=shots/"竞品调查-1280.png")
        page.set_viewport_size(dict(width=390,height=844))
    button(page,"分时客流").click()
    expect(page.locator(".v5-heat tbody")).to_contain_text("0")
    button(page,"项目管理").click()
    button(page,"实勘包与备份").click()
    field(page,"选择资料包").set_input_files(dict(name="record.shunlu", mimeType="application/octet-stream", buffer=data))
    button(page,"预览合并").click()
    expect(page.get_by_text("新增 0 条",exact=False)).to_be_visible()
    button(page,"返回项目管理").click()
    expect(button(page.get_by_role("dialog"),"手机实勘")).to_be_visible()
    # A clone references the same photo. Purge data only when the last project is deleted.
    original = page.locator(".v5-files>div").filter(has=page.get_by_text("外业核对",exact=True))
    button(original,"复制").click()
    button(page,"项目管理").click()
    button(original,"删除").click()
    button(page,"确认删除").click()
    expect(original).to_have_count(0)
    def local_counts():
        return page.evaluate("""async () => {
          const result = {};
          const db=await new Promise(ok=>{const r=indexedDB.open('shunlu-projects-v1');r.onsuccess=()=>ok(r.result)})
          for(const name of ['photos','drafts','outbox']){
            const req=db.transaction(name).objectStore(name).count()
            result[name]=await new Promise(resolve=>req.onsuccess=()=>resolve(req.result))
          }
          db.close();return result
        }""")
    assert local_counts()=={'photos':1,'drafts':0,'outbox':0}
    clone=page.locator(".v5-files>div").filter(has_text="外业核对 · 副本")
    button(clone,"删除").click()
    button(page,"确认删除").click()
    expect(clone).to_have_count(0)
    assert local_counts()=={'photos':0,'drafts':0,'outbox':0}
    assert not errors,errors
    ctx.close()


def check_finance(browser,url,shots):
    page=browser.new_page(viewport={"width":1440,"height":900},locale="zh-CN",reduced_motion="reduce",
                          offline=url.startswith("file:"))
    errors=[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.set_default_timeout(6500)
    page.goto(url+"?workspace=1")
    button(page,"经营分析").click()
    field(page,"分析铺位").select_option("C")
    button(page,"现金流与分流").click()
    expect(page.locator(".v6-finance")).to_contain_text("209,000")
    field(page,"C 订单分流比例").fill("10")
    field(page,"第 1 月订单达成率").fill("0")
    expect(page.locator(".v6-finance")).to_contain_text("3,700")
    button(page,"保存试算假设").click()
    expect(page.locator(".v6-finance")).to_contain_text("已保存试算")
    widths(page,shots,"资金试算")
    button(page,"经营复盘").click()
    expect(page.locator(".v6-books")).to_contain_text("2026-08")
    button(page,"录入月报").click()
    for name,value in [("经营月份","2026-11"),("总订单","3000"),("营业额","66000"),("总成本","68000")]:
        field(page,name).fill(value)
    button(page,"保存月报").click()
    expect(page.locator(".v6-books")).to_contain_text("-2,000")
    expect(page.locator(".v6-books")).to_contain_text("-12,000")
    widths(page,shots,"经营复盘")
    button(page,"经营助手").click()
    field(page,"经营问题").fill("C 实际经营和预测差多少")
    button(page,"提问").click()
    expect(page.locator(".v5-response")).to_contain_text("12,000")
    button(page,"关闭窗口").click()
    button(page,"预览推荐条件").click()
    field(page,"按完整开店资金筛选").check()
    field(page,"总启动资金上限（元）").fill("150000")
    button(page,"查看预览").click()
    expect(page.locator(".v5-preview-list")).to_contain_text("启动资金超上限")
    button(page,"确认应用").click()
    button(page,"铺位对比").click()
    field(page,"对比 C").check()
    expect(page.locator(".v5-page")).to_contain_text("完整开店资金 ¥209,000")
    expect(page.locator(".v5-page")).to_contain_text("超过项目限制")
    # This flow also runs in the standalone browser demo with networking disabled.
    button(page,"项目管理").click()
    button(page,"实勘包与备份").click()
    with page.expect_download() as download:
        button(page,"导出实勘包").click()
    data=download.value.path().read_bytes()
    field(page,"选择资料包").set_input_files(dict(name="demo.shunlu", mimeType="application/octet-stream", buffer=data))
    button(page,"导入为新项目").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    button(page,"经营分析").click()
    field(page,"分析铺位").select_option("C")
    button(page,"现金流与分流").click()
    expect(field(page,"C 订单分流比例")).to_have_value("10")
    expect(field(page,"第 1 月订单达成率")).to_have_value("0")
    button(page,"经营复盘").click()
    expect(page.locator(".v6-books")).to_contain_text("2026-11")
    assert not errors,errors
    page.close()


def check_team(browser,url,shots):
    from json import dumps
    errors=[]
    def register(username,with_project=False):
        page=browser.new_page(viewport={"width":1280,"height":820},locale="zh-CN",reduced_motion="reduce")
        page.set_default_timeout(6500)
        page.on("pageerror",lambda exc:errors.append(str(exc)))
        page.goto(url)
        button(page,"项目管理").click()
        if with_project:
            project=dict(id='3'*32,name='团队选址',city='杭州',area='江滨',industry='coffee',demo=False,
              ops=dict(orders=150,price=22,variable=8,days=30,fixed=24000),updated=1234,goals={},budget=60000,count=2,limit=180,
              shops=[dict(id='P01',name='南街',contact='private-test',rent=29000)],flow=[],audience=[])
            raw=dumps(dict(schema="shunlu.project.v1",project=project)).encode()
            field(page,"导入项目").set_input_files(dict(name="v5.json",mimeType="application/json",buffer=raw))
            button(page,"作为新项目打开").click()
            button(page,"项目管理").click()
        button(page,"账号与同步").click()
        button(page,"注册账号").click()
        field(page,"本站账号").fill(username)
        field(page,"登录密码").fill("Strong-test-9876")
        button(page,"注册并登录").click()
        expect(page.locator(".v6-team")).to_contain_text(username)
        return page
    owner=register("editora",True)
    button(owner,"同步到本站").click()
    expect(owner.locator(".v6-team")).to_contain_text("版本 1")
    guest=register("editorb")
    field(owner,"成员账号").fill("editorB")
    field(owner,"成员权限").select_option("editor")
    button(owner,"保存成员权限").click()
    expect(owner.locator(".v6-team")).to_contain_text("editorb")
    widths(owner,shots,"共享设置")
    button(guest,"刷新列表").click()
    button(guest,"下载到本机").click()
    expect(guest.locator(".v5-page")).to_contain_text("团队选址")
    button(guest,"实勘与报价").click()
    expect(guest.locator(".v5-page")).not_to_contain_text("private-test")
    def edit(page,rent):
        button(page,"铺位资料").click()
        button(page,"编辑 P01").click()
        field(page,"月租").fill(rent)
        button(page,"保存铺位").click()
        button(page,"项目管理").click()
        button(page,"账号与同步").click()
        button(page,"立即同步").click()
    edit(guest,"27100")
    expect(guest.locator(".v6-team")).to_contain_text("版本 2")
    button(owner,"关闭窗口").click()
    edit(owner,"28100")
    expect(owner.locator(".v6-team")).to_contain_text("版本冲突")
    button(owner,"采用云端版本").click()
    expect(owner.locator(".v5-page")).to_contain_text("27,100")
    button(owner,"实勘与报价").click()
    expect(owner.locator(".v5-page")).to_contain_text("private-test")
    button(owner,"项目管理").click()
    button(owner,"账号与同步").click()
    button(owner,"自定义云盘").click()
    field(owner,"WebDAV 地址").fill("https://127.0.0.1/not-a-sale")
    field(owner,"云盘账号").fill("test")
    field(owner,"应用密码").fill("secret-test")
    button(owner,"连接并测试").click()
    expect(owner.locator(".v6-team")).to_contain_text("公网 HTTPS")
    button(owner,"本站协作").click()
    field(owner,"打开项目时自动同步").check()
    button(owner,"应用同步设置").click()
    expect(owner.locator(".v6-team")).to_contain_text("已保存同步方式")
    button(owner,"关闭窗口").click()
    owner.context.set_offline(True)
    button(owner,"铺位资料").click()
    button(owner,"编辑 P01").click()
    field(owner,"月租").fill("26500")
    button(owner,"保存铺位").click()
    expect(owner.locator(".v6-sync-state")).to_contain_text("联网后自动同步")
    owner.context.set_offline(False)
    expect(owner.locator(".v6-sync-state")).to_contain_text("版本 3",timeout=15000)
    button(guest,"立即同步").click()
    expect(guest.locator(".v5-page")).to_contain_text("26,500")
    # Two dirty copies must stop automatic upload and open a conflict resolver.
    owner.context.set_offline(True)
    button(owner,"编辑 P01").click()
    field(owner,"月租").fill("26300")
    button(owner,"保存铺位").click()
    edit(guest,"25900")
    expect(guest.locator(".v6-team")).to_contain_text("版本 4")
    owner.context.set_offline(False)
    expect(owner.locator(".v6-sync-state")).to_contain_text("版本冲突",timeout=15000)
    owner.locator(".v6-sync-state").click()
    expect(owner.locator(".v6-team")).to_contain_text("版本冲突")
    if shots:
        owner.set_viewport_size(dict(width=1280,height=860))
        owner.screenshot(path=shots/"版本冲突-1280.png")
    button(owner,"保留本机版本").click()
    button(owner,"确认备份并上传本机版").click()
    expect(owner.locator(".v6-team")).to_contain_text("版本 5")
    button(owner,"返回项目管理").click()
    expect(owner.locator(".v5-files")).to_contain_text("冲突备份")
    assert not errors,errors
    for p in [owner,guest]:
        p.close()


if __name__ == "__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("url",nargs="?",help="Test an extracted local release or a standalone HTML file")
    cli.add_argument("--shots",type=Path)
    cli.add_argument("--only",choices=("team","finance","phone"))
    args=cli.parse_args()
    if args.url:
        from urllib.parse import urlsplit
        address=urlsplit(args.url)
        if address.scheme=="file" and not address.netloc:
            args.only="finance"
        elif address.scheme!="http" or address.hostname!="127.0.0.1":
            cli.error("请使用本机隔离的临时测试服务")
    with (nullcontext(args.url) if args.url else serve()) as url, sync_playwright() as pw:
        browser=pw.chromium.launch(channel="msedge")
        for name,fn in {"phone":check_phone,"finance":check_finance,"team":check_team}.items():
            if args.only is None or args.only==name:
                fn(browser,url,args.shots)
                print(name,"通过",flush=True)
        browser.close()
    print("V6 浏览器验收通过")
