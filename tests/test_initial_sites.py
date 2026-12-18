"""Exercise the first analysis with synthetic AMap data. No network or server."""
import asyncio
from collections import deque
import json
from unittest.mock import AsyncMock

import httpx
import pytest

from server import amap, amap_config, main, providers


def point(code, offset, **values):
    return dict(id=code, name=code, lng=120+offset/1000, lat=30, **values)


@pytest.fixture
def analyze(monkeypatch):
    monkeypatch.setattr(main, "ledger", deque())
    monkeypatch.setattr(main, "sessions", amap_config.Sessions())
    monkeypatch.setattr(amap, "_pace", AsyncMock())
    monkeypatch.delenv("AMAP_TEST_MAX_CALLS", raising=False)
    monkeypatch.setenv("MAX_REMOTE_CALLS_PER_MINUTE", "24")
    visits = []
    automatic = [
        {"name": "与已有店相邻", "location": "120.00101,30"},
        {"name": "与自有点相邻", "location": "120.00201,30"},
        {"name": "同一 POI", "id": "MANUAL", "location": "120.005,30"},
        {"name": "与起点相邻", "location": "120.00001,30"},
        {"name": "与目的地相邻", "location": "120.01201,30"},
        *[{"name": f"新铺{i}", "location": f"120.{i:03},30"} for i in range(6, 11)],
    ]

    def upstream(request):
        params = request.url.params
        path = request.url.path
        visits.append((path,params.get("keywords","")))
        if path == "/v5/place/detail":
            reply = {"pois": [dict(id="CENTER", location="120,30", cityname="杭州")]}
        elif path == "/v5/place/around":
            reply = {"pois": {
                "地铁站":[dict(name="新城站A口", location="120,30")],
                "写字楼":[dict(name="办公楼", location="120.012,30")],
                "商业街":automatic,
            }.get(params.get("keywords"), [])}
        else:
            assert path == "/v3/distance"
            reply = {"results": [dict(origin_id=i+1, duration=60)
                                 for i, _ in enumerate(params["origins"].split("|"))]}
        return httpx.Response(200, json={"status":"1", **reply})

    monkeypatch.setattr(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream)))

    async def submit(target=8, budget=60, **body):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://local") as client:
            conf = await client.post("/api/amap/config", json=dict(
                webKey="fixture-web", jsKey="fixture-js", securityCode="fixture-code",
                options=dict(candidates=target, rent=23000, maxRequests=budget)))
            headers = {"X-AMap-Revision":conf.json()["amap"]["revision"]}
            return await client.post("/api/analyze", headers=headers, json={
                "source":"live", "centerPoiId":"CENTER", "city":"杭州", "area":"新城", **body})

    def run(**body):
        visits.clear()
        return asyncio.run(submit(**body))

    return run, visits, automatic


def networks(response):
    assert response.status_code == 200
    rows = [json.loads(line) for line in response.iter_lines()]
    assert "data" in rows[-1],rows[-1]
    preview = next(r["preview"]["network"] for r in rows if "preview" in r)
    final = rows[-1]["data"]["network"]
    assert preview["stores"] == final["stores"] and preview["candidates"] == final["candidates"]
    return final


def test_manual_quotes_preserved_and_target_only_fills_missing_slots(analyze):
    run, visits, _ = analyze
    supplied = [point("A",2,rent=0,poiId="MANUAL"), point("B",3,rent=3842.15), point("C",4,rent=19000)]
    body = dict(stores=[point("S1",1)], candidates=supplied)
    for extra in ({}, {"target":2,"supplementCandidates":True}):
        net = networks(run(**body, **extra))
        assert len(net["candidates"]) == 3 and not any(word=="商业街" for _,word in visits)
        assert [p["rent"] for p in net["candidates"]] == [0,3842.15,19000]
    net = networks(run(**body, supplementCandidates=True))
    assert [p["id"] for p in net["candidates"]] == list("ABCDEFGH")
    assert [p["name"] for p in net["candidates"][3:]] == ["新铺"+str(i) for i in range(6,11)]
    assert all(p["rent"] == 23000 for p in net["candidates"][3:])
    assert any("自有候选 3 处、高德自动候选 5 处" in note for note in net["warnings"])
    assert net["times"]["M1"]["S1"] == net["times"]["S1"]["O1"] == 60
    assert len(net["sampled"]) == 8


def test_automatic_shortfall_empty_recovery_and_matrix_budget(analyze):
    run, visits, automatic = analyze
    net = networks(run(stores=[point("S1",1)], target=1))
    assert len(net["candidates"]) == 1 and net["candidates"][0]["name"] != "与已有店相邻"
    automatic.clear()
    failure = json.loads(run().text.splitlines()[-1])
    assert "自有点位" in failure["error"]
    net = networks(run(candidates=[point("A",2)], supplementCandidates=True))
    assert len(net["candidates"]) == 1
    assert any("未达到目标 8 处" in note for note in net["warnings"])
    failure = json.loads(run(candidates=[point("A",2)], stores=[point("S1",1)], budget=5).text.splitlines()[-1])
    assert failure["code"] == "budget" and "矩阵需要 3 次" in failure["error"]
    assert not any(path == "/v3/distance" for path,_ in visits)


def test_validation_precedes_external_calls_and_shared_entrances_remain_valid(analyze):
    run, visits, _ = analyze
    for body in (
        {"stores":[point("S1",1)],"candidates":[point("S1",2)]},
        {"stores":[point("S1",1)],"candidates":[{**point("A",1.0001),"name":"S1"}]},
        {"stores":[point(f"S{i}", i) for i in range(41)]},
        {"candidates":[point(str(i), i) for i in range(21)]},
        {"candidates":[point("A",1,rent=-1)]},
        {"supplementCandidates":"yes"},
    ):
        assert run(**body).status_code==422 and not visits
    net = networks(run(stores=[point("S1",1)], candidates=[point("A",1)]))
    assert net["stores"][0]["lng"] == net["candidates"][0]["lng"]
    assert sum(path=="/v3/distance" for path,_ in visits) == 2
