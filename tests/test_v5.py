"""Public V5 decision cases shared by the web workbench and portable demo."""
import pytest

from server.engine import solve
from server.models import Settings
from server.profiles import PROFILES, defaults
from server.sample import demo_network


def test_eight_independent_scenarios():
    assert set(PROFILES) == {"coffee", "tea", "convenience", "restaurant", "fastfood",
                             "bakery", "pharmacy", "fruit"}
    samples = set()
    for kind, profile in PROFILES.items():
        n = demo_network(kind)
        assert n.industry == kind and n.source == "demo"
        assert n.competitors[0].category == profile["rival"]
        assert {p.category for p in n.amenities} == set(profile["amenities"])
        assert solve(n, defaults(kind))["best"]["gain"] > 0
        samples.add(tuple((p.name, p.lng, p.lat) for p in n.offices))
    assert len(samples) == 8

COSTS = dict(renovation=60000, equipment=30000, franchise=10000, transfer=20000,
             deposit=30000, availability="available")


def test_investment_is_per_site_and_refundable_deposit_is_not_an_expense():
    n = demo_network()
    s = Settings(business={"C": COSTS, "B": {**COSTS, "orders": 10}, "D": {"deposit": 0}})
    f = {r["id"]: r for r in solve(n, s)["finance"]}
    assert f["C"]["base"] == 10000 and f["C"]["capital"] == 150000
    assert f["C"]["investment"] == 120000
    assert f["C"]["payback"] == [None, 12, 5.31]
    assert f["C"]["annualRoi"] == [-26, 100, 226]
    assert f["B"]["base"] == -47800 and f["B"]["payback"] == [None]*3
    assert f["D"]["capital"] is None and f["D"]["payback"] == [None]*3
    assert solve(n, Settings())["best"]["ids"] == ["B", "C"]

def test_constraints_apply_to_the_whole_combination_and_all_strategies():
    n = demo_network()
    s = Settings(business={"B": COSTS, "C": COSTS, "H": {**COSTS, "availability": "unavailable"}},
                 limits={"availableOnly": True, "maxCapital": 299999.99, "maxPayback": 12})
    r = solve(n, s)
    for row in [r["best"], r["balanced"], r["baseline"], *r["plans"], *r["methods"]]:
        assert row["ids"] in (["B"], ["C"])
    assert r["checked"] == 2
    s.limits.maxCapital = 300000
    assert solve(n, s)["best"]["ids"] == ["B", "C"]
    s.limits.maxPayback = 11
    assert solve(n, s)["best"]["ids"] == ["B"]
    s.limits.maxPayback = 10
    assert solve(n, s)["best"]["ids"] == []
    s.limits = None
    assert solve(n, s)["best"]["ids"] == ["B", "C"]

def test_api_exports_and_explains_capital_and_constraints_without_records():
    from server.advisor import report, respond
    n = demo_network()
    s = Settings(business={"C": COSTS}, limits={"maxPayback": 12})
    r = solve(n, s)
    assert "12 个月" in respond("C 店多久回本", n, s, r, {})
    assert "启动资金" in report(n, s, r)
    assert "150,000" in report(n, s, r)
    assert "回本" in respond("C 店有哪些经营风险", n, s, r, {})


@pytest.mark.parametrize("business,limits", [
    ({"A": {"orders": -1}}, {}), ({"A": {"days": 0}}, {}),
    ({"C": {"equipment": -1}}, {}), ({"B": {"availability": "empty"}}, {}),
    ({"A": {"price": float("nan")}}, {}), ({}, {"maxCapital": -1}), ({}, {"maxPayback": 0}),
])
def test_invalid_business_assumptions(business, limits):
    with pytest.raises(ValueError):
        Settings(business=business, limits=limits)
