"""Use isolated local accounts, never production credentials or an external server."""
import copy
from fastapi.testclient import TestClient
import pytest

from server.main import app

P = '/api/team'
ACCOUNT = dict(username='tester', password='Only-for-testing-2026')
PHOTO = 'a'*32
JPEG = b'\xff\xd8\xff\xe0sample\xff\xd9'


def client(name):
    c = TestClient(app)
    r = c.post(P+'/register', json={**ACCOUNT, 'username': name})
    assert r.status_code == 200, r.text
    assert r.json()['username'] == name and 'httponly' in r.headers['set-cookie'].lower()
    assert ACCOUNT['password'] not in r.text
    return c


def project():
    return dict(id='1'*32, name='店一', city='杭州', area='江滨', industry='coffee', demo=False,
                updated=100, budget=60000, count=2, limit=180, goals={}, flow=[], audience=[],
                ops=dict(price=22, orders=150, fixed=24000, variable=8, days=30),
                shops=[dict(id='C', name='西门', phone='private-number', contact='private-name')],
                visits=[dict(id='C',key='2'*32, date='2026-12-01', time='08:00',source='现场',photos=[PHOTO])],
                surveys=[], launches=[], actuals=[], quotes=[])


def test_preparation_and_exit_plan_round_trip():
    owner = client('shopplanner')
    body = project()
    prep = {'contract': {'done': False, 'due': '2027-01-08'}, 'staff': {'done': True}}
    plan = dict(month=6, depositRefund=2000.05, prepaidRefund=0, stockResale=100,
                equipmentResale=555, penalty=700, clearance=200)
    body['shops'][0].update(preparation=prep, exitPlan=plan)
    created = owner.post(P+'/projects', json={'project': body})
    assert created.status_code == 200, created.text
    url = P+'/projects/'+created.json()['id']
    for patch in [
        {'preparation': {'contract': {'done': 1}}},
        {'preparation': {'contract': {'done': False, 'due': '2027-02-29'}}},
        {'preparation': {'other': {'done': True}}},
        {'preparation': {'staff': {'done': True, 'memo': 'not allowed'}}},
        {'exitPlan': {**plan, 'month': 13}}, {'exitPlan': {**plan, 'month': 3.5}},
        {'exitPlan': {**plan, 'penalty': -1}}, {'exitPlan': {**plan, 'penalty': True}},
        {'exitPlan': {**plan, 'extra': 8}}, {'exitPlan': {'month': 4}},
    ]:
        proposed = copy.deepcopy(body)
        proposed['shops'][0].update(patch)
        assert owner.post(url, json={'version': 1, 'project': proposed}).status_code == 422
    result = owner.get(url).json()
    assert result['version'] == 1
    shop = result['project']['shops'][0]
    assert shop['preparation'] == prep and shop['exitPlan'] == plan
    assert 'phone' not in shop and 'contact' not in shop


def test_account_isolation_and_logout(monkeypatch):
    monkeypatch.setenv("SHUNLU_SIGNUP_CODE", "custom-reg")
    c = TestClient(app)
    assert c.post(P+'/register',json=ACCOUNT).status_code==403
    monkeypatch.delenv("SHUNLU_SIGNUP_CODE")
    c = client('tester')
    assert c.post(P+'/register',json=ACCOUNT).status_code==409
    assert c.get(P+'/me').json()['username']=='tester'
    token=c.cookies.get('shunlu_team')
    assert c.post(P+'/logout',json={}).status_code==200
    c.cookies.set('shunlu_team',token)
    assert c.get(P+'/projects').status_code==401
    assert c.post(P+'/login',json={**ACCOUNT,'password':'wrong-password'}).status_code==401
    assert c.post(P+'/login',json=ACCOUNT).status_code==200
    assert c.get(P+'/me').headers.get('cache-control')=='no-store'
    assert c.post(P+'/projects',json={'project':project()},headers={'origin':'https://outside.example'}).status_code==403


