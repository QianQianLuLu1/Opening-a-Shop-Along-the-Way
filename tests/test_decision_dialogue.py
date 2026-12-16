"""Run the same questions through the local API and the actual standalone bundle."""
import asyncio
import json
from pathlib import Path
import shutil
import subprocess

import httpx
import pytest

from server import main


ROOT = Path(__file__).resolve().parents[1]
CASES = {
    "quote": ["C 店排队 15 秒，租金改为 23000 元"],
    "later": ["C 店等 16 秒", "月租降到 2 万 3 千", "那再降 1 元呢"],
    "words": ["C 店报价两万三千元，B 店报价二点八万元"],
    "adjust": ["C 店租金减少 1000 元，预算降一万", "C 店再降租两成"],
    "exit": ["C 店等 15 秒", "江锦路 C 口等 30 秒"],
    "old": ["S1 店租金改为 3 万"],
    "compound": ["C 店等 1 分 30 秒，B 店排队半分钟，绕行上限改为两分四十五秒"],
    "outside": ["C 店排队 3600 秒", "那为什么不选它？"],
    "strategy": ["C 店等 16 秒，切换综合策略，报价 23000 元"],
    "empty": ["总预算改到 0 元"],
    "cycle": ["C 店排队 15 秒", "那再多等一秒呢？", "报价 23000 元", "为什么没选 C 店", "再降 1 元"],
    "excluded": ["排除 C 店", "为什么不选 C 店？"],
    "tight": ["预算改为四万八千元"],
    "weighted": ["M1 权重翻倍"],
    "joined": ["C 店等 15 秒 B 店报价 23000 元", "B 店等半分钟和 C 店等十六秒"],
    "unclear": ["C 店和 B 店等 15 秒"],
    "badshop": ["C店等15秒和Z店报价21000元"],
    "badwait": ["C店排队 -1 秒，报价 23000 元"],
    "badrent": ["C店排队 30 秒，租金改为 -1 元"],
    "stops": ["关闭 M2，恢复 M1，排除 C 口"],
    "relative_time": ["C 店等 1 分钟 30 秒，绕行放宽半分钟"],
    "spoken": ["C 店报价 2 万 3，B 店租金两万八"],
    "mixed": ["C 店等 15 秒，报价 23000 元，B 店等 10 秒，M1 权重翻倍"],
    "cents": ["C 店等 16 秒，报价 23000 元", "月租降到 22999.99 元"],
    "adjacent": ["C 店等 15 秒预算 6 万报价 23000 元"],
    "renegotiate": ["C 店报价 24000 元再降 1000 元", "C 店再降一千元"],
}


@pytest.fixture(scope="module", params=["api", "standalone"])
def dialogue(request):
    seed = main.demo("coffee")
    if request.param == "standalone":
        if not shutil.which("node") or not (ROOT / "node_modules" / "esbuild").exists():
            pytest.skip("Standalone parity needs Node and the frontend dependencies")
        script = """
          import {buildSync} from 'esbuild'
          import {readFileSync} from 'node:fs'
          const {seed,cases}=JSON.parse(readFileSync(0,'utf8'))
          const js=buildSync({entryPoints:['src/browserApi.ts'],bundle:true,write:false,platform:'node',format:'esm'})
          const {offline}=await import('data:text/javascript;base64,'+Buffer.from(js.outputFiles[0].contents).toString('base64'))
          const helpers=buildSync({entryPoints:['src/scenarios.ts'],bundle:true,write:false,platform:'node',format:'esm'})
          const {decisionReason}=await import('data:text/javascript;base64,'+Buffer.from(helpers.outputFiles[0].contents).toString('base64'))
          globalThis.window={__SHUNLU_CASE__:{coffee:seed}}
          const answers={}
          for(const [name,turns] of Object.entries(cases)){
            let data=offline('demo')
            answers[name]=turns.map(text=>{
              const before=data
              data=offline('chat',{...data,text})
              return {settings:data.settings,focusSite:data.focusSite,text:data.text,best:data.result.best,
                reason:decisionReason?.(before,data,data.focusSite)??'',
                result:{alternatives:data.result.alternatives,plans:data.result.plans}}
            })
          }
          process.stdout.write(JSON.stringify(answers))
        """
        proc = subprocess.run(
            ["node", "--input-type=module", "-e", script], cwd=ROOT, check=True, timeout=45,
            input=json.dumps({"seed": seed, "cases": CASES}).encode(), stdout=subprocess.PIPE,
        )
        return json.loads(proc.stdout)

    async def local():
        answers = {}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://testserver") as client:
            for name, turns in CASES.items():
                answers[name] = []
                settings, focus = seed["settings"], None
                for text in turns:
                    res = await client.post("/api/chat", json=dict(network=seed["network"], settings=settings,
                                                                    text=text, focusSite=focus))
                    assert res.is_success, (text, res.text)
                    body = res.json()
                    settings, focus = body["settings"], body.get("focusSite")
                    answers[name].append({**body, "best": body["result"]["best"]})
        return answers

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(main, "LLM", "")
        patch.setattr(main.providers, "_client", lambda: pytest.fail("No remote services in local dialogue"))
        return asyncio.run(local())


