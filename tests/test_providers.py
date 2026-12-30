"""Mock transport tests. No external calls, live business data or credentials."""
import asyncio
import json

import httpx
import pytest

from server import amap, providers as p
from server.models import Network, OnlineOptions, Point, Settings


def run(job):
    return asyncio.run(job)


async def idle(*_args):
    pass


@pytest.fixture(autouse=True)
def setup(monkeypatch):
    monkeypatch.setenv("AMAP_WEB_KEY", "unit-test-private-key")
    monkeypatch.setenv("AMAP_MAX_REQUESTS", "60")
    monkeypatch.setenv("LLM_API_KEY", "model-private-key")
    monkeypatch.setenv("LLM_BASE_URL", "https://model.example/v1")
    monkeypatch.setattr(amap, "_pace", idle)


def mock(monkeypatch, handler):
    monkeypatch.setattr(p, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))


def point(code, x):
    return Point(id=code, name=code, lng=120 + x / 1000, lat=30)


def ok(**fields):
    return httpx.Response(200, json={"status": "1", **fields})


def rpc(req):
    assert req.url.host == "mcp.amap.com" and req.url.path == "/mcp"
    body = json.loads(req.content)
    method = body["method"]
    if method == "initialize":
        return httpx.Response(200, headers={"Mcp-Session-Id": "t1"}, json={
            "id": body["id"], "result": {"protocolVersion": "2025-06-18"}})
    assert req.headers["Mcp-Session-Id"] == "t1"
    assert req.headers["MCP-Protocol-Version"] == "2025-06-18"
    if method == "notifications/initialized":
        assert "id" not in body
        return httpx.Response(202)
    assert "text/event-stream" in req.headers["Accept"]
    if method == "tools/list":
        result = {"tools": [{"name": name} for name in (
            "maps_text_search", "maps_search_detail", "maps_direction_walking", "maps_schema_personal_map")]}
    else:
        assert method == "tools/call"
        value = {
            "maps_text_search": {"pois": [{"id": "P1"}]},
            "maps_search_detail": {"location": "120,30", "city": "杭州市"},
            "maps_direction_walking": {"paths": [{"duration": "68"}]},
            "maps_schema_personal_map": {"url": "https://uri.amap.com/test"},
        }[body["params"]["name"]]
        result = {"content": [{"type": "text", "text": json.dumps(value)}]}
    text = 'data: {"method":"progress"}\n\ndata: ' + json.dumps({"id": body["id"], "result": result}) + "\n\n"
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=text)


def test_live_discovery_direction_sampling(monkeypatch):
    calls = []

    def handler(req):
        if req.method == "POST":
            return rpc(req)
        query = req.url.params
        if req.url.path == "/v5/place/around":
            rows = {"地铁站": [{"name": "车站", "children": [{"name": "A出口", "location": "120,30"}]}],
                    "写字楼": [{"name": "写字楼", "location": "120.1,30", "navi": {"entr_location": "120.003,30"}}],
                    "咖啡": [{"name": "咖啡", "location": "120.002,30"}],
                    "商业街": [{"name": "商业街", "location": "120.001,30"}]}
            return ok(pois=rows.get(query["keywords"], []))
        assert req.url.path == "/v3/distance" and query["type"] == "3"
        calls.append((query["origins"], query["destination"]))
        if len(calls) == 1:
            return ok(results=[{"origin_id": "1", "duration": "50"}])
        return ok(results=[{"origin_id": "2", "duration": "0", "code": "2"},
                           {"origin_id": 1, "duration": "110", "info": "ok"}])

    mock(monkeypatch, handler)
    net = run(p.discover("杭州", "商圈", [], [], idle))
    assert net.source == "live" and net.candidates[0].rent == 25000
    assert net.competitors[0].id == "K1" and not net.stores
    assert net.times == {"M1": {"A": 50, "O1": 110}, "A": {"O1": None}}
    assert "MCP · maps_search_detail" in net.tools
    assert calls[1] == ("120.000000,30.000000|120.001000,30.000000", "120.003000,30.000000")
    assert any("未知步行" in msg for msg in net.warnings)