def test_role_version_and_privacy():
    owner,editor,reader,outsider = [client(n) for n in ('owner','edit123','read123','other')]
    response=owner.post(P+'/projects',json={'project':project()})
    assert response.status_code==200,response.text
    item=response.json()
    url=P+'/projects/'+item['id']
    assert item['version']==1 and item['role']=='owner'
    assert outsider.get(url).status_code==404
    assert outsider.get(P+'/projects').json()==[]
    assert 'private-' not in owner.get(url).text and PHOTO not in owner.get(url).text
    for username,role in [('edit123','editor'), ('read123','viewer')]:
        assert owner.post(url+'/members',json=dict(username=username,role=role)).status_code==200
    assert reader.get(url).json()['role']=='viewer'
    assert reader.post(url,json={'version':1,'project':project()}).status_code==403
    assert editor.post(url+'/members',json=dict(username='other', role='editor')).status_code==403
    assert editor.delete(url).status_code==403
    proposed={**project(),'name':'协作修改'}
    assert editor.post(url,json={'version':1,'project':proposed}).json()['version']==2
    assert owner.post(url,json={'version':1,'project':project()}).status_code==409
    assert owner.get(url).json()['project']['name']=='协作修改'
    assert owner.post(url+'/members',json=dict(username='edit123',role='remove')).status_code==200
    assert editor.get(url).status_code==404
    assert reader.get(P+'/projects').json()[0]['version']==2
    assert owner.delete(url).status_code==200
    assert reader.get(url).status_code==404


def test_binary_attachments_require_permission_and_commit_with_version():
    owner=client('photoowner')
    other=client('photoreader')
    upload=P+'/uploads/'+PHOTO
    req={'project':project(),'photos':True,'contacts':True}
    assert owner.post(P+'/projects',json=req).status_code==422
    headers={'content-type':'image/jpeg'}
    assert owner.put(upload,content=b'invalid',headers=headers).status_code==422
    assert owner.put(upload,content=JPEG,headers=headers).status_code==200
    assert other.post(P+'/projects',json=req).status_code==422
    result=owner.post(P+'/projects',json=req)
    assert result.status_code==200,result.text
    url=P+'/projects/'+result.json()['id']
    assert owner.get(url).json()['project']['shops'][0]['phone']=='private-number'
    image=url+'/photos/'+PHOTO
    assert owner.get(image).content==JPEG
    assert other.get(image).status_code==404
    assert owner.post(url+'/members',json={'username':'photoreader','role':'viewer'}).is_success
    assert other.get(image).content==JPEG
    assert owner.post(url,json={'version':1,'project':project()}).is_success
    assert other.get(image).status_code==404
    assert 'private-number' not in other.get(url).text


@pytest.mark.parametrize('patch', [{'apiKey':'no-secret'}, {'network':{'times':{}}}, {'demo':True},
                                   {'shops':[{'id':'C','name':'西门','securityCode':'no-secret'}]}])
def test_private_payloads_are_rejected(patch):
    c=client('rejector')
    response=c.post(P+'/projects',json={'project':{**project(),**patch}})
    assert response.status_code==422 and 'no-secret' not in response.text
    assert not c.get(P+'/projects').json()


def test_cloud_settings_stay_in_session_and_reject_private_urls():
    c=client('clouduser')
    for url in ('http://bad.example/','https://localhost/','https://127.0.0.1','https://name:abc@host.example'):
        resp=c.post(P+'/dav/connect',json={'url':url,'user':'account','password':'do-not-print','folder':'考察记录'})
        assert resp.status_code==422
        assert 'do-not-print' not in resp.text
    assert c.get(P+'/dav/files').status_code==409


