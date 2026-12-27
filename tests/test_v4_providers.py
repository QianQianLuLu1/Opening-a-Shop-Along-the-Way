"""Integration cases against a synthetic AMap transport only."""
import asyncio
import json

import httpx
import pytest

from server import amap, providers
from server.models import Network, OnlineOptions, Point


async def idle(*_):
    pass


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    monkeypatch.setenv("AMAP_WEB_KEY", "fixture-key")
    monkeypatch.setenv("AMAP_MAX_REQUESTS", "60")
    monkeypatch.delenv("AMAP_TEST_MAX_CALLS", raising=False)
    monkeypatch.setattr(amap, "_pace", idle)
    monkeypatch.setattr(providers, "_client", lambda: pytest.fail("Unexpected upstream request"))


def transport(monkeypatch, handler):
    monkeypatch.setattr(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))


def point(key, offset, **extra):
    return Point(id=key, name=key, lng=120 + offset / 1000, lat=30, **extra)


def ok(**data):
    return httpx.Response(200, json={"status": "1", **data})


def test_process_budget_includes_web_retry_and_mcp_handshake_across_jobs(monkeypatch):
    sent = []
    start = amap.process_call_count()
    monkeypatch.setenv("AMAP_TEST_MAX_CALLS", str(start + 5))

    def upstream(request):
        if request.method == "GET":
            sent.append(request.url.path)
            if len(sent) == 1:
                raise httpx.ConnectTimeout("timeout")
            return ok(pois=[])
        body = json.loads(request.content)
        sent.append(body["method"])
        if body["method"] == "notifications/initialized":
            return httpx.Response(202)
        result = {"initialize": {"protocolVersion": "2025-06-18"},
                  "tools/list": {"tools": [{"name": "maps_schema_personal_map"}]}}[body["method"]]
        return httpx.Response(200, json={"id": body["id"], "result": result})

    transport(monkeypatch, upstream)
    assert asyncio.run(providers.search("杭州", "地标")) == []
    with pytest.raises(amap.BudgetError):
        asyncio.run(providers.trip([point("A", 1)]))
    with pytest.raises(amap.BudgetError):
        asyncio.run(providers.search("杭州", "地标"))
    assert amap.process_call_count() == start + 5
    assert sent == ["/v5/place/text"] * 2 + ["initialize", "notifications/initialized", "tools/list"]


def test_concurrent_jobs_cannot_overdraw_the_shared_limit(monkeypatch):
    initial = amap.process_call_count()
    monkeypatch.setenv("AMAP_TEST_MAX_CALLS", str(initial + 3))
    sent = []

    async def upstream(request):
        sent.append(request.url.path)
        await asyncio.sleep(0)
        return ok(pois=[])

    async def run():
        return await asyncio.gather(*(providers.search("杭州", str(i)) for i in range(12)),
                                    return_exceptions=True)

    transport(monkeypatch, upstream)
    responses = asyncio.run(run())
    assert len(sent) == responses.count([]) == 3
    assert sum(isinstance(value, amap.BudgetError) for value in responses) == 9
    assert amap.process_call_count() == initial + 3


@pytest.mark.parametrize("failure", ["http", "status"])
def test_mcp_auth_failure_does_not_fall_back_to_rest(monkeypatch, failure):
    def upstream(request):
        assert request.method == "POST"
        if failure == "http":
            return httpx.Response(403)
        body = json.loads(request.content)
        if body["method"] == "notifications/initialized":
            return httpx.Response(202)
        result = {
            "initialize": {"protocolVersion": "2025-06-18"},
            "tools/list": {"tools": [{"name": "maps_text_search"}]},
            "tools/call": {"isError": True, "structuredContent": {"status": "0", "infocode": "10001"}},
        }[body["method"]]
        return httpx.Response(200, json={"id": body["id"], "result": result})

    transport(monkeypatch, upstream)
    with pytest.raises(amap.AuthError) as error:
        asyncio.run(providers.discover("杭州", "测试街", [], [], idle))
    assert error.value.field == "webKey" and "fixture-key" not in str(error.value)


