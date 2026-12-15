"""V4 decision checks. All coordinates, durations and queue times are synthetic."""
import json

import pytest
from pydantic import ValidationError

from server.engine import solve
from server.models import Settings
from server.sample import demo_network


def route(result, origin="M3", office="O8"):
    return next(x for x in result["routes"] if (x["exit"], x["office"]) == (origin, office))


def review(net, origin="M3", site="C", office="O8", **changes):
    points = {p.id: p for p in net.exits + net.candidates + net.stores + net.offices}
    coords = "|".join(f"{points[i].lng:.6f},{points[i].lat:.6f}" for i in (origin, site, office))
    return {"exit": origin, "site": site, "office": office, "coords": coords,
            "direct": 223, "first": 264, "second": 140, **changes}


def test_wait_breakpoint_and_tie_at_one_yuan():
    net = demo_network()
    snapshot = net.model_dump()
    initial = solve(net, Settings())
    inspection = initial["inspections"][0]
    assert (inspection["exit"], inspection["site"], inspection["office"]) == ("M3", "C", "O8")
    assert (inspection["walk"], inspection["wait"], inspection["slack"], inspection["testWait"]) == (165, 0, 15, 16)
    within = solve(net, Settings(waitSeconds={"C": 15}))
    beyond = solve(net, Settings(waitSeconds={"C": 16}))
    assert route(within)["via"]["C"] == 180 and route(beyond)["via"]["C"] == 181
    assert route(beyond)["walkVia"]["C"] == 165
    assert within["best"]["ids"] == ["B", "C"] and within["best"]["gain"] == 17
    assert within["inspections"][0]["testWait"] == 16
    assert within["inspections"][0]["slack"] == 0
    assert inspection["after"] == beyond["best"]
    assert beyond["best"]["ids"] == ["B", "H"] and beyond["best"]["gain"] == 16
    assert initial["best"]["rent"] - beyond["best"]["rent"] == 6000
    assert next(x["threshold"] for x in beyond["finance"] if x["id"] == "C") == 22999
    assert solve(net, Settings(waitSeconds={"C": 16}, rents={"C": 23000}))["best"]["ids"] == ["B", "H"]
    assert solve(net, Settings(waitSeconds={"C": 16}, rents={"C": 22999}))["best"]["ids"] == ["B", "C"]
    assert net.model_dump() == snapshot
    assert solve(net, Settings(waitSeconds={}, reviews=[])) == initial


def test_review_corrects_one_triple_and_wait_is_added_once():
    net = demo_network()
    raw = solve(net, Settings())
    updated = solve(net, Settings(reviews=[review(net)], waitSeconds={"C": 14}))
    row = route(updated)
    assert row["reviewed"] == ["C"] and row["walkVia"]["C"] == 181 and row["via"]["C"] == 195
    for before, after in zip(raw["routes"], updated["routes"]):
        assert before["direct"] == after["direct"]
        if after["id"] != "M3-O8":
            assert before["walkVia"] == after["walkVia"]
            assert not after["reviewed"]
        for site, walk in after["walkVia"].items():
            if site != "C":
                assert walk == before["via"][site] == after["via"][site]
    assert updated["best"]["ids"] == ["B", "H"]
    assert net.times["C"]["O8"] == 124
    assert solve(net, Settings(reviews=[review(net), review(net, second=124)]))["best"] == raw["best"]


@pytest.mark.parametrize("part", ["exits", "candidates", "offices"])
def test_moving_one_anchor_makes_review_stale(part):
    net = demo_network()
    old = review(net)
    changed = next(p for p in getattr(net, part) if p.id in {"M3", "C", "O8"})
    changed.lng += .0001
    result = solve(net, Settings(reviews=[old]))
    assert route(result)["reviewed"] == [] and route(result)["via"]["C"] == 165
    assert result["best"] == solve(net, Settings())["best"]
    assert any("坐标" in warning for warning in result["warnings"])


def test_wait_cannot_hide_anomalies_or_change_the_sample():
    net = demo_network()
    invalid = solve(net, Settings(waitSeconds={"C": 350}, reviews=[review(net, direct=500)]))
    assert route(invalid)["via"]["C"] is None
    assert not route(invalid)["reviewed"]
    one_second = solve(net, Settings(waitSeconds={"C": 1}, reviews=[review(net, direct=405)]))
    assert route(one_second)["walkVia"]["C"] == 0 and route(one_second)["via"]["C"] == 1
    mismatch = solve(net, Settings(reviews=[review(net, direct=901, first=900)]))
    assert mismatch["total"] == invalid["total"] and route(mismatch)["via"]["C"] is None
    assert route(mismatch)["reviewed"] == []
    for missing in (901, None):
        net.times["M3"]["O8"] = missing
        absent = solve(net, Settings(reviews=[review(net)]))
        assert absent["total"] == invalid["total"] - 1
        assert "M3-O8" not in {r["id"] for r in absent["routes"]}


