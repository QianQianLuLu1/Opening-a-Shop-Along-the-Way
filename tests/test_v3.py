"""V3 regression cases. All geography and all upstream responses are synthetic."""
import asyncio
import json

import httpx
import pytest
from pydantic import ValidationError

from scripts.verify_engine import verify_balanced
from server import advisor, amap, main, providers
from server.amap import ProviderError
from server.amap_config import AMapConfig, bind
from server.context import distance
from server.engine import solve
from server.models import Network, OnlineOptions, Point, Settings
from server.profiles import PROFILES, defaults
from server.sample import demo_network


async def idle(*_):
    pass


@pytest.fixture(autouse=True)
def no_external_calls(monkeypatch):
    monkeypatch.setattr(providers, "_client", lambda: pytest.fail("Unexpected upstream call"))
    monkeypatch.setattr(amap, "_pace", idle)
    monkeypatch.setattr(main, "LLM", "")
    monkeypatch.setenv("AMAP_MAX_REQUESTS", "60")
    monkeypatch.setenv("AMAP_WEB_KEY", "fixture")


def _request(path, payload=None):
    async def call():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://testserver") as c:
            return await (c.get(path) if payload is None else c.post(path, json=payload))
    return asyncio.run(call())


@pytest.mark.parametrize("industry,rows,gain", [("coffee",35,17),("tea",44,28),("convenience",31,15)])
def test_profile_endpoints(industry,rows,gain):
    demo = _request("/api/demo?industry="+industry).json()
    assert demo["network"]["industry"] == industry
    assert demo["settings"] == defaults(industry).model_dump()
    assert demo["result"]["total"] == rows and demo["result"]["best"]["gain"] == gain
    assert set(demo["result"]["context"]["sites"]["A"]["counts"]) == set(PROFILES[industry]["amenities"])
    stream = _request("/api/analyze", {"industry":industry})
    assert json.loads(stream.text.splitlines()[-1])["data"] == demo
    assert _request("/api/analyze", {"network":demo["network"],
                    "industry":"tea" if industry=="coffee" else "coffee"}).status_code == 400


def test_coffee_portfolios_and_export_follow_current_choice():
    n=demo_network()
    s=Settings(strategy="balanced")
    r=solve(n,s)
    first,other,base=r["balanced"],r["best"],r["baseline"]
    assert (first["ids"],first["gain"],first["rent"],first["detour"]) == (["B","H"],16,51000,36.3)
    assert (other["ids"],other["gain"],other["rent"],other["detour"]) == (["B","C"],17,57000,56.6)
    assert len(set(other["covered"])-set(base["covered"]))==6
    assert len(set(first["covered"])-set(other["covered"]))==2
    assert len(set(other["covered"])-set(first["covered"]))==3
    assert r["context"]["balancedValue"]>r["context"]["coverageValue"]
    text=advisor.report(n,s,r)
    assert "首选 B + H 新店合计月结余" in text and "次选 B + C" in text
    assert "覆盖优先 B + C" in text and "情境变化 · 覆盖优先" in text
    assert "B + H" in advisor.respond("如何实勘",n,s,r,{})
    assert "实际客流" in advisor.respond("查看热力",n,s,r,{})
    with pytest.raises(ValidationError):
        Settings(priorities={"coverage":0,"amenities":0,"competition":0})


def test_independent_balanced_portfolios_from_per_route_evidence():
    assert 0 < verify_balanced() < 256


@pytest.mark.parametrize("strategy,missing,site,extra", [("coverage",11,"H",2),("balanced",12,"C",3)])
def test_measurable_gaps_and_extra_budget_use_active_portfolio(strategy,missing,site,extra):
    net = demo_network()
    s = Settings(strategy=strategy)
    result = solve(net, s)
    plan = result["best" if strategy=="coverage" else "balanced"]
    gap = result["gap"]
    assert len(gap["missed"]) == sum(x["count"] for x in gap["origins"]) == missing
    assert set(gap["missed"]).isdisjoint(plan["covered"]) and gap["unknown"] == 0
    option = gap["options"][0]
    assert option["id"] == site and len(option["covered"]) == extra
    assert option["extraBudget"] == 20000 and option["extraSlots"] == 1
    assert set(option["covered"]) <= set(gap["missed"])
    assert f"加 {site} 点可补 {extra} 条" in advisor.respond("哪里有覆盖缺口", net, s, result, {})
    assert "预算还差 20,000 元" in advisor.report(net, s, result)


