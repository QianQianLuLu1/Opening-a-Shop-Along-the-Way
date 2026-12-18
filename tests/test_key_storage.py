"""Local credential file and dual-storage API checks. No real key or network is used."""
import asyncio
from collections import deque
import json
import logging
import os
import stat

import httpx
import pytest

from server import amap_config, key_store, llm_transport, main, providers

AMAP = {
    "webKey": "private-web",
    "jsKey": "public-js",
    "securityCode": "private-security",
    "options": {"radius": 1800, "exits": 4, "offices": 12, "candidates": 8,
                "competitors": 25, "rent": 25000, "qps": 3, "maxRequests": 60},
    "revision": "revision-amap",
}
LLM = {
    "apiKey": "private-model-key",
    "baseUrl": "https://model.example/v1",
    "model": "vendor/model-A",
    "revision": "revision-llm",
}


@pytest.fixture(autouse=True)
def isolated_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("SHUNLU_DATA_DIR", str(tmp_path))
    return tmp_path


@pytest.fixture(autouse=True)
def isolated_app(monkeypatch):
    for name in ["WEB", "JS", "SECRET", "LLM"]:
        monkeypatch.setattr(main, name, "")
    for name in ["AMAP_WEB_KEY", "AMAP_JS_KEY", "AMAP_JS_SECURITY_CODE", "LLM_API_KEY"]:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(main, "ledger", deque())
    monkeypatch.setattr(main, "sessions", amap_config.Sessions())
    monkeypatch.setattr(main, "model_sessions", amap_config.Sessions())
    monkeypatch.setattr(llm_transport, "post_chat", lambda *_: pytest.fail("unexpected model request"))
    monkeypatch.setattr(providers, "_client", lambda: pytest.fail("no external request is permitted"))


class Client:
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


def test_store_roundtrip_atomic_permissions(tmp_path, caplog):
    caplog.set_level(logging.WARNING, logger="server.key_store")
    assert key_store.data_dir() == tmp_path
    assert key_store.store_path() == tmp_path / "credentials.json"
    assert key_store.load_sections() == {}
    key_store.save_amap(AMAP)
    stored = json.loads(key_store.store_path().read_text("utf8"))
    assert stored["version"] == 1 and stored["amap"] == AMAP
    assert "llm" not in stored
    assert key_store.load_sections() == {"amap": AMAP}
    key_store.save_llm(LLM)
    assert key_store.load_sections() == {"amap": AMAP, "llm": LLM}
    if os.name == "posix":
        assert stat.S_IMODE(key_store.store_path().stat().st_mode) == 0o600
        assert stat.S_IMODE(tmp_path.stat().st_mode) == 0o700
    assert "private-" not in caplog.text
    leftovers = [p.name for p in tmp_path.iterdir() if p.name != "credentials.json"]
    assert leftovers == []


def test_store_corrupt_file_ignored(tmp_path, caplog):
    caplog.set_level(logging.WARNING, logger="server.key_store")
    key_store.store_path().write_text("{not json private-value", "utf8")
    assert key_store.load_sections() == {}
    assert key_store.export_sections() == {"amap": None, "llm": None}
    key_store.store_path().write_text(json.dumps(["private-list"]), "utf8")
    assert key_store.load_sections() == {}
    key_store.store_path().write_text(json.dumps({"amap": "private-string", "llm": {"apiKey": "private-keep"}}), "utf8")
    assert key_store.load_sections() == {"llm": {"apiKey": "private-keep"}}
    assert "private-" not in caplog.text
    key_store.save_amap(AMAP)
    assert key_store.load_sections()["amap"] == AMAP


def test_store_write_failure_preserves_old_file(tmp_path, monkeypatch):
    key_store.save_amap(AMAP)
    original = key_store.store_path().read_bytes()

    def fail(*_args, **_kwargs):
        raise OSError("private-error-detail")

    monkeypatch.setattr(key_store.os, "replace", fail)
    with pytest.raises(key_store.StorageError) as error:
        key_store.save_amap({**AMAP, "webKey": "private-new"})
    assert "private-" not in str(error.value)
    assert key_store.store_path().read_bytes() == original
    assert [p.name for p in tmp_path.iterdir()] == ["credentials.json"]
    with pytest.raises(key_store.StorageError):
        key_store.replace_all({**AMAP, "webKey": "private-new"}, None)
    assert key_store.store_path().read_bytes() == original


