from server.engine import solve
from server.models import Settings
from server.sample import demo_network


def test_profit_checks_all_combinations_and_keeps_coverage():
    net = demo_network()
    settings = Settings(strategy="profit", business={
        p.id: {"orders": 200 if p.id == "E" else 150, "projection": {}} for p in net.candidates
    })
    result = solve(net, settings)
    assert result["best"]["ids"] == ["B", "C"]
    assert result["balanced"]["ids"] == ["B", "H"]
    winner = result["profit"]
    assert winner["ids"] == ["E", "H"]
    assert winner["gain"] == 9
    assert winner["earnings"] == dict(revenue=231000, monthly=50000, gap=None, needed=None, payback=None)
    assert result["alternatives"]["runnerUp"]["ids"] == ["E", "G"]
    assert result["plans"][0] == winner


def test_profit_requires_reviewed_inputs_and_sufficient_cash():
    net = demo_network()
    inputs = dict(renovation=60000, equipment=30000, franchise=10000, transfer=20000, deposit=30000,
                  stock=10000, prepaid=29000, reserve=20000, promotion=0)
    s = Settings(strategy="profit", count=1, limits=dict(maxNeeded=213000), business={
        "C": dict(**inputs, projection=dict(loss=10, curve=[0] + [100] * 11)),
        "B": inputs, "H": dict(**inputs, availability="unavailable", projection={}),
        "A": dict(projection={})
    })
    r = solve(net, s)
    assert r["profit"]["ids"] == ["C"]
    assert r["profit"]["earnings"] == dict(monthly=3700, revenue=89100, gap=4000, needed=213000, payback=32.43)
    s.limits.maxNeeded = 212999.99
    assert solve(net, s)["profit"]["ids"] == []
    s.limits.maxNeeded = None
    s.business.pop("A")
    s.business["C"].projection.loss = 100
    result = solve(net, s)
    assert result["profit"]["ids"] == []
    assert "结余" in result["profitReason"]
    s.business["C"].projection = None
    assert "确认" in solve(net, s)["profitReason"]


def test_profit_report_and_dialogue_use_selected_ranking():
    from server.advisor import report, respond, decision_reason
    net = demo_network()
    s = Settings(strategy="profit", business={
        p.id: {"orders": 200 if p.id == "E" else 150, "projection": {}} for p in net.candidates})
    r = solve(net, s)
    for output in (report(net, s, r), respond("盈利优先", net, s, r, {}),
                   decision_reason(s, r, r["best"], None)):
        assert "E + H" in output
        assert "50,000" in output


def test_suggested_extra_store_must_fit_remaining_cash():
    net=demo_network()
    s=Settings(strategy="profit",count=3,limits={"maxNeeded":100},business={
        p.id:dict(renovation=100,equipment=0,franchise=0,transfer=0,deposit=0,stock=0,prepaid=0,
                  reserve=0,promotion=0,projection={}) for p in net.candidates})
    result=solve(net,s)
    assert result["profit"]["earnings"]["needed"]==100
    assert not result["gap"]["options"]
    assert result["context"]["profitValue"]>0
