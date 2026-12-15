"""Local intent and quantitative explanations must work without an API key."""
import pytest

from server.advisor import local_intent, report, respond
from server.engine import solve
from server.models import Settings
from server.sample import demo_network


@pytest.mark.parametrize("message, amount", [
    ("预算下调两成",48000), ("总预算增加20％",72000), ("预算下降百分之二十",48000),
    ("预算降到八成",48000), ("预算减少五千",55000), ("预算改成四万五千",45000),
    ("租金预算上调到45,000元",45000), ("降低预算两成",48000),
])
def test_budget_adjustment(message,amount):
    assert local_intent(message,Settings(),demo_network()) == {"budget":amount}


def test_multi_turn_ids_do_not_overlap():
    net = demo_network()
    net.candidates.append(net.candidates[0].model_copy(update={"id":"M","name":"新候选"}))
    initial = Settings(closed=["M2"],exclude=["M","C"])
    assert local_intent("恢复 M2", initial, net) == {"closed":[]}
    assert local_intent("恢复 江锦路 C 口", initial, net) == {}
    assert local_intent("恢复C点，关闭M3", initial, net) == {"closed":["M2","M3"],"exclude":["M"]}
    assert local_intent("M1权重翻倍", initial, net) == {"weights":{"M1":2}}


def test_rent_uses_current_quote_not_total_budget():
    net = demo_network()
    s = Settings(rents={"B":25000})
    for text in ("C月租上涨20%", "C点月租上涨百分之二十", "万象城西的租金上涨两成"):
        patch = local_intent(text, s, net)
        assert patch == {"rents":{"B":25000,"C":34800}}
    s = Settings.model_validate({**s.model_dump(), **patch})
    assert local_intent("C租金再降一成", s, net)["rents"]["C"] == 31320
    assert local_intent("绕行2分45秒，最多两家", s, net) == {"limit":165,"count":2}
    assert local_intent("B降租10%，C租金降至两万八千",s,net) == {"rents":{"B":22500,"C":28000}}


def test_explanations_derive_from_the_network():
    net, settings = demo_network(), Settings(rents={"C":34800})
    result = solve(net,settings)
    def answer(q):
        return respond(q,net,settings,result,{})
    assert "2,800" in answer("C 需要降租多少？")
    assert "116 秒" in answer("为什么不选最近的？")
    assert "6 个" in answer("有多少竞品")
    net.competitors.clear()
    assert "0 个" in answer("有多少竞争对手")


def test_cost_difference_counts_monthly_fixed_cost_per_shop():
    net, s = demo_network(), Settings(budget=48000)
    result = solve(net,s)
    assert result["best"]["ids"] == ["G","H"] and result["second"]["ids"] == ["B"]
    # 48k + 2 * 24k vs 28k + 24k, or 44k / 420 yuan per daily order.
    body = report(net,s,result)
    assert "44,000 元" in body and "105 单" in body
    assert "首选 G + H 新店合计月结余" in body and "次选 B 新店合计月结余" in body
    s.price = s.variable
    assert "增加销量无法补齐" in report(net,s,solve(net,s))
