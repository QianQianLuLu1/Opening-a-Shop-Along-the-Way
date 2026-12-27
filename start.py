"""宝塔 Python 项目的公开入口，支持 python start.py 和 ASGI start:app。"""
from ipaddress import ip_address
import os
from pathlib import Path
import re
import shlex
import socket
import sys


ROOT = Path(__file__).resolve().parent
HOST = "localhost"


def local_proxy_addresses() -> list[str]:
    # Uvicorn matches numeric peer addresses, even when the listener uses a hostname.
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(HOST, None, type=socket.SOCK_STREAM)}
    except socket.gaierror as exc:
        raise RuntimeError("无法解析 localhost，请检查服务器的本机回环配置。") from exc
    if not addresses or not all(ip_address(addr).is_loopback for addr in addresses):
        raise RuntimeError("localhost 必须仅解析到本机回环地址，请检查服务器的 hosts 配置。")
    return sorted(addresses)


def check_frontend():
    for page in ("index.html", "amap.html"):
        path = ROOT / "dist" / page
        content = path.read_text(encoding="utf-8") if path.is_file() else ""
        assets = re.findall(r'(?:src|href)="(/assets/[\w.-]+)"', content)
        missing = next((name for name in assets if not (path.parent / name[1:]).is_file()), None)
        if missing or not any(asset.endswith(".js") for asset in assets):
            raise RuntimeError(f"网页文件缺失或损坏：dist/{missing[1:] if missing else page}。"
                               "请完整解压宝塔部署包，源码版请先运行 npm ci 和 npm run build。")


def prepare():
    if sys.version_info < (3, 12):
        raise RuntimeError("请在宝塔中选择 Python 3.12。")
    check_frontend()
    # Only the operational settings are shared with the local edition.
    os.environ["SHUNLU_PUBLIC"] = "1"
    env_file = ROOT / ".env"
    if env_file.is_file():
        from dotenv import dotenv_values

        values = dotenv_values(env_file, encoding="utf-8-sig", interpolate=False)
        for key in ("PORT", "AMAP_QPS", "AMAP_MAX_REQUESTS", "MAX_REMOTE_CALLS_PER_MINUTE",
                    "SHUNLU_TEAM", "SHUNLU_DATA_DIR", "SHUNLU_SIGNUP_CODE"):
            if values.get(key) is not None:
                os.environ.setdefault(key, values[key])
    port = os.environ.get("PORT", "8000").strip()
    if not re.fullmatch(r"[0-9]{1,5}", port) or not 1 <= int(port) <= 65535:
        raise RuntimeError("PORT 必须是 1 到 65535 之间的端口号。")
    limit = os.environ.get("MAX_REMOTE_CALLS_PER_MINUTE", "24").strip()
    if not re.fullmatch(r"[0-9]{1,9}", limit) or int(limit) < 1:
        raise RuntimeError("MAX_REMOTE_CALLS_PER_MINUTE 必须为正整数。")

    from server import main
    from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

    if not main.PUBLIC_MODE:
        raise RuntimeError("当前进程已加载本机配置，请在独立进程中启动宝塔项目。")
    # Apply the same trust policy to python start.py and the panel's ASGI entry.
    main.app.add_middleware(ProxyHeadersMiddleware, trusted_hosts=local_proxy_addresses())
    return main.app, int(port)


try:
    app, port = prepare()
    import uvicorn
except ImportError as exc:
    detail = ("读取 .env 需要 python-dotenv，无法导入 dotenv。" if exc.name == "dotenv"
              else f"无法加载模块 {exc.name}。")
    command = shlex.join([sys.executable, "-m", "pip", "install", "-r", str(ROOT / "requirements.txt")])
    if os.name == "nt":
        command = "& " + command
    sys.exit(f"启动失败。{detail}\n当前解释器为 {sys.executable}\n请使用该解释器安装项目依赖。\n{command}")
except (OSError, RuntimeError, UnicodeError) as exc:
    sys.exit(f"启动失败。{exc}")


if __name__ == "__main__":
    try:
        uvicorn.run(app, host=HOST, port=port, workers=1, proxy_headers=False, access_log=False)
    except SystemExit as exc:
        if exc.code:
            sys.exit(f"服务启动失败，请检查端口 {port} 是否被占用及上方错误信息。")
        raise
