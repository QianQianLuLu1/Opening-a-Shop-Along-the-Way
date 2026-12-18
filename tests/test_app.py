"""End-to-end ASGI boundary checks. No port, network service or real key is used."""
import asyncio
from collections import deque
import json

import httpx
import pytest

from scripts import online_check
from server import amap, amap_config, llm_transport, main, providers
from server.sample import demo_network


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    for name in ["WEB", "JS", "SECRET", "LLM"]:
        monkeypatch.setattr(main, name, "")
    for name in ["AMAP_WEB_KEY", "AMAP_JS_KEY", "AMAP_JS_SECURITY_CODE", "LLM_API_KEY"]:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(main, "ledger", deque())
    monkeypatch.setattr(main, "sessions", amap_config.Sessions())
    monkeypatch.setattr(main, "model_sessions", amap_config.Sessions())
    monkeypatch.setattr(llm_transport, "post_chat", lambda *_: pytest.fail("unexpected model request"))
    monkeypatch.setenv("MAX_REMOTE_CALLS_PER_MINUTE", "24")
    monkeypatch.setattr(providers, "_client", lambda: pytest.fail("no external request is permitted"))


class AppClient:
    def __init__(self, base_url="http://testserver"):
        self.base_url = base_url
        self.cookies = httpx.Cookies()

    async def request(self, method, url, **kwargs):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app),
                                     base_url=self.base_url, cookies=self.cookies) as client:
            response = await client.request(method, url, **kwargs)
            self.cookies = client.cookies
            return response

    def get(self, url, **kwargs):
        return asyncio.run(self.request("GET", url, **kwargs))

    def post(self, url, **kwargs):
        return asyncio.run(self.request("POST", url, **kwargs))

    def delete(self, url, **kwargs):
        return asyncio.run(self.request("DELETE", url, **kwargs))


@pytest.fixture
def client():
    return AppClient()


@pytest.fixture
def case(client):
    body = client.get("/api/demo").json()
    return {"network":body["network"], "settings":body["settings"]}


@pytest.mark.parametrize("strategy", ["coverage", "balanced"])
def test_existing_only_plan(client, case, strategy):
    case["settings"]["strategy"] = strategy
    chat = client.post("/api/chat", json={**case, "text": "最多开 0 家"}).json()
    assert chat["settings"]["count"] == 0
    case["settings"] = chat["settings"]
    result = client.post("/api/simulate", json=case).json()
    assert result == chat["result"]
    assert result["existing"] == 7 and result["inspections"] == []
    assert len(result["singles"]) == len(case["network"]["candidates"])
    for key in ("best", "balanced", "baseline"):
        assert result[key]["ids"] == []
        assert result[key]["gain"] == result[key]["rent"] == 0
    report = client.post("/api/report", json=case).json()["markdown"]
    for text in (chat["text"], report):
        assert "已有门店覆盖 7" in text and "新增月租 0 元" in text
        assert "请核查预算" not in text
    assert not any("没有可确认新增覆盖" in line for line in result["warnings"])
    case["settings"].update(count=2, budget=0)
    assert any("没有可确认新增覆盖" in line for line in client.post("/api/simulate", json=case).json()["warnings"])


def _live(monkeypatch):
    monkeypatch.setattr(main, "WEB", "private-web-value")
    monkeypatch.setattr(main, "SECRET", "private-js-value")
    monkeypatch.setattr(main, "JS", "public-id")


def test_status_only_returns_public_identifier(monkeypatch, client):
    assert not client.get("/api/status").json()["live"]
    _live(monkeypatch)
    monkeypatch.setattr(main, "LLM", "private-model-value")
    response = client.get("/api/status")
    assert response.json()["live"] and response.json()["jsKey"] == "public-id"
    assert "private-" not in response.text
    assert response.headers["cache-control"] == "no-store"


KEYS = {"webKey": "private-web", "jsKey": "public-js", "securityCode": "private-security"}
CONFIG = "/api/amap/config"
LOOKUP = {"city": "杭州", "keywords": "钱江新城"}


