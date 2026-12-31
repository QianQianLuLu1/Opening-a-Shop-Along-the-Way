"""Acceptance tests for the actual generated files, with synthetic data and temporary servers."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile

from playwright.sync_api import sync_playwright, expect
from scripts.package_windows import DOCUMENTS, ROOT as root


def offline(folder: Path) -> None:
    path=folder/"顺路开店-V10-浏览器演示.html"
    html=path.read_text("utf8")
    assert all(t in html for t in ("connect-src 'none'", "china-division", "GeoNames","v9-trial", "v9-notice"))
    for version in range(4,9):
        args=["--offline",str(path)] if version>6 else [path.as_uri()]
        subprocess.run([sys.executable,"-B","-X","utf8","-m","scripts.check_v"+str(version),*args],
                       check=True,cwd=root,timeout=180)
    demo=folder/'顺路开店-V10-浏览器演示.html'
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge')
        ctx=browser.new_context(offline=True,locale='zh-CN',viewport={'width':1440,'height':900})
        page=ctx.new_page()
        problems=[];requests=[]
        page.on('pageerror',lambda e:problems.append(str(e)))
        page.on('request',lambda q:requests.append(q.url) if q.url.startswith(('https://','http://')) else None)
        page.goto(demo.as_uri())
        def click(name): page.get_by_role('button',name=name,exact=True).click()
        expect(page.locator('html.m-enter-done')).to_have_count(1)
        page.wait_for_timeout(200)
        page.screenshot(path=folder.parent/'shots'/'home-live.png')
        click('体验杭州三商圈')
        click('查看钱江新城铺位')
        expect(page.locator('.v8-diff')).to_contain_text('盈利与回本高 10 分，门前客流低 6.67 分')
        expect(page.locator('.v8-stats').first).to_contain_text('¥21,220')
        click('决策报告')
        # On the newly-created print frame only, replace the OS dialog with a signal.
        page.evaluate("""() => {
            const append = document.body.appendChild.bind(document.body)
            document.body.appendChild = child => {
                const result=append(child)
                if(child.tagName==='IFRAME')child.contentWindow.print=()=>child.setAttribute('data-printed','true')
                return result
            }
        }""")
        for edition in ('店主行动版','合伙人决策版'):
            click(edition)
            expect(page.locator('.v7-document')).to_contain_text('江畔办公楼北门')
            with page.expect_download() as event:click('下载规划书')
            data=event.value.path().read_bytes()
            text=data.decode('utf-8-sig')
            assert all(s in text for s in [edition,'模拟','钱江新城','85 / 100','江畔办公楼北门','盈利与回本高 10 分','门前客流低 6.67 分','商圈对比','现场核实清单','已记录距离的竞品样本'])
            assert all(s not in text for s in ['undefined','NaN','null','手机号','访问令牌'])
            click('打印规划书 / PDF')
            print_frame=page.locator('iframe[data-printed]')
            expect(print_frame).to_have_count(1)
            doc=print_frame.content_frame
            expect(doc.locator('body')).to_contain_text('铺位综合评分')
            expect(doc.locator('body')).to_contain_text('门前客流低 6.67 分')
            print_frame.evaluate("e=>e.remove()")
            (folder/('模拟报告-'+edition+'.md')).write_bytes(data)
            print('已验证下载规划书和打印内容',edition,len(text),'字')
        assert not problems and not requests,(problems,requests)
        browser.close()


def packages(pack: Path) -> None:
    site=root/'dist'
    assert pack.is_relative_to(root)
    source=list(pack.glob('*-源码与预构建网页.zip'))[0]
    portable=list(pack.glob('*-Windows.zip'))[0]
    baota=list(pack.glob('*-宝塔部署版.zip'))[0]
    for product,folder in ((source,'Shunlu'),(portable,'Shunlu'),(baota,'shunlu')):
        with zipfile.ZipFile(product) as z:
            names=z.namelist()
            assert not z.testzip()
            assert len(names)==len(set(n.casefold() for n in names))
            assert all(n.startswith(folder+'/') and '..' not in Path(n).parts and '\\' not in n for n in names)
            flagged=[n for n in names if n.lower().endswith(('credentials.json','/.env','.sqlite','.sqlite3','.pem','.key','.pfx','.git/config'))]
            notices=z.read(folder+'/THIRD_PARTY_NOTICES.txt').decode('utf-8-sig')
            assert all(t in notices for t in ('china-division','GeoNames','CC BY 4.0','WTFPL'))
            if product==portable:
                assert flagged==['Shunlu/runtime/Lib/site-packages/certifi/cacert.pem']
                wheel=root/'.artifacts/wheels/certifi-2026.11.20-py3-none-any.whl'
                assert hashlib.sha256(wheel.read_bytes()).hexdigest()=='7422df25243767b9877031a2248cb14d09ddac9beee846f4cef3d5c9191d488f'
                with zipfile.ZipFile(wheel) as vendor:
                    assert z.read(flagged[0])==vendor.read('certifi/cacert.pem')
                    assert b'PRIVATE KEY' not in z.read(flagged[0])
                print('已确认仅含 certifi 发行包自带的公开 CA 根证书。',flush=True)
            else:assert not flagged,flagged
            check={'dist/'+x.relative_to(site).as_posix():x for x in site.rglob('*') if x.is_file() and not any(part.startswith('.') for part in x.relative_to(site).parts)}
            assert len(check)==len([n for n in names if n.startswith(folder+'/dist/')])
            for f in ['server/selection.py','server/selection_rules.json','server/selection_places.json','server/main.py','server/providers.py','server/team.py','start.py']:
                check[f]=root/f
            if product!=baota:
                for f in [*DOCUMENTS,'tests/test_acceptance.py','scripts/check_docs.py','scripts/check_v7.py','scripts/check_v8.py','src/SelectionWizard.tsx','src/scoreSites.ts','src/selectionAreas.ts','src/portfolio.ts','src/VisitPlan.tsx','src/areaReview.ts','scripts/acceptance.py','scripts/release_checks.py','scripts/release_bundle.py','scripts/release_pages.py','scripts/check_v9.py','scripts/check_v9.mjs',
                          'src/decisionSummary.ts','src/refresh.ts','src/flowReview.ts','src/listingRefresh.ts',
                          'src/exitFinance.ts','src/retailAdvice.ts','src/preparation.ts','src/areaMonitor.ts',
                          'scripts/check_v10.py','scripts/check_upgrade.mjs',
                          'src/TeamExpansion.tsx','src/IndustryAdvisor.tsx','src/industryAdvice.ts','src/priority.ts',
                          'src/feedBindings.ts','src/audienceReview.ts','src/competitorComparison.ts',
                          'src/marketPlans.ts','src/businessCases.ts','scripts/check_site_extensions.mjs',
                          'tests/test_site_extensions.py','tests/test_industry_advice.py']:
                    check[f]=root/f
            else:
                check['宝塔部署说明.md']=root/'docs/宝塔部署说明.md'
            for n,path in check.items():
                assert z.read(folder+'/'+n)==path.read_bytes(),n
            print(product.name, '已核对',len(names),'项，含',len(check),'个源码和构建快照',flush=True)

    with tempfile.TemporaryDirectory(prefix='顺路 V10 公开测试 ') as td:
        with zipfile.ZipFile(baota) as z:z.extractall(td)
        app=Path(td)/'shunlu'
        with socket.socket() as probe:
            probe.bind(('127.0.0.1',0))
            port=probe.getsockname()[1]
        url=f'http://127.0.0.1:{port}/'
        env={k:v for k,v in os.environ.items() if not k.startswith(('SHUNLU_','AMAP_','OPENAI_','LLM_','PYTHONPATH'))}
        env.update(PORT=str(port),SHUNLU_DATA_DIR=str(Path(td)/'public-test-data'),SHUNLU_TEAM='1',PYTHONDONTWRITEBYTECODE='1')
        proc=subprocess.Popen([sys.executable,'-B','-X','utf8','start.py'],cwd=app,env=env,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        try:
            for _ in range(120):
                if proc.poll() is not None:raise RuntimeError('宝塔入口退出')
                try:
                    with urllib.request.urlopen(url+'api/status',timeout=1) as r:
                        status=json.load(r)
                    break
                except OSError: time.sleep(.2)
            else:raise RuntimeError('服务未启动')
            assert status['publicMode'] and not status.get('live')
            with urllib.request.urlopen(urllib.request.Request(url+'api/selection/intent',data=json.dumps({
                    'text':'我有30万元，想在杭州上城区开一家咖啡店，希望一年半回本。'}).encode(),headers={'Content-Type':'application/json'}),timeout=5) as r:
                assert json.load(r)=={'source':'rules','intent':{'city':'杭州','industry':'coffee','cash':300000,'count':1,'months':18,'district':'上城区'}}
            print('宝塔压缩包启动成功，公开模式与本机回环监听、需求识别通过',flush=True)
            for module in ['check_v9','check_v8','check_v7','check_v6']:
                args=[url] if module=='check_v6' else ['--url',url]
                subprocess.run([sys.executable,'-B','-X','utf8','-m','scripts.'+module,*args],cwd=root,env=env,check=True,timeout=400)
        finally:
            proc.terminate()
            proc.wait(20)
    print('宝塔版解压后浏览器流程通过',flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("mode",choices=("offline","packages"))
    parser.add_argument("run",type=Path)
    args=parser.parse_args()
    folder=args.run.resolve()/"V10"
    if not folder.is_relative_to(root/".artifacts"/"acceptance") or not folder.is_dir():
        raise SystemExit("请先运行 npm run accept:release。")
    if args.mode=="offline":
        offline(folder)
    else:
        packages(folder)