def test_three_call_walk_budget_keeps_both_legs_and_direct_with_real_steps(monkeypatch):
    monkeypatch.setenv("AMAP_MAX_REQUESTS", "3")
    visits = []

    def upstream(request):
        assert request.url.path == "/v5/direction/walking"
        q = request.url.params
        visits.append((q.get("origin_id"), q.get("destination_id"), q.get("isindoor", "0")))
        assert q["alternative_route"] == "3"
        steps = [{"instruction": "沿样板路步行", "road_name": "样板路", "step_distance": "40",
                  "cost": {"duration": 32}, "navi": {"walk_type": "4"},
                  "polyline": q["origin"] + ";" + q["destination"]}]
        alternative = {"distance": 62, "cost": {"duration": "52"},
                       "steps": [{"polyline": q["origin"] + ";120.000500,30.000100;" + q["destination"],
                                  "navi": {"walk_type": "20"}}]}
        return ok(route={"paths": [{"distance": "40", "cost": {"duration": 32}, "steps": steps},
                                    alternative, {"distance": "17", "cost": {"duration": 7}, "steps": []}]})

    points = [point("M1", 0, poiId="B0"), point("A", 1, poiId="B1", indoor={"cpid": "SHOP"}),
              point("O1", 2)]
    transport(monkeypatch, upstream)
    result = asyncio.run(providers.route(points, compare_direct=True))
    assert visits == [("B0", "B1", "1"), ("B1", None, "1"), ("B0", None, "0")]
    assert result["seconds"] == 64 and result["direct"]["seconds"] == 32
    assert result["calls"] == 3 and result["mcpFirstLegSeconds"] is None
    assert result["tools"] == ["Web · v5/direction/walking"]
    for leg in [*result["legs"], result["direct"]]:
        assert leg["segments"] == [{"instruction": "沿样板路步行", "road": "样板路", "meters": 40,
                                     "seconds": 32, "label": "过街天桥", "walkType": "4", "path": leg["path"]}]
        assert len(leg["alternatives"]) == 1
        assert leg["alternatives"][0]["checks"] == ["阶梯"]
        assert len(leg["alternatives"][0]["segments"][0]["path"]) == 3


def test_extended_details_and_search_only_publish_valid_indoor_anchors(monkeypatch):
    place = dict(id="B02", name="试验大厦", location="120,30", cityname="杭州市",
                 indoor={"indoor_map": "1", "cpid": "B001", "floor": "-1", "truefloor": "B1"},
                 navi={"entr_location": "120.0001,30.0002", "exit_location": "120.0003,30.0001"},
                 business={"brand": "示例", "rating": "4.2", "tel": "do-not-echo"})

    def upstream(request):
        assert set(request.url.params["show_fields"].split(",")) >= {"indoor", "navi", "business"}
        return ok(pois=[place,
                        {**place, "id": "B03", "location": "120.001,30",
                         "indoor": {"indoor_map": "0", "cpid": "B003"}},
                        {**place, "id": "B04", "location": "120.002,30",
                         "indoor": {"indoor_map": "1", "cpid": "../invalid"}}])

    transport(monkeypatch, upstream)
    detail = asyncio.run(providers.detail("B02", 120.0001, 30.0002, extended=True))
    assert detail["poiLocation"] == "120.000000,30.000000"
    assert detail["indoor"] == {"cpid": "B001", "floor": -1, "truefloor": "B1"}
    assert detail["rating"] == 4.2 and "do-not-echo" not in str(detail)
    assert detail["entrance"] == "120.000100,30.000200" and detail["exit"] == "120.000300,30.000100"
    hits = asyncio.run(providers.explore("杭州", "大厦", "", 1, 10, None, 500, []))["items"]
    assert hits[0]["indoor"] == detail["indoor"]
    assert hits[0]["entrance"] == (120.0001, 30.0002)
    assert hits[0]["exit"] == (120.0003, 30.0001)
    assert len(hits) == 3 and all("indoor" not in hit for hit in hits[1:])
    place["location"] = "invalid"
    assert "poiLocation" not in asyncio.run(providers.detail("B02", 120, 30, extended=True))


