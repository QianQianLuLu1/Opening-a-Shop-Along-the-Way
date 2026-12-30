"""Check the same file and working directory a panel operator can select."""
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
from zipfile import ZipFile

import httpx
import pytest


ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def project(tmp_path):
    home = tmp_path / "部署 目录"
    assets = home / "dist/assets"
    assets.mkdir(parents=True)
    for name in ("index", "amap"):
        (assets / f"{name}.js").write_text("/* fixture */")
        (home / f"dist/{name}.html").write_text(f'<script src="/assets/{name}.js"></script>')
    shutil.copy(ROOT / "start.py", home)
    shutil.copy(ROOT / "requirements.txt", home)
    shutil.copytree(ROOT / "server", home / "server", ignore=shutil.ignore_patterns("__pycache__"))
    return home


def launch(home, **overrides):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("AMAP_", "LLM_", "SHUNLU_", "PORT"))}
    return dict(args=[sys.executable, "-B", "-X", "utf8", str(home / "start.py")],
                cwd=home.parent, env={**env, **overrides}, encoding="utf-8",
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def without_dotenv(home, **overrides):
    # Hide this module alone, including from server.main, without changing the installed packages.
    command = launch(home, **overrides)
    command["args"][-1:] = ["-c", "import sys; sys.modules['dotenv'] = None; import start; print(start.HOST, start.port)"]
    command["cwd"] = home
    return subprocess.run(**command, timeout=15)


def test_public_entry_without_env_file_does_not_require_dotenv(project):
    result = without_dotenv(project, PORT="8154")
    assert result.returncode == 0, result.stdout
    assert result.stdout.strip() == "localhost 8154"


def test_missing_dotenv_does_not_silently_ignore_panel_settings(project):
    (project / ".env").write_text("PORT=8155\nLLM_API_KEY=do-not-echo\n")
    result = without_dotenv(project)
    assert result.returncode != 0 and "do-not-echo" not in result.stdout
    assert ".env" in result.stdout and "python-dotenv" in result.stdout
    assert sys.executable in result.stdout and str(project / "requirements.txt") in result.stdout


def test_public_entry_can_run_without_local_credential_storage(project):
    (project / "server/key_store.py").unlink()
    result = without_dotenv(project)
    assert result.returncode == 0, result.stdout
    assert result.stdout.strip() == "localhost 8000"


def test_refuses_non_loopback_localhost_resolution(project):
    command = launch(project)
    command["cwd"] = project
    command["args"][-1:] = ["-c", """
import socket
resolve = socket.getaddrinfo
def wrong_host(host, *args, **kwargs):
    return resolve('192.0.2.10' if host == 'localhost' else host, *args, **kwargs)
socket.getaddrinfo = wrong_host
import start
"""]
    result = subprocess.run(**command, timeout=15)
    assert result.returncode != 0 and "localhost" in result.stdout and "回环" in result.stdout


def test_incomplete_web_build_cannot_start_an_api_only_site(project):
    (project / "dist/assets/amap.js").unlink()
    result = subprocess.run(**launch(project), timeout=15)
    assert result.returncode != 0
    assert "amap.js" in result.stdout and "npm run build" in result.stdout


def test_missing_dependencies_explain_the_panel_install_command(project):
    command = launch(project)
    command["args"].insert(1, "-S")  # Simulate a new venv with no site-packages.
    result = subprocess.run(**command, timeout=15)
    assert result.returncode != 0 and "pip install -r" in result.stdout
    assert sys.executable in result.stdout and str(project / "requirements.txt") in result.stdout


def test_panel_port_is_fixed_and_invalid_values_stop_startup(project):
    (project / ".env").write_text("PORT=0\n")
    invalid = subprocess.run(**launch(project), timeout=15)
    assert invalid.returncode != 0 and "PORT" in invalid.stdout
    with socket.socket() as busy:
        busy.bind(("localhost", 0))
        busy.listen()
        port = str(busy.getsockname()[1])
        conflict = subprocess.run(**launch(project, PORT=port), timeout=15)
        assert conflict.returncode != 0 and port in conflict.stdout and "端口" in conflict.stdout


def available_local_addresses():
    for family, _, _, _, addr in socket.getaddrinfo("localhost", 0, type=socket.SOCK_STREAM):
        try:
            with socket.socket(family) as probe:
                probe.bind(addr)
        except OSError:
            continue  # Some hosts resolve IPv6 even when disabled in the kernel.
        yield addr[0]


@pytest.mark.parametrize("entry", ["start.py", "start:app"])
def test_panel_starts_public_app_and_trusts_local_https_proxy(project, entry):
    with socket.socket() as reserve:
        reserve.bind(("localhost", 0))
        port = reserve.getsockname()[1]
    (project / ".env").write_text(f"PORT={port}\nAMAP_QPS=2\nLLM_API_KEY=ignored\n")
    command = launch(project, SHUNLU_PUBLIC="0", AMAP_WEB_KEY="ignored", WEB_CONCURRENCY="3")
    if entry == "start:app":
        command["cwd"] = project
        command["args"][-1:] = ["-m", "uvicorn", entry, "--host", "localhost", "--port", str(port),
                                 "--workers", "1", "--no-proxy-headers", "--no-access-log"]
    with subprocess.Popen(**command) as process:
        try:
            with httpx.Client(base_url=f"http://localhost:{port}", trust_env=False, timeout=3) as client:
                deadline = time.monotonic() + 15
                while process.poll() is None and time.monotonic() < deadline:
                    try:
                        status = client.get("/api/status").raise_for_status().json()
                        break
                    except httpx.ConnectError:
                        time.sleep(.05)
                else:
                    pytest.fail("启动超时" if process.poll() is None else process.stdout.read())
                assert status["publicMode"] and not status["web"] and not status["llm"]
                assert status["amap"]["options"]["qps"] == 2
                assert "amap.js" in client.get("/amap.html").text
                # A single hostname request can hide a broken second address behind fallback.
                addresses = set(available_local_addresses())
                assert addresses
                for address in addresses:
                    url = httpx.URL(scheme="http", host=address, port=port, path="/api/amap/config")
                    response = client.post(url,
                                           headers={"Host": "site.example", "Origin": "https://site.example",
                                                    "X-Forwarded-Proto": "https"},
                                           json={"storage": "session", "webKey": "test-web", "jsKey": "test-js",
                                                 "securityCode": "test-code"})
                    assert response.status_code == 200
                    assert "secure" in response.headers["set-cookie"].lower()
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)


