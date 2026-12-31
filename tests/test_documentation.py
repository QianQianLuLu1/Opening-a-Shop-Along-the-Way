"""Local links and the documents that ship with the app."""
from dataclasses import asdict
import json

from scripts import acceptance, check_docs, release_pages
from scripts.package_windows import DOCUMENTS, ROOT


def test_source_documentation_is_consistent():
    assert not check_docs.check()
    assert all((ROOT / name).is_file() for name in DOCUMENTS)


def test_broken_links_and_missing_release_references_are_reported(tmp_path):
    docs = tmp_path / "docs"
    docs.mkdir()
    (tmp_path / "README.md").write_text(
        "[可用](docs/说明.md#使用-demo) [错标题](docs/说明.md#旧) [图](absent.png)", "utf8")
    (docs / "说明.md").write_text("# 使用 Demo\n", "utf8")
    (docs / "V10使用指南.md").write_text("[未随包](../README.md)", "utf8")
    (tmp_path / "scripts").mkdir()
    (tmp_path / "scripts/example.py").write_text('source = "docs/missing.md"', "utf8")
    errors = check_docs.check(tmp_path, ["README.md", "docs/说明.md", "docs/V10使用指南.md"])
    assert len(errors) == 4
    assert all(any(term in e for e in errors) for term in ["#旧", "absent.png", "未随包", "missing.md"])


def test_release_guide_and_report_use_current_inputs(tmp_path):
    checks = [asdict(acceptance.Result(s.key, s.title, "passed", .1, 0))
              for s in acceptance.plan(tmp_path, True)[:-1]]
    (tmp_path / "progress.json").write_text(json.dumps(checks), "utf8")
    for name in ("shots", "samples", "V10"):
        (tmp_path / name).mkdir()
    for shot in release_pages.PREVIEWS.values():
        image = tmp_path / "shots" / (shot + ".png")
        image.parent.mkdir(parents=True, exist_ok=True)
        image.write_bytes(b"\x89PNG")
    table = "| 金额 |\n| --- |\n| 100 |\n\n"
    for name in release_pages.SAMPLES:
        (tmp_path / "samples" / (name + ".md")).write_text("总月租 1\n\n一次性投入 2\n\n" + table, "utf8")
    for name in release_pages.REPORTS:
        (tmp_path / "V10" / (name + ".md")).write_text("85 / 100\n\n" + table * 2, "utf8")
    release_pages.render(tmp_path)
    output = tmp_path / "V10"
    assert (output / "V10使用指南.md").read_bytes() == (ROOT / "docs/V10使用指南.md").read_bytes()
    report = (output / "验收结果.md").read_text("utf8")
    assert all(item["title"] in report for item in checks)
    assert "GATE:" not in report and "倒计时" not in report
    for name in release_pages.TABLES:
        filename = "templates/" + name + "导入模板.csv"
        assert (output / filename).read_bytes() == (ROOT / "docs" / filename).read_bytes()