def test_store_clear_and_export(tmp_path):
    key_store.replace_all(AMAP, LLM)
    exported = key_store.export_sections()
    assert exported == {
        "amap": {k: v for k, v in AMAP.items() if k != "revision"},
        "llm": {k: v for k, v in LLM.items() if k != "revision"},
    }
    assert "revision" in key_store.load_sections()["amap"]
    exported["amap"]["options"]["radius"] = 999
    assert key_store.load_sections()["amap"]["options"]["radius"] == 1800

    key_store.clear_amap()
    assert set(key_store.load_sections()) == {"llm"}
    key_store.clear_llm()
    assert key_store.load_sections() == {}
    assert not key_store.store_path().exists()

    key_store.clear_amap()
    key_store.clear_llm()
    key_store.replace_all(None, LLM)
    assert set(key_store.load_sections()) == {"llm"}
    key_store.replace_all(None, None)
    assert not key_store.store_path().exists()
    key_store.replace_all(None, None)
    key_store.clear_all()


KEYS = {"webKey": "private-web", "jsKey": "public-js", "securityCode": "private-security"}
MODEL = {"apiKey": "private-model-key", "baseUrl": "https://model.example/v1", "model": "vendor/model-A"}


def _save_local():
    key_store.replace_all(AMAP, LLM)
    main.reset_local()


def test_status_reads_local_after_restart_cache_reset(caplog):
    caplog.set_level(logging.WARNING)
    _save_local()
    response = Client().get("/api/status")
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["live"] and body["web"] and body["jsKey"] == "public-js"
    assert body["amap"]["source"] == "local" and body["amap"]["persisted"] is True
    assert body["amap"]["revision"] == AMAP["revision"]
    assert body["amap"]["options"]["radius"] == 1800
    assert body["llmConfig"]["source"] == "local" and body["llmConfig"]["persisted"] is True
    assert body["llmConfig"]["baseUrl"] == "https://model.example/v1"
    assert body["llmConfig"]["revision"] == LLM["revision"]
    assert "private-" not in response.text
    main.reset_local()
    assert Client().get("/api/status").json() == body
    assert "private-" not in caplog.text


def test_status_ignores_invalid_local_sections(monkeypatch):
    key_store.replace_all(
        {"webKey": "private-web", "jsKey": "public-js", "securityCode": "private-security",
         "options": {"radius": 99999}, "revision": "bad"},
        {**MODEL, "baseUrl": "http://127.0.0.1/v1", "revision": "bad"},
    )
    main.reset_local()
    monkeypatch.setattr(main, "WEB", "private-env-web")
    monkeypatch.setattr(main, "JS", "public-env-js")
    monkeypatch.setattr(main, "SECRET", "private-env-secret")
    body = Client().get("/api/status").json()
    assert body["amap"]["source"] == "env" and body["amap"]["persisted"] is False
    assert body["llmConfig"]["source"] == "none" and body["llmConfig"]["persisted"] is False
    assert "private-" not in json.dumps(body)


def test_precedence_session_over_local_over_env(monkeypatch):
    monkeypatch.setattr(main, "WEB", "private-env-web")
    monkeypatch.setattr(main, "JS", "public-env-js")
    monkeypatch.setattr(main, "SECRET", "private-env-secret")
    monkeypatch.setattr(main, "LLM", "private-env-model")
    _save_local()
    browser = Client()
    local = browser.get("/api/status").json()
    assert local["amap"]["source"] == "local" and local["amap"]["persisted"] is True
    assert local["llmConfig"]["source"] == "local"
    assert browser.post("/api/amap/config", json={**KEYS, "jsKey": "session-js", "storage": "local"}).status_code == 200
    assert browser.post("/api/llm/config", json={**MODEL, "storage": "local"},
                        headers={"X-LLM-Revision": local["llmConfig"]["revision"]}).status_code == 200
    current = browser.get("/api/status").json()
    assert current["amap"]["source"] == "session" and current["amap"]["persisted"] is True
    assert current["llmConfig"]["source"] == "session" and current["llmConfig"]["persisted"] is True
    assert current["jsKey"] == "session-js"
    fresh = Client().get("/api/status").json()
    assert fresh["amap"]["source"] == "local" and fresh["jsKey"] == "session-js"
    key_store.clear_all()
    main.reset_local()
    assert Client().get("/api/status").json()["amap"]["source"] == "env"