def test_complete_review_can_fill_missing_legs_without_rewriting_shared_edges():
    net = demo_network()
    net.times["M3"]["C"] = None
    net.times["C"]["O8"] = None
    result = solve(net, Settings(reviews=[review(net, second=124)]))
    assert route(result)["via"]["C"] == 165
    assert route(result, office="O7")["via"]["C"] is None
    assert route(result, origin="M4")["via"]["C"] is None
    json.dumps(result, allow_nan=False)


def test_incumbent_wait_and_unknown_old_store_are_never_free_coverage():
    net = demo_network()
    net.exits = net.exits[2:3]
    net.offices = net.offices[7:8]
    net.stores = net.stores[:1]
    net.candidates = net.candidates[2:3]
    net.times["M3"]["S1"] = 200
    net.times["S1"]["O8"] = 203
    assert solve(net, Settings())["existing"] == 1
    result = solve(net, Settings(waitSeconds={"S1": 1}))
    assert result["best"]["ids"] == ["C"] and result["existing"] == 0
    net.times["S1"]["O8"] = None
    blocked = solve(net, Settings(waitSeconds={"S1": 10}))
    assert not blocked["best"]["ids"] and blocked["gap"]["unknown"] == 1
    missing = blocked["inspections"][0]
    assert missing["site"] == "S1" and missing["walk"] is None
    assert missing["testWait"] is missing["slack"] is missing["after"] is None
    fixed = solve(net, Settings(reviews=[review(net, site="S1")]))
    assert fixed["best"]["ids"] == ["C"] and route(fixed)["reviewed"] == ["S1"]
    net.stores = []
    net.times["M3"]["C"] = None
    pending = solve(net, Settings())
    assert pending["inspections"][0]["site"] == "C" and pending["inspections"][0]["after"] is None


@pytest.mark.parametrize("wait", [-1, 3601, 12.5, True, "12"])
def test_invalid_wait_never_enters_solver(wait):
    with pytest.raises(ValidationError):
        Settings(waitSeconds={"C": wait})


def test_invalid_review_and_notes():
    net = demo_network()
    for value in (0, -1, False, None, 86401, float("nan"), float("inf")):
        with pytest.raises(ValidationError):
            Settings(reviews=[review(net, direct=value)])
    with pytest.raises(ValidationError):
        Settings(fieldNotes={"C": "好" * 161})
    marked = Settings(observedSites=["C"], fieldNotes={"C": "确认营业时间"})
    assert solve(net, marked) == solve(net, Settings())


@pytest.mark.parametrize("strategy", ["coverage", "balanced"])
def test_inspection_matches_independent_full_resolve(strategy):
    from scripts.verify_engine import _scenario
    count = 0
    for seed in range(40):
        n, s = _scenario(seed)
        s.strategy = strategy
        s.waitSeconds = {"A": seed * 3, "C": seed, "S1": 41}
        result = solve(n, s)
        assert len(result["inspections"]) <= 3
        for item in result["inspections"]:
            if item["testWait"] is None:
                assert item["after"] is None
                continue
            count += 1
            t = item["testWait"]
            assert 0 <= item["wait"] < t <= 3600
            assert item["walk"] + t - 1 <= s.limit < item["walk"] + t
            trial = s.model_copy(update={"waitSeconds": {**s.waitSeconds, item["site"]: t}})
            assert item["after"] == solve(n, trial)["best" if strategy == "coverage" else "balanced"]
    assert count > 5


def test_field_portfolios_match_independent_enumeration():
    from scripts.verify_engine import _scenario, verify, verify_balanced
    assert sum(verify(128, _scenario)) == 128
    assert 0 < verify_balanced(128, _scenario) < 128


def test_out_of_range_trigger_is_not_offered_and_fractional_slack_rounds_up():
    net = demo_network()
    net.exits = net.exits[2:3]
    net.offices = net.offices[7:8]
    net.candidates = net.candidates[2:3]
    net.stores = []
    observed = review(net, first=100, second=123)
    capped = solve(net, Settings(limit=3600, waitSeconds={"C": 3600}, reviews=[observed]))
    inspection = capped["inspections"][0]
    assert inspection["slack"] == 0 and inspection["testWait"] is inspection["after"] is None
    observed["first"] += 165.25
    probe = solve(net, Settings(reviews=[observed]))["inspections"][0]
    assert probe["slack"] == 14.75 and probe["testWait"] == 15
    assert probe["after"]["ids"] == []


def test_diagnostic_uses_evidence_not_candidate_name_or_input_order():
    net = demo_network()
    net.candidates[2].id = "商铺甲"
    net.candidates.reverse()
    net.times["商铺甲"] = net.times.pop("C")
    for p in net.exits:
        net.times[p.id]["商铺甲"] = net.times[p.id].pop("C")
    trigger = solve(net, Settings())["inspections"][0]
    assert trigger["site"] == "商铺甲" and trigger["testWait"] == 16
    assert trigger["after"]["ids"] == ["B", "H"]
