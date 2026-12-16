"""Produce an isolated x64 Windows application. No install step on the target PC."""
from __future__ import annotations

import argparse
from hashlib import sha256
from http.client import HTTPConnection
from io import BytesIO
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import urlopen
import zipfile

if __package__:
    from .package_windows import OUTPUT, ROOT, files, staged_output, write_zip
else:
    from package_windows import OUTPUT, ROOT, files, staged_output, write_zip


CACHE = ROOT / ".artifacts" / "runtime-v4"
PYTHON = "python-3.12.10-embed-amd64.zip"
PYTHON_URL = "https://www.python.org/ftp/python/3.12.10/" + PYTHON
PYTHON_DIGEST = "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3"
RAW = "https://raw.githubusercontent.com/"
NOTICES = {
    PYTHON + ".spdx.json": (PYTHON_URL + ".spdx.json", "efa53ba4f26e8a06410677ec6d010e97133a7a1ab38e0485f6936da2911879fa"),
    "CPython-3.12.10-license.rst": (RAW + "python/cpython/v3.12.10/Doc/license.rst",
                                   "341832873fd316a37927e79385093fbbfd40a467428480835fe435a80cadf4e5"),
    "bzip2-1.0.8-LICENSE.txt": (RAW + "python/cpython-source-deps/bzip2-1.0.8/LICENSE",
                                "c6dbbf828498be844a89eaa3b84adbab3199e342eb5cb2ed2f0d4ba7ec0f38a3"),
    "xz-5.2.5-COPYING.txt": (RAW + "python/cpython-source-deps/xz-5.2.5/COPYING",
                             "bcb02973ef6e87ea73d331b3a80df7748407f17efdb784b61b47e0e610d3bb5c"),
    "HACL-LICENSE.txt": (RAW + "hacl-star/hacl-star/bb3d0dc8d9d15a5cd51094d5b69e70aa09005ff0/LICENSE",
                         "c5accbbd8546e94c34aed24afe689a617627d18eed5a6c48277e48db57c23851"),
    "libb2-0.98.1-COPYING.txt": (RAW + "BLAKE2/libb2/v0.98.1/COPYING",
                                "6a1ee543e5282cd9061881edf462e6fdab181f328da71fc2c9a6950a80e94d01"),
}

# These SHA-256 values were checked against the individual files in the PyPI release metadata.
WHEELS = {
    "annotated_doc-0.0.7-py3-none-any.whl": "6bc31bbbec6dfaaedc1676dbc11dbda96fe22a2b5c400e9ebad113fec44a9dc6",
    "annotated_types-0.8.0-py3-none-any.whl": "f072f4d804ea359e4eaf198b1af7a8b0943881a87f31bb764f8bf219bb9419e0",
    "anyio-4.16.0-py3-none-any.whl": "c66ae634e0b8228396b801741beb3294326d4b6102f7bba4041c0dfb58c29026",
    "certifi-2026.11.20-py3-none-any.whl": "7422df25243767b9877031a2248cb14d09ddac9beee846f4cef3d5c9191d488f",
    "click-8.5.1-py3-none-any.whl": "8bb5376d2006950386f8c6427613334a2acadc5f559cb80e638d00b4df957e37",
    "fastapi-0.141.1-py3-none-any.whl": "bfb91aa2d334c61cb35ba9a116fc123b3d3df31640b801cf57a7a78ec3f603b3",
    "h11-0.16.0-py3-none-any.whl": "63cf8bbe7522de3bf65932fda1d9c2772064ffb3dae62d55932da54b31cb6c86",
    "httpcore-1.0.9-py3-none-any.whl": "2d400746a40668fc9dec9810239072b40b4484b640a8c38fd654a024c7a1bf55",
    "httpx-0.28.1-py3-none-any.whl": "d909fcccc110f8c7faf814ca82a9a4d816bc5a6dbfea25d6591d6985b8ba59ad",
    "idna-3.22-py3-none-any.whl": "31a31af1332d71003834bba75d6ace36b5c68932a27e803d745d3fb0e78988e4",
    "numpy-2.5.4-cp312-cp312-win_amd64.whl": "a7b1b6353e36a7e50de2973a38d705c88ee93adcf120673cee7f45a4a3fa223a",
    "pydantic-2.13.4-py3-none-any.whl": "45a282cde31d808236fd7ea9d919b128653c8b38b393d1c4ab335c62924d9aba",
    "pydantic_core-2.46.4-cp312-cp312-win_amd64.whl": "e9c26f834c65f5752f3f06cb08cb86a913ceb7274d0db6e267808a708b46bc89",
    "python_dotenv-1.2.4-py3-none-any.whl": "42269a8a5b3fd54ffa6f3d84b18abed50064717576b4ecf03dc4a55d8aa04fdc",
    "starlette-1.10.0-py3-none-any.whl": "478c0ab3b4ced6e82719849c118fa406f0278a3499c1a898cd15cd31bdc38ce4",
    "typing_extensions-4.16.0-py3-none-any.whl": "481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8",
    "typing_inspection-0.4.5-py3-none-any.whl": "bc210535442b39e1bf2805e0c7a17dfd6a4ace760c84c7f7d16245d23a6b1c39",
    "uvicorn-0.51.0-py3-none-any.whl": "5d38af6cd620f2ae3849fb44fd4879e0890aa1febe8d47eb355fb45d93fe6a5b"
}