def test_status_never_returns_secret_keys():
    _save_local()
    response = Client().get("/api/status")
    body = response.json()
    assert body["jsKey"] == "public-js"
    for secret in ("private-web", "private-security", "private-model-key"):
        assert secret not in response.text
        assert secret not in json.dumps(body)
    assert body["llm"] and body["model"] == "vendor/model-A"


def test_default_config_persists_locally_across_browsers_and_restarts(monkeypatch):
    monkeypatch.setattr(main, "WEB", "private-env-web")
    monkeypatch.setattr(main, "JS", "public-env-js")
    monkeypatch.setattr(main, "SECRET", "private-env-secret")
    browser = Client()
    saved = browser.post("/api/amap/config", json=KEYS)
    assert saved.status_code == 200 and "private-" not in saved.text
    amap = saved.json()["amap"]
    assert amap["source"] == "session" and amap["persisted"] is True
    stored = json.loads(key_store.store_path().read_text("utf8"))
    assert stored["amap"]["revision"] == amap["revision"]
    assert stored["amap"]["webKey"] == KEYS["webKey"]
    assert stored["amap"]["options"] == amap["options"]

    model = browser.post("/api/llm/config", json=MODEL)
    assert model.status_code == 200 and "private-" not in model.text
    info = model.json()["llmConfig"]
    assert info["source"] == "session" and info["persisted"] is True
    stored = json.loads(key_store.store_path().read_text("utf8"))
    assert stored["llm"]["revision"] == info["revision"]
    assert stored["amap"]["revision"] == amap["revision"]

    main.reset_local()
    fresh = Client()
    status = fresh.get("/api/status")
    body = status.json()
    assert body["live"] and body["jsKey"] == KEYS["jsKey"]
    assert body["amap"]["source"] == "local" and body["amap"]["persisted"] is True
    assert body["amap"]["revision"] == amap["revision"]
    assert body["llmConfig"]["source"] == "local" and body["llmConfig"]["persisted"] is True
    assert body["llmConfig"]["baseUrl"] == MODEL["baseUrl"]
    assert body["llmConfig"]["revision"] == info["revision"]
    assert "private-" not in status.text

    updated = fresh.post("/api/amap/config", json={"options": {"radius": 2100}},
                         headers={"X-AMap-Revision": amap["revision"]})
    assert updated.status_code == 200 and updated.json()["amap"]["options"]["radius"] == 2100
    assert fresh.post("/api/amap/config", json={"options": {"radius": 2000}},
                      headers={"X-AMap-Revision": amap["revision"]}).status_code == 503
    assert not main.ledger


def test_browser_storage_never_writes_disk():
    browser = Client()
    saved = browser.post("/api/amap/config", json={**KEYS, "storage": "browser"})
    assert saved.status_code == 200 and "private-" not in saved.text
    assert saved.json()["amap"]["source"] == "session" and saved.json()["amap"]["persisted"] is False
    assert not key_store.store_path().exists()
    assert browser.get("/api/status").json()["amap"]["source"] == "session"
    fresh = Client().get("/api/status").json()
    assert fresh["amap"]["source"] == "none" and fresh["live"] is False
    assert fresh["amap"]["persisted"] is False
    model = browser.post("/api/llm/config", json={**MODEL, "storage": "browser"})
    assert model.status_code == 200 and model.json()["llmConfig"]["persisted"] is False
    assert not key_store.store_path().exists()
    assert Client().get("/api/status").json()["llmConfig"]["source"] == "none"
    assert browser.get("/api/status").json()["llmConfig"]["source"] == "session"


def test_clear_removes_only_target_service_local_section():
    browser = Client()
    assert browser.post("/api/amap/config", json=KEYS).status_code == 200
    model = browser.post("/api/llm/config", json=MODEL).json()["llmConfig"]
    cleared = browser.delete("/api/llm/config", headers={"X-LLM-Revision": model["revision"]})
    assert cleared.status_code == 200 and "private-" not in cleared.text
    assert cleared.json()["llmConfig"]["source"] == "none"
    assert cleared.json()["llmConfig"]["persisted"] is False
    sections = key_store.load_sections()
    assert set(sections) == {"amap"}
    fresh = Client().get("/api/status").json()
    assert fresh["live"] and fresh["amap"]["source"] == "local"
    assert fresh["llmConfig"]["source"] == "none" and fresh["llmConfig"]["persisted"] is False

    saved_model = browser.post("/api/llm/config", json=MODEL).json()["llmConfig"]
    assert saved_model["persisted"] is True
    amap = browser.get("/api/status").json()["amap"]
    removed = browser.delete("/api/amap/config", headers={"X-AMap-Revision": amap["revision"]})
    assert removed.status_code == 200 and "private-" not in removed.text
    assert removed.json()["amap"]["source"] == "none" and removed.json()["amap"]["persisted"] is False
    assert removed.json()["llmConfig"]["persisted"] is True
    sections = key_store.load_sections()
    assert set(sections) == {"llm"}
    fresh = Client().get("/api/status").json()
    assert not fresh["live"] and fresh["amap"]["source"] == "none"
    assert fresh["llmConfig"]["source"] == "local" and fresh["llmConfig"]["persisted"] is True