@pytest.mark.skipif(not (shutil.which("node") and (ROOT / "node_modules/vite").is_dir()),
                    reason="需要本地 Vite 环境")
def test_vite_proxies_to_localhost_and_preserves_browser_host():
    subprocess.run(["node", "--input-type=module", "-e", """
        import assert from 'node:assert/strict'
        import {resolveConfig} from 'vite'
        const {server} = await resolveConfig({configLoader:'runner', envFile:false}, 'serve')
        for (const path of ['/api','/_AMapService']) {
            const rule = server.proxy[path]
            assert.equal(rule.target, 'http://localhost:8000')
            assert.equal(rule.changeOrigin, false)
        }
    """], cwd=ROOT, check=True, timeout=30)


@pytest.mark.skipif(not (shutil.which("node") and (ROOT / "node_modules/vite").is_dir()
                        and (ROOT / "dist/index.html").is_file()), reason="需要本地前端构建环境")
def test_deployment_zip_has_only_public_runtime_files(tmp_path):
    path = tmp_path / "宝塔.zip"
    subprocess.run([sys.executable, "-B", "-X", "utf8", "-m", "scripts.package_baota",
                    "--output", str(path)], cwd=ROOT, check=True, timeout=150)
    with ZipFile(path) as archive:
        names = set(archive.namelist())
        assert all(name.startswith("shunlu/") and ".." not in Path(name).parts for name in names)
        assert {name.split("/")[1] for name in names} == {
            "server", "dist", "start.py", "nginx.conf.example", "nginx-static-proxy.conf.example",
            "宝塔部署说明.md", "requirements.txt",
            ".env.example", "THIRD_PARTY_NOTICES.txt",
        }
        assert {"shunlu/server/main.py","shunlu/server/team.py","shunlu/server/webdav.py",
                "shunlu/server/data_sources.py","shunlu/server/planning.py",
                "shunlu/dist/index.html", "shunlu/dist/amap.html","shunlu/dist/field-sw.js"} <= names
        datasets = {"shunlu/server/selection_rules.json", "shunlu/server/selection_places.json"}
        assert {"shunlu/server/selection.py", *datasets} <= names
        notices = archive.read("shunlu/THIRD_PARTY_NOTICES.txt").decode("utf-8-sig")
        assert all(t in notices for t in ("china-division", "CN.zip", "CC BY 4.0", "WTFPL"))
        assert all(name.endswith(".py") or name in datasets
                   for name in names if name.startswith("shunlu/server/"))
        assert all(item.external_attr >> 16 & 0o004 for item in archive.infolist())
        dependencies = archive.read("shunlu/requirements.txt").decode("utf-8-sig").split()
        assert "python-dotenv==1.2.4" in dependencies
        assert all("==" in dep for dep in dependencies)
        settings = archive.read("shunlu/.env.example").decode()
        assert "SHUNLU_TEAM" in settings
        assert "PORT=8000" in settings and "KEY" not in settings and "SECURITY_CODE" not in settings
        proxy = archive.read("shunlu/nginx.conf.example").decode()
        assert "client_max_body_size 64m" in proxy
        assert proxy.count("server localhost:8000;") == 1
        assert proxy.count("proxy_pass http://shunlu_backend;") == 3
        assert "proxy_set_header Host $http_host;" in proxy and "proxy_set_header X-Forwarded-Proto $scheme;" in proxy
        assert "proxy_buffering off;" in proxy and "proxy_read_timeout 180s;" in proxy
        assert "proxy_cache off;" in proxy and "location ^~ /api/" in proxy and "location ^~ /_AMapService/" in proxy
        static = archive.read("shunlu/nginx-static-proxy.conf.example").decode()
        assert static.count("location ") == 2
        for prefix in ("/api/", "/_AMapService/"):
            block = static.split(f"location ^~ {prefix} {{", 1)[1].split("}", 1)[0]
            assert "proxy_pass http://localhost:8000;" in block
            assert "proxy_set_header Host $http_host;" in block
            assert "proxy_set_header X-Forwarded-Proto $scheme;" in block
            assert "proxy_buffering off;" in block and "proxy_cache off;" in block
            assert "proxy_read_timeout 180s;" in block and "access_log off;" in block
