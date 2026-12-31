"""Local launcher. Imports only the Python standard library until bootstrapped."""
from __future__ import annotations

import argparse
import asyncio
import importlib.metadata
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import threading
import time
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
ENV = ROOT / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
WHEELS = ROOT / "wheels"
EMBEDDED = ROOT / "runtime" / "python.exe"


def ready() -> bool:
    try:
        for raw in (ROOT / "requirements.txt").read_text(encoding="utf-8-sig").splitlines():
            line = raw.split("#", 1)[0].strip()
            if not line:
                continue
            if "==" in line:
                name, version = line.split("==")
                if importlib.metadata.version(name) != version:
                    return False
            elif line == "python-dotenv>=1.1,<2":
                version = importlib.metadata.version("python-dotenv")
                if not (1, 1) <= tuple(map(int, version.split(".")[:2])) < (2, 0):
                    return False
            else:
                raise RuntimeError(f"请手动安装 requirements.txt 中的依赖 {line}。")
    except importlib.metadata.PackageNotFoundError:
        return False
    return True


def bootstrap() -> int:
    if os.name == "nt" and not (sys.version_info[:2] == (3, 12) and sys.maxsize > 2**32):
        raise RuntimeError("请先安装 Windows 64 位 Python 3.12。")
    if not PYTHON.is_file():
        print("正在创建项目专用 Python 环境…", flush=True)
        subprocess.run([sys.executable, "-m", "venv", str(ENV)], check=True)
    if Path(sys.prefix).resolve() != ENV.resolve():
        return subprocess.call([str(PYTHON), "-X", "utf8", __file__, *sys.argv[1:]])
    command = [str(PYTHON), "-m", "pip", "install", "--disable-pip-version-check"]
    if os.name == "nt" and any(WHEELS.glob("*.whl")):
        command.extend(["--no-index", "--find-links", str(WHEELS)])
        print("正在离线安装随包依赖…", flush=True)
    else:
        print("正在下载并安装项目依赖…", flush=True)
    subprocess.run([*command, "-r", "requirements.txt"], check=True)
    if not ready():
        raise RuntimeError("依赖版本未匹配，请检查 requirements.txt。")
    return serve()


async def check(app) -> int:
    import httpx

    # In-process ASGI check. No port, browser, provider key or paid call.
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://local") as client:
        home = await client.get("/")
        home.raise_for_status()
        map_entry = await client.get("/amap.html")
        map_entry.raise_for_status()
        if 'id="root"' not in home.text or 'id="map"' not in map_entry.text:
            raise RuntimeError("前端入口校验失败。")
        for page in (home, map_entry):
            assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', page.text)
            if not assets:
                raise RuntimeError("未找到预构建的前端资源，请重新解压。")
            for asset in assets:
                (await client.get(asset)).raise_for_status()
        from server.profiles import PROFILES
        for industry in PROFILES:
            demo = await client.get("/api/demo", params={"industry": industry})
            demo.raise_for_status()
            data = demo.json()
            network, result = data["network"], data["result"]
            if (network["source"] != "demo" or network["industry"] != industry
                    or not result["context"]["sites"]
                    or not all(result[plan]["ids"] for plan in ("best", "balanced"))):
                raise RuntimeError(f"{industry} 样板或双方案校验失败。")
            if industry == "coffee":
                probe = result["inspections"][0]
                settings = {**data["settings"], "waitSeconds": {probe["site"]: probe["testWait"]}}
                trial = await client.post("/api/simulate", json={"network": network, "settings": settings})
                trial.raise_for_status()
                if not probe["after"] or trial.json()["best"] != probe["after"]:
                    raise RuntimeError("等待时间临界点复算不一致。")
                if result["profit"]["ids"]:
                    raise RuntimeError("未确认经营参数时不能生成盈利推荐。")
                settings = {**data["settings"], "strategy":"profit",
                            "business":{p["id"]:{"orders":200 if p["id"]=="E" else 150, "projection":{}}
                                        for p in network["candidates"]}}
                trial = await client.post("/api/simulate", json={"network":network,"settings":settings})
                trial.raise_for_status()
                best = trial.json()["profit"]
                if best["ids"]!=["E","H"] or best["earnings"]["monthly"]!=50000:
                    raise RuntimeError("盈利优先的月结余或组合复算不一致。")
    print("自检通过。网页资源、API、八种内置业态、三种推荐策略与等待时间复算均正常。")
    return 0


