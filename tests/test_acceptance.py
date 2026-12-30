"""The acceptance runner must be honest even when a build, browser or package fails."""
from pathlib import Path
import json
import sys
from scripts import acceptance as a


def test_default_and_release_cover_the_right_boundaries(tmp_path):
    regular = a.plan(tmp_path, release=False)
    shipping = a.plan(tmp_path, release=True)
    base = {"build", "node", "python", "wizard", "projects", "offline", "offline-flow"}
    assert base <= {s.key for s in regular}
    assert not {"windows", "baota", "bundle"} & {s.key for s in regular}
    seen = set()
    for item in shipping:
        assert item.key not in seen
        assert set(item.needs) <= seen
        assert item.timeout > 0
        assert not any(v in item.command for v in ("--fetch", "--live"))
        seen.add(item.key)
    assert base | {"windows", "baota", "source", "packages", "bundle", "mobile", "appearance"} <= seen
    assert set(shipping[-1].needs) == seen - {"bundle"}
    assert 0 < a.REVIEW_SECONDS <= 480
    assert a.REVIEW_SECONDS < a.AGENT_BUDGET_SECONDS < 600
    assert sum(time for _, _, time in a.REVIEW) == a.REVIEW_SECONDS


def task(key, text, needs=(), timeout=10):
    return a.Step(key,key,(sys.executable,"-c",text),needs,timeout)


def test_nonzero_process_stops_dependents_but_not_independent_evidence(tmp_path):
    steps=[task("one","print('line <b>unsafe</b>'); raise SystemExit(9)"),
           task("two","print('must not run')",("one",)),
           task("three","print('good')")]
    result=a.execute(steps,tmp_path)
    assert [x.status for x in result]==["failed","blocked","passed"]
    assert result[0].code==9
    assert not (tmp_path/"logs/two.log").exists()
    assert a.write_report(tmp_path,result,False)==1
    doc=json.loads((tmp_path/"result.json").read_text("utf8"))
    assert doc["status"]=="failed" and doc["review_budget_seconds"]<=480
    assert doc["agent_budget_seconds"]==570 and not doc["manual_required"]
    report=(tmp_path/"index.html").read_text("utf8")
    assert "logs/one.log" in report and "<b>unsafe</b>" not in report
    assert "two" in report and "three" in report
    assert "logs/two.log" not in report


def test_timeout_cannot_turn_green(tmp_path):
    result=a.execute([task("timeout","import time; time.sleep(4)",timeout=.1)],tmp_path)
    assert result[0].status=="timeout"
    assert a.write_report(tmp_path,result,False)==1


def test_no_stale_green_report_and_no_inherited_provider_keys(tmp_path,monkeypatch):
    monkeypatch.setenv("AMAP_WEB_KEY","not-for-tests")
    monkeypatch.setenv("SHUNLU_TEAM","1")
    monkeypatch.setenv("OPENAI_API_KEY","not-for-tests")
    result=a.execute([task("clean","import os; assert all(k not in os.environ for k in ['AMAP_WEB_KEY','OPENAI_API_KEY','SHUNLU_TEAM']); print('passed')")],tmp_path)
    assert a.write_report(tmp_path,result,False)==0
    assert json.loads((tmp_path/"result.json").read_text("utf8"))["status"]=="passed"
    assert a.write_report(tmp_path,[],False)==1
    assert json.loads((tmp_path/"result.json").read_text("utf8"))["status"]=="failed"


def test_nonempty_complete_results_required_even_when_tools_exit_zero(tmp_path):
    for key, output in (
        ("node", "# pass 3\n# skipped 1"),
        ("node", "# pass 3\n# fail 1"),
        ("node", "# pass 3\n# cancelled 1"),
        ("node", "# pass 0"),
        ("node", "# pass 3\n# todo 1"),
        ("python", "3 passed, 1 xfailed"),
        ("python", "3 passed, 1 deselected"),
        ("python", "1 failed, 3 passed"),
        ("python", "3 passed, 1 skipped"),
        ("python", "no tests ran"),
    ):
        step = task(key, f"print({output!r})")
        result = a.run_one(step, tmp_path / (key + ".log"), a.clean_env(str(tmp_path)))
        assert result.status == "failed", (key, output)
        assert "完整通过" in result.message


def test_report_surfaces_first_failing_browser_check_not_outer_process(tmp_path):
    log = """Traceback (most recent call last):
  File "scripts/check_v7.py", line 309, in run
    assert '27,000' in text
AssertionError
Traceback (most recent call last):
  File "scripts/release_checks.py", line 25, in offline
    subprocess.run()
subprocess.CalledProcessError: Command failed with exit status 1."""
    step = task("offline-legacy", f"print({log!r}); raise SystemExit(1)")
    result = a.run_one(step, tmp_path / "browser.log", a.clean_env(str(tmp_path)))
    assert result.status == "failed"
    assert "check_v7.py" in result.message and "27,000" in result.message
    assert "CalledProcessError" not in result.message


def test_bundle_cannot_ship_from_incomplete_or_reused_progress(tmp_path):
    import pytest
    from dataclasses import asdict
    from scripts.release_pages import verified_checks
    expected = a.plan(tmp_path, release=True)[:-1]
    complete = [asdict(a.Result(s.key, s.title, "passed", .25, 0)) for s in expected]
    progress = tmp_path / "progress.json"
    for bad in ([], complete[:-1], complete + complete[:1], [dict(complete[0], status="failed"), *complete[1:]],
                [dict(complete[0], code=1), *complete[1:]], list(reversed(complete))):
        progress.write_text(json.dumps(bad), "utf8")
        with pytest.raises(ValueError):
            verified_checks(tmp_path)
    progress.write_text(json.dumps(complete), "utf8")
    assert verified_checks(tmp_path) == complete


def test_build_and_python_qa_do_not_load_workstation_dotenv(tmp_path, monkeypatch):
    monkeypatch.setenv("PYTHON_DOTENV_DISABLED","0")
    monkeypatch.setenv("VITE_LOCAL_KEY","fixture")
    monkeypatch.setenv("NODE_OPTIONS","--no-warnings")
    env = a.clean_env(str(tmp_path))
    assert env.get("PYTHON_DOTENV_DISABLED") == "1"
    assert "VITE_LOCAL_KEY" not in env and "NODE_OPTIONS" not in env
    # Resolve the actual build config without allowing the loader to open any .env file.
    import subprocess
    import shutil
    if shutil.which("node") and (a.ROOT/"node_modules/vite").is_dir():
        subprocess.run(["node","--input-type=module","-e","""
            import assert from "node:assert/strict"
            import {resolveConfig} from "vite"
            const config = await resolveConfig({configLoader:"runner", envFile:false}, "build")
            assert.equal(config.envDir, false)
        """],cwd=a.ROOT,env=env,check=True,timeout=30)
