"""Compare complete outputs from the Python service and the browser-only TS engine."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess

from scripts.verify_engine import _case
from server.engine import solve
from server.models import Point, Settings
from server.sample import demo_network, refresh_demo
from server.profiles import PROFILES, defaults

ROOT = Path(__file__).resolve().parents[1]
NODE = """
import {solve, refreshDemo} from './src/browserEngine.ts'
import {readFileSync} from 'node:fs'
const cases = JSON.parse(readFileSync(0,'utf8'))
const output=cases.map(({n,s,refresh})=>{
    const start=performance.now()
    const network=refresh ? refreshDemo(n) : n
    const result=solve(network,s)
    return {network,result,elapsed:performance.now()-start}
})
process.stdout.write(JSON.stringify(output))
"""


def examples():
    for industry in PROFILES:
        for weights in [(60,20,20),(0,0,1),(0,1,0),(100,0,0),(25,25,50)]:
            network = demo_network(industry)
            settings = defaults(industry)
            settings.priorities.coverage, settings.priorities.amenities, settings.priorities.competition = weights
            yield f"{industry}-{weights}", network, settings, True
        for missing in (None, "competition", PROFILES[industry]["amenities"][0], "all"):
            # Synthetic, partial online responses. Never call or cache a live provider.
            network = demo_network(industry)
            network.source = "live"
            groups = ["competition", *PROFILES[industry]["amenities"]]
            network.sampled = {p.id:list(groups) for p in network.candidates}
            if missing == "all":
                network.sampled.clear()
            elif missing:
                network.sampled["B"].remove(missing)
            source = network.candidates[1]
            for i, offset in enumerate((0, 499.9, 500.4, 500.6)):
                network.competitors.append(Point(id=f"W{i}", name=f"边界{i}", observed=i == 0,
                                                 lng=source.lng, lat=source.lat + offset / 111195))
            settings = defaults(industry)
            settings.strategy = "balanced"
            settings.priorities.coverage = 0
            yield f"{industry}-partial-{missing}", network, settings, False
    for index, settings in enumerate((
        {}, {"count":1}, {"limit":120}, {"limit":240}, {"limit":0},
        {"exclude":["B"]}, {"closed":["M2"]}, {"weights":{"M1":2,"M3":.7}},
        {"closed":["M1","M2","M3","M4"]}, {"exclude":list("ABCDEFGH")},
        {"price":7.89,"variable":9}, {"count":0}, {"budget":30000},
        {"budget":.3,"rents":{"A":.1,"B":.2}}, {"limit":3600},
        {"count":3,"budget":84876.39,"orders":129,"fixed":23456.78,"days":26,"price":18.88},
        {"weights":{"M1":0,"M2":0,"M3":0,"M4":0}},
        {"rents":{"C":34800},"fixed":13000,"days":23,"variable":7.8,"orders":168},
    )):
        yield f"settings[{index}]", demo_network(), Settings(**settings), True
    for index in range(8):
        net = demo_network()
        net.candidates[index].lng += .000127 * (index + 1)
        net.candidates[index].lat -= .000019 * (index + 1)
        yield f"drag[{index}]", net, Settings(), True
    net = demo_network()
    for index in range(8,20):
        net.candidates.append(Point(id=chr(65+index), name=f"自选位置{index}",
                                    lng=120.20781 + index * .000127,
                                    lat=30.2502 + index * .000091, rent=17000 + 600 * index))
    yield "upper-bound", net, Settings(count=4, budget=150000), True
    for index in range(128):
        # Keep the deliberately missing legs rather than regenerating them.
        net, settings = _case(index)
        yield f"random[{index}]", net, settings, False


def check(left, right, path):
    if left == right:
        return
    if isinstance(left, dict) and isinstance(right, dict) and left.keys() == right.keys():
        for k, v in left.items():
            check(v, right[k], f"{path}.{k}")
    elif isinstance(left, list) and isinstance(right, list) and len(left) == len(right):
        for i, (a,b) in enumerate(zip(left,right)):
            check(a,b,f"{path}[{i}]")
    else:
        raise AssertionError(f"{path} Python={str(left)[:100]} TypeScript={str(right)[:100]}")


def main():
    cases = list(examples())
    inputs = [{"n":n.model_dump(), "s":s.model_dump(), "refresh":regenerate}
              for _,n,s,regenerate in cases]
    script = subprocess.run(
        ["node","--experimental-strip-types","--input-type=module","-e",NODE],
        cwd=ROOT, input=json.dumps(inputs,ensure_ascii=False).encode("utf8"),
        stdout=subprocess.PIPE, check=True, timeout=90,
    )
    outputs = json.loads(script.stdout)
    check(len(cases), len(outputs), "case count")
    for (name,n,s,refresh), output in zip(cases,outputs):
        net = refresh_demo(n) if refresh else n
        check(net.model_dump(mode="json"), output["network"], name+".network")
        check(solve(net,s), output["result"], name+".result")
    print(f"Python / TypeScript 一致 {len(cases)}/{len(cases)}。"
          f"含设置、拖动和边界 {len(cases)-128} 组，随机缺失及权重样本 128 组。")
    print(f"单次运行参考，20 选 4 浏览器引擎在 Node 中用时 {outputs[-129]['elapsed']:.1f} ms。")


if __name__ == "__main__":
    main()
