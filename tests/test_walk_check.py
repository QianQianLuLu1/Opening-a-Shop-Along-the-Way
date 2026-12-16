"""The service-only follow-up cannot restart the city scan or a JS map."""
import asyncio
import json
import httpx
import pytest
from scripts.check_walk_v4 import follow_up, available, LOCATIONS


def test_never_reuses_a_full_or_exhausted_run():
    start={"city":"杭州","area":"钱江新城","analysis":True,"walking":False,"handoffCalls":0,"webCalls":31,"notes":[]}
    assert 16 <= available(start,60) <= 29
    for patch in ({"webCalls":60},{"city":"上海"},{"walking":True},{"analysis":False},
                  {"notes":["触发频率限制"]},{"notes":["服务配额已耗尽"]},{"notes":["授权校验未通过"]}):
        with pytest.raises(ValueError):
            available({**start,**patch},60)


def test_continuation_issues_only_one_triple(monkeypatch):
    from server import amap
    from scripts.check_live_v4 import synthetic_client
    async def idle(*args): pass
    monkeypatch.setattr(amap,"_pace",idle)
    requests=[]
    async def reply(request):
        url=request.url
        requests.append(url.path)
        if url.path=="/v5/place/text":
            term=url.params["keywords"]
            i=next(i for i,(_,q,_) in enumerate(LOCATIONS) if q==term)
            return httpx.Response(200,json={"status":"1","pois":[{"id":"B00"+str(i),"name":term,
                "cityname":"杭州市","location":f"{120.21+i*.002},30.25"}]})
        async with synthetic_client() as c:
            return await c.send(request)
    make=lambda: httpx.AsyncClient(transport=httpx.MockTransport(reply))
    receipt=asyncio.run(follow_up("web-ok",20,make))
    assert receipt["ok"] and receipt["webCalls"]==len(requests)==16
    assert requests.count("/v5/place/text")==3 and requests.count("/v5/direction/walking")==3
    assert requests.count("/v3/distance")==2 and requests.count("/mcp")==8
    safe=json.dumps(receipt,ensure_ascii=False)
    assert "120.21" not in safe and "web-ok" not in safe and "amapuri" not in safe
