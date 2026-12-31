"""Team interchange for site selection, evidence and forecast extensions."""
from copy import deepcopy
from datetime import date, timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from server.main import app
from server.team import Submission, clean


def project(extended=True):
    day = "2024-02-29"
    ops = dict(orders=120, price=20, variable=8, fixed=15000, days=30)
    area = dict(name="湖滨", source="商圈记录", date=day)
    market = dict(id="A", scope="湖滨", source="规划公示", date=day, workers=0)
    survey = dict(id="P", key="c"*32, name="山茶", date=day, source="实勘", product="柠檬茶",
                  sales=0, period="9:00 至 10:00")
    data = dict(id="a"*32, name="湖滨选址", city="杭州", area="湖滨", industry="coffee",
                demo=False, updated=100, budget=20000, count=1, limit=180, goals={}, ops=ops,
                shops=[dict(id="P", name="东门")], markets=[market], surveys=[survey],
                selection=dict(group="b"*32, areas=[area]),
                audience=[dict(id="P", source="抽样", date=day, spend=19.5)],
                launches=[dict(id="P", start="2024-03", rent=18000, loss=0,
                               investment=120000, curve=[100]*12, **ops)])
    if extended:
        data["selection"]["priority"] = "downside"
        data["audience"][0].update(sampleSize=100, period="工作日上午")
        data["launches"][0]["lockedOn"] = day
        survey["branchId"] = "门店 Ａ"
        data["surveys"].extend([dict(survey, key="d"*32, branchId="门店 B"),
                                dict(survey, key="e"*32, product="红茶")])
        plan = dict(id="B", scope="湖滨", source="规划公示", date=day, planName="湖滨站",
                    planKind="轨道交通", planStage="建设中", expectedOn="2099-01-01")
        data["markets"].extend([plan, dict(plan, id="C", planName="东区", planKind="住宅小区")])
    return data


def account(name):
    client = TestClient(app)
    result = client.post("/api/team/register", json={"username": name, "password": "local-tests-only"})
    assert result.status_code == 200, result.text
    return client


def test_legacy_and_updated_project_round_trip_preserves_sharing_scope():
    owner, reader = account("siteowner"), account("sitereader")
    old = project(extended=False)
    saved = owner.post("/api/team/projects", json={"project": old})
    assert saved.status_code == 200, saved.text
    url = "/api/team/projects/" + saved.json()["id"]
    stored = owner.get(url).json()["project"]
    assert {k: stored[k] for k in old} == old
    grant = owner.post(url+"/members", json={"username": "sitereader", "role": "viewer"})
    assert grant.status_code == 200
    proposed = project()
    proposed["shops"][0].update(contact="private-name", phone="private-phone")
    update = {"version": 1, "project": proposed}
    assert reader.post(url, json=update).status_code == 403
    changed = owner.post(url, json=update)
    assert changed.status_code == 200, changed.text
    assert changed.json()["version"] == 2
    assert owner.post(url, json=update).status_code == 409
    for key in ("token", "sourceTemplates", "sourceBindings"):
        payload = deepcopy(proposed)
        payload[key] = "private-setting"
        refused = owner.post(url, json={"version": 2, "project": payload})
        assert refused.status_code == 422 and "private-setting" not in refused.text
    pulled = reader.get(url)
    assert pulled.json()["version"] == 2 and "private-" not in pulled.text
    expected = project()
    assert {k: pulled.json()["project"][k] for k in expected} == expected


@pytest.mark.parametrize("priority", ["profit", "payback", "downside"])
def test_optional_fields_at_limits(priority):
    data = project()
    data["selection"]["priority"] = priority
    data["audience"][0].update(sampleSize=10_000_000, period="早"*100)
    data["surveys"][0]["branchId"] = "店"*80
    data["markets"][1].update(planName="站"*120, date=date.today().isoformat())
    del data["markets"][1]["expectedOn"]
    data["launches"][0]["lockedOn"] = "2099-01-01"
    checked = clean(Submission(project=deepcopy(data)))
    assert {k: checked[k] for k in data} == data


