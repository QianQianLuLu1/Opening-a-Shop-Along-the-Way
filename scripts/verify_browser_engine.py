"""Compare complete outputs from the Python service and the browser-only TS engine."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess

from scripts.verify_engine import _case, _scenario
from server.engine import solve
from server.models import CustomProfile, Network, Point, Settings
from server.sample import demo_network, refresh_demo
from server.profiles import PROFILES, defaults

ROOT = Path(__file__).resolve().parents[1]
NODE = """
import {solve, refreshDemo} from './src/browserEngine.ts'
import {readFileSync} from 'node:fs'
const cases = JSON.parse(readFileSync(0,'utf8'))
// V3 callers do not send any of the optional field records.
for(const key of ['reviews','waitSeconds','fieldNotes','observedSites'])delete cases[0].s[key]
const output=cases.map(({n,s,refresh})=>{
    const start=performance.now()
    const network=refresh ? refreshDemo(n) : n
    const result=solve(network,s)
    return {network,result,elapsed:performance.now()-start}
})
process.stdout.write(JSON.stringify(output))
"""


def examples():
    for amenities in (["诊所"], ["公交站","社区服务"]):
        sample = demo_network()
        rules = CustomProfile(name="宠物护理",rival="宠物店",origin="mixed",destinations=["住宅小区"],
                              amenities=amenities,priorities=dict(coverage=50,amenities=15,competition=35))
        sample.source = "live"
        sample.customProfile = rules
        sample.sampled = {x.id:[*amenities,"competition"] for x in sample.candidates}
        yield "custom-"+amenities[0],sample,Settings(strategy="balanced",priorities=rules.priorities),False
    full = dict(renovation=60000, equipment=30000, franchise=10000, transfer=20000, deposit=30000,
                stock=10000, prepaid=29000, reserve=20000, promotion=0)
    for cap in (None, 0, 213000, 420000):
        for loss in (0, 10, 12.34, 100):
            net = demo_network()
            s = Settings(strategy="profit", limits=dict(maxNeeded=cap), business={
                p.id: {**full, "orders": 200 if p.id == "E" else 150,
                       "projection": dict(loss=loss, curve=[0, 72.25, 110] + [100] * 9)}
                for p in net.candidates})
            if cap == 420000:
                s = Settings.model_validate({**s.model_dump(), "business": {
                    k: {**b.model_dump(), "projection": {**b.projection.model_dump(),
                        "stress": dict(labor=440.5, tax=1.56, unitRise=3.5, rentRise=3, **{"from": 4})}}
                    for k, b in s.business.items()}})
            yield f"earnings-{loss}-{cap}", net, s, False
    for cap in (417999.99, 418000, 428000):
        for strategy in ("coverage", "balanced"):
            settings = Settings(strategy=strategy, business={"B": full, "C": full, "H": {**full, "promotion": 10000}},
                                limits=dict(maxCapital=cap, fullCapital=True, maxPayback=12))
            yield f"cash-{strategy}-{cap}", demo_network(), settings, False
    cost = dict(renovation=60000, equipment=30000, franchise=10000,
                transfer=20000, deposit=30000, availability="available")
    for cap in (None, 300000, 299999.99, 0):
        for months in (None, 10, 11, 12):
            for strategy in ("coverage", "balanced"):
                budget = {"B": cost, "C": cost, "H": {**cost, "orders": 0},
                          "A": {"renovation": 0}, "E": {**cost, "availability": "unavailable"}}
                settings = Settings(business=budget, strategy=strategy,
                                    limits=dict(maxCapital=cap, maxPayback=months, availableOnly=True))
                yield f"invest-{cap}-{months}-{strategy}", demo_network(), settings, False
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
        {"waitSeconds":{"C":15}}, {"waitSeconds":{"C":16}},
        {"waitSeconds":{"C":16},"rents":{"C":23000}},
        {"waitSeconds":{"C":16},"rents":{"C":22999}},
        {"waitSeconds":{"S1":300,"B":60},"strategy":"balanced"},
        {"waitSeconds":{"C":3600},"limit":3600},
    )):
        yield f"settings[{index}]", demo_network(), Settings(**settings), True
    for index, updates in enumerate(({}, {"direct":405}, {"direct":406}, {"direct":901, "first":900},
                                     {"first":263.75,"second":139.5}, {"coords":"0,0|0,0|0,0"})):
        net = demo_network()
        points = (net.exits[2], net.candidates[2], net.offices[7])
        coords = "|".join(f"{p.lng:.6f},{p.lat:.6f}" for p in points)
        review = dict(exit="M3", site="C", office="O8", coords=coords, direct=223, first=264, second=140)
        net.times["M3"]["C"] = None
        yield f"review[{index}]", net, Settings(reviews=[{**review, **updates}]), False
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
    # One dominant shop and 480 distinct departure delays used to require
    # hundreds of full rankings. Only the last crossing changes the decision.
    def points(prefix, count):
        return [Point(id=prefix+str(i), name=prefix+str(i), lng=120+i/1000, lat=30, rent=100)
                for i in range(count)]
    exits, offices, shops = points("M",12), points("O",40), points("C",20)
    times = {a.id:{**{b.id:150 for b in offices}, **{c.id:4000 for c in shops}, "C0":70+i*40}
             for i,a in enumerate(exits)}
    times.update({c.id:{o.id:80+j for j,o in enumerate(offices)} for c in shops})
    dense = Network(city="合成", area="密集压力测试", source="demo", exits=exits, offices=offices,
                    candidates=shops, stores=[], times=times)
    yield "dense", dense, Settings(count=4, budget=5000, limit=480, strategy="balanced"), False
    for index in range(128):
        # Keep the deliberately missing legs rather than regenerating them.
        net, settings = _case(index)
        yield f"random[{index}]", net, settings, False
        net, settings = _scenario(index)
        yield f"field[{index}]", net, settings, False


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
    timing = next(out["elapsed"] for (name, *_), out in zip(cases, outputs) if name == "upper-bound")
    print(f"Python / TypeScript 一致 {len(cases)}/{len(cases)}。"
          f"含设置、拖动和边界 {len(cases)-256} 组，随机缺失及权重样本 128 组，等待和复核样本 128 组。")
    print(f"单次运行参考，20 选 4 浏览器引擎在 Node 中用时 {timing:.1f} ms。")


if __name__ == "__main__":
    main()
