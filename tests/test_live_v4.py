"""Release checker invariants. Never send requests from this test."""
import pytest
from scripts import check_live_v4 as check


def test_reserved_budget_and_fixed_location():
    options=check.settings(60)
    assert options["maxRequests"]<=45
    assert options["radius"]==1500 and options["qps"]<=3
    assert (options["exits"],options["offices"],options["candidates"])==(3,6,4)
    for count in (0,None,61,-1,True):
        with pytest.raises(ValueError):
            check.settings(count)


def test_summary_is_aggregate_only_and_cannot_claim_missing_evidence():
    report=check.Receipt()
    report.notes.add("此处不得写入响应体或 url")
    assert not report.public()["ok"]
    for name in check.STAGES:
        report.done.add(name)
    report.first=0.96
    report.total=4.7
    report.web=34
    report.js=2
    summary=report.public()
    assert summary["ok"] and summary["city"]=="杭州" and summary["area"]=="钱江新城"
    assert summary["notes"]==[]
    report.stop="quota"
    assert not report.public()["ok"]
    report.stop=None
    report.web=0
    assert not report.public()["ok"]


def test_no_non_vendor_redirects_can_carry_credentials():
    assert check.vendor("https://webapi.amap.com/maps")
    assert check.vendor("https://a.autonavi.com/x")
    for url in ("http://webapi.amap.com/maps","https://webapi.amap.com.invalid","https://amap.com@bad.invalid",
                "https://notamap.com","amapuri://workInAmap/create"):
        assert not check.vendor(url)