def _configure(client, **changes):
    response = client.post(CONFIG, json={**KEYS, "storage": "browser", **changes})
    assert response.status_code == 200 and "private-" not in response.text
    return {"X-AMap-Revision": response.json()["amap"]["revision"]}


def test_session_settings_are_private_and_reversible(monkeypatch):
    browser = AppClient("https://testserver")
    _live(monkeypatch)
    monkeypatch.setenv("AMAP_QPS", "7")
    monkeypatch.setenv("AMAP_MAX_REQUESTS", "42")
    defaults = browser.get("/api/status").json()
    assert defaults["amap"]["source"] == "env"
    assert defaults["amap"]["options"]["qps"] == 7
    saved = browser.post(CONFIG, json={**KEYS, "storage": "browser", "options": {"radius": 2300}})
    cookie = saved.headers["set-cookie"].lower()
    assert all(part in cookie for part in ["httponly", "secure", "samesite=strict"])
    assert "max-age" not in cookie and "private-" not in saved.text + cookie
    assert saved.headers["cache-control"] == "no-store"
    state = browser.get("/api/status").json()
    assert state == saved.json() and state["jsKey"] == KEYS["jsKey"]
    assert state["amap"]["source"] == "session" and state["amap"]["missing"] == []
    assert state["amap"]["options"]["radius"] == 2300 and state["amap"]["options"]["maxRequests"] == 42
    assert state["amap"]["revision"] != defaults["amap"]["revision"]
    assert AppClient().get("/api/status").json() == defaults
    update = browser.post(CONFIG, json={"options": {"qps": 5}}).json()
    assert update["amap"]["revision"] != state["amap"]["revision"]
    assert update["amap"]["options"]["qps"] == 5 and update["jsKey"] == state["jsKey"]
    assert browser.delete(CONFIG, headers={"Origin": "https://elsewhere.example"}).status_code == 403
    assert browser.get("/api/status").json() == update
    assert browser.delete(CONFIG).json() == defaults
    assert not browser.cookies and browser.get("/api/status").json() == defaults
    assert not main.ledger


def test_config_missing_invalid_and_partial_credentials(client):
    status = client.get("/api/status").json()
    assert status["amap"]["source"] == "none" and status["amap"]["missing"] == list(KEYS)
    result = client.post(CONFIG, json={})
    assert result.json()["code"] == "config" and "Web 服务 Key" in result.json()["detail"]
    _configure(client)
    state = client.get("/api/status").json()
    for body, field in [
        ({"webKey": "private-new"}, "jsKey"),
        ({**KEYS, "securityCode": "private-invalid?"}, "securityCode"),
        ({**KEYS, "jsKey": KEYS["webKey"]}, "jsKey"),
        ({"options": {"radius": 2501}}, "radius"),
        ({"options": {"qps": True}}, "qps"),
    ]:
        response = client.post(CONFIG, json=body)
        assert response.is_error and response.json()["field"] == field
        assert "private-" not in response.text
        assert client.get("/api/status").json() == state
    assert client.post(CONFIG, json=KEYS, headers={"Origin":"https://elsewhere.example"}).status_code == 403
    assert client.post("/api/analyze", json={"source":"live", "centerPoiId":"xx|yy"}).status_code == 422
    assert not main.ledger


