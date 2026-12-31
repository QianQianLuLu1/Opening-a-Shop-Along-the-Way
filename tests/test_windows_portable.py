"""Local-only packaging and launcher checks. No Python downloads or AMap requests."""
from hashlib import sha256
import os
from pathlib import Path
import subprocess
import sys

import pytest

from scripts import launch, package_windows, portable_windows as portable


def test_stale_web_release_stops_packaging(tmp_path):
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_build({})
    main, chunk, index = tmp_path / "main.js", tmp_path / "aux.js", tmp_path / "index.html"
    index.write_text(f'<meta name="application-version" content="{package_windows.VERSION}"><script src="/assets/main.js"></script>')
    main.write_bytes(b"x.waitSeconds")
    chunk.write_bytes(b"x.context")
    assets = {"dist/assets/main.js": main, "dist/assets/aux.js": chunk, "dist/index.html": index}
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_build(assets)
    # A newer, unreferenced chunk lying beside a stale home page is not enough.
    chunk.write_bytes(b"x.inspections")
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_build(assets)
    main.write_bytes(b"x.waitSeconds + x.inspections")
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_build(assets)
    main.write_bytes(b"x.waitSeconds + x.inspections shunlu-projects-v1")
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_build(assets)
    worker = tmp_path / "field-sw.js"
    worker.write_bytes(b"shunlu-field-1234")
    assets["dist/field-sw.js"] = worker
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_build(assets)
    main.write_bytes(b"x.waitSeconds + x.inspections shunlu-projects-v1 selectionBrief")
    package_windows.check_web_build(assets)
    index.write_text('<meta name="application-version" content="6.0.0"><script src="/assets/main.js"></script>')
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_build(assets)


def test_start_needs_both_web_pages(tmp_path, monkeypatch):
    monkeypatch.setattr(launch, "ROOT", tmp_path)
    (tmp_path / "dist").mkdir()
    for entry in ("index.html", "amap.html"):
        with pytest.raises(RuntimeError, match=entry):
            launch.check_web_files()
        (tmp_path / "dist" / entry).touch()
    with pytest.raises(RuntimeError, match="V10"):
        launch.check_web_files()
    (tmp_path / "dist" / "index.html").write_text(
        f'<meta name="application-version" content="{package_windows.VERSION}"><script src="/assets/main.js"></script>')
    (tmp_path / "dist" / "assets").mkdir()
    (tmp_path / "dist" / "assets" / "main.js").write_bytes(b"x.waitSeconds + x.inspections shunlu-projects-v1 selectionBrief")
    with pytest.raises(RuntimeError, match="V10"):
        launch.check_web_files()
    (tmp_path / "dist" / "field-sw.js").write_bytes(b"shunlu-field-1234")
    launch.check_web_files()


def test_release_rejects_stale_modified_and_unexpected_web_files(tmp_path):
    entry = tmp_path / "index.html"
    entry.write_bytes(b"current")
    assets = {"dist/index.html": entry}
    expected = {"index.html": sha256(b"current").hexdigest()}
    package_windows.check_web_snapshot(assets, expected)
    entry.write_bytes(b"old")
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_snapshot(assets, expected)
    entry.write_bytes(b"current")
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_snapshot({**assets, "dist/private.js": entry}, expected)
    with pytest.raises(SystemExit, match="npm run build"):
        package_windows.check_web_snapshot({}, expected)


def test_runtime_is_pinned_before_reading_archive(tmp_path):
    wheel = tmp_path / "sample.whl"
    expected = sha256(b"original").hexdigest()
    with pytest.raises(SystemExit, match="缺少"):
        portable.verified(wheel, expected, fetch=False)
    wheel.write_bytes(b"original")
    assert portable.verified(wheel, expected, fetch=False) == b"original"
    wheel.write_bytes(b"changed")
    with pytest.raises(SystemExit, match="SHA-256"):
        portable.verified(wheel, expected, fetch=False)
    assert wheel.read_bytes() == b"changed"
    assert len(portable.WHEELS) == 18


def test_source_bundle_refuses_modified_offline_dependencies(tmp_path):
    filename = next(iter(portable.WHEELS))
    (tmp_path / filename).write_bytes(b"not the pinned package")
    with pytest.raises(SystemExit, match="SHA-256"):
        package_windows.pinned_wheels(tmp_path)


def test_failed_verification_does_not_publish_or_overwrite_a_candidate(tmp_path):
    final = tmp_path / "参赛 文件.zip"
    with pytest.raises(RuntimeError, match="smoke"):
        with package_windows.staged_output(final) as staged:
            staged.write_bytes(b"broken")
            assert not final.exists()
            raise RuntimeError("smoke")
    assert not final.exists()
    with package_windows.staged_output(final) as staged:
        staged.write_bytes(b"verified")
    assert final.read_bytes() == b"verified"
    with pytest.raises(SystemExit, match="--output"):
        with package_windows.staged_output(final):
            pytest.fail("must not replace a verified release")
    assert final.read_bytes() == b"verified"