def test_online_options_and_demo_wire_format():
    defaults = OnlineOptions()
    assert defaults.model_dump() == {
        "radius": 1500, "exits": 4, "offices": 12, "candidates": 8, "competitors": 25,
        "rent": 25000, "qps": 3, "maxRequests": 60,
    }
    assert OnlineOptions(rent=123.456).rent == 123.46
    for field, bounds in {
        "radius": (499, 2501), "exits": (0, 13), "offices": (0, 26), "candidates": (0, 21),
        "competitors": (0, 26), "rent": (-1, 1e9 + 1), "qps": (0, 31), "maxRequests": (0, 201),
    }.items():
        for bad_value in bounds:
            with pytest.raises(ValueError):
                OnlineOptions(**{field: bad_value})
    assert point("A", 0).model_dump().keys() == {"id", "name", "lng", "lat", "rent"}


def test_keyword_search_returns_only_valid_local_pois(monkeypatch):
    def handler(req):
        assert req.url.path == "/v5/place/text"
        query = req.url.params
        assert query["region"] == "杭州" and query["city_limit"] == "true"
        if query["keywords"] == "没有结果":
            return ok(pois=[])
        assert query["keywords"] == "商圈"
        valid = {"id":"B1", "location":"120,30", "name":"商圈大厦", "cityname":"杭州市",
                 "address":"测试街", "type":"商务住宅;楼宇", "business":{"tel":"private"}}
        return ok(pois=[valid, valid, {**valid, "id":"B2", "cityname":"上海市"},
                        {**valid, "id":"B3", "location":[]}, {**valid, "id":"B4|B5"},
                        {**valid, "id":"B6", "address":[], "type":[]}])

    mock(monkeypatch, handler)
    data = run(p.search(" 杭州 ", " 商圈 "))
    assert data[0] == dict(poiId="B1", name="商圈大厦", city="杭州市", address="测试街",
                           category="商务住宅;楼宇", lng=120, lat=30)
    assert len(data) == 2 and data[1]["address"] == data[1]["category"] == ""
    assert run(p.search("杭州", "没有结果")) == []


def test_detail_by_id_and_coordinate_handles_municipality(monkeypatch):
    def handler(req):
        if req.url.path == "/v5/place/detail":
            assert req.url.params["id"] == "B1" and req.url.params["show_fields"] == "navi"
            return ok(pois=[{"id":"B1", "name":"测试大厦", "location":"120,30", "cityname":"杭州市",
                             "adname":"上城区", "address":"示例街", "type":"写字楼",
                             "navi":{"entr_location":"120.001,30.002"}}])
        assert req.url.path == "/v3/geocode/regeo"
        assert req.url.params["location"] == "116.100000,39.100000"
        return ok(regeocode={"formatted_address":"北京市朝阳区示例街",
                             "addressComponent":{"province":"北京市", "city":[], "district":"朝阳区"}})

    mock(monkeypatch, handler)
    poi = run(p.detail("B1", 120, 30))
    assert poi["name"] == "测试大厦" and poi["category"] == "写字楼" and poi["district"] == "上城区"
    assert poi["entrance"] == "120.001000,30.002000"
    address = run(p.detail(None, 116.1, 39.1))
    assert address["city"] == "北京市" and address["district"] == "朝阳区"
    assert address["address"] == "北京市朝阳区示例街" and "entrance" not in address