def test_stale_revision_and_expired_cookie_never_consume_env_quota(monkeypatch, client, case):
    _live(monkeypatch)
    old = _configure(client)
    current = _configure(client, webKey="private-new")
    assert client.delete(CONFIG, headers=old).json()["code"] == "config"
    assert client.get("/api/status").json()["amap"]["revision"] == current["X-AMap-Revision"]
    endpoints = {
        "/api/amap/test": {"city":"杭州", "area":"钱江新城"},
        "/api/amap/search": LOOKUP,
        "/api/amap/detail": {"lng":120, "lat":30},
        "/api/analyze": {"source":"live"},
        "/api/route": {"points":case["network"]["candidates"][:2]},
        "/api/trip": {"points":case["network"]["candidates"][:2]},
    }
    for path, body in endpoints.items():
        response = client.post(path, json=body, headers=old)
        assert response.status_code == 503 and response.json()["code"] == "config"
    assert client.post("/api/amap/search", json=LOOKUP).json()["code"] == "config"
    monkeypatch.setattr(amap_config, "IDLE_SECONDS", 0)
    expired = client.post("/api/amap/search", json=LOOKUP, headers=current)
    assert expired.json()["code"] == "config" and "过期" in expired.json()["detail"]
    assert client.get("/_AMapService/v3/geocode/regeo?key=public-id").status_code == 503
    assert client.get("/api/status").json()["amap"]["source"] == "env"
    assert client.post("/api/amap/search", json=LOOKUP, headers=current).json()["code"] == "config"
    assert not main.ledger


