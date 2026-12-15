"""Capture the offline case's own schematic background. No third-party map tiles."""
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

HERE=Path(__file__).resolve().parent
js=subprocess.check_output(['node','-e',"""const ts=require('typescript');
const fs=require('fs');
const src=fs.readFileSync('../../src/streets.ts','utf8');
console.log(ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText);
"""],cwd=HERE).decode('utf8')
with sync_playwright() as ctx:
    browser=ctx.chromium.launch(channel='msedge',headless=True)
    page=browser.new_page(viewport={'width':740,'height':720},device_scale_factor=2)
    page.set_content('<body style="margin:0"><canvas style="width:740px;height:720px"></canvas></body>')
    page.add_script_tag(type='module',content=js+'\nbackground(document.querySelector("canvas"),740,720,1,-188,-98)')
    page.wait_for_function('document.querySelector("canvas").width>1000')
    page.screenshot(path=str(HERE/'cover.png'))
    browser.close()