def test_single_store_quote_never_replaces_total_budget(dialogue):
    row = dialogue["quote"][0]
    assert row["settings"]["budget"] == 60000
    assert row["settings"]["rents"] == {"C": 23000}
    assert row["settings"]["waitSeconds"] == {"C": 15}
    assert row["best"]["ids"] == ["B", "C"]


def test_follow_up_price_can_cross_the_tie(dialogue):
    _, tie, lower = dialogue["later"]
    assert tie["settings"]["rents"] == {"C": 23000}
    assert lower["settings"]["rents"] == {"C": 22999}
    assert lower["settings"]["budget"] == 60000
    assert lower["best"]["ids"] == ["B", "C"]


def test_spoken_quotes_keep_all_units(dialogue):
    assert dialogue["words"][0]["settings"]["rents"] == {"C": 23000, "B": 28000}


def test_relative_changes_use_the_previous_amount(dialogue):
    first, second = dialogue["adjust"]
    assert first["settings"]["rents"] == {"C": 28000}
    assert second["settings"]["rents"] == {"C": 22400}
    assert second["settings"]["budget"] == 50000


def test_explicit_exit_invalidates_previous_shop_focus(dialogue):
    first, later = dialogue["exit"]
    assert later["settings"] == first["settings"]
    assert not later.get("focusSite") and "请" in later["text"]


def test_existing_store_rent_requires_clarification(dialogue):
    row = dialogue["old"][0]
    assert row["settings"]["budget"] == 60000
    assert not row["settings"]["rents"] and "请" in row["text"]


def test_wait_and_detour_have_independent_units(dialogue):
    row = dialogue["compound"][0]
    assert row["settings"]["waitSeconds"] == {"C": 90, "B": 30}
    assert row["settings"]["limit"] == 165


def test_site_challenger_is_not_truncated_with_top_ten(dialogue):
    row = dialogue["outside"][0]["result"]
    assert all("C" not in plan["ids"] for plan in row["plans"])
    assert row["alternatives"]["bySite"]["C"] == ["B", "C"]


def test_second_option_uses_the_active_strategy(dialogue):
    row = dialogue["strategy"][0]["result"]
    assert row["alternatives"]["runnerUp"]["ids"] == ["A", "H"]
    assert row["alternatives"]["bySite"]["C"] == ["B", "C"]
    assert row["alternatives"]["bySite"]["H"] == ["B", "C"]


def test_no_false_runner_up_for_empty_solution(dialogue):
    row = dialogue["empty"][0]["result"]
    assert row["alternatives"]["runnerUp"] is None
    assert not any(row["alternatives"]["bySite"].values())


def test_tie_explanation_distinguishes_price_and_time(dialogue):
    _, changed, tie, why, lower = dialogue["cycle"]
    for row, expected in ((changed, ("B + C", "B + H", "16 条", "6,000")),
                          (tie, ("51,000", "36.3", "54.8", "平均")),
                          (why, ("51,000", "36.3", "54.8", "平均")),
                          (lower, ("B + C", "B + H", "1 元"))):
        assert all(value in row["text"] for value in expected), row["text"]
        if "reason" in row:
            assert all(value in row["reason"] for value in expected), row["reason"]