def test_gap_excludes_uncertain_and_zero_weight_trips():
    from server.context import coverage_gap
    rows = [dict(id=str(i), exit="M1", weight=w, old=old, unknown=unknown, via={"B":via})
            for i,(w,old,unknown,via) in enumerate(
                [(0,False,False,200),(1,False,True,200),(1,False,False,None),
                 (1,True,False,200),(1,False,False,60),(2,False,False,240)])]
    plan = dict(ids=["B"],covered=["4"],rent=30000)
    candidate = dict(ids=["C"],covered=["0","2","4","5"],rent=30000.01)
    gap = coverage_gap(rows, plan, [candidate], Settings())
    assert gap["missed"]==["5"] and gap["unknown"]==2
    assert gap["origins"]==[dict(id="M1",count=1,weight=2)]
    assert gap["options"]==[dict(id="C",covered=["5"],weight=2,rent=30000.01,extraSlots=0,extraBudget=.01)]


def test_describing_samples_does_not_change_lease_or_detour():
    net = demo_network()
    for question in ("附近有3家竞品吗", "15分钟内有哪些站点", "评分4.7分的店在哪里", "每15分钟记录客流"):
        assert advisor.local_intent(question, Settings(), net)=={}
    assert advisor.local_intent("最多绕行2分钟，开1家", Settings(), net)=={"limit":120,"count":1}


def test_unknown_does_not_mean_no_competition_and_observations_do_not_score():
    net=demo_network()
    net.source="live"
    keys=[*PROFILES["coffee"]["amenities"],"competition"]
    net.sampled={p.id:list(keys) for p in net.candidates}
    net.sampled["B"].remove("competition")
    r=solve(net,Settings())
    assert r["context"]["weights"]==[60,20,0]
    assert r["context"]["sites"]["B"]["rivals"] is None
    assert solve(net,Settings(exclude=["B"]))["context"]["weights"]==[60,20,20]
    assert solve(net,Settings(priorities={"coverage":0,"amenities":0,"competition":1}))["context"]["weights"]==[1,0,0]
    net.competitors.append(net.candidates[0].model_copy(update={"id":"W1","observed":True}))
    assert r["context"]==solve(net,Settings())["context"]


def _point(key, x):
    return Point(id=key,name=key,lng=120+x/1000,lat=30)


def _net():
    return Network(source="live",city="杭州",area="联调",exits=[_point("M1",0)],offices=[_point("O1",5)],
                   candidates=[_point("A",1),_point("B",3)],stores=[])


class MatrixAndPlaces:
    def __init__(self,budget=60):
        self.remaining=budget
        self.calls=[]
        self.tools=[]
        self.empty=False

    async def rest(self,path,**params):
        self.calls.append((path,params))
        self.remaining-=1
        assert self.remaining>=0
        if path=="v3/distance":
            return {"results":[{"origin_id":i+1,"duration":110+i} for i,_ in enumerate(params["origins"].split("|"))]}
        assert path=="v5/place/around" and params["radius"]==500
        if self.empty or params["keywords"]!="咖啡":
            return {"pois":[]}
        return {"pois":[{"name":"共享样本","id":"ONE","location":"120.002,30",
                         "business":{"brand":"山谷","opentime_today":"09:00-22:00","rating":"4.6"}}]}

def test_refresh_only_moved_coordinates_preserve_valid_origins():
    async def calculate(net,empty=False):
        api=MatrixAndPlaces()
        api.empty=empty
        net=await providers._matrix(api,net,idle)
        return await providers._optional_context(api,net,idle),api.calls
    net,calls=asyncio.run(calculate(_net()))
    assert net.calls==len(calls)==9
    assert len(net.competitors)==1
    assert net.competitors[0].sampledBy==["A","B"]
    assert net.competitors[0].rating==4.6 and net.competitors[0].hours=="09:00-22:00"
    same,calls=asyncio.run(calculate(net))
    assert not calls and same.times==net.times
    net.candidates[0].lng+=.0003
    net,calls=asyncio.run(calculate(net,True))
    assert len(calls)==5
    mm=[p for path,p in calls if path=="v3/distance"]
    assert [p["origins"] for p in mm]==["120.000000,30.000000","120.001300,30.000000"]
    assert net.competitors[0].sampledBy==["B"]
    net.candidates[1].lng+=.0001
    net,calls=asyncio.run(calculate(net,True))
    assert not net.competitors and len(calls)==5
    assert solve(net,Settings())["context"]["sites"]["A"]["rivals"]==0
    net.times["M1"]["O1"]=None
    net,calls=asyncio.run(calculate(net))
    assert len(calls)==1 and calls[0][1]["origins"]=="120.000000,30.000000"