@pytest.mark.parametrize("industry,destination,rival", [
    ("coffee", "写字楼", "咖啡"), ("tea", "电影院", "奶茶"), ("convenience", "住宅小区", "便利店")
])
def test_discovery_uses_local_industry_codes_and_distinct_anchors(monkeypatch, industry, destination, rival):
    types = {"地铁站": "150500", "公交站": "150700", "写字楼": "120201", "购物中心": "060100",
             "电影院": "080601", "住宅小区": "120302", "咖啡": "050500", "奶茶": "050700",
             "便利店": "060200", "商业街": "061000"}
    rows = {
        "地铁站": [
            dict(name="外地站", cityname="上海市", children=[dict(name="A口", location="120,30")]),
            dict(name="南站", children=[dict(name="A口", location="120.0001,30"),
                                      dict(name="B口", location="120.0005,30")]),
            dict(name="北站", children=[dict(name="A口", location="120.001,30")])],
        "公交站": [dict(name="同址站", location="120.0001,30"), dict(name="公交站", location="120.004,30")],
        destination: [
            dict(name="异地", cityname="上海", location="120.002,30"),
            dict(name="其他类型", typecode="150500", location="120.0022,30"),
            dict(name="目的地", id="DEST", cityname="杭州市", location="120.003,30",
                 navi={"entr_location": "120.0031,30"},
                 indoor={"indoor_map": "1", "cpid": "SHOP", "floor": 2}),
            dict(name="重复", id="DEST", location="120.005,30")],
        rival: [dict(name="同业", location="120.006,30")],
        "商业街": [dict(name="同一地点", id="DEST", location="120.003,30"),
                 dict(name="同一入口", location="120.0031,30"),
                 dict(name="门面", id="SITE", location="120.007,30")],
    }

    def upstream(request):
        q = request.url.params
        if request.url.path == "/v5/place/detail":
            return ok(pois=[dict(name="地标", id="CENTER", cityname="杭州", location="120,30")])
        if request.url.path == "/v3/distance":
            return ok(results=[dict(origin_id=i, duration=30 + i) for i, _ in enumerate(q["origins"].split("|"), 1)])
        assert request.url.path == "/v5/place/around"
        assert q["city_limit"] == "true" and q["region"] == "杭州" and q["sortrule"] == "distance"
        keyword = q["keywords"]
        assert types[keyword] in q["types"].split("|")
        assert "indoor" in q["show_fields"] and "navi" in q["show_fields"]
        return ok(pois=rows.get(keyword, []))

    transport(monkeypatch, upstream)
    net = asyncio.run(providers.discover("杭州", "地标", [], [], idle, OnlineOptions(exits=2, candidates=1),
                                        centerPoiId="CENTER", industry=industry))
    assert len(net.offices) == 1 and net.offices[0].poiId == "DEST"
    assert net.offices[0].anchor == "entrance" and net.offices[0].indoor.floor == 2
    assert net.candidates[0].poiId == "SITE" and net.candidates[0].anchor == "poi"
    assert net.exits[0].name == "南站 · A口" and net.exits[0].anchor == "exit"
    assert net.exits[1].name == ("北站 · A口" if industry == "coffee" else "公交站")
    assert net.competitors[0].name == "同业"


def _network():
    return Network(city="杭州", area="地标", source="live", exits=[point("M1", 0)],
                   offices=[point("O1", 5)], candidates=[point("A", 1), point("B", 3)], stores=[],
                   tools=["MCP · maps_search_detail"], historyTools=["MCP · tools/list"])


def test_optional_quota_stop_keeps_finished_samples_and_separates_historical_calls(monkeypatch):
    seen = []

    def upstream(request):
        q = request.url.params
        if request.url.path == "/v3/distance":
            return ok(results=[dict(origin_id=i, duration=45) for i, _ in enumerate(q["origins"].split("|"), 1)])
        seen.append(q["keywords"])
        assert q["region"] == "杭州" and q["city_limit"] == "true" and q["sortrule"] == "distance"
        if q["keywords"] == "咖啡":
            assert q["types"] == "050500"
            store = dict(id="C1", name="样板咖啡", location="120.002,30", typecode="050501")
            return ok(pois=[store, store, {**store, "id": "C2", "cityname": "上海"},
                            {**store, "id": "C3", "name": "便利店", "typecode": "060200"}])
        assert q["keywords"] == "商务园区" and q["types"] == "120100"
        if q["location"].startswith("120.001"):
            return ok(pois=[dict(id="P1", name="园区", location="120.002,30")])
        return httpx.Response(200, json={"status": "0", "infocode": "10003"})

    transport(monkeypatch, upstream)
    net = asyncio.run(providers.refresh(_network(), idle, enhance=True))
    assert seen == ["咖啡", "咖啡", "商务园区", "商务园区"]
    assert net.stopReason == "quota"
    assert net.sampled == {"A": ["competition", "商务园区"], "B": ["competition"]}
    assert len(net.competitors) == 1 and net.competitors[0].sampledBy == ["A", "B"]
    assert len(net.amenities) == 1 and net.amenities[0].sampledBy == ["A"]
    assert net.calls == 7 and net.tools == ["Web · v3/distance", "Web · v5/place/around"]
    assert net.historyTools == ["MCP · tools/list", "MCP · maps_search_detail"]
    assert any("配额" in msg for msg in net.warnings)
    reused = asyncio.run(providers.refresh(net, idle))
    assert reused.stopReason is None
    assert reused.calls == 0 and not reused.tools
    assert reused.historyTools == net.historyTools + net.tools


