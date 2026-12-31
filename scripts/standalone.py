"""Build an offline V10 judging page from the same React application and synthetic cases."""
from __future__ import annotations

import argparse
from base64 import b64encode
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.package_windows import OUTPUT, VERSION, check_credentials, staged_output, web_notices
from server.profiles import PROFILES, defaults
from server.sample import demo_network


def render() -> bytes:
    # No shared intermediate files. Concurrent runs cannot mix the JavaScript
    # from one build with the CSS from another.
    bundle = """
        const {outputFiles} = require('esbuild').buildSync({
          entryPoints:['src/main.tsx'], outfile:'bundle.js', write:false,
          bundle:true, format:'iife', minify:true, legalComments:'inline',
          define:{'process.env.NODE_ENV':JSON.stringify('production')}
        });
        process.stdout.write(JSON.stringify(Object.fromEntries(
          outputFiles.map(file => [require('path').basename(file.path), file.text])
        )));
    """
    result = subprocess.run(["node", "-e", bundle], cwd=ROOT, check=True,
                            stdout=subprocess.PIPE, timeout=120)
    assets = json.loads(result.stdout)
    if set(assets) != {"bundle.js", "bundle.css"}:
        raise SystemExit("离线页面包含未嵌入的资源。")
    script = re.sub(r"</script", r"<\\/script", assets["bundle.js"], flags=re.I)
    styles = re.sub(r"</style", r"<\\/style", assets["bundle.css"], flags=re.I)
    cases = {kind: {"network": demo_network(kind).model_dump(), "settings": defaults(kind).model_dump()}
             for kind in PROFILES}
    if len(cases) != 8 or any(
            item["network"]["source"] != "demo" for item in cases.values()):
        raise SystemExit("离线页面只能使用八种业态的合成样板。")
    data = json.dumps(cases, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace("<", r"\u003c")
    icon = "data:image/svg+xml;base64," + b64encode((ROOT / "public/mark.svg").read_bytes()).decode()
    page = (ROOT / "index.html").read_text("utf-8")
    entry = '<script type="module" src="/src/main.tsx"></script>'
    if (page.count(entry) != 1 or page.count("/mark.svg") != 1 or page.count("</head>") != 1
            or f'<meta name="application-version" content="{VERSION}">' not in page
            or "waitSeconds" not in script or "inspections" not in script or "shunlu-projects-v1" not in script
            or "selectionBrief" not in script or "v8-comparison" not in script or "v8-score" not in script
            or "v9-trial" not in script or "v9-plan" not in script or "v9-notice" not in script):
        raise SystemExit("网页入口或版本与 V10 离线演示不符。")
    policy = ('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
              "script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; "
              "font-src data:; frame-src 'self' blob:; connect-src 'none'; base-uri 'none'; "
              'form-action \'none\'">')
    page = page.replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n  ' + policy)
    page = page.replace("/mark.svg", icon).replace("</head>", f"<style>{styles}</style>\n</head>")
    notices = escape(web_notices().decode("utf-8-sig"))
    page = page.replace("</body>", f'<template id="third-party-notices"><pre>{notices}</pre></template></body>')
    page = page.replace(entry, f"<script>window.__SHUNLU_CASE__={data};</script><script>{script}</script>")
    output = page.encode("utf-8")
    if policy not in page:
        raise SystemExit("请检查离线页面的网络访问限制。")
    check_credentials("离线 HTML", output)
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description="构建顺路开店 V10 单文件离线演示。")
    parser.add_argument("--output", type=Path, default=OUTPUT / "顺路开店-V10-浏览器演示.html")
    checks = parser.add_mutually_exclusive_group()
    checks.add_argument("--check", action="store_true", help="仅在内存中构建和检查，不写文件")
    checks.add_argument("--smoke", action="store_true", help="用 Edge 断网打开生成的 HTML，验证 V10 演示流程")
    args = parser.parse_args()
    dest = args.output
    if not args.check and (dest.suffix.lower() != ".html" or dest.exists()):
        parser.error("请用 --output 指定尚未存在的 HTML 文件。")
    page = render()
    print("V10 单文件演示", len(page), "字节  SHA256", sha256(page).hexdigest())
    if args.check:
        return
    with staged_output(dest) as stage:
        stage.write_bytes(page)
        if args.smoke:
            for script in ("check_v4.py", "check_v5.py", "check_v6.py"):
                subprocess.run([sys.executable, "-B", "-X", "utf8", str(ROOT / "scripts" / script),
                                stage.resolve().as_uri()], check=True, cwd=ROOT, timeout=180)
            for module in ("scripts.check_v7", "scripts.check_v8", "scripts.check_v9"):
                subprocess.run([sys.executable, "-B", "-X", "utf8", "-m", module,
                                "--offline", str(stage.resolve())], check=True, cwd=ROOT, timeout=180)
    print(dest)


if __name__ == "__main__":
    main()
