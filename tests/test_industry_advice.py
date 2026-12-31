"""The optional explanation must not receive the text of a brief or project."""
import json

import httpx
from fastapi.testclient import TestClient

from server import llm_transport, main


def test_industry_advice_is_opt_in_and_categorical(monkeypatch):
    received = []
    result = {"focus": "核对通勤客群的淡季需求。", "action": "早晚高峰分别到现场观察。"}

    async def reply(url, key, payload):
        received.append(payload)
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(result)}}]})

    monkeypatch.setattr(llm_transport, "post_chat", reply)
    monkeypatch.setattr(main, "LLM", "")
    c = TestClient(main.app)
    cfg = dict(apiKey="test-advice-only", model="tester", baseUrl="https://example.org/v1", storage="browser")
    rev = c.post("/api/llm/config", json=cfg).json()["llmConfig"]["revision"]
    headers = {"X-Industry-Consent": "once", "X-LLM-Revision": rev}
    candidate = dict(industry="coffee", downside="positive", quotes="available")
    summary = dict(rent="entered", funding="partial", candidates=[candidate])

    def send(body=summary, auth=headers):
        return c.post("/api/llm/industry-advice", json=body, headers=auth)

    assert send(auth={"X-Plan-Consent": "once", "X-LLM-Revision": rev}).status_code == 403
    assert send(auth={**headers, "X-LLM-Revision": "stale"}).status_code == 409
    for change in [{"city": "private"}, {"candidates": [{**candidate, "contact": "private"}]},
                   {"candidates": []}, {"candidates": [candidate, candidate]}, {"rent": "unknown"}]:
        error = send({**summary, **change})
        assert error.status_code == 422 and "private" not in error.text
    assert not received
    response = send()
    assert response.json() == result and response.headers["cache-control"] == "no-store"
    assert json.loads(received[0]["messages"][-1]["content"]) == summary
    assert "业态" in received[0]["messages"][0]["content"] or "店型" in received[0]["messages"][0]["content"]
    result["focus"] = "保证盈利 3000 元"
    assert send().status_code == 502
    assert len(received) == 2
