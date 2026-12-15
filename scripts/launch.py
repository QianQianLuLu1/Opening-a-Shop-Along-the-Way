"""Local launcher. Imports only the Python standard library until bootstrapped."""
from __future__ import annotations

import argparse
import asyncio
import importlib.metadata
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
ENV = ROOT / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
WHEELS = ROOT / "wheels"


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
        for industry in ("coffee", "tea", "convenience"):
            demo = await client.get("/api/demo", params={"industry": industry})
            demo.raise_for_status()
            data = demo.json()
            network, result = data["network"], data["result"]
            if (network["source"] != "demo" or network["industry"] != industry
                    or not result["context"]["sites"]
                    or not all(result[plan]["ids"] for plan in ("best", "balanced"))):
                raise RuntimeError(f"{industry} 样板或双方案校验失败。")
    print("自检通过。前端、API、三种业态与两套选址方案均可读取。")
    return 0


def serve() -> int:
    import uvicorn
    from server.main import app

    parser = argparse.ArgumentParser(description="顺路开店 · 本机启动器")
    parser.add_argument("--check", action="store_true", help="仅执行本地自检")
    parser.add_argument("--no-browser", action="store_true", help="不打开浏览器")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if args.check:
        return asyncio.run(check(app))
    if not 1 <= args.port <= 65535:
        parser.error("端口必须在 1 到 65535 之间。")
    url = f"http://127.0.0.1:{args.port}"
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=args.port, access_log=False))

    def open_at_start() -> None:
        while not server.started and not server.should_exit:
            time.sleep(.15)
        if server.started:
            webbrowser.open(url)

    if not args.no_browser:
        threading.Thread(target=open_at_start, daemon=True).start()
    print(f"顺路开店   {url}   按 Ctrl+C 停止服务。", flush=True)
    server.run()
    return 0 if server.started else 1


def main() -> int:
    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT))
    if sys.version_info < (3, 12):
        raise RuntimeError("请安装 Python 3.12。")
    if not (ROOT / "dist/index.html").is_file():
        raise RuntimeError("找不到 dist/index.html，请完整解压安装包。源码版请先运行 npm ci 和 npm run build。")
    return serve() if ready() else bootstrap()


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(0)
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"启动失败。{error}", file=sys.stderr)
        raise SystemExit(1)