def test_credentials_are_blocked_without_echoing_values():
    for secret in (b"0a" * 16, b"sk-" + b"Z" * 32, b"-----BEGIN " + b"PRIVATE KEY-----"):
        with pytest.raises(SystemExit, match="example.js") as failure:
            package_windows.check_credentials("example.js", b"config = " + secret)
        assert secret.decode("ascii") not in str(failure.value)
    package_windows.check_credentials("checksums.txt", b"0a" * 32)


@pytest.mark.parametrize("name", [
    "../config", "C:/private", r"pkg\name", "/absolute", ".env", "a/.env.secret",
    "pkg/client.pem", "pkg/token.key", "pkg/private.PFX", "pkg.data/purelib/run.py",
    "pkg/private.p12", "pkg/secret.ppk", "pkg/AUX.txt", "pkg/settings.", "pkg/name ",
    "pkg/COM1.DLL", "pkg/NUL", "pkg/a?b.txt",
])
def test_runtime_rejects_unexpected_paths(name):
    with pytest.raises(SystemExit):
        portable.check_member(name)
    portable.check_member("certifi/cacert.pem")
    portable.check_member("package-1.dist-info/licenses/LICENSE")


def test_portable_never_bootstraps_a_missing_runtime(monkeypatch, tmp_path):
    embedded = tmp_path / "runtime" / "python.exe"
    embedded.parent.mkdir()
    (tmp_path / "PORTABLE.txt").write_text("portable")
    monkeypatch.setattr(launch, "ROOT", tmp_path)
    monkeypatch.setattr(launch, "EMBEDDED", embedded)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(launch, "bootstrap", lambda: pytest.fail("must never bootstrap a portable build"))
    with pytest.raises(RuntimeError, match="内置运行环境"):
        launch.main()
    embedded.write_bytes(b"")
    embedded.with_name("python312._pth").write_text(".")
    monkeypatch.setattr(sys, "executable", str(embedded))
    monkeypatch.setattr(launch, "ready", lambda: False)
    with pytest.raises(RuntimeError, match="内置依赖"):
        launch.main()
    assert not (tmp_path / ".venv").exists()


def test_default_port_can_fall_back_only_to_localhost(monkeypatch):
    class Socket:
        def __init__(self, *_):
            self.bound = []
            self.closed = False

        def bind(self, address):
            self.bound.append(address)
            if address[1] != 0:
                raise OSError("busy")

        def setsockopt(self, *_):
            pass

        def close(self):
            self.closed = True

    monkeypatch.setattr(launch.socket, "socket", Socket)
    assert launch.bind_local(None).bound == [("127.0.0.1", 8000), ("127.0.0.1", 0)]
    with pytest.raises(RuntimeError, match="8123"):
        launch.bind_local(8123)


def test_portable_does_not_silently_replace_user_archive(tmp_path):
    existing = tmp_path / "用户已有文件.zip"
    existing.write_bytes(b"existing")
    with pytest.raises(SystemExit):
        portable.build(existing, Path("missing"), Path("missing"), fetch=False)
    assert existing.read_bytes() == b"existing"


def test_web_distribution_normalizes_launcher_and_keeps_component_notices(tmp_path, monkeypatch):
    launch_file = tmp_path / "start.cmd"
    launch_file.write_bytes(b"@echo off\nrem test\r\n")
    monkeypatch.setattr(package_windows, "web_notices", lambda: b"MIT notice")
    payload = package_windows.app_payload({"start.cmd": launch_file})
    assert payload == {"start.cmd": b"@echo off\r\nrem test\r\n", "THIRD_PARTY_NOTICES.txt": b"MIT notice"}
    assert launch_file.read_bytes() == b"@echo off\nrem test\r\n"


def test_single_file_does_not_replace_an_existing_demo(tmp_path):
    existing = tmp_path / "已有 演示.html"
    existing.write_bytes(b"preserve")
    result = subprocess.run([sys.executable, "-B", "-X", "utf8", "scripts/standalone.py",
                             "--output", str(existing)], cwd=package_windows.ROOT, capture_output=True)
    assert result.returncode != 0
    assert "--output" in result.stderr.decode("utf-8")
    assert existing.read_bytes() == b"preserve"


@pytest.mark.skipif(os.name != "nt", reason="Windows launcher")
def test_damaged_runtime_folder_stops_before_any_system_python(tmp_path):
    home = tmp_path / "不完整 免安装"
    (home / "runtime").mkdir(parents=True)
    (home / "start.cmd").write_bytes((package_windows.ROOT / "start.cmd").read_bytes())
    system = Path(os.environ["SYSTEMROOT"]) / "System32"
    env = {"SYSTEMROOT": os.environ["SYSTEMROOT"], "PATH": str(system)}
    result = subprocess.run([str(system / "cmd.exe"), "/d", "/c", r".\start.cmd", "--check"],
                            cwd=home, env=env, capture_output=True, timeout=10)
    assert result.returncode != 0
    assert b"incomplete" in result.stdout