def test_config_storage_validation_and_redaction(caplog):
    caplog.set_level(logging.INFO)
    browser = Client()
    invalid_amap = [
        ({**KEYS, "storage": "cloud"}, 422, None),
        ({"webKey": "private-new"}, 503, "jsKey"),
        ({**KEYS, "jsKey": KEYS["webKey"]}, 503, "jsKey"),
        ({**KEYS, "private-extra": True}, 422, None),
    ]
    for body, code, field in invalid_amap:
        response = browser.post("/api/amap/config", json=body)
        assert response.status_code == code and "private-" not in response.text
        if field:
            assert response.json()["code"] == "config" and response.json()["field"] == field
    invalid_model = [
        ({**MODEL, "storage": "cloud"}, 422, None),
        ({**MODEL, "baseUrl": "http://127.0.0.1/v1"}, 422, None),
        ({**MODEL, "private-extra": True}, 422, None),
    ]
    for body, code, _ in invalid_model:
        response = browser.post("/api/llm/config", json=body)
        assert response.status_code == code and "private-" not in response.text
    assert not key_store.store_path().exists()
    assert "private-" not in caplog.text


EXPORT = "/api/storage/export"
MODE = "/api/storage/mode"


def test_export_returns_local_sections_without_deleting():
    assert Client().post(EXPORT, json={}).json() == {"amap": None, "llm": None}
    browser = Client()
    assert browser.post("/api/amap/config", json=KEYS).status_code == 200
    assert browser.post("/api/llm/config", json=MODEL).status_code == 200
    before = key_store.store_path().read_bytes()
    response = browser.post(EXPORT, json={})
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    body = response.json()
    assert {k: body["amap"][k] for k in KEYS} == KEYS
    assert body["amap"]["options"]["radius"] == 1500 and body["amap"]["options"]["rent"] == 25000.0
    assert body["llm"] == MODEL
    assert "revision" not in json.dumps(body)
    assert key_store.store_path().read_bytes() == before
    assert browser.post(EXPORT, json={"extra": True}).status_code == 422


def test_migrate_to_browser_deletes_local_file():
    browser = Client()
    assert browser.post("/api/amap/config", json=KEYS).status_code == 200
    assert browser.post("/api/llm/config", json=MODEL).status_code == 200
    assert key_store.store_path().exists()
    response = browser.post(MODE, json={"mode": "browser"})
    assert response.status_code == 200 and "private-" not in response.text
    body = response.json()
    assert body["amap"]["source"] == "session" and body["amap"]["persisted"] is False
    assert body["llmConfig"]["source"] == "session" and body["llmConfig"]["persisted"] is False
    assert body["live"] and body["llm"]
    assert not key_store.store_path().exists()
    fresh = Client().get("/api/status").json()
    assert fresh["amap"]["source"] == "none" and fresh["live"] is False
    assert fresh["llmConfig"]["source"] == "none"
    assert browser.get("/api/status").json()["amap"]["source"] == "session"
    assert browser.post("/api/storage/mode", json={"mode": "browser", "amap": {}}).status_code == 422