def test_dav_round_trip_with_provider_boundary(monkeypatch):
    import json
    from server import webdav
    from urllib.parse import unquote
    import httpx

    drive = {}
    async def provider(method,url,user,password,headers=None,data=None,limit=None):
        if method=='PROPFIND':
            items = ''.join(f'<d:response><d:href>/dav/考察记录/{name}</d:href></d:response>' for name in drive)
            return 207, ('<d:multistatus xmlns:d="DAV:">'+items+'</d:multistatus>').encode()
        name = unquote(url.split('/')[-1])
        if method=='PUT':
            drive[name]=data
            return 201,b''
        if method=='GET':
            return (200,drive[name]) if name in drive else (404,b'')
        return 405,b''
    monkeypatch.setattr(webdav,'transport',provider)
    c=client('davtester')
    url=P+'/dav'
    conf={'url':'https://dav.example/dav','folder':'考察记录','user':'owner','password':'do-not-print'}
    assert c.post(url+'/connect',json=conf).status_code==200
    body=project()
    body['visits']=[]
    raw=json.dumps(dict(schema='shunlu.project.v2',project=body,items=[])).encode()
    pack=b'SLP2\n'+str(len(raw)).zfill(8).encode()+b'\n'+raw
    headers={'content-type':'application/octet-stream'}
    assert c.put(url+'/backup',content=b'not a package',headers=headers).status_code==422
    result=c.put(url+'/backup',content=pack,headers=headers)
    assert result.status_code==200,result.text
    name=result.json()['name']
    listing=c.get(url+'/files')
    assert listing.json()['files']==[name] and 'do-not-print' not in listing.text
    assert c.post(url+'/restore',json={'name':name}).content==pack
    assert c.post(url+'/restore',json={'name':'../x'}).status_code==422
    assert client('otherdav').get(url+'/files').status_code==409

    async def broken(*args,**kwargs):
        raise httpx.ReadTimeout('do-not-print')
    monkeypatch.setattr(webdav,'transport',broken)
    err=c.get(url+'/files')
    assert err.status_code==502 and 'do-not-print' not in err.text
    assert c.delete(url+'/connect').status_code==200
    assert c.get(url+'/files').status_code==409



def test_reject_unusable_records_and_keep_previous_version():
    c=client("integrity")
    url=P+"/projects/"+c.post(P+"/projects",json={"project":project()}).json()["id"]
    mutations=[
        lambda p:p["visits"][0].pop("key"),
        lambda p:p["visits"][0].update(id="missing"),
        lambda p:p["visits"][0].update(position={"lat":-91,"lng":100,"accuracy":10}),
        lambda p:p["visits"].append(copy.deepcopy(p["visits"][0])),
        lambda p:p["shops"][0].update(days=0),
        lambda p:p["shops"].append(copy.deepcopy(p["shops"][0])),
        lambda p:p["ops"].pop("fixed"),
        lambda p:p["shops"][0].update(rent="未知"),
        lambda p:p["surveys"].append(dict(id="C",key="4"*32,name="附近",date="2026-02-30",source="实勘")),
        lambda p:p["surveys"].append(dict(id="C",key="4"*32,name="附近",date="2026-02-28",source="实勘",sales=0)),
        lambda p:p["actuals"].append(dict(id="C",month="2026-13",days=4,orders=2,revenue=8,cost=7,profit=1)),
        lambda p:p["audience"].append(dict(id="C",date="2026-12-02",source="调查",young=99)),
        lambda p:p["flow"].extend([dict(kind="shop",id="C",date="2026-12-02",time=t,source="观察",people=0)
                                    for t in ("07:59","08:02")]),
    ]
    for mutation in mutations:
        data=project()
        mutation(data)
        result=c.post(url,json={"version":1,"project":data})
        assert result.status_code==422, (mutation.__code__.co_firstlineno,result.text)
    assert c.get(url).json()["version"]==1
    data=project()
    data["flow"]=[dict(kind="origin",id="M1",date="2026-12-02",time=t,source="观察",people=0)
                  for t in ("07:59","08:14")]
    data["surveys"]=[dict(id="C",key="4"*32,name="附近",date="2026-02-28",source="实勘",sales=0,period="早高峰")]
    data["actuals"]=[dict(id="C",month="2026-12",days=4,orders=2,revenue=8,cost=7,profit=1)]
    assert c.post(url,json={"version":1,"project":data}).status_code==200