def test_strategy_change_compares_to_the_previous_actual_selection(dialogue):
    text = dialogue["strategy"][0]["text"]
    assert "仍选 B + H" not in text
    assert all(x in text for x in ("B + C", "B + H", "综合", "14.904", "13.831"))


def test_history_compares_previous_portfolio_at_current_wait(dialogue):
    row = dialogue["outside"][0]
    for text in (row["text"], row.get("reason", row["text"])):
        assert all(x in text for x in ("B + H", "B + C", "11 条", "16 条")), text


def test_followup_on_excluded_store_explains_the_actual_blocker(dialogue):
    first, follow = dialogue["excluded"]
    assert "原组合 B + C" in first["text"]
    assert follow["settings"] == first["settings"]
    assert "C 店已排除" in follow["text"]
    assert "A + H" not in follow["text"]


def test_old_portfolio_infeasible_after_edit(dialogue):
    for case, expected in (("excluded", ("排除", "C")), ("tight", ("超", "9,000", "预算"))):
        row = dialogue[case][0]
        assert all(x in row["text"] for x in expected), row["text"]
        if "reason" in row:
            assert all(x in row["reason"] for x in expected), row["reason"]


def test_spoken_store_changes_keep_their_own_target(dialogue):
    first, second = dialogue["joined"]
    assert first["settings"]["rents"] == {"B": 23000}
    assert first["settings"]["waitSeconds"] == {"C": 15}
    assert second["settings"]["waitSeconds"] == {"B": 30, "C": 16}
    assert "B 店" in second["text"] and "30 秒" in second["text"]
    assert "C 店" in second["text"] and "16 秒" in second["text"]


@pytest.mark.parametrize("case", ["unclear", "badshop", "badwait", "badrent"])
def test_ambiguous_or_invalid_multi_edit_is_atomic(dialogue, case):
    row = dialogue[case][0]
    assert "请" in row["text"] and not row["settings"]["waitSeconds"]
    assert not row["settings"]["rents"] and row["settings"]["budget"] == 60000


def test_multiple_station_commands_remain_separate(dialogue):
    s = dialogue["stops"][0]["settings"]
    assert s["closed"] == ["M2"]
    assert s["exclude"] == []
    assert dialogue["weighted"][0]["settings"]["weights"] == {"M1": 2}


def test_relative_limit_is_not_a_store_wait(dialogue):
    row = dialogue["relative_time"][0]
    assert row["settings"]["limit"] == 210 and row["settings"]["waitSeconds"] == {"C": 90}


def test_short_spoken_lease_units_do_not_drop_thousands(dialogue):
    assert dialogue["spoken"][0]["settings"]["rents"] == {"C": 23000, "B": 28000}


def test_follow_up_explains_focused_store_outside_top_ten(dialogue):
    answer = dialogue["outside"][1]["text"]
    assert "B + C" in answer and "11 条" in answer


def test_last_station_clause_does_not_hide_shop_edits(dialogue):
    answer = dialogue["mixed"][0]["text"]
    assert all(term in answer for term in ("B 店", "10 秒", "C 店", "15 秒", "23,000", "M1", "权重"))


def test_cent_below_the_tie_wins_even_above_whole_yuan_ceiling(dialogue):
    row = dialogue["cents"][1]
    assert row["best"]["ids"] == ["B", "C"] and row["best"]["rent"] == 50999.99
    assert "0.01 元" in row["text"] and "整元" in row["text"]


def test_adjacent_budget_does_not_steal_the_quote_target(dialogue):
    settings = dialogue["adjacent"][0]["settings"]
    assert settings["budget"] == 60000 and settings["rents"] == {"C": 23000}
    assert settings["waitSeconds"] == {"C": 15}


def test_renegotiation_tracks_most_recent_quote_in_order(dialogue):
    first, second = dialogue["renegotiate"]
    assert first["settings"]["rents"] == {"C": 23000}
    assert second["settings"]["rents"] == {"C": 22000}