def test_session_isolation_across_overlapping_web_requests_and_js_proxy(monkeypatch, caplog):
    clients = [AppClient(), AppClient()]
    headers = [_configure(client, webKey=f"private-web-{i}", securityCode=f"private-security-{i}",
                          options={"qps": i + 1}) for i, client in enumerate(clients)]
    qps = []
    async def pace(limit):
        qps.append(limit)
        await asyncio.sleep(0)
    async def upstream(req):
        await asyncio.sleep(0)
        config = amap_config.current()
        params = req.url.params
        if req.url.path == "/v5/place/text":
            assert params["key"] == config.web == f"private-web-{params['keywords']}"
            return httpx.Response(200, json={"status":"1", "pois":[{"name":"地标", "location":"120,30", "id":"A1"}]})
        assert params["key"] == KEYS["jsKey"] and params["jscode"] == f"private-security-{params['check']}"
        expected = "webapi.amap.com" if req.url.path == "/v4/map/styles" else "restapi.amap.com"
        assert req.url.host == expected
        return httpx.Response(200, json={"status":"1"})
    monkeypatch.setattr(amap, "_pace", pace)
    monkeypatch.setattr(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    async def run():
        return await asyncio.gather(*(client.request("POST", "/api/amap/search", headers=headers[i],
                json={**LOOKUP, "keywords": str(i)}) for i, client in enumerate(clients)))
    caplog.set_level("INFO", logger="httpx")
    results = asyncio.run(run())
    assert all(r.json()["items"][0]["poiId"] == "A1" for r in results)
    assert sorted(qps) == [1, 2]
    for i, client in enumerate(clients):
        assert client.post("/api/amap/test", headers=headers[i], json={"city":"杭州", "area":str(i)}).json() == {"ok":True}
        assert client.get("/_AMapService/v3/geocode/regeo?key=other").status_code == 403
        for path in ["v3/geocode/regeo", "v4/map/styles"]:
            proxy = client.get(f"/_AMapService/{path}?key=public-js&check={i}&jscode=ignored")
            assert proxy.json()["status"] == "1" and proxy.headers["cache-control"] == "no-store"
    assert "private-" not in caplog.text


def test_js_proxy_retries_a_failed_connection_once(monkeypatch, client):
    _configure(client)
    attempts = 0
    def upstream(req):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise httpx.ConnectTimeout("private-url", request=req)
        return httpx.Response(200, json={"info":"OK"})
    monkeypatch.setattr(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    result = client.get("/_AMapService/v3/geocode/regeo?key=public-js&callback=jsonp_1234")
    assert result.text == 'jsonp_1234({"info":"OK"});' and attempts == 2


@pytest.mark.parametrize("mime", ["application/json;charset=utf-8", "application/octet-stream"])
def test_proxy_serves_only_verified_sdk_jsonp(monkeypatch, client, mime):
    _configure(client)
    path = "/_AMapService/v3/geocode/regeo"
    params = {"key": KEYS["jsKey"], "callback": "jsonp_123_456_"}
    payload = 'jsonp_123_456_({"info":"OK","address":"测试"});'
    def upstream(req):
        assert req.url.params["jscode"] == KEYS["securityCode"]
        return httpx.Response(200, text=payload, headers={"content-type": mime})
    monkeypatch.setattr(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    result = client.get(path, params=params)
    assert result.headers["content-type"].startswith("application/javascript")
    assert result.headers["x-content-type-options"] == "nosniff"
    assert result.headers["cache-control"] == "no-store"
    assert result.text.startswith(params["callback"] + "(") and result.text.endswith(");")
    assert json.loads(result.text.split("(", 1)[1][:-2])["address"] == "测试"
    for payload in ['other({"info":"OK"})', 'jsonp_123_456_({});unexpected()', '{"jscode":"private-security"}']:
        invalid = client.get(path, params=params)
        assert invalid.status_code == 502 and "private-" not in invalid.text
    assert client.get(path, params={**params, "callback":"bad();other"}).status_code == 400


@pytest.mark.parametrize("infocode, code", [
    ("10001","auth"), ("10009","auth"), ("10012","auth"), ("10041","auth"),
    ("10003","quota"), ("10016","network"), ("20801","data"),
])
def test_http_and_stream_preserve_error_category(monkeypatch, client, infocode, code):
    headers = _configure(client)
    def upstream(req):
        assert req.url.path == "/v5/place/detail" and req.url.params["key"] == KEYS["webKey"]
        return httpx.Response(200, json={"status":"0", "infocode":infocode, "info": "private-upstream-message"})
    async def skip_pacing(_limit):
        pass
    monkeypatch.setattr(amap, "_pace", skip_pacing)
    monkeypatch.setattr(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    detail = client.post("/api/amap/detail", json={"poiId":"A1", "lng":120, "lat":30}, headers=headers)
    assert detail.is_error and detail.json()["code"] == code and detail.json()["infocode"] == infocode
    if code == "auth":
        assert detail.json()["field"] == "webKey"
    response = client.post("/api/analyze", json={"source":"live", "centerPoiId":"A1"}, headers=headers)
    events = [json.loads(line) for line in response.iter_lines()]
    assert all("data" not in event for event in events)
    assert events[-1]["error"] == detail.json()["detail"] and events[-1]["code"] == code
    assert "private-" not in detail.text + response.text


def test_streamed_demo_refreshes_matrix_and_rejects_source_mismatch(client, case):
    case["network"]["times"] = {}
    response = client.post("/api/analyze", json=case)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/x-ndjson")
    events = [json.loads(line) for line in response.iter_lines()]
    assert all("stage" in e for e in events[:-1]) and len(events) >= 2
    assert events[-1]["data"]["result"]["best"]["ids"] == ["B", "C"]
    assert events[-1]["data"]["network"]["times"]["M3"]["O8"] == 223
    assert client.post("/api/analyze", json={**case,"source":"live"}).status_code == 400
    assert client.post("/api/analyze", json={"source":"live"}).status_code == 503


def test_live_error_does_not_become_demo(monkeypatch, client):
    _live(monkeypatch)
    async def failed(*_args):
        raise RuntimeError("private-provider-message")
    monkeypatch.setattr(providers, "discover", failed)
    response = client.post("/api/analyze", json={"source":"live"})
    events = [json.loads(line) for line in response.iter_lines()]
    assert events[-1]["error"] and all("data" not in e for e in events)
    assert "private-provider-message" not in response.text


def test_chat_multiturn_reuses_constraints_and_resets(client, case):
    for text, result in [("关闭 M2 出口", ["A", "C"]), ("排除 C 点", None),
                         ("只开一家", None), ("恢复默认条件", ["B", "C"])]:
        reply = client.post("/api/chat", json={**case, "text":text}).json()
        case["settings"] = reply["settings"]
        if result is not None:
            assert reply["result"]["best"]["ids"] == result
        if text == "只开一家":
            assert case["settings"]["closed"] == ["M2"]
            assert case["settings"]["exclude"] == ["C"]
            assert len(reply["result"]["best"]["ids"]) == 1
    assert case["settings"]["closed"] == case["settings"]["exclude"] == []
    assert client.post("/api/chat", json={**case,"text":"开五家"}).status_code == 422


def test_llm_failure_still_recalculates(monkeypatch, client, case):
    async def failed(*_args):
        raise TimeoutError
    monkeypatch.setattr(main, "LLM", "mock")
    monkeypatch.setattr(providers, "parse_intent", failed)
    reply = client.post("/api/chat", json={**case,"text":"绕行上限改为2分钟"}).json()
    assert "本地规则" in reply["text"] and reply["settings"]["limit"] == 120
    assert reply["result"]["best"]["ids"] == ["A", "H"]


LLM_CONFIG = "/api/llm/config"
MODEL = {"apiKey": "private-model-key", "baseUrl": "https://model.example/v1", "model": "vendor/model-A"}


def test_model_session_independent_of_map_and_other_browsers(monkeypatch):
    browser = AppClient("https://testserver")
    monkeypatch.setattr(main, "LLM", "private-environment-key")
    monkeypatch.setenv("LLM_MODEL", "default-model")
    initial = browser.get("/api/status").json()
    assert initial["llmConfig"]["source"] == "env"
    saved = browser.post(LLM_CONFIG, json={**MODEL, "storage": "browser"})
    assert saved.status_code == 200 and "private-" not in saved.text
    cookie = saved.headers["set-cookie"].lower()
    assert all(flag in cookie for flag in ("httponly", "samesite=strict", "secure"))
    assert "max-age" not in cookie and "private-" not in cookie
    status = browser.get("/api/status")
    assert "private-" not in status.text and status.headers["cache-control"] == "no-store"
    config = status.json()["llmConfig"]
    assert config["source"] == "session" and config["baseUrl"] == MODEL["baseUrl"]
    assert status.json()["llm"] and status.json()["model"] == MODEL["model"]
    assert AppClient().get("/api/status").json() == initial
    assert browser.post(CONFIG, json={**KEYS, "storage": "browser"}).json()["llmConfig"] == config
    assert browser.delete(CONFIG).json()["llmConfig"] == config
    amap = browser.post(CONFIG, json={**KEYS, "storage": "browser"}).json()["amap"]
    cleared = browser.delete(LLM_CONFIG, headers={"X-LLM-Revision": config["revision"]})
    assert cleared.json()["llmConfig"] == initial["llmConfig"]
    status = browser.get("/api/status").json()
    assert status["model"] == "default-model" and status["amap"] == amap
    assert not main.ledger


def test_probe_does_not_replace_active_model_and_chat_uses_session(monkeypatch, client, case):
    calls = []

    async def provider(url, key, payload):
        calls.append((url, key, payload["model"]))
        assert "candidates" not in str(payload)
        content = json.dumps({"count": 1})
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"choices": [{"message": {"content": content}}]})

    monkeypatch.setattr(llm_transport, "post_chat", provider)
    active = client.post(LLM_CONFIG, json={**MODEL, "storage": "browser"}).json()["llmConfig"]
    headers = {"X-LLM-Revision": active["revision"]}
    other = {"apiKey": "private-probe", "baseUrl": "https://other.example/v2/", "model": "next"}
    assert client.post("/api/llm/test", json=other, headers=headers).json() == {"ok": True}
    assert client.get("/api/status").json()["llmConfig"] == active
    assert client.post("/api/llm/test", json={}, headers=headers).json() == {"ok": True}
    reply = client.post("/api/chat", json={**case, "text": "采用小规模扩张计划"}, headers=headers)
    assert reply.json()["settings"]["count"] == 1 and "private-" not in reply.text
    client.post("/api/chat", json={**case, "text": "C 店排队 15 秒"}, headers=headers)
    assert calls == [("https://other.example/v2", "private-probe", "next"),
                     (MODEL["baseUrl"], MODEL["apiKey"], MODEL["model"]),
                     (MODEL["baseUrl"], MODEL["apiKey"], MODEL["model"])]
    assert len(main.ledger) == 3


def test_model_revision_expiry_and_redaction(monkeypatch, client, case):
    monkeypatch.setattr(main, "LLM", "private-fallback")
    first = client.post(LLM_CONFIG, json={**MODEL, "storage": "browser"}).json()["llmConfig"]
    old = {"X-LLM-Revision": first["revision"]}
    current = client.post(LLM_CONFIG, json={**MODEL, "model": "new-model", "storage": "browser"}, headers=old).json()["llmConfig"]
    headers = {"X-LLM-Revision": current["revision"]}
    for body in ({"baseUrl": "https://other.example"}, {**MODEL, "apiKey": "private-\nvalue"},
                 {**MODEL, "baseUrl": "http://127.0.0.1/v1"}, {**MODEL, "private-name": True},
                 {**MODEL, "model": MODEL["apiKey"]}, {**MODEL, "baseUrl": "https://x.example/v1?key=private-value"}):
        for url in (LLM_CONFIG, "/api/llm/test"):
            error = client.post(url, json=body, headers=headers)
            assert error.status_code == 422 and "private-" not in error.text
    assert client.delete(LLM_CONFIG, headers=old).status_code == 409
    assert client.post(LLM_CONFIG, json={**MODEL, "storage": "browser"}, headers=old).status_code == 409
    assert client.post("/api/llm/test", json={}, headers=old).status_code == 409
    assert client.get("/api/status").json()["llmConfig"] == current
    for rev in (old, headers):
        if rev == headers:
            monkeypatch.setattr(amap_config, "IDLE_SECONDS", 0)
        answer = client.post("/api/chat", json={**case, "text":"最多开一家"}, headers=rev).json()
        assert answer["settings"]["count"] == 1 and answer["modelChanged"] and "本地规则" in answer["text"]
    assert not main.ledger


@pytest.mark.parametrize("failure, message", [(401, "API Key"), (429, "限流"), (500, "服务"),
                                              ("timeout", "超时"), ("malformed", "解析")])
def test_probe_error_preserves_model_and_hides_upstream_details(monkeypatch, client, failure, message):
    async def provider(url, key, payload):
        if failure == "timeout":
            raise httpx.ReadTimeout("private-timeout")
        return httpx.Response(failure if isinstance(failure, int) else 200, text="private-trace",
                              request=httpx.Request("POST", url))

    monkeypatch.setattr(llm_transport, "post_chat", provider)
    active = client.post(LLM_CONFIG, json={**MODEL, "storage": "browser"}).json()["llmConfig"]
    response = client.post("/api/llm/test", json={}, headers={"X-LLM-Revision": active["revision"]})
    assert response.is_error and "private-" not in response.text and message in response.json()["detail"]
    assert client.get("/api/status").json()["llmConfig"] == active


def test_simulate_matches_report_and_stays_stateless(client, case):
    case["settings"].update(budget=30000, exclude=["A"], rents={"B":29000}, orders=100)
    result = client.post("/api/simulate", json=case).json()
    assert result["best"]["ids"] == ["B"] and result["best"]["rent"] == 29000
    assert all("A" not in p["ids"] for p in result["plans"] + result["stability"])
    report = client.post("/api/report", json=case).json()["markdown"]
    assert "29,000" in report and "100 单" in report and "现场核验" in report
    assert client.get("/api/demo").json()["result"]["best"]["rent"] == 57000


def test_live_export_omits_place_names_and_geometry(client, case):
    case["network"]["source"] = "live"
    case["network"]["candidates"][1]["name"] = "private-place"
    output = client.post("/api/report", json=case).json()["markdown"]
    assert "private-place" not in output and "杭州" not in output and "M1-O" not in output
    assert "门槛" in output and "现场核验" in output


def test_validation_and_content_boundaries(client, case):
    assert client.post("/api/simulate", data={"settings":"x"}).status_code == 415
    assert client.post("/api/simulate", json=case, headers={"Origin":"https://different.example"}).status_code == 403
    assert client.post("/api/simulate", json={"ignored":"x" * 1_000_001}).status_code == 413
    case["settings"]["limit"] = -1
    assert client.post("/api/simulate", json=case).status_code == 422
    assert client.post("/api/route", json={"points":[]}).status_code == 422
    assert client.post("/api/trip", json={"points":[]}).status_code == 422


def test_route_and_trip_use_application_budget(client, monkeypatch, case):
    _live(monkeypatch)
    async def route(points):
        assert len(points) == 3
        return {"seconds":300}
    async def trip(points):
        assert len(points) == 2
        return "https://uri.amap.com/test"
    monkeypatch.setenv("MAX_REMOTE_CALLS_PER_MINUTE", "2")
    monkeypatch.setattr(providers, "route", route)
    monkeypatch.setattr(providers, "trip", trip)
    points = case["network"]["candidates"]
    assert client.post("/api/route", json={"points":points[:3]}).json()["seconds"] == 300
    assert client.post("/api/trip", json={"points":points[:2]}).json()["url"].startswith("https://uri.amap.com")
    assert client.post("/api/trip", json={"points":points[:2]}).status_code == 429


def test_missing_credentials_skip_online_run(capsys):
    assert asyncio.run(online_check.run()) == 2
    assert "AMAP_WEB_KEY" in capsys.readouterr().out
    assert not main.ledger


@pytest.mark.parametrize("failure", [amap.AuthError, amap.QuotaError])
def test_cross_city_check_stops_on_account_failure(monkeypatch, capsys, failure):
    _live(monkeypatch)
    visited = []
    async def discover(city, area, *_):
        visited.append((city, area))
        raise failure("private-message")
    monkeypatch.setattr(providers, "discover", discover)
    assert asyncio.run(online_check.run()) == 1
    console = capsys.readouterr().out
    assert visited == [online_check.LOCATIONS[0]]
    assert "停止联网验收" in console and "private-" not in console


@pytest.mark.parametrize("mcp", [True,False])
def test_cross_city_check_status_only(monkeypatch, capsys, mcp):
    _live(monkeypatch)
    visited = []
    async def discover(city, area, stores, candidates, progress, options, center, industry, preview, supplement=False):
        assert not stores and not candidates and not supplement
        visited.append((city, area))
        test_net = demo_network()
        test_net.candidates[1].name = "private-candidate"
        sample = test_net.model_copy(update={
            "source":"live", "city":city, "area":area,
            "sampled":{p.id:["competition","商务园区","公交站"] for p in test_net.candidates},
            "tools":["Web · v5/place/around", "Web · v3/distance", "MCP · maps_search_detail"],
        })
        await preview(sample)
        return sample
    async def route(points, compare_direct=False):
        assert len(points) == 3 and compare_direct
        return {"path":[[1,2],[3,4]],"seconds":30,"meters":20,"tools":["Web · v5/direction/walking"],
                "direct":{"path":[[1,2],[3,4]]},"legs":[{"path":[[1,2],[2,3]]},{"path":[[2,3],[3,4]]}],
                "mcpFirstLegSeconds":15 if mcp else None}
    monkeypatch.setattr(providers, "discover", discover)
    monkeypatch.setattr(providers, "route", route)
    assert asyncio.run(online_check.run()) == (0 if mcp else 1)
    console = capsys.readouterr().out
    assert "private-" not in console and "M1-O" not in console and "120." not in console
    assert visited == list(online_check.LOCATIONS)
    assert ("通过 4 / 4" if mcp else "通过 0 / 4") in console
    assert "首份覆盖" in console and "周边核验 24/24" in console