def bind_local(port: int | None) -> socket.socket:
    """Reserve a local port before opening any browser. Never visit a busy port."""
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if os.name == "nt":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            listener.bind(("127.0.0.1", port or 8000))
        except OSError as error:
            if port is not None:
                raise RuntimeError(f"本机端口 {port} 不可用，请用 --port 另选端口。") from error
            listener.bind(("127.0.0.1", 0))
        return listener
    except BaseException:
        listener.close()
        raise


def check_web_files() -> None:
    from scripts.package_windows import check_web_build

    for page in ("dist/index.html", "dist/amap.html"):
        if not (ROOT / page).is_file():
            raise RuntimeError(f"找不到 {page}，请完整解压安装包。源码版请先运行 npm ci 和 npm run build。")
    assets = {p.relative_to(ROOT).as_posix(): p for p in (ROOT / "dist/assets").glob("*.js")}
    try:
        check_web_build({"dist/index.html": ROOT / "dist/index.html", "dist/field-sw.js": ROOT / "dist/field-sw.js", **assets})
    except SystemExit as error:
        raise RuntimeError("网页与 V10 不匹配。请完整解压新包，源码版请运行 npm run build。") from error


def serve() -> int:
    import uvicorn
    from server.main import app

    parser = argparse.ArgumentParser(description="顺路开店 · 本机启动器")
    parser.add_argument("--check", action="store_true", help="仅执行本地自检")
    parser.add_argument("--no-browser", action="store_true", help="不打开浏览器")
    parser.add_argument("--port", type=int, help="指定本机端口。默认先尝试 8000，被占用时自动另选。")
    args = parser.parse_args()
    if args.check:
        return asyncio.run(check(app))
    if args.port is not None and not 1 <= args.port <= 65535:
        parser.error("端口必须在 1 到 65535 之间。")
    with bind_local(args.port) as listener:
        host, port = listener.getsockname()
        url = f"http://{host}:{port}"
        server = uvicorn.Server(uvicorn.Config(app, host=host, port=port, access_log=False))

        def open_at_start() -> None:
            while not server.started and not server.should_exit:
                time.sleep(.15)
            if server.started:
                webbrowser.open(url)

        if not args.no_browser:
            threading.Thread(target=open_at_start, daemon=True).start()
        print(f"顺路开店   {url}   按 Ctrl+C 停止服务。", flush=True)
        server.run(sockets=[listener])
    return 0 if server.started else 1


def main() -> int:
    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT))
    if (ROOT / "PORTABLE.txt").is_file() or EMBEDDED.parent.is_dir() or Path(sys.executable).resolve() == EMBEDDED.resolve():
        # A portable release must never install packages, consult a system
        # Python or silently fall back to an online bootstrap.
        if not EMBEDDED.is_file() or not EMBEDDED.with_name("python312._pth").is_file():
            raise RuntimeError("内置运行环境不完整，请完整解压免安装包。")
        if Path(sys.executable).resolve() != EMBEDDED.resolve():
            return subprocess.call([str(EMBEDDED), "-I", "-B", "-X", "utf8", __file__, *sys.argv[1:]])
        if not ready():
            raise RuntimeError("内置依赖缺失或版本不符，请完整解压免安装包。")
        check_web_files()
        return serve()
    if sys.version_info < (3, 12):
        raise RuntimeError("请安装 Python 3.12。")
    check_web_files()
    return serve() if ready() else bootstrap()


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(0)
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"启动失败。{error}", file=sys.stderr)
        raise SystemExit(1)
