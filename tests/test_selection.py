"""Public intent API and the V9 project interchange contract."""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from server.main import app


def test_plain_request_separates_capital_from_rent():
    res = TestClient(app).post("/api/selection/intent", json={
        "text": "我有30万元，想在杭州开一家咖啡店，希望一年半回本，帮我推荐几个合适的位置。"
    })
    assert res.status_code == 200
    assert res.json() == {"source": "rules", "intent": {
        "cash": 300000, "city": "杭州", "industry": "coffee", "count": 1, "months": 18
    }}
    assert res.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("text,expected", json.loads(
    (Path(__file__).parents[1]/"scripts/selection_examples.json").read_text("utf8")))
def test_web_and_offline_examples(text, expected):
    res = TestClient(app).post("/api/selection/intent", json={"text": text})
    assert res.json()["intent"] == expected


def test_model_is_opt_in_and_invalid_output_keeps_local_values(monkeypatch):
    import httpx
    from server import llm_transport
    received = []
    answer = {"industry":"bakery","cash":15,"budget":22000}

    async def predict(url, key, payload):
        received.append(payload["messages"][-1]["content"])
        return httpx.Response(200, json={"choices":[{"message":{"content":json.dumps(answer)}}]})

    monkeypatch.setattr(llm_transport, "post_chat", predict)
    c = TestClient(app)
    target = c.post("/api/llm/config", json={"storage":"browser","model":"trial",
          "apiKey":"standin-for-test","baseUrl":"https://example.org/v1"}).json()["llmConfig"]
    headers = {"X-Selection-Consent":"once", "X-LLM-Revision":target["revision"]}
    text = "杭州卖可颂，启动资金三十万，每个月给房东两万二"
    post = lambda h: c.post("/api/selection/intent",headers=h,json={"text":text,"useModel":True})
    assert c.post("/api/selection/intent",json={"text":text}).json()["source"] == "rules"
    assert post({}).status_code == 403
    assert post({**headers,"X-LLM-Revision":"old"}).status_code == 409
    assert not received
    assert post(headers).json() == {"source":"model","intent":{
        "city":"杭州","industry":"bakery","cash":300000,"budget":22000}}
    assert received == [text]
    answer["offer"] = "先签约"
    result = post(headers).json()
    assert result["source"] == "rules" and result["warning"]
    assert result["intent"] == {"city":"杭州","cash":300000}
    answer.clear()
    answer.update(cash=15000,budget=300000,count=3,months=12)
    text = "杭州咖啡店，预算三十万元"
    # Suggestions cannot repurpose a cash amount as monthly rent, or invent targets.
    assert post(headers).json()["intent"] == {"city":"杭州","cash":300000,"industry":"coffee"}
    text = "杭州咖啡店，预算三十万元，月租待定"
    assert post(headers).json()["intent"] == {"city":"杭州","cash":300000,"industry":"coffee"}
    answer.update(cash=20000, budget=20000)
    text = "杭州咖啡店，月租预算二万元，尚未明确启动资金"
    assert post(headers).json()["intent"] == {"city":"杭州","industry":"coffee","budget":20000}
    text = "杭州咖啡店，我有两个选址备选方案，房东要求每年租金二万元"
    assert post(headers).json()["intent"] == {"city":"杭州","industry":"coffee"}
    assert c.post("/api/selection/intent",json={"text":" ","apiKey":"private"}).status_code == 422


def test_team_comparison_roundtrip_and_allowlist():
    c = TestClient(app)
    assert c.post("/api/team/register",json={"username":"selection","password":"for-tests-only"}).status_code == 200
    a = {"name":"湖滨","date":"2026-11-01","source":"记录","people":810,"period":"12:00–14:00",
         "count":0,"verified":False,"mapDate":"2026-11-02","stops":5}
    walk = dict(id="S",name="路口铺",walkPath="车站到学校",walkSeconds=60,walkSource="实走",walkDate="2026-11-03")
    survey = dict(id="S",name="同业",source="观察",date="2026-11-01",status="已停业",key="c"*32)
    project = dict(id="a"*32,name="一期",city="杭州",area="湖滨",industry="coffee",demo=False,
                   updated=50,budget=25000,count=1,limit=180,goals={},shops=[walk],surveys=[survey],
                   selection={"group":"b"*32,"areas":[a],"budget":10000},ops=dict(orders=120,price=22,days=30,variable=8,fixed=18000))
    publish = lambda: c.post("/api/team/projects",json={"project":project})
    created = publish()
    assert created.status_code == 200, created.text
    copy = c.get("/api/team/projects/"+created.json()["id"]).json()["project"]
    assert copy["selection"] == project["selection"] and copy["shops"] == [walk] and copy["surveys"] == [survey]
    for row, key, value in [(a,"prompt","private"),(a,"stops",-1),(walk,"walkPath",""),(survey,"status","未知类型")]:
        old = row.copy()
        row[key] = value
        assert publish().status_code == 422
        row.clear()
        row.update(old)

def test_v9_selection_preferences_and_transfer_survive_team_sync():
    c = TestClient(app)
    assert c.post("/api/team/register", json={"username":"v9selection","password":"for-tests-only"}).status_code == 200
    area = dict(name="钱江新城", source="手动", date="2026-11-01")
    selection = dict(group="a"*32, areas=[area], district="上城区", minArea=30, maxArea=50,
                     comparedOn="2026-11-01", investment=91000, budgetOrigin="guidance")
    lead = dict(id="L1", name="北门", city="杭州", district="钱江新城", source="公告",
                date="2026-11-01", rent=20000, transfer=12000)
    project = dict(id="b"*32, name="门店", city="杭州", area="钱江新城", industry="coffee", demo=False,
                   updated=80, budget=24000, count=1, limit=180, goals=dict(months=18,strictPayback=True),
                   selection=selection, listings=[lead], ops=dict(orders=100, price=22, days=30, variable=8, fixed=18000))
    def publish():
        return c.post("/api/team/projects",json={"project":project})
    created=publish()
    assert created.status_code == 200, created.text
    copy=c.get("/api/team/projects/"+created.json()["id"]).json()["project"]
    for key in ("selection","goals","listings"):
        assert copy[key]==project[key]
    for row,k,v in [(selection,"maxArea",10),(selection,"budgetOrigin","fake"),(lead,"transfer",-1),
                    (project["goals"],"strictPayback",1),(selection,"prompt","private")]:
        saved=row.copy()
        row[k]=v
        assert publish().status_code==422
        row.clear()
        row.update(saved)