def test_selected_poi_controls_center_sampling_and_rent(monkeypatch):
    stages = []

    async def progress(message):
        stages.append(message)

    def handler(req):
        assert req.method == "GET"
        query = req.url.params
        if req.url.path == "/v5/place/detail":
            assert query["id"] == "B1"
            return ok(pois=[{"id":"B1", "name":"地标", "cityname":"杭州市", "location":"120,30"}])
        if req.url.path == "/v5/place/around":
            assert query["location"] == "120.000000,30.000000" and query["radius"] == "2200"
            rows = {
                "地铁站":[{"name":"站", "children":[{"id":"M11", "name":"A口", "location":"120,30"},
                                                    {"id":"M12", "name":"B口", "location":"120.002,30"}]}],
                "写字楼":[{"name":"楼", "location":"120.020,30"}, {"name":"楼二", "location":"120.012,30"}],
                "咖啡":[{"name":"店", "location":"120.003,30"}, {"name":"店二", "location":"120.004,30"}],
                "商业街":[{"id":"B2", "name":"远", "location":"120.025,30"},
                         {"id":"B3", "name":"商业街", "location":"120.001,30",
                          "type":"商业入口", "address":"测试路"}],
            }
            return ok(pois=rows[query["keywords"]])
        assert req.url.path == "/v3/distance"
        return ok(results=[{"origin_id":i, "duration":100} for i, _ in enumerate(query["origins"].split("|"), 1)])

    mock(monkeypatch, handler)
    options = OnlineOptions(radius=2200, exits=1, offices=1, candidates=1, competitors=1, rent=19999)
    net = run(p.discover("杭州", "地标", [], [], progress, options, "B1"))
    assert len(net.exits) == len(net.offices) == len(net.competitors) == len(net.candidates) == 1
    assert net.exits[0].poiId == "M11" and net.offices[0].lng == 120.02
    candidate = net.candidates[0]
    assert candidate.poiId == "B3" and candidate.rent == 19999
    assert candidate.address == "测试路" and candidate.category == "商业入口"
    assert "Web · v5/place/detail" in net.tools
    assert any("19,999" in warning for warning in net.warnings)
    assert any("2200" in stage for stage in stages)


@pytest.mark.parametrize("poi", [
    {"id":"B1", "cityname":"上海市", "location":"121,31"},
    {"id":"B2", "cityname":"杭州市", "location":"120,30"},
    {"id":"B1", "cityname":"杭州市", "location":"200,30"},
])
def test_invalid_selected_center_never_silently_replaces_poi(monkeypatch, poi):
    def handler(req):
        assert req.url.path == "/v5/place/detail" and req.url.params["id"] == "B1"
        return ok(pois=[poi])
    mock(monkeypatch, handler)
    with pytest.raises(p.ProviderError):
        run(p.discover("杭州", "商圈", [], [], idle, centerPoiId="B1"))


def test_missing_city_requires_reverse_geocoding_before_sampling(monkeypatch):
    requests = []

    def handler(req):
        requests.append(req.url.path)
        if req.url.path == "/v5/place/detail":
            return ok(pois=[{"id":"B1", "cityname":[], "location":"121,31"}])
        assert req.url.path == "/v3/geocode/regeo"
        return ok(regeocode={"addressComponent":{"city":[], "province":"上海市"}})

    mock(monkeypatch, handler)
    with pytest.raises(p.ProviderError, match="指定城市"):
        run(p.discover("杭州", "商圈", [], [], idle, centerPoiId="B1"))
    assert requests == ["/v5/place/detail", "/v3/geocode/regeo"]


def test_unknown_address_and_untrusted_ids(monkeypatch):
    def handler(req):
        assert req.url.path == "/v3/geocode/regeo"
        return ok(regeocode=[])

    mock(monkeypatch, handler)
    with pytest.raises(p.ProviderError, match="地址"):
        run(p.detail(None, 120, 30))
    with pytest.raises(p.ProviderError, match="标识"):
        run(p.detail("B1|B2", 120, 30))
    with pytest.raises(p.ProviderError, match="不能为空"):
        run(p.search("杭州", "   "))


def test_wrong_city_and_unavailable_tool(monkeypatch):
    def handler(req):
        if req.method == "POST":
            return httpx.Response(503)
        if req.url.path.endswith("text"):
            assert req.url.params["city_limit"] == "true"
            return ok(pois=[{"cityname": "上海市", "location": "121,31"}])
        return ok(geocodes=[])
    mock(monkeypatch, handler)
    with pytest.raises(ValueError, match="指定城市"):
        run(p.discover("杭州", "测试", [], [], idle))