def test_optional_survey_runs_whole_categories_and_reports_missing():
    api=MatrixAndPlaces(budget=3)
    with bind(AMapConfig("demo","","",OnlineOptions(maxRequests=3))):
        sample=asyncio.run(providers._surroundings(api,_net(),idle))
    assert sample.sampled=={"A":["competition"],"B":["competition"]}
    assert sample.calls==2 and "额度不足" in sample.warnings[-1]
    assert solve(sample,Settings())["context"]["weights"]==[60,0,20]


@pytest.mark.parametrize("ring",[
    [(120,30),(120,30),(120,31)],
    [(120,30),(121,31),(120,31),(121,30)],
    [(120,30),(121,31),(122,32)],
])
def test_invalid_drawing(ring):
    assert not providers.valid_polygon(ring)


def test_geo_fallback_filters_and_sorts(monkeypatch):
    ring=[(120,30),(120.003,30),(120.003,30.002),(120,30.002)]
    assert providers.valid_polygon(ring)
    paths=[]
    def places(req):
        paths.append(req.url.path)
        q=req.url.params
        assert q["page_size"]=="10" and q["page_num"]=="2"
        if req.url.path.endswith("/polygon"):
            assert q["polygon"].split("|")[0]==q["polygon"].split("|")[-1]
        rows=[dict(id="one",name="远",location="120.002,30",business={"brand":"阳光","rating":"4.5"}),
              dict(id="one",name="同名分身",location="120.002,30"),
              dict(id="two",name="近",location="120.0001,30",navi={"entr_location":"120.0002,30"}),
              dict(id="three",name="圈外",location="120.022,30"),
              dict(id="four",name="异地",cityname="上海市",location="120,30.001")]
        return httpx.Response(200,json={"status":"1","pois":rows})
    monkeypatch.setattr(providers,"_client",lambda:httpx.AsyncClient(transport=httpx.MockTransport(places)))
    def search(center=None,shape=None):
        return asyncio.run(providers.explore("杭州","咖啡","050000",2,10,center,500,shape or []))["items"]
    assert len(search())==3
    assert [p["name"] for p in search(shape=ring)]==["远","近"]
    result=search((120,30))
    assert [p["name"] for p in result]==["近","远"]
    assert result[0]["entrance"]==(120.0002,30) and result[1]["brand"]=="阳光"
    assert paths==["/v5/place/text","/v5/place/polygon","/v5/place/around"]


@pytest.mark.parametrize("fail_direct", [True,False])
def test_compare_walks_use_actual_geometry_and_keep_valid_legs(monkeypatch,fail_direct):
    monkeypatch.setattr(providers,"_client",lambda:httpx.AsyncClient(transport=httpx.MockTransport(lambda r:pytest.fail())))
    async def mcp(self,*a,**kw):
        return {"paths":[{"duration":42}]}
    calls=[]
    async def rest(self,path,**kw):
        assert path=="v5/direction/walking" and kw["show_fields"]=="cost,navi,polyline"
        calls.append(kw)
        if fail_direct and len(calls)==3:
            raise ProviderError("直达中断")
        return {"route":{"paths":[{"distance":"50","cost":{"duration":"42"},
            "steps":[{"polyline":kw["origin"]+";"+kw["destination"],"navi":{"walk_type":"1"}}]}]}}
    monkeypatch.setattr(amap.AMap,"mcp",mcp)
    monkeypatch.setattr(amap.AMap,"rest",rest)
    points=[_point("M1",0),_point("A",1),_point("O1",2)]
    r=asyncio.run(providers.route(points,compare_direct=True))
    assert r["seconds"]==84 and r["meters"]==100 and len(r["path"])==3
    assert len(r["legs"])==2 and r["legs"][0]["checks"]==["人行横道"]
    assert calls[2]["origin"]==calls[0]["origin"] and calls[2]["destination"]==calls[1]["destination"]
    if fail_direct:
        assert r["direct"] is None and r["warnings"]
    else:
        assert r["direct"]["seconds"]==42 and len(r["direct"]["path"])==2
