"""Check optional POI hints, bad geometry, and the strict request boundary."""
import asyncio
import httpx
import pytest

from server import providers, amap
from server.models import Point


def anchors():
    return [Point(id=id,name=id,poiId="B"+str(index),lng=120+index*.001,lat=30)
            for index,id in enumerate(("M3","C","O8"))]


def good(query):
    item={"distance":120,"cost":{"duration":100},"steps":[{"polyline":query["origin"]+";"+query["destination"]}]}
    return httpx.Response(200,json={"status":"1","route":{"paths":[item]}})


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    async def idle(*_): pass
    monkeypatch.setenv("AMAP_WEB_KEY","fake")
    monkeypatch.setenv("AMAP_MAX_REQUESTS","4")
    monkeypatch.delenv("AMAP_TEST_MAX_CALLS",raising=False)
    monkeypatch.setattr(amap,"_pace",idle)


@pytest.mark.parametrize("failure", ["20000","20801","20802","missing"])
def test_coordinate_request_only_for_a_missing_or_rejected_poi_leg(monkeypatch,failure):
    seen=[]
    def upstream(req):
        query=req.url.params
        seen.append(query)
        if len(seen)==1:
            if failure=="missing":
                return httpx.Response(200,json={"status":"1","route":{"paths":[{"distance":1,"duration":2}]}})
            return httpx.Response(200,json={"status":"0","infocode":failure})
        return good(query)
    monkeypatch.setattr(providers,"_client",lambda:httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    data=asyncio.run(providers.route(anchors(),True))
    assert len(seen)==4==data["calls"]
    assert seen[0]["origin_id"]=="B0" and seen[0]["destination_id"]=="B1"
    assert seen[1]["origin"]==seen[0]["origin"] and seen[1]["destination"]==seen[0]["destination"]
    assert not {"origin_id","destination_id","alternative_route","isindoor"} & set(seen[1])
    assert seen[2]["origin_id"]=="B1" and seen[3]["origin_id"]=="B0"
    assert data["legs"][0]["coordinateFallback"] is True and data["direct"]["seconds"]==100
    assert any("坐标" in w for w in data["warnings"])


@pytest.mark.parametrize("failure", ["10001","10003","20803","20002"])
def test_non_recoverable_failure_never_replayed(monkeypatch,failure):
    seen=[]
    def upstream(req):
        seen.append(True)
        return httpx.Response(200,json={"status":"0","infocode":failure})
    monkeypatch.setattr(providers,"_client",lambda:httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    with pytest.raises(amap.ProviderError) as why:
        asyncio.run(providers.route(anchors(),True))
    assert why.value.infocode==failure and len(seen)==1