def test_manual_sites_survive_web_fallback_and_dedup(monkeypatch):
    def handler(req):
        if req.method == "POST":
            return httpx.Response(503)
        query = req.url.params
        if req.url.path == "/v5/place/text":
            return ok(pois=[{"cityname": "杭州市", "location": "120,30"}])
        if req.url.path == "/v5/place/around":
            # A station without named children is useful only when a navigation
            # exit exists. Duplicate offices at one entrance must count once.
            rows = {
                "地铁站": [{"name": "广场站", "navi": {"exit_location": "120.000500,30"}}],
                "写字楼": [{"name": "楼宇", "location": "120.002,30"},
                         {"name": "楼宇副名", "location": "120.00201,30"}],
                "咖啡": [],
            }
            return ok(pois=rows[query["keywords"]])
        assert req.url.path == "/v3/distance"
        origins = query["origins"].split("|")
        return ok(results=[{"origin_id": str(i + 1), "duration": 41 + i} for i in range(len(origins))][::-1])

    mock(monkeypatch, handler)
    candidate = point("A", 3).model_copy(update={"rent": 19000})
    net = run(p.discover("杭州", "商圈", [point("S1", 1)], [candidate], idle))
    assert net.candidates == [candidate] and len(net.offices) == 1
    assert net.times["A"]["O1"] == 43 and net.times["S1"]["O1"] == 42
    assert any("改用" in message for message in net.warnings)
    assert not any("MCP" in label for label in net.tools)


def matrix_case():
    return Network(city="杭州", area="商圈", source="live", exits=[point("M1", 0)],
                   stores=[], candidates=[point("A", 1)],
                   offices=[point(f"O{i}", i + 1) for i in range(1, 8)])


def test_matrix_overlaps_requests_preserving_directions_and_missing_times(monkeypatch):
    net = matrix_case()
    pending = asyncio.Event()
    active = peak = 0
    paced, stages = [], []

    async def pace(limit):
        paced.append(limit)

    async def progress(stage):
        stages.append(stage)

    async def handler(req):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        params = req.url.params
        dest = params["destination"]
        if dest == p._xy(net.candidates[0]):
            assert params["origins"] == p._xy(net.exits[0])
            await pending.wait()
            rows = [{"origin_id": 1, "duration": 29}]
        else:
            assert params["origins"] == "|".join(map(p._xy, net.exits + net.candidates))
            if active == 3:
                pending.set()
            await pending.wait()
            index = next(i for i, office in enumerate(net.offices, 1) if p._xy(office) == dest)
            rows = [{"origin_id": 2, "duration": 30 + index}, {"origin_id": 1, "duration": 10 + index}]
            if index == 1:
                rows.pop(0)
        active -= 1
        return ok(results=rows)

    monkeypatch.setenv("AMAP_QPS", "2")
    monkeypatch.setattr(amap, "_pace", pace)
    mock(monkeypatch, handler)
    result = run(asyncio.wait_for(p.refresh(net, progress), timeout=2))
    assert 3 <= peak <= 4 and paced == [2] * 8
    assert len(stages) == 3 and all(f"{i}/8" in stage for i, stage in zip([1, 5, 8], stages))
    assert result.times["M1"]["A"] == 29
    assert result.times["A"] == {f"O{i}": None if i == 1 else 30 + i for i in range(1, 8)}
    assert all(result.times["M1"][f"O{i}"] == 10 + i for i in range(1, 8))
    assert any("未知步行时间共 1 段" in w for w in result.warnings)


@pytest.mark.parametrize("failure", [amap.AuthError, amap.QuotaError, amap.BudgetError, amap.Throttled,
                                     asyncio.CancelledError])