def verified(path: Path, digest: str, *, fetch: bool, url: str | None = None) -> bytes:
    """Verify the bytes used for packaging, including locally supplied files."""
    if path.is_symlink():
        raise SystemExit(f"不接受符号链接。{path.name}")
    existing = path.is_file()
    if existing:
        data = path.read_bytes()
    elif not fetch:
        raise SystemExit(f"缺少 {path.name}。首次构建可用 --fetch 下载固定版本。")
    else:
        if url is None:
            project, version = path.name.split("-")[:2]
            with urlopen(f"https://pypi.org/pypi/{project}/{version}/json", timeout=30) as response:
                release = json.load(response)
            url = next((p["url"] for p in release["urls"] if p["filename"] == path.name
                        and p["digests"]["sha256"] == digest), "")
            if urlsplit(url).hostname != "files.pythonhosted.org" or urlsplit(url).scheme != "https":
                raise SystemExit(f"PyPI 未提供匹配文件。{path.name}")
        with urlopen(url, timeout=90) as response:
            data = response.read(64 * 1024 * 1024)
    if sha256(data).hexdigest() != digest:
        raise SystemExit(f"SHA-256 校验不通过。{path.name}")
    if not existing:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as out:
            out.write(data)
    return data


def check_member(name: str) -> None:
    p = PurePosixPath(name)
    if (not p.parts or p.is_absolute() or p.as_posix() != name or re.search(r'[\\:*?"<>|\x00-\x1f]', name)
            or any(part.lower().startswith(".env") or part.lower().endswith((".data", " ", "."))
                   or re.fullmatch(r"(?i)CON|PRN|AUX|NUL|(?:COM|LPT)[1-9]", part.split(".")[0])
                   for part in p.parts)
            or (p.suffix.lower() in {".key", ".pfx", ".pem", ".p12", ".ppk"} and name != "certifi/cacert.pem")):
        raise SystemExit(f"运行时内部路径不受支持。{name}")


def embedded(cache: Path, wheels: Path, fetch: bool):
    raw = verified(cache / PYTHON, PYTHON_DIGEST, fetch=fetch, url=PYTHON_URL)
    with zipfile.ZipFile(BytesIO(raw)) as z:
        for name in z.namelist():
            check_member(name)
            # _pth keeps system packages, the user profile and PYTHONPATH out.
            # The app and bundled wheels are explicit, pip and site are unnecessary.
            content = (b"python312.zip\r\n.\r\nLib\\site-packages\r\n..\r\n"
                       if name == "python312._pth" else z.read(name))
            yield "runtime/" + name, content
    for name, (url, digest) in NOTICES.items():
        yield "runtime/notices/" + name, verified(cache / name, digest, fetch=fetch, url=url)
    for wheel, digest in WHEELS.items():
        raw = verified(wheels / wheel, digest, fetch=fetch)
        with zipfile.ZipFile(BytesIO(raw)) as z:
            # All pinned wheels are purelib/platlib archives with no .data
            # installation schemes. Ship their complete package and metadata.
            if not any(".dist-info/licenses/" in p and not p.endswith("/") for p in z.namelist()):
                raise SystemExit(f"依赖缺少原始许可文件。{wheel}")
            for entry in z.infolist():
                if not entry.is_dir():
                    check_member(entry.filename)
                    yield "runtime/Lib/site-packages/" + entry.filename, z.read(entry)


