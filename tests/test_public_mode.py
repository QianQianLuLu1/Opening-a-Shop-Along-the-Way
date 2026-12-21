"""Public deployments isolate visitors and never use the operator's credentials."""
from collections import deque

import httpx
import pytest

from server import amap, amap_config, key_store, llm_config, llm_transport, main, providers
from server.models import Settings

pytestmark = pytest.mark.anyio
AMAP = "/api/amap/config"
LLM = "/api/llm/config"
PROXY = "/_AMapService/v3/geocode/regeo"
KEYS = {"webKey": "private-web", "jsKey": "public-js", "securityCode": "private-security"}
MODEL = {"apiKey": "private-model", "baseUrl": "https://model.example/v1", "model": "model-a"}


@pytest.fixture
def anyio_backend():
    return "asyncio"


def browser():
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="https://workbench.example")


@pytest.fixture
def public_app(monkeypatch):
    # Fail even on a read, or a write that would leave identical file contents.
    key_store.replace_all({**KEYS, "jsKey": "disk-js"}, {**MODEL, "model": "disk-model"})
    path = key_store.store_path()
    before = path.read_bytes()
    monkeypatch.setattr(key_store, "store_path", lambda: pytest.fail("accessed local credentials"))
    for module in (main, amap_config, llm_config):
        monkeypatch.setattr(module, "PUBLIC_MODE", True)
    for attr, key in (("WEB", "AMAP_WEB_KEY"), ("JS", "AMAP_JS_KEY"),
                      ("SECRET", "AMAP_JS_SECURITY_CODE"), ("LLM", "LLM_API_KEY")):
        monkeypatch.setattr(main, attr, "env-" + attr)
        monkeypatch.setenv(key, "env-" + attr)
    monkeypatch.setenv("LLM_BASE_URL", "https://operator.example/v1")
    monkeypatch.setenv("LLM_MODEL", "operator-model")
    monkeypatch.setenv("MAX_REMOTE_CALLS_PER_MINUTE", "24")
    monkeypatch.setattr(main, "ledger", deque())
    monkeypatch.setattr(main, "sessions", amap_config.Sessions())
    monkeypatch.setattr(main, "model_sessions", amap_config.Sessions())
    monkeypatch.setattr(providers, "_client", lambda: pytest.fail("unexpected remote call"))
    monkeypatch.setattr(llm_transport, "post_chat", lambda *_: pytest.fail("unexpected model call"))
    yield
    assert path.read_bytes() == before


def assert_empty(response):
    data = response.json()
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    assert data["publicMode"] and not data["live"] and not data["jsKey"] and not data["llm"]
    for group in ("amap", "llmConfig"):
        assert data[group]["source"] == "none" and data[group]["persisted"] is False


async def test_no_operator_credentials_or_migrations(public_app):
    assert not amap_config.current().web
    with pytest.raises(amap.ProviderError, match="LLM_API_KEY"):
        await providers.parse_intent("最多开一家", Settings())
    async with browser() as client:
        assert_empty(await client.get("/api/status"))
        assert (await client.get("/api/demo")).json()["network"]["source"] == "demo"
        assert (await client.post("/api/analyze", json={"source": "live"})).status_code == 503
        assert (await client.post("/api/llm/test", json={})).status_code == 503
        assert (await client.get(PROXY, params={"key": "env-JS"})).status_code == 403
        blocked = [
            ("/api/storage/export", {}),
            ("/api/storage/mode", {"mode": "local", "amap": KEYS, "llm": MODEL}),
            ("/api/storage/mode", {"mode": "browser"}),
        ]
        for storage in ("local", "browser"):
            blocked.append((AMAP, {**KEYS, "storage": storage}))
            blocked.append((LLM, {**MODEL, "storage": storage}))
        for path, payload in blocked:
            denied = await client.post(path, json=payload)
            assert denied.status_code == 403 and "private-" not in denied.text
        assert_empty(await client.get("/api/status"))
        assert not main.ledger


async def test_visitor_sessions_and_clear_are_independent(public_app):
    async with browser() as alice, browser() as bob:
        # Missing storage is session-only. Browser opt-in uses the same server contract.
        saved = await alice.post(AMAP, json=KEYS)
        model = await alice.post(LLM, json=MODEL)
        for response, group in [(saved, "amap"), (model, "llmConfig")]:
            assert response.status_code == 200 and "private-" not in response.text
            assert response.json()[group]["source"] == "session"
            assert response.json()[group]["persisted"] is False
            cookie = response.headers["set-cookie"].lower()
            assert all(flag in cookie for flag in ("secure", "httponly", "samesite=strict"))
        assert saved.json()["publicMode"] is True
        assert_empty(await bob.get("/api/status"))
        await bob.post(AMAP, json={**KEYS, "storage": "session", "jsKey": "bob-js"})
        await bob.post(LLM, json={**MODEL, "storage": "session", "model": "bob-model"})
        other = (await bob.get("/api/status")).json()
        assert other["jsKey"] == "bob-js" and other["model"] == "bob-model"
        current = (await alice.get("/api/status")).json()
        assert current["jsKey"] == KEYS["jsKey"] and current["model"] == MODEL["model"]
        assert (await alice.post("/api/storage/export", json={})).status_code == 403
        wrong = {"X-LLM-Revision": other["llmConfig"]["revision"]}
        assert (await alice.delete(LLM, headers=wrong)).status_code == 409
        cleared = (await alice.delete(AMAP, headers={"X-AMap-Revision": current["amap"]["revision"]})).json()
        assert cleared["publicMode"] and not cleared["live"] and cleared["llm"]
        headers = {"X-LLM-Revision": current["llmConfig"]["revision"]}
        assert (await alice.delete(LLM, headers=headers)).json()["llmConfig"]["source"] == "none"
        assert_empty(await alice.get("/api/status"))
        assert (await bob.get("/api/status")).json() == other


