"""Only synthetic images and a local transport stub. No model calls or real keys."""
import base64
import json
import httpx
import pytest
from fastapi.testclient import TestClient
from server import main, llm_transport

JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xda\x00\x02pixels\xff\xd9"
PATH = "/api/llm/inspect-photo"
RESULT = dict(visibility="清晰", sign="有招牌", obstructions="雨棚", access="一级台阶", frontage="无法判断", retake="补拍正面")
KEY = "fake-test-token-private"


@pytest.fixture()
def model(monkeypatch):
    calls = []
    async def reply(base_url, key, payload):
        calls.append((base_url, key, payload))
        return httpx.Response(200, json={"choices":[{"message":{"content":json.dumps(RESULT)}}]})
    monkeypatch.setattr(llm_transport, "post_chat", reply)
    monkeypatch.setattr(main, "LLM", "")
    with TestClient(main.app) as client:
        assert client.get("/api/llm/photo-target").json() == {"enabled":False}
        config = client.post("/api/llm/config", json={"apiKey":KEY, "baseUrl":"https://example.org/private/v1",
                                                     "model":"demo-vision", "storage":"browser"})
        rev = config.json()["llmConfig"]["revision"]
        target = client.get("/api/llm/photo-target")
        assert target.json() == {"enabled":True,"host":"example.org","model":"demo-vision","revision":rev}
        assert target.headers["cache-control"] == "no-store"
        yield client, {"Content-Type":"image/jpeg", "X-LLM-Revision":rev, "X-Photo-Consent":"once"}, calls


def test_single_photo_consent_and_revision(model):
    client, headers, calls = model
    for name in ["X-LLM-Revision", "X-Photo-Consent"]:
        res = client.post(PATH, headers={k:v for k,v in headers.items() if k != name}, content=JPEG)
        assert res.status_code in (403,409)
    for patch, code in (({"Origin":"https://example.org"},403), ({"X-LLM-Revision":"stale"},409),
                        ({"Content-Type":"image/png"},415), ({"X-Photo-Consent":"false"},403)):
        assert client.post(PATH, headers=headers|patch, content=JPEG).status_code == code
    for photo, code in ((b"bad",422), (JPEG+JPEG,422), (JPEG+b"x"*(2*1024*1024),413)):
        assert client.post(PATH, headers=headers, content=photo).status_code == code
    assert not calls
    response = client.post(PATH, headers=headers, content=JPEG)
    assert response.json() == RESULT
    assert response.headers["cache-control"] == "no-store"
    assert len(calls) == 1
    url, key, payload = calls[0]
    assert key == KEY and url.endswith("/private/v1") and payload["model"] == "demo-vision"
    content = payload["messages"][-1]["content"]
    assert [x["image_url"]["url"] for x in content if x["type"]=="image_url"] == [
        "data:image/jpeg;base64,"+base64.b64encode(JPEG).decode()]
    assert KEY not in str(payload) and KEY not in response.text


@pytest.mark.parametrize("answer", [None, "invalid", "{}", json.dumps(RESULT|{"visibility":KEY}),
                                    json.dumps(RESULT|{"sign":"a"*200}), json.dumps(RESULT|{"extra":"evil"})])
def test_no_unsafe_fallback_or_retries(model,monkeypatch,answer):
    client, headers, calls = model
    async def reply(*args):
        calls.append(True)
        if answer is None:
            raise httpx.TimeoutException(KEY)
        return httpx.Response(200, json={"choices":[{"message":{"content":answer}}]})
    monkeypatch.setattr(llm_transport,"post_chat",reply)
    response=client.post(PATH, headers=headers, content=JPEG)
    assert response.status_code==502 and "手工" in response.text
    assert KEY not in response.text and len(calls)==1
