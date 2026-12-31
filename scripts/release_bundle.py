"""Render a verified offline bundle. Never overwrite a previous release."""
import argparse
import hashlib
import tempfile
import urllib.parse
import zipfile
from pathlib import Path
from html.parser import HTMLParser
from playwright.sync_api import sync_playwright,expect
from scripts.package_windows import ROOT as root
from scripts.release_pages import SAMPLES, REPORTS, PREVIEWS, TABLES, render


def validate_prior(directory: Path):
    listing=directory/"SHA256SUMS.txt"
    if not listing.exists():
        return
    rows=listing.read_text("utf-8-sig").splitlines()
    if not rows:
        raise ValueError("旧版清单为空")
    for line in rows:
        digest,name=line.split("  ",1)
        item=(directory/name).resolve()
        if not item.is_relative_to(directory.resolve()) or hashlib.sha256(item.read_bytes()).hexdigest()!=digest:
            raise ValueError("旧版文件或清单已变更，未覆盖原文件")
    print("旧版校验通过",len(rows),"项",flush=True)


def bundle(run: Path, deliver: bool):
    folder=run/"V10"
    if not run.is_relative_to(root/".artifacts"/"acceptance") or not folder.is_dir():
        raise SystemExit("请运行 npm run accept:release。")
    validate_prior(root/"deliverables"/"V8")
    validate_prior(root/"deliverables"/"V9")
    render(run)
    demo='顺路开店-V10-浏览器演示.html'
    editions=[*REPORTS,*SAMPLES]
    titles=['开始使用.html','使用指南.html','验收结果.html']+[f+'.html' for f in editions]
    archives=['顺路开店-V10-'+s+'.zip' for s in ['Windows','源码与预构建网页','宝塔部署版']]
    manifest='SHA256SUMS.txt'
    name='顺路开店-V10-完整交付包'
    all_files=sorted(p.relative_to(folder).as_posix() for p in folder.rglob('*') if p.is_file() and p.name!=manifest)
    expected=set(titles+archives+[demo,'V10使用指南.md','验收结果.md']+[f+'.md' for f in editions])
    assert expected.issubset(all_files),sorted(expected-set(all_files))
    for f in all_files:
        assert f in expected or (f.startswith('templates/') and f.endswith('.csv')) or (f.startswith('界面预览/') and f.endswith('.png')),f
        assert not (folder/f).is_symlink() and (folder/f).stat().st_size>0
    assert set(all_files)==expected | {'templates/'+name+'导入模板.csv' for name in TABLES} | {'界面预览/'+name+'.png' for name in PREVIEWS}
    assert (folder/'V10使用指南.md').read_bytes()==(root/'docs/V10使用指南.md').read_bytes()
    assert all((folder/f).read_bytes()==(root/'docs'/f).read_bytes() for f in all_files if f.endswith('.csv'))
    assert b'10.0.0' in (folder/demo).read_bytes() and b"connect-src 'none'" in (folder/demo).read_bytes()
    def digest(data):
        return hashlib.sha256(data).hexdigest()
    def read_hashes(directory):
        return {s[66:]:s[:64] for s in (directory/manifest).read_text('utf8').splitlines()}
    sums={f:digest((folder/f).read_bytes()) for f in all_files}
    with (folder/manifest).open('w',encoding='utf8',newline='\n') as fh:
        fh.write(''.join(h+'  '+f+'\n' for f,h in sums.items()))
    assert read_hashes(folder)==sums
    class Links(HTMLParser):
        def __init__(self):
            super().__init__()
            self.targets=set()
        def handle_starttag(self,tag,attrs):
            for k,v in attrs:
                if k in ('src','href') and not v.startswith('data:'):
                    url=urllib.parse.urlsplit(v)
                    assert not (url.scheme or url.netloc)
                    target=urllib.parse.unquote(url.path)
                    assert target in all_files+[manifest],(page_name,v)
                    self.targets.add(target)
    parser=Links()
    for page_name in titles:
        parser.feed((folder/page_name).read_text('utf8'))
    assert set(all_files+[manifest])==parser.targets,set(all_files+[manifest])-parser.targets
    print('全部本地链接与清单匹配，'+str(len(sums))+' 个文件哈希核对通过。', flush=True)
    def check_browser(d,prefix):
        with sync_playwright() as pw:
            browser=pw.chromium.launch(channel='msedge')
            ctx=browser.new_context(offline=True,locale='zh-CN',reduced_motion='reduce')
            page=ctx.new_page()
            errors=[]; external=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda req:external.append(req.url) if req.url.startswith(('http://','https://')) else None)
            page.set_default_timeout(15000)
            for n in titles:
                page.goto((d/n).as_uri())
                page.evaluate("() => Promise.all([...document.images].map(i=>{i.loading='eager';return i.decode()}))")
                for w,h in [(1440,900),(1024,768),(820,1180),(768,1024),(390,844),(320,720)]:
                    page.set_viewport_size(dict(width=w,height=h))
                    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'),(w,n)
                    if w in [1440,390] and n==titles[0]:
                        page.screenshot(path=run/'shots'/f'{prefix}-{w}.png')
            page.goto((d/titles[0]).as_uri())
            page.get_by_role('link',name='打开离线演示',exact=False).click()
            page.get_by_role('button',name='体验杭州三商圈',exact=True).click()
            expect(page.locator('.v8-area')).to_have_count(3)
            page.get_by_role('button',name='查看钱江新城铺位',exact=True).click()
            expect(page.locator('.v8-sites button').first).to_contain_text('85 / 100')
            assert not errors and not external,(errors,external)
            browser.close()
        print('离线开始使用、说明文档、下载入口、桌面和手机页面已验证。',flush=True)
    check_browser(folder,'v10-start')
    dest=root/'deliverables' if deliver else run / 'verified'
    dest.mkdir(exist_ok=True)
    final=dest/'V10'
    outer=dest/(name+'.zip')
    verification=dest/(name+'.sha256')
    assert not any(p.exists() for p in [final,outer,verification]),'请使用独立的交付路径。'
    with tempfile.TemporaryDirectory(dir=dest,prefix='.v10-check-') as t:
        release=Path(t)/outer.name
        with zipfile.ZipFile(release,'x') as z:
            for f in sorted(all_files+[manifest]):
                info=zipfile.ZipInfo('顺路开店-V10/'+f)
                z.writestr(info,(folder/f).read_bytes(),compress_type=zipfile.ZIP_STORED if f.endswith(('.zip','.png')) else zipfile.ZIP_DEFLATED)
        with zipfile.ZipFile(release) as z:
            assert not z.testzip() and len(z.namelist())==len(all_files)+1
            unpacked=Path(t)/'顺路开店-V10'
            z.extractall(t)
            assert read_hashes(unpacked)==sums=={f:digest((unpacked/f).read_bytes()) for f in all_files}
            for f in archives:
                with zipfile.ZipFile(unpacked/f) as archive:assert archive.testzip() is None
            check_browser(unpacked,'v10-verified')
        checksum=digest(release.read_bytes())
        unpacked.rename(final)
        release.rename(outer)
        with verification.open('x',encoding='utf8',newline='\n') as out:
            out.write(checksum+'  '+outer.name+'\n')
        assert digest(outer.read_bytes())==verification.read_text('utf8').split()[0]
        assert all(digest((final/f).read_bytes())==sums[f] for f in all_files)
        print('完整包与清单复核通过',outer,outer.stat().st_size,checksum)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("run",type=Path)
    parser.add_argument("--deliver",action="store_true")
    args=parser.parse_args()
    bundle(args.run.resolve(),args.deliver)