def test_migrate_to_local_writes_both_sections_and_binds_session():
    browser = Client()
    body = {"mode": "local",
            "amap": {"webKey": "private-web", "jsKey": "public-js", "securityCode": "private-security",
                     "options": {**AMAP["options"], "radius": 2100}},
            "llm": MODEL}
    response = browser.post(MODE, json=body)
    assert response.status_code == 200 and "private-" not in response.text
    state = response.json()
    assert state["amap"]["source"] == "local" and state["amap"]["persisted"] is True
    assert state["amap"]["options"]["radius"] == 2100
    assert state["llmConfig"]["source"] == "local" and state["llmConfig"]["persisted"] is True
    assert state["llmConfig"]["baseUrl"] == MODEL["baseUrl"]
    cookies = response.headers.get_list("set-cookie")
    assert len(cookies) == 2 and all("httponly" in item.lower() for item in cookies)
    stored = key_store.load_sections()
    assert set(stored) == {"amap", "llm"}
    assert stored["amap"]["webKey"] == "private-web" and stored["amap"]["revision"]
    assert stored["llm"]["apiKey"] == MODEL["apiKey"] and stored["llm"]["revision"]
    fresh = Client().get("/api/status")
    assert fresh.status_code == 200 and "private-" not in fresh.text
    fresh_body = fresh.json()
    assert fresh_body["live"] and fresh_body["jsKey"] == "public-js"
    assert fresh_body["amap"]["source"] == "local" and fresh_body["amap"]["persisted"] is True
    assert fresh_body["amap"]["options"]["radius"] == 2100
    assert fresh_body["llmConfig"]["source"] == "local" and fresh_body["llmConfig"]["persisted"] is True
    assert fresh_body["llmConfig"]["baseUrl"] == MODEL["baseUrl"]


def test_migrate_to_local_only_moves_provided_group():
    browser = Client()
    assert browser.post(MODE, json={"mode": "local",
        "amap": {"webKey": "private-web", "jsKey": "public-js", "securityCode": "private-security"}}).status_code == 200
    assert set(key_store.load_sections()) == {"amap"}
    fresh = Client().get("/api/status").json()
    assert fresh["amap"]["persisted"] is True and fresh["llmConfig"]["persisted"] is False
    assert fresh["llmConfig"]["source"] == "none"
    response = browser.post(MODE, json={"mode": "local", "llm": MODEL})
    assert response.status_code == 200
    assert set(key_store.load_sections()) == {"llm"}
    state = response.json()
    assert state["amap"]["source"] == "none" and state["amap"]["persisted"] is False
    assert state["llmConfig"]["persisted"] is True
    fresh = Client().get("/api/status").json()
    assert fresh["amap"]["source"] == "none"
    assert fresh["llmConfig"]["source"] == "local" and fresh["llmConfig"]["persisted"] is True


def test_migration_validation_and_atomicity(monkeypatch):
    browser = Client()
    assert browser.post("/api/amap/config", json=KEYS).status_code == 200
    original = key_store.store_path().read_bytes()
    assert browser.post(MODE, json={"mode": "local"}).status_code == 422
    assert browser.post(MODE, json={"mode": "local"}).json()["detail"] == "没有可迁移的密钥。"
    for body in [
        {"mode": "cloud"},
        {"mode": "browser", "amap": None},
        {"mode": "local", "amap": {"webKey": "private-web"}, "llm": None},
        {"mode": "local", "amap": {"webKey": "private-web", "jsKey": "private-web", "securityCode": "private-security"}},
        {"mode": "local", "amap": {"webKey": "private-web", "jsKey": "public-js", "securityCode": "private security"}},
        {"mode": "local", "llm": {**MODEL, "baseUrl": "http://127.0.0.1/v1"}},
        {"mode": "local", "llm": {**MODEL, "private-extra": True}},
        {"mode": "local", "llm": MODEL, "private-extra": True},
    ]:
        response = browser.post(MODE, json=body)
        assert response.status_code == 422 and "private-" not in response.text
    assert key_store.store_path().read_bytes() == original
    old_state = Client().get("/api/status").json()

    def fail(*_args, **_kwargs):
        raise OSError("private-error")

    monkeypatch.setattr(key_store.os, "replace", fail)
    failed = browser.post(MODE, json={"mode": "local", "llm": MODEL})
    assert failed.status_code == 503 and failed.json()["code"] == "storage"
    assert "private-" not in failed.text
    assert key_store.store_path().read_bytes() == original
    assert Client().get("/api/status").json() == old_state


def test_migration_requires_payload_and_origin():
    browser = Client()
    for path in (EXPORT, MODE):
        cross = browser.post(path, json={}, headers={"Origin": "https://elsewhere.example"})
        assert cross.status_code == 403
        not_json = browser.post(path, content=b"{}", headers={"content-type": "text/plain"})
        assert not_json.status_code == 415
        huge = browser.post(path, content=b'{"x":"' + b"a" * 1_000_001 + b'"}',
                            headers={"content-type": "application/json"})
        assert huge.status_code == 413
