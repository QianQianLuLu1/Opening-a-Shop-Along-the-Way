"""V4 conversational acceptance cases. Only exercise the public local ASGI API."""
import asyncio
import httpx
import pytest

from server import main


@pytest.fixture()
def api(monkeypatch):
    monkeypatch.setattr(main, "LLM", "")
    async def request(method, url, **kwargs):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app),
                                     base_url="http://testserver") as client:
            return await client.request(method, url, **kwargs)
    class Client:
        def get(self, url):
            return asyncio.run(request("GET",url))
        def post(self, url, **kwargs):
            return asyncio.run(request("POST",url,**kwargs))
    return Client()


def turn(api: httpx.Client, case, text):
    payload = {k:case[k] for k in ("network","settings","focusSite") if k in case}
    result = api.post("/api/chat", json={**payload, "text":text})
    assert result.is_success, result.text
    return {**payload, **result.json()}


def test_one_second_and_a_lease_can_change_the_choice(api):
    initial = api.get("/api/demo").json()
    first = turn(api, initial, "C 店排队 15 秒")
    assert first["settings"]["waitSeconds"] == {"C":15}
    assert first["settings"]["limit"] == 180
    assert first["result"]["best"]["ids"] == ["B", "C"]
    second = turn(api, first, "那再多等一秒呢？")
    assert second["focusSite"] == "C"
    assert second["settings"]["waitSeconds"] == {"C":16}
    assert second["result"]["best"]["ids"] == ["B","H"]
    assert all(x in second["text"] for x in ("16 秒","B + H","6,000","22,999"))
    tie = turn(api, second, "租金谈到 23,000 元")
    assert tie["settings"]["budget"] == 60000
    assert tie["settings"]["rents"] == {"C":23000}
    assert tie["result"]["best"]["ids"] == ["B","H"]
    back = turn(api, tie, "C 店租金降到 22999 元")
    assert back["result"]["best"]["ids"] == ["B","C"]
    assert back["result"]["best"]["rent"] == 50999
    assert turn(api, back, "恢复默认")["settings"] == initial["settings"]


def test_clarification_and_non_conflicting_wait(api):
    case = api.get("/api/demo").json()
    for message in ("等30秒", "Z店排队16秒", "江锦路C口等30秒", "C店等61分钟"):
        reply = turn(api, case, message)
        assert reply["settings"] == case["settings"]
        assert "请" in reply["text"] or "需" in reply["text"]
    reply = turn(api, case, "B 店等半分钟，C 店排队一分半，绕行上限改为四分钟")
    assert reply["settings"]["waitSeconds"] == {"B":30,"C":90}
    assert reply["settings"]["limit"] == 240


def test_field_report_keeps_evidence_sources_separate(api):
    case = api.get("/api/demo").json()
    case["settings"].update(waitSeconds={"C":16}, rents={"C":23000},
                            observedSites=["C"],fieldNotes={"C":"南门等候 <img> \n# 标注"})
    text = api.post("/api/report",json=case).json()["markdown"]
    assert "C 店" in text and "16 秒" in text and "22,999" in text and "南门等候" in text
    assert "<img>" not in text and "\n# 标注" not in text
    assert turn(api,case,"C店排队15秒")["settings"]["observedSites"] == []


def test_explain_a_lost_route_before_an_overlapping_one(api):
    case=api.get("/api/demo").json()
    reply=turn(api,case,"C 店排队 16 秒")
    assert "江锦路 C 口" in reply["text"] and "181 秒" in reply["text"]
    assert "M3-O8" not in reply["result"]["best"]["covered"]