def rejected(data):
    with pytest.raises(HTTPException) as caught:
        clean(Submission(project=data))
    assert caught.value.status_code == 422


@pytest.mark.parametrize("section,patch", [
    ("selection", {"priority": "fast"}),
    ("selection", {"priority": None}),
    ("selection", {"templates": []}),
    ("audience", {"sampleSize": 0}),
    ("audience", {"sampleSize": True}),
    ("audience", {"sampleSize": 1.2}),
    ("audience", {"sampleSize": 10_000_001}),
    ("audience", {"period": "早"*101}),
    ("audience", {"period": " "}),
    ("audience", {"token": "private"}),
    ("surveys", {"branchId": "店"*81}),
    ("surveys", {"branchId": " \t"}),
    ("surveys", {"branchId": 123}),
    ("surveys", {"template": {}}),
    ("surveys", {"period": "早"*161}),
    ("launches", {"lockedOn": "2025-02-29"}),
    ("launches", {"lockedOn": "2024-02-29T00:00:00Z"}),
    ("launches", {"lockedOn": None}),
    ("markets", {"planName": "站"*121}),
    ("markets", {"planName": " "}),
    ("markets", {"planKind": "地铁"}),
    ("markets", {"planStage": "传闻"}),
    ("markets", {"expectedOn": "2024-02-30"}),
    ("markets", {"date": (date.today()+timedelta(days=1)).isoformat()}),
    ("markets", {"planName": "东区", "planKind": "住宅小区"}),
    ("markets", {"id": "A"}),
    ("markets", {"people": 0}),
    ("markets", {"sourceUrl": "https://name:pass@example.org/project"}),
])
def test_invalid_and_private_extensions_are_rejected(section, patch):
    data = project()
    target = data[section]
    if section != "selection":
        target = target[1 if section == "markets" else 0]
    target.update(patch)
    rejected(data)


def test_same_name_different_kinds_of_development_remain_distinct():
    data = project()
    data["markets"][1]["planName"] = "东区"
    assert clean(Submission(project=deepcopy(data)))["markets"] == data["markets"]


def test_incomplete_plan_and_metadata_alone_are_not_observations():
    for missing in ("planName", "planKind", "planStage"):
        data = project()
        del data["markets"][1][missing]
        rejected(data)
    data = project()
    data["markets"][0]["expectedOn"] = "2030-01-01"
    rejected(data)
    data = project()
    del data["audience"][0]["spend"]
    rejected(data)


@pytest.mark.parametrize("start,alias", [
    ("9:00 至 10:00", "09:00-10:00"),
    ("９：００～１０：００", "9:00—10:00"),
    ("9:00–24:00", "09:00~24:00"),
    ("早 高峰", "早高峰"),
])
def test_survey_duplicates_use_branch_or_name_product_and_normalized_hours(start, alias):
    for by_branch in (True, False):
        data = project(extended=False)
        original = data["surveys"][0]
        original.update(name="山 茶Ａ", product="拿铁Ｍ", period=start)
        if by_branch:
            original["branchId"] = "西 门Ｂ"
        other = dict(original, key="d"*32, name="山茶a", product="拿 铁m", period=alias)
        if by_branch:
            other.update(branchId="西门b", name="新店名")
        data["surveys"].append(other)
        rejected(data)


def test_survey_period_labels_keep_distinct_noncomparable_windows():
    data = project(extended=False)
    base = data["surveys"][0]
    data["surveys"] = [dict(base, key=f"{i:032x}", period=period)
                       for i, period in enumerate(("9:00-24:01", "09:00-24:01", "9:60-11:00",
                                                    "09:60-11:00", "9:00-8:00", "09:00-08:00"))]
    data["surveys"].append(dict(data["surveys"][0], branchId=base["name"], key="f"*32))
    assert clean(Submission(project=data))["surveys"] == data["surveys"]