def test_matrix_cancels_and_joins_siblings_before_returning(monkeypatch, failure):
    started = asyncio.Event()
    attempts, finished = [], []

    async def rest(self, path, **params):
        attempts.append(params["destination"])
        index = len(attempts)
        try:
            if index == 3:
                started.set()
            if index == 1 and failure != asyncio.CancelledError:
                await started.wait()
                raise failure("停止")
            await asyncio.Future()
        finally:
            await asyncio.sleep(0)
            finished.append(index)

    async def check():
        task = asyncio.create_task(p.refresh(matrix_case(), idle))
        await started.wait()
        if failure == asyncio.CancelledError:
            task.cancel()
        with pytest.raises(failure):
            await task
        assert 3 <= len(attempts) <= 4
        assert sorted(finished) == list(range(1, len(attempts) + 1))

    # No real TLS setup or operating-system certificate I/O in this timing
    # test. Keep the same two-second deadline and real matrix task handling.
    mock(monkeypatch, lambda request: pytest.fail("unexpected network request"))
    # Simulate the terminal failure after any retries inside AMap.rest.
    monkeypatch.setattr(amap.AMap, "rest", rest)
    run(asyncio.wait_for(check(), timeout=2))


def test_matrix_stops_after_three_failed_destinations(monkeypatch):
    attempts = []

    def handler(req):
        attempts.append(req.url.params["destination"])
        return httpx.Response(503)

    mock(monkeypatch, handler)
    with pytest.raises(amap.NetworkError):
        run(p.refresh(matrix_case(), idle))
    assert len(attempts) == 3


@pytest.mark.parametrize("budget", [1, 2])
def test_retry_web_connect_timeout_counts_against_budget(monkeypatch, budget):
    attempts = 0

    def handler(req):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise httpx.ConnectTimeout("private-url", request=req)
        return ok(pois=[])

    mock(monkeypatch, handler)
    monkeypatch.setenv("AMAP_MAX_REQUESTS", str(budget))
    if budget == 1:
        with pytest.raises(amap.BudgetError):
            run(p.search("杭州", "商圈"))
    else:
        assert run(p.search("杭州", "商圈")) == []
    assert attempts == budget


def test_retry_mcp_connection_only_before_sending(monkeypatch):
    calls = []

    def handler(req):
        method = json.loads(req.content)["method"]
        calls.append(method)
        if len(calls) == 1:
            raise httpx.ConnectTimeout("private-url", request=req)
        if method == "tools/call":
            raise httpx.ReadTimeout("private-url", request=req)
        return rpc(req)

    mock(monkeypatch, handler)
    with pytest.raises(amap.NetworkError) as caught:
        run(p.trip([point("A", 1)]))
    assert "private-url" not in str(caught.value)
    assert calls == ["initialize", "initialize", "notifications/initialized", "tools/list", "tools/call"]


def test_retry_rate_limit_once(monkeypatch):
    requests = []

    def handler(req):
        requests.append(req)
        return httpx.Response(200, json={"status": "0", "infocode": "10021"})

    monkeypatch.setattr(amap.asyncio, "sleep", idle)
    mock(monkeypatch, handler)
    net = Network(city="杭州", area="商业街", exits=[point("M1", 0)], offices=[point("O1", 2)],
                  stores=[], candidates=[point("A", 1)], source="live")
    with pytest.raises(ValueError, match="AMAP_QPS"):
        run(p.refresh(net, idle))
    assert len(requests) == 2


def test_personal_map_app_link_is_restricted_to_amap():
    link = "amapuri://workInAmap/create?polymericId=example&from=test"
    assert list(p._links(f"[专属地图]({link})")) == [link]
    for bad in ["amapuri://workInAmap/create", "amapuri://other/?polymericId=test",
                "amapuri://workInAmap.invalid/?polymericId=test", "amapuri://user@workInAmap/?polymericId=test"]:
        assert not list(p._links(bad))


def test_route_and_trip(monkeypatch):
    def handler(req):
        if req.method == "POST":
            params = json.loads(req.content)["params"]
            if params.get("name") == "maps_schema_personal_map":
                stops = params["arguments"]["lineList"][0]["pointInfoList"]
                assert [stop["poiId"] for stop in stops] == ["", "B12345", ""]
                assert stops[0]["lon"] == 120 and stops[0]["lat"] == 30
            return rpc(req)
        assert req.url.params["show_fields"] == "cost,navi,polyline"
        path = req.url.params["origin"] + ";" + req.url.params["destination"]
        return ok(route={"paths": [{"distance": "65", "cost": {"duration": "65"},
                                     "steps": [{"polyline": path, "instruction": "向前"}]}]})
    mock(monkeypatch, handler)
    points = [point("M1", 0), point("A", 1), point("O1", 2)]
    points[1].poiId = "B12345"
    res = run(p.route(points))
    assert res["mcpFirstLegSeconds"] == 68 and res["seconds"] == 130
    assert len(res["path"]) == 3 and len(res["steps"]) == 2
    assert run(p.trip(points)) == "https://uri.amap.com/test"
    assert not list(p._links(["javascript:alert(1)", "https://amap.com.invalid", "https://x@amap.com"]))