@pytest.mark.parametrize("path,payload,group,header,cookie,conflict", [
    (AMAP, KEYS, "amap", "X-AMap-Revision", amap_config.COOKIE, 503),
    (LLM, MODEL, "llmConfig", "X-LLM-Revision", llm_config.COOKIE, 409),
])
async def test_delete_expired_session_is_idempotent(public_app, monkeypatch, path, payload,
                                                    group, header, cookie, conflict):
    async with browser() as client:
        previous = (await client.post(path, json=payload)).json()[group]["revision"]
        stale = {header: previous}
        active = (await client.post(path, json=payload, headers=stale)).json()[group]
        assert active["revision"] != previous
        for headers in ({}, stale):
            assert (await client.delete(path, headers=headers)).status_code == conflict
            assert (await client.get("/api/status")).json()[group] == active
        monkeypatch.setattr(amap_config, "IDLE_SECONDS", 0)
        assert cookie in client.cookies
        # First request has a stale cookie. A retry from the same tab has no cookie.
        for _ in range(2):
            cleared = await client.delete(path, headers=stale)
            assert cleared.status_code == 200 and cleared.json()[group]["source"] == "none"
            assert "max-age=0" in cleared.headers["set-cookie"].lower() and cookie not in client.cookies
        assert_empty(await client.get("/api/status"))


async def test_visitor_upstreams_revisions_and_expiry(public_app, monkeypatch):
    calls = []

    async def model(url, key, payload):
        calls.append((url, key, payload["model"]))
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"choices": [{"message": {"content": '{"count": 1}'}}]})

    def upstream(request):
        assert request.url.host == "restapi.amap.com"
        assert request.url.params["jscode"] == KEYS["securityCode"]
        return httpx.Response(200, json={"status": "1"})

    async def search(city, area):
        assert amap_config.current().web == KEYS["webKey"]
        return []

    monkeypatch.setattr(llm_transport, "post_chat", model)
    monkeypatch.setattr(providers, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(upstream)))
    monkeypatch.setattr(providers, "search", search)
    async with browser() as alice, browser() as bob:
        await alice.post(AMAP, json={**KEYS, "storage": "session"})
        await alice.post(LLM, json={**MODEL, "storage": "session"})
        status = (await alice.get("/api/status")).json()
        headers = {"X-LLM-Revision": status["llmConfig"]["revision"],
                   "X-AMap-Revision": status["amap"]["revision"]}
        params = {"key": KEYS["jsKey"]}
        assert (await bob.get(PROXY, params=params)).status_code == 403
        assert (await alice.get(PROXY, params=params)).json() == {"status": "1"}
        lookup = {"city": "杭州", "area": "钱江新城"}
        assert (await alice.post("/api/amap/test", json=lookup, headers=headers)).json() == {"ok": True}
        assert (await bob.post("/api/amap/test", json=lookup, headers=headers)).status_code == 503
        test = "/api/llm/test"
        probe = {**MODEL, "apiKey": "private-probe"}
        invalid = {**probe, "baseUrl": "https://127.0.0.1/v1"}
        assert (await alice.post(test, json=invalid, headers=headers)).status_code == 422
        assert (await bob.post(test, json={}, headers=headers)).status_code == 409
        for item in (probe, {}):
            assert (await alice.post(test, json=item, headers=headers)).json() == {"ok": True}
        assert calls == [(MODEL["baseUrl"], key, MODEL["model"]) for key in (probe["apiKey"], MODEL["apiKey"])]
        monkeypatch.setenv("MAX_REMOTE_CALLS_PER_MINUTE", "3")
        assert (await alice.post(test, json={}, headers=headers)).status_code == 429
        monkeypatch.setattr(amap_config, "IDLE_SECONDS", 0)
        assert (await alice.post(test, json={}, headers=headers)).status_code == 409
        assert (await alice.get(PROXY, params=params)).is_error
        assert_empty(await alice.get("/api/status"))
        assert not alice.cookies


async def test_private_mode_keeps_local_and_browser_contract(monkeypatch):
    monkeypatch.setattr(main, "PUBLIC_MODE", False)
    async with browser() as client:
        assert (await client.get("/api/status")).json()["publicMode"] is False
        for path, payload in ((AMAP, KEYS), (LLM, MODEL)):
            assert (await client.post(path, json={**payload, "storage": "session"})).status_code == 422
        saved = (await client.post(AMAP, json=KEYS)).json()
        assert not saved["publicMode"] and saved["amap"]["persisted"]
        assert (await client.post("/api/storage/export", json={})).json()["amap"]["webKey"] == KEYS["webKey"]
        migrated = (await client.post("/api/storage/mode", json={"mode": "browser"})).json()
        assert not migrated["amap"]["persisted"]