def web_notices() -> bytes:
    """Retain licenses and notices for production npm packages, including nested notices."""
    packages = json.loads((ROOT / "package-lock.json").read_bytes())["packages"]
    lines = ["顺路开店 · 第三方组件", "CPython 3.12.10 许可见 runtime/LICENSE.txt。",
             "CPython 组件清单和补充说明见 runtime/notices。应用自定义的运行时配置仅有 python312._pth。",
             PYTHON_URL, "SHA-256 " + PYTHON_DIGEST, "",
             "下列 Python 依赖完整保留于 runtime/Lib/site-packages，各包许可见对应的 .dist-info/licenses 目录。",
             *(f"{name}  SHA-256 {value}" for name, value in WHEELS.items()), "", "前端依赖"]
    modules = (ROOT / "node_modules").resolve()
    for folder, info in sorted(packages.items()):
        if not folder or info.get("dev"):
            continue
        package = (ROOT / folder).resolve()
        if not package.is_relative_to(modules) or not (package / "package.json").is_file():
            raise SystemExit(f"缺少前端依赖，打包前请运行 npm ci。{folder}")
        manifest = json.loads((package / "package.json").read_bytes())
        if info["version"] != manifest["version"]:
            raise SystemExit(f"前端依赖版本不一致。{folder}")
        lines.extend(["", "=" * 72, f"{manifest['name']} {manifest['version']}  {info.get('license', '')}"])
        sources = [p for p in package.iterdir() if p.is_file()
                   and p.name.lower().startswith(("license", "licence", "notice", "copyright"))]
        sources.extend(p for p in (package / "licenses").glob("**/*") if p.is_file())
        if not sources:
            # The official loader declares MIT and its author in package.json,
            # but the published npm archive does not carry a separate license.
            if manifest["name"] != "@amap/amap-jsapi-loader" or manifest.get("license") != "MIT":
                raise SystemExit(f"请核对前端依赖的许可文件。{folder}")
            grant = (modules / "react/LICENSE").read_text(encoding="utf8")
            lines += [f"Author (npm metadata)  {manifest['author']}", "MIT License",
                      grant[grant.index("Permission is hereby granted"):]]
        for p in sorted(sources):
            if not p.resolve().is_relative_to(package):
                raise SystemExit("许可文件路径异常。")
            lines += [p.relative_to(package).as_posix(), p.read_text(encoding="utf-8-sig")]
    return "\r\n".join(lines).encode("utf-8-sig")


def build(output: Path | None, cache: Path, wheels: Path, *, fetch: bool,
          dist: Path | None = None, run_smoke: bool = False) -> None:
    if output is not None and (output.suffix.lower() != ".zip" or output.exists()):
        raise SystemExit("请用 --output 指定一个尚未存在的 ZIP 路径。")
    app = files(None, dist=dist)
    payload = {name: path.read_bytes() for name, path in app.items()}
    payload["start.cmd"] = payload["start.cmd"].replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    payload["PORTABLE.txt"] = ("顺路开店 V4 · Windows x64 免安装版\r\n\r\n"
        "请完整解压，双击 start.cmd，保持启动窗口开启。无须管理员、Python、Node.js 或联网安装。\r\n"
        "浏览器未自动打开时，请访问窗口显示的本机网址。按 Ctrl+C 停止服务。\r\n"
        "初次使用为合成演示。高德在线分析需网络与自己的授权，勿向他人发送凭据。\r\n"
        "自检与故障处理见 docs/Windows免安装.md。第三方许可见 THIRD_PARTY_NOTICES.txt。\r\n"
    ).encode("utf-8-sig")
    payload["THIRD_PARTY_NOTICES.txt"] = web_notices()
    payload.update(embedded(cache, wheels, fetch))
    if len({p.casefold() for p in payload}) != len(payload):
        raise SystemExit("存在 Windows 文件名冲突。")
    print(f"预构建网页、源代码、内置 Python、{len(WHEELS)} 个依赖和许可文件通过检查，共 {len(payload)} 个文件。")
    if output is None:
        return
    with staged_output(output) as stage:
        write_zip(stage, payload)
        if run_smoke:
            smoke(stage)
    print(output, f"{output.stat().st_size / 1024**2:.1f} MiB")
    print("SHA256", sha256(output.read_bytes()).hexdigest())