def test_no_credentials_no_silent_fallback(monkeypatch):
    monkeypatch.delenv("AMAP_WEB_KEY")
    monkeypatch.delenv("LLM_API_KEY")
    mock(monkeypatch, lambda _req: pytest.fail("unexpected upstream call"))
    with pytest.raises(ValueError, match="AMAP_WEB_KEY"):
        run(p.discover("杭州", "商圈", [], [], idle))
    with pytest.raises(ValueError, match="LLM_API_KEY"):
        run(p.parse_intent("问题", Settings()))


def test_demo_guard_and_budget(monkeypatch):
    mock(monkeypatch, lambda _req: pytest.fail("unexpected upstream call"))
    net = Network(city="杭州", area="商业街", exits=[point("M1", 0)], offices=[point("O1", 2)],
                  stores=[], candidates=[point("A", 1)], source="demo")
    with pytest.raises(ValueError, match="合成"):
        run(p.refresh(net, idle))
    net.source = "live"
    monkeypatch.setenv("AMAP_MAX_REQUESTS", "1")
    with pytest.raises(ValueError, match="预算"):
        run(p.refresh(net, idle))


def test_safe_errors(monkeypatch):
    mock(monkeypatch, lambda _: httpx.Response(200, json={
        "status": "0", "infocode": "10009", "info": "unit-test-private-key"}))
    with pytest.raises(ValueError, match="10009") as exc:
        run(p.discover("杭州", "商圈", [], [], idle))
    assert "private-key" not in str(exc.value)


def test_auth_error_stops_online_calls_without_substitution(monkeypatch):
    calls = []

    def handler(req):
        calls.append(req.url.path)
        return httpx.Response(200, json={"status":"0", "infocode":"10001", "info":"unit-test-private-key"})

    mock(monkeypatch, handler)
    net = Network(city="杭州", area="商圈", exits=[point("M1", 0)], offices=[point("O1", 2)],
                  stores=[], candidates=[point("A", 1)], source="live")
    for job in (p.search("杭州", "商圈"), p.detail("B1", 120, 30), p.detail(None, 120, 30),
                p.refresh(net, idle)):
        with pytest.raises(amap.AuthError) as exc:
            run(job)
        assert exc.value.code == "auth" and exc.value.infocode == "10001"
        assert "private" not in str(exc.value)
    assert calls == ["/v5/place/text", "/v5/place/detail", "/v3/geocode/regeo", "/v3/distance"]


def test_unavailable_direct_routes_keep_network_diagnostic(monkeypatch):
    mock(monkeypatch, lambda _: httpx.Response(503))
    net = Network(city="杭州", area="商圈", exits=[point("M1", 0)], offices=[point("O1", 2)],
                  stores=[], candidates=[point("A", 1)], source="live")
    with pytest.raises(amap.NetworkError):
        run(p.refresh(net, idle))


@pytest.mark.parametrize("response", [{"count": 5}, {"price": False}, {"budget": -1},
                                      {"pois": ["demo"]}, {"count": 1, "limit": 120}])
def test_llm_patch_isolated(monkeypatch, response):
    def handler(req):
        assert req.url.host == "model.example"
        assert req.headers["Authorization"] == "Bearer model-private-key"
        assert b"TEST_HIDDEN" not in req.content
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(response)}}]})
    mock(monkeypatch, handler)
    call = p.parse_intent("最多开一家，绕行2分钟", Settings(closed=["TEST_HIDDEN"]))
    if "limit" in response:
        assert run(call) == response
    else:
        with pytest.raises(ValueError, match="解析"):
            run(call)
