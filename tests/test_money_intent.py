"""Quotes are atomic. Both versions must read the whole number or ask again."""
import json
from pathlib import Path
import shutil
import subprocess

import pytest

from server.advisor import local_intent, scenario_intent
from server.main import demo
from server.models import Settings
from server.sample import demo_network


ROOT = Path(__file__).resolve().parents[1]

QUOTES = {
    "房租谈到两万两千九百九十九元": 22999,
    "C店租金为2.299999万元": 22999.99,
    "报价二点二九九九九九万": 22999.99,
    "租金降到２２，９９９．９９元": 22999.99,
    "月租改成两万零八十元": 20080,
    "C店报价二万三千零七元": 23007,
    "C店月租为2万2千9百9十9元": 22999,
    "C店月租为两万零九元": 20009,
    "C 店月租 2 万 3": 23000,
    "C店月租二点三万": 23000,
    "C店月租22.99999千元": 22999.99,
    "C店月租〇元": 0,
    "C店月租为0.01元": 0.01,
    "C店再降六千零一元": 22999,
    "那再减0.600001万元": 22999.99,
    "那再降百分之十": 26100,
    "C店报价两万三千元再降一元": 22999,
    "C店租金降至1.999999万": 19999.99,
    "C店租金为两万一千零三十元": 21030,
    "C店月租一万零一十元": 10010,
    "报价两万零五百元": 20500,
    "C店月租十万元": 100000,
    "C店月租两万两千九百九十九点九九元": 22999.99,
}

INVALID = [
    "2.2999999万元", "22999.999元", "2.万", "2..3万", "2万3万", "23,00元",
    "2,29,999元", "-23000元", "−2.3万元", "负一万元", "2亿", "一万二千三",
    "二百百元", "2万3百百元", "2万23元", "2.3万1千元", "2.3e4元",
    "2到3万元", "2万-3万元", "2千3千元", "2万元5角", "1000000001元",
    "2,,000元", "2万多元", "2万左右", "二十几万", "2万或3万", "",
]
ATOMIC = ["C 店排队 33 秒，月租改为" + price for price in INVALID] + [
    "C 店排队 20 秒，预算 0.0000001 万",
    "C 店排队 35 秒，报价两万，B店月租一万三千千元",
    "那再降 0.0000001 万元", "再涨 0.001 元", "C 店租金降到负三万元",
    "再降三万元", "预算再降七万", "C 店租金再涨十亿元", "报价 10 亿元再涨 1 元",
]
COMBINED = {
    "预算改成五万零五百元，C店排队十六秒，报价二万零三百零五元": (50500, {"C": 20305}, 16),
    "C 店等半分钟，报价二万二千九百九十九元，B 店报价2.8万元": (60000, {"C": 22999, "B": 28000}, 30),
    "C 店等17秒预算6万报价2.299999万元": (60000, {"C": 22999.99}, 17),
    "预算再降一万零一元，月租降到2.299999万元": (49999, {"C": 22999.99}, 16),
}


@pytest.fixture(scope="module", params=["python", "standalone"])
def results(request):
    items = list(QUOTES) + ATOMIC + list(COMBINED)
    if request.param == "python":
        net = demo_network()
        initial = Settings(waitSeconds={"C": 16})
        answers = {}
        for q in items:
            patch, _, clarify = scenario_intent(q, initial, net, "C")
            answers[q] = ({**initial.model_dump(), **patch}, bool(clarify))
        return answers
    if not shutil.which("node") or not (ROOT / "node_modules" / "esbuild").exists():
        pytest.skip("Browser parity needs Node and the frontend dependencies")
    code = """
        import {buildSync} from 'esbuild'
        import {readFileSync} from 'node:fs'
        const {seed,items}=JSON.parse(readFileSync(0,'utf8'))
        const build=buildSync({entryPoints:['src/browserApi.ts'],bundle:true,write:false,platform:'node',format:'esm'})
        const {offline}=await import('data:text/javascript;base64,'+Buffer.from(build.outputFiles[0].contents).toString('base64'))
        globalThis.window={__SHUNLU_CASE__:{coffee:seed}}
        const data=offline('chat',{...offline('demo'),text:'C 店排队 16 秒'})
        const answers={}
        for(const text of items){
          try{
            const result=offline('chat',{...data,text})
            answers[text]=[result.settings,/请/.test(result.text)]
          }catch{answers[text]=[{},false]}
        }
        process.stdout.write(JSON.stringify(answers))
    """
    response = subprocess.run(
        ["node", "--input-type=module", "-e", code], cwd=ROOT, check=True, timeout=45,
        input=json.dumps({"seed":demo("coffee"), "items":items}).encode(), stdout=subprocess.PIPE,
    )
    return json.loads(response.stdout)


@pytest.mark.parametrize("text, expected", QUOTES.items())
def test_quote_is_exact(results, text, expected):
    settings, _ = results[text]
    assert settings["rents"] == {"C": expected}
    assert settings["budget"] == 60000
    assert settings["waitSeconds"] == {"C": 16}


@pytest.mark.parametrize("text", ATOMIC)
def test_reject_ambiguous_or_inexact_amount_without_partial_edit(results, text):
    settings, clarify = results[text]
    assert clarify, text
    assert settings["rents"] == {}
    assert settings["budget"] == 60000
    assert settings["waitSeconds"] == {"C": 16}


@pytest.mark.parametrize("text, expected", COMBINED.items())
def test_cents_and_followups_do_not_swallow_other_instructions(results, text, expected):
    settings, _ = results[text]
    assert (settings["budget"], settings["rents"], settings["waitSeconds"]["C"]) == expected


def test_direct_local_intent_rejects_unparsed_tails():
    net = demo_network()
    assert local_intent("C 店月租 2.299999 万", Settings(), net) == {"rents":{"C":22999.99}}
    assert local_intent("C 店月租 2.2999999 万", Settings(), net) == {}