def smoke(output: Path) -> None:
    """Execute the newly built package without system Python, Node, keys or package installers."""
    if os.name != "nt":
        raise SystemExit("--smoke 需要 Windows x64。")
    base = Path(tempfile.gettempdir()).resolve()
    with tempfile.TemporaryDirectory(dir=base, prefix="评委 免安装 ") as tmp:
        stage = Path(tmp).resolve()
        if not stage.is_relative_to(base):
            raise SystemExit("临时测试目录异常。")
        with zipfile.ZipFile(output) as archive:
            for member in archive.namelist():
                if not member.startswith("Shunlu/"):
                    raise SystemExit("免安装 ZIP 包含意外目录。")
                if member not in {"Shunlu/.env.example", "Shunlu/runtime/Lib/site-packages/certifi/cacert.pem"}:
                    check_member(member)
            archive.extractall(stage)
        home = stage / "Shunlu"
        system = Path(os.environ["SYSTEMROOT"]) / "System32"
        env = {k: v for k,v in os.environ.items()
               if k.upper() in {"SYSTEMROOT", "WINDIR", "TEMP", "TMP", "COMSPEC", "USERPROFILE", "SYSTEMDRIVE"}}
        env.update(PATH=str(system), PYTHONHOME="missing-home", PYTHONPATH="missing-packages")
        run = dict(cwd=home, env=env, creationflags=subprocess.CREATE_NO_WINDOW)
        subprocess.run([str(system / "cmd.exe"), "/d", "/c", r".\start.cmd", "--check"],
                       check=True, timeout=45, **run)
        # Direct child ownership lets us stop precisely this server, even if
        # another copy of the workbench is already open on the default port.
        with socket.socket() as reserve:
            reserve.bind(("127.0.0.1", 0))
            port = reserve.getsockname()[1]
        command = [str(home / "runtime/python.exe"), "-I", "-B", "-X", "utf8",
                   "scripts/launch.py", "--no-browser", "--port", str(port)]
        proc = subprocess.Popen(command, **run)
        try:
            deadline = time.monotonic() + 40
            while proc.poll() is None and time.monotonic() < deadline:
                client = HTTPConnection("127.0.0.1", port, timeout=3)
                try:
                    client.request("GET", "/api/status")
                    status = json.loads(client.getresponse().read())
                    if status["web"] or status["jsKey"] or status["llm"] or status["live"]:
                        raise SystemExit("免安装包不应携带默认授权。")
                    client.request("GET", "/api/demo")
                    demo = json.loads(client.getresponse().read())
                    if demo["network"]["source"] != "demo" or not demo["result"]["inspections"]:
                        raise SystemExit("独立服务未返回可用演示。")
                    break
                except (ConnectionError, TimeoutError):
                    time.sleep(.15)
                finally:
                    client.close()
            else:
                raise SystemExit("独立启动检查失败。")
            # Run the browser from the maintainer's host. The application
            # process still has no PATH entry for Python or Node.
            subprocess.run([sys.executable, "-B", "-X", "utf8", str(home / "scripts/check_v4.py"),
                            f"http://127.0.0.1:{port}/"], cwd=home, check=True, timeout=180)
        finally:
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=10)
        if (home / ".venv").exists() or any(home.rglob("__pycache__")):
            raise SystemExit("运行过程不应安装依赖或写入缓存。")
    print("中文含空格目录启动通过。已验证 start.cmd --check、独立本机服务与 Edge 无密钥合成演示。")


def main() -> None:
    parser = argparse.ArgumentParser(description="生成或检查顺路开店 V4 Windows x64 免安装包。")
    parser.add_argument("--cache", type=Path, default=CACHE, help="CPython 嵌入包和补充许可文件目录")
    parser.add_argument("--wheels", type=Path, default=ROOT / ".artifacts/wheels", help="固定版本 wheel 目录")
    parser.add_argument("--dist", type=Path, help="指定当前源码的前端构建目录，默认为 dist")
    parser.add_argument("--fetch", action="store_true", help="缺少构建依赖时从官方源下载并校验 SHA-256")
    parser.add_argument("--check", action="store_true", help="检查构建输入，不写入 ZIP")
    parser.add_argument("--smoke", action="store_true", help="完整解压刚构建的包，检查入口及独立启动")
    parser.add_argument("--output", type=Path, default=OUTPUT / "顺路开店-V4-Windows.zip")
    args = parser.parse_args()
    if args.check and args.smoke:
        parser.error("仅检查输入时没有新包可执行，请去掉 --smoke。")
    build(None if args.check else args.output, args.cache, args.wheels,
          fetch=args.fetch, dist=args.dist, run_smoke=args.smoke)


if __name__ == "__main__":
    main()
