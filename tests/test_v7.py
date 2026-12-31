from fastapi.testclient import TestClient
from server.main import app


def sample():
    return dict(id="a"*32, name="开店计划", city="杭州", area="江滨", industry="coffee", demo=False,
                updated=20, budget=60000, count=2, limit=180, goals={},
                ops=dict(price=22, orders=150, fixed=24000, variable=8, days=30),
                shops=[dict(id="C", name="西门", passers=2000, delivery=27, targetNet=12000, rentMonths=12,
                            checks={"exhaust":dict(status="failed", date="2026-12-01", note="需改造")})])


def test_team_checklist_and_inputs_roundtrip():
    c = TestClient(app)
    assert c.post("/api/team/register",json=dict(username="newtools",password="for-tests-only")).status_code==200
    p=sample()
    saved=c.post("/api/team/projects",json={"project":p})
    assert saved.status_code==200,saved.text
    pulled=c.get("/api/team/projects/"+saved.json()["id"]).json()["project"]
    assert pulled["shops"]==p["shops"]
    for key,value in [("passers",-1), ("checks",{"power":dict(status="maybe",date="2026-12-03")}),
                      ("checks",{"unknown":dict(status="failed",date="2026-12-03")}),("delivery",.8)]:
        invalid=sample()
        invalid["shops"][0][key]=value
        assert c.post("/api/team/projects",json={"project":invalid}).status_code==422

def test_team_sources_preserve_only_approved_fields():
    c = TestClient(app)
    assert c.post("/api/team/register",json=dict(username="sourcecheck",password="for-tests-only")).status_code==200
    p=sample()
    p.update(markets=[dict(id="M",scope="街口",date="2026-12-03",source="资料",verified=False,amenities="商场",
                           sourceUrl="https://example.org/",extra=[dict(name="驻留",unit="秒",value=27.5)])],
             surveys=[dict(id="C",name="同业",key="c"*32,date="2026-12-01",source="店主",product="早餐",review="平价")],
             listings=[dict(id="L",name="街角",city="杭州",district="上城",date="2026-12-01",source="业主",rent=25000)])
    saved=c.post("/api/team/projects",json={"project":p})
    assert saved.status_code==200,saved.text
    pulled=c.get("/api/team/projects/"+saved.json()["id"]).json()["project"]
    for key in ("markets","listings","surveys"):
        assert p[key]==pulled[key]
    for row,key,v in [(p["listings"][0],"token","never"),(p["markets"][0],"sourceUrl","javascript:0"),
                      (p["markets"][0],"extra",[dict(name="空白",unit="",value=None)])]:
        before=row.copy()
        row[key]=v
        assert c.post("/api/team/projects",json={"project":p}).status_code==422
        row.clear()
        row.update(before)

def test_source_probe_and_query_are_separate_and_do_not_echo_tokens(monkeypatch):
    from server import main
    service=getattr(main,'data_sources',None)
    assert service is not None
    async def public_bytes(*args,**kwargs):
        return '{"records":{"items":[{"名称":"江畔","月租":28000},{"名称":"东门","月租":30000}]}}'.encode()
    monkeypatch.setattr(service,'read_public',public_bytes)
    c=TestClient(app)
    cfg={"url":"https://data.example.org/shops","path":"records.items","token":"local-secret","format":"json"}
    check=c.post('/api/data/test',json=cfg)
    assert check.status_code==200
    assert check.json()=={"columns":["名称","月租"],"count":2}
    assert 'local-secret' not in check.text
    result=c.post('/api/data/query',json=cfg)
    assert result.status_code==200
    assert "no-store" in result.headers["cache-control"]
    assert result.json()["rows"][0]["月租"]==28000
    assert "local-secret" not in result.text
    assert c.post('/api/data/query',json={**cfg,"path":"other"}).status_code==422
    async def csv_bytes(*args,**kwargs):
        return '名称,月租\n西口,18000'.encode('utf-8-sig')
    monkeypatch.setattr(service,'read_public',csv_bytes)
    assert c.post('/api/data/query',json={**cfg,"format":"csv","path":""}).json()["rows"]==[{"名称":"西口","月租":"18000"}]


def test_data_sources_accept_only_public_https():
    c=TestClient(app)
    for url in ["http://example.com/test","https://127.0.0.1/","https://localhost/","https://[::1]/","https://user@acme.test","https://example.org/?key=private"]:
        r=c.post('/api/data/query',json=dict(url=url,token="secret",format="json"))
        assert r.status_code==422,r.text
        assert 'private' not in r.text and 'secret' not in r.text

def test_optional_plan_requires_consent_and_same_model(monkeypatch):
    import httpx
    import json
    from server import llm_transport,main
    received=[]
    result={"focus":"请优先核实排烟与办证。","action":"与物业共同确认可改造范围。"}
    async def reply(url,key,payload):
        received.append(payload)
        return httpx.Response(200,json={"choices":[{"message":{"content":json.dumps(result)}}]})
    monkeypatch.setattr(llm_transport,'post_chat',reply)
    monkeypatch.setattr(main,'LLM','')
    c=TestClient(app)
    config=c.post("/api/llm/config",json={"apiKey":"fake-standin-key","model":"tester","baseUrl":"https://example.org/v1","storage":"browser"})
    rev=config.json()['llmConfig']['revision']
    assert c.get("/api/llm/plan-target").json()['revision']==rev
    data=dict(edition='owner',industry='coffee',checks='failed',profit='positive',traffic='missing',lease='unknown',funding='missing',competition='missing')
    post=lambda h,d=data:c.post('/api/llm/plan',headers=h,json=d)
    headers={"X-Plan-Consent":"once","X-LLM-Revision":rev}
    assert post({}).status_code==403
    assert post({**headers,"X-LLM-Revision":"old"}).status_code==409
    assert post(headers,{**data,"rawProject":"private"}).status_code==422
    assert not received
    assert post(headers).json()==result
    assert len(received)==1
    result["action"]="保证每月收入 50000 元"
    assert post(headers).status_code==502
    assert len(received)==2

def test_distribution_contains_new_server_modules_and_uses_current_version():
    from scripts import package_baota, package_windows
    assert {"planning","data_sources","selection"}.issubset(package_baota.MODULES)
    assert package_windows.VERSION=="10.0.0"
    assert app.version==package_windows.VERSION
    assert package_windows.OUTPUT.name=="V10"
    assert package_baota.OUTPUT.parent==package_windows.OUTPUT

def test_source_does_not_repeat_a_bearer_token_if_provider_echoes_it(monkeypatch):
    from server import data_sources
    async def echo(cfg):
        return b'[{"name":"test","authorization":"Bearer sample-value-12345"}]'
    monkeypatch.setattr(data_sources,'read_public',echo)
    r=TestClient(app).post('/api/data/query',json={"url":"https://data.example.org/shops","token":"sample-value-12345"})
    assert r.status_code==422
    assert 'sample-value-12345' not in r.text
