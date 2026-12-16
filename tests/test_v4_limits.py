"""Strict limits are scoped to a dedicated verification process, never to unrelated users."""
import asyncio

import httpx
import pytest

from server import amap, providers
from server.models import Point


@pytest.fixture(autouse=True)
def synthetic(monkeypatch):
    async def idle(*_):
        pass
    monkeypatch.setenv("AMAP_WEB_KEY", "fixture-only")
    monkeypatch.delenv("AMAP_TEST_MAX_CALLS", raising=False)
    monkeypatch.setattr(amap, "_pace", idle)
    monkeypatch.setattr(providers, "_client", lambda: pytest.fail("Unmocked AMap request"))


@pytest.mark.parametrize("value", ["invalid", "-1", "0", " ", "1e2"])
def test_invalid_explicit_limit_is_not_unlimited(monkeypatch, value):
    monkeypatch.setenv("AMAP_TEST_MAX_CALLS", value)
    with pytest.raises(amap.ConfigError):
        amap.remaining_calls(60)


@pytest.mark.parametrize("code,expected", [("10003", "quota"), ("10004", "rate"), ("10001", "auth")])
def test_first_provider_rejection_halts_even_a_new_job(monkeypatch, code, expected):
    dispatched = []
    def upstream(request):
        dispatched.append(request.url.path)
        return httpx.Response(200, json={"status": "0", "infocode": code})
    monkeypatch.setattr(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    with amap.limited_verification(12) as audit:
        with pytest.raises(amap.ProviderError) as why:
            asyncio.run(providers.search("杭州", "中心"))
        assert why.value.code == audit.stopped == expected
        assert amap.remaining_calls(12) == 0
        with pytest.raises(amap.BudgetError):
            asyncio.run(providers.trip([Point(id="A",name="合成点",lng=120,lat=30)]))
        assert audit.calls == 1 and len(dispatched)==1
    assert amap.remaining_calls(12) == 12


@pytest.mark.parametrize("cap", [0, -1, 61, True, 1.5])
def test_verify_limit_must_be_explicit_and_bounded(cap):
    with pytest.raises(ValueError):
        with amap.limited_verification(cap):
            pytest.fail("invalid cap accepted")


def test_soft_failure_on_direct_walk_is_visible_and_stops_follow_up(monkeypatch):
    issued = []
    def upstream(request):
        issued.append(request.url.path)
        if len(issued)==3:
            return httpx.Response(200, json={"status":"0","infocode":"10003"})
        q=request.url.params
        step={"instruction":"模拟","polyline":q["origin"]+";"+q["destination"]}
        path={"distance":120,"cost":{"duration":80},"steps":[step]}
        return httpx.Response(200, json={"status":"1","route":{"paths":[path]}})
    monkeypatch.setattr(providers,"_client",lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    points=[Point(id=s,name=s,lng=120+i*.001,lat=30) for i,s in enumerate("ABC")]
    with amap.limited_verification(14) as audit:
        result=asyncio.run(providers.route(points,compare_direct=True))
        assert len(result["legs"]) == 2 and result["direct"] is None
        assert audit.stopped == result["stopReason"] == "quota"
        assert len(issued)==3 and audit.calls==3
        with pytest.raises(amap.BudgetError):
            asyncio.run(providers.trip(points))
        assert len(issued)==3