def test_sync_from_new_device_preserves_authorized_cloud_fields_until_owner_opts_out():
    c=client("seconddevice")
    remote=P+"/projects/"+c.post(P+"/projects",json={"project":project(),"contacts":True}).json()["id"]
    local=project()
    local["shops"][0].update(phone="only-on-device",rent=21000)
    expected={"project":local,"keepScope":True,"version":1}
    response=c.post(remote,json=expected)
    assert response.status_code==200 and response.json()["contacts"]
    shop=c.get(remote).json()["project"]["shops"][0]
    assert shop["rent"]==21000 and shop["phone"]=="private-number"
    assert c.post(remote,json={"project":local,"version":2,"contacts":False}).is_success
    assert "phone" not in c.get(remote).json()["project"]["shops"][0]


def test_market_quotes_and_stress_shared_without_private_fields():
    owner = client("market1")
    data = project()
    data["reviewDays"] = 15
    data["markets"] = [dict(id="K1", scope="商场", date="2026-11-12", source="实勘", residents=0)]
    data["shops"][0].update(dict(stress={"from":3,"rentRise":5,"labor":2000,"unitRise":2,"tax":4},
                                  availability="leased",validUntil="2027-01-01",sourceUrl="https://example.org/shop"))
    data["applied"] = dict(at="2026-12-24", ids=[], rules=dict(profit=True, maxNeeded=1000000))
    item = owner.post(P+"/projects", json={"project":data})
    assert item.status_code == 200, item.text
    stored = owner.get(P+"/projects/"+item.json()["id"]).json()["project"]
    assert stored["markets"] == data["markets"]
    assert stored["shops"][0]["stress"] == data["shops"][0]["stress"]
    assert "phone" not in stored["shops"][0]
    for key, value in [("sourceUrl","javascript:alert(1)"),("stress",{"from":0})]:
        broken=copy.deepcopy(data)
        broken["shops"][0][key]=value
        assert owner.post(P+"/projects",json={"project":broken}).status_code==422
    data["markets"][0]["people"]=12
    assert owner.post(P+"/projects",json={"project":data}).status_code==422


def test_reviewed_notes_can_be_shared_without_images():
    c=client('inspector')
    p=project()
    p['quotes']=[dict(id='C',rent=9620,date='2026-12-05',validUntil='2026-12-01',availability='expired')]
    row=dict(photo=1,ai=True,sign='从西面看不见招牌')
    for bad in [[row,row],[dict(row,photo=9)],[dict(row,key='apiKey')],[dict(row,sign='s'*121)]]:
        p["visits"][0]["assessments"]=bad
        assert c.post(P+'/projects',json=dict(project=p)).status_code==422
    p["visits"][0]["assessments"]=[row]
    r=c.post(P+'/projects',json=dict(project=p))
    assert r.is_success, r.text
    result=c.get(P+'/projects/'+r.json()['id']).json()['project']['visits'][0]
    assert result['assessments']==[row] and result['photos']==[]


def test_project_uses_validated_industry_snapshot():
    c=client('shopkeeper')
    profile=dict(name='宠物护理', origin='mixed',destinations=['住宅小区'],rival='宠物店',amenities=['诊所'],
                 priorities=dict(coverage=40,amenities=50,competition=10))
    for patch in [dict(origin='other'),dict(rival=''),dict(destinations=['无此类别']),
                  dict(amenities=['诊所','诊所']),dict(amenities=[]),dict(token='x'),
                  dict(priorities=dict(coverage=0,amenities=0,competition=0))]:
        bad={**project(),'customProfile':{**profile,**patch}}
        assert c.post(P+'/projects',json=dict(project=bad)).status_code==422
    r=c.post(P+'/projects',json=dict(project={**project(),'customProfile':profile}))
    assert r.is_success, r.text
    assert c.get(P+'/projects/'+r.json()['id']).json()['project']['customProfile']==profile