def test_matrix_preflight_only_reserves_distinct_eligible_destinations(monkeypatch):
    net = _network()
    net.candidates = [point("A", 0), point("B", 100)]
    monkeypatch.setenv("AMAP_MAX_REQUESTS", "1")

    def upstream(request):
        q = request.url.params
        assert q["destination"] == "120.005000,30.000000"
        assert q["origins"] == "120.000000,30.000000"
        return ok(results=[dict(origin_id=1, duration=47)])

    transport(monkeypatch, upstream)
    data = asyncio.run(providers.refresh(net, idle))
    assert data.calls == 1 and data.times["M1"] == {"A": 0, "B": None, "O1": 47}
    assert data.times["A"]["O1"] == 47 and data.times["B"]["O1"] is None


def test_matrix_rejects_insufficient_global_budget_before_sending_any_request(monkeypatch):
    monkeypatch.setenv("AMAP_TEST_MAX_CALLS", str(amap.process_call_count() + 2))
    transport(monkeypatch, lambda _: pytest.fail("Matrix should never start"))
    with pytest.raises(amap.BudgetError, match="AMAP_TEST_MAX_CALLS"):
        asyncio.run(providers.refresh(_network(), idle))


def test_missing_names_can_use_precise_local_category_without_inventing_a_point(monkeypatch):
    def upstream(request):
        q = request.url.params
        if request.url.path.endswith("/detail"):
            return ok(pois=[dict(id="CENTER", cityname="杭州", adcode="330106", location="120,30")])
        if request.url.path.endswith("/distance"):
            return ok(results=[dict(origin_id=i, duration=80) for i, _ in enumerate(q["origins"].split("|"), 1)])
        assert q["region"] == "330100"
        if "keywords" in q:
            return ok(pois=[])
        hit = {"150501": ("南一口", "120.001,30"), "120201": ("甲楼", "120.004,30"),
               "060100": ("乙商场", "120.003,30")}[q["types"]]
        return ok(pois=[dict(name=hit[0], adcode="330107", typecode=q["types"], location=hit[1])])

    transport(monkeypatch, upstream)
    net = asyncio.run(providers.discover("330100", "地标", [], [], idle, OnlineOptions(candidates=1),
                                        centerPoiId="CENTER"))
    assert [p.name for p in net.exits + net.offices + net.candidates] == ["南一口", "甲楼", "乙商场"]
    assert any("分类码" in note for note in net.warnings)


def test_custom_profile_controls_traffic_targets_rivals_and_amenities(monkeypatch):
    from server.models import CustomProfile, Settings
    from server.context import evidence
    from server.advisor import report
    from server.engine import solve
    custom=CustomProfile(name="宠物护理", origin="bus", destinations=["住宅小区","商业街"],
                         rival="宠物店",amenities=["社区服务"],priorities=dict(coverage=50,amenities=35,competition=15))
    calls=[]
    def upstream(request):
        q = request.url.params
        if request.url.path == "/v5/place/detail":
            return ok(pois=[dict(name="地标",id="CENTER",cityname="杭州",location="120,30")])
        if request.url.path == "/v3/distance":
            return ok(results=[dict(origin_id=i,duration=30+i) for i,_ in enumerate(q["origins"].split("|"),1)])
        assert request.url.path=="/v5/place/around"
        key=q["keywords"]
        calls.append((key,q["radius"]))
        if key=="宠物店":
            assert "types" not in q
            return ok(pois=[dict(name="宠物店西门",id="PET",location="120.0024,30",typecode="072100")])
        assert "types" in q
        pos={"公交站":"120.0001","住宅小区":"120.003","商业街":"120.005","社区服务":"120.0034"}
        return ok(pois=[dict(name=key,location=pos[key]+",30")])

    transport(monkeypatch, upstream)
    net=asyncio.run(providers.discover("杭州","地标",[],[point("A",2,rent=10000)],idle,
                                       centerPoiId="CENTER",custom_profile=custom,preview=idle))
    assert net.customProfile == custom and [x.id for x in net.exits]==["T1"]
    assert {x.name for x in net.offices}=={"商业街","住宅小区"}
    assert calls==[("公交站","1500"),("住宅小区","1500"),("商业街","1500"),("宠物店","500"),("社区服务","500")]
    settings=Settings(priorities=custom.priorities)
    data=evidence(net,settings,net.candidates)
    assert data["weights"]==[50,35,15] and data["sites"]["A"]["counts"]=={"社区服务":1}
    assert data["sites"]["A"]["rivals"]==1
    assert "宠物护理" in report(net, settings, solve(net,settings))
