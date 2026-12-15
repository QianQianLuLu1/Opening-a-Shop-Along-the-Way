"""Create a single offline, no-key judging artifact from the shared React application."""
from base64 import b64encode
import argparse
import json
from pathlib import Path
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from server.sample import demo_network
from server.profiles import PROFILES, defaults

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="只生成指定文件，保留现有离线交付物和静态预览")
    args=parser.parse_args()
    out=ROOT/".artifacts"/"preview"
    out.mkdir(exist_ok=True,parents=True)
    subprocess.run(["node","-e","require('esbuild').buildSync({entryPoints:['src/main.tsx'],bundle:true,format:'iife',minify:true,legalComments:'inline',define:{'process.env.NODE_ENV':'\\\"production\\\"'},outfile:'.artifacts/preview/bundle.js'})"],cwd=ROOT,check=True)
    script=(out/"bundle.js").read_text("utf8").replace("</script","<\\/script")
    styles=(out/"bundle.css").read_text("utf8")
    icon="data:image/svg+xml;base64,"+b64encode((ROOT/"public/mark.svg").read_bytes()).decode()
    data=json.dumps({kind:{"network":demo_network(kind).model_dump(),"settings":defaults(kind).model_dump()}
                     for kind in PROFILES},ensure_ascii=False)
    page=(ROOT/"index.html").read_text("utf8").replace("  <link rel=",f"  <style>{styles}</style><link rel=")
    page=page.replace('<script type="module" src="/src/main.tsx"></script>',f'<script>window.__SHUNLU_CASE__={data};</script><script>{script}</script>').replace('/mark.svg',icon)
    dest=args.output or ROOT/"deliverables/顺路开店-V3-浏览器演示.html"
    dest.parent.mkdir(exist_ok=True,parents=True)
    dest.write_text(page,encoding="utf8")
    print(dest)

