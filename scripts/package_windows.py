"""Build a Windows distribution using an allow-list. Never include live .env files."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from typing import Iterator
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "10.0.0"
OUTPUT = ROOT / "deliverables" / "V10"
DOCUMENTS = (
    "README.md", "AGENTS.md", "docs/V10使用指南.md", "docs/自动验收.md",
    "docs/Windows免安装.md", "docs/宝塔部署说明.md", "docs/高德接入.md", "docs/validation.md",
)
HEX_KEY = re.compile(rb"(?<![a-fA-F0-9])[a-fA-F0-9]{32}(?![a-fA-F0-9])")
PRIVATE_KEY = re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|(?<![\w-])sk-[\w-]{16,}")


@contextmanager
def staged_output(destination: Path) -> Iterator[Path]:
    """Publish only after the archive and any requested browser checks pass."""
    if destination.exists() or destination.is_symlink():
        raise SystemExit("请使用 --output 指定一个尚未存在的文件。")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".shunlu-") as tmp:
        stage = Path(tmp) / destination.name
        yield stage
        # Do not overwrite a concurrent build that won the same destination.
        if os.name == "nt":
            stage.rename(destination)
        else:
            with destination.open("xb") as out:
                out.write(stage.read_bytes())


def write_zip(path: Path, payload: dict[str, bytes], *, folder: str = "Shunlu", unix: bool = False) -> None:
    if len({p.casefold() for p in payload}) != len(payload):
        raise SystemExit("存在 Windows 文件名冲突。")
    with zipfile.ZipFile(path, "x") as archive:
        for name, data in sorted(payload.items()):
            # Stable timestamps keep independently rebuilt releases comparable.
            entry = zipfile.ZipInfo(folder + "/" + name)
            if unix:
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    with zipfile.ZipFile(path) as archive:
        invalid = archive.testzip()
        if invalid:
            raise SystemExit(f"压缩校验失败。{invalid}")


def check_credentials(name: str, data: bytes) -> None:
    if HEX_KEY.search(data) or PRIVATE_KEY.search(data):
        raise SystemExit(f"文件中疑似包含凭据，请先检查。{name}")


def pinned_wheels(directory: Path) -> dict[str, Path]:
    """Reuse the portable release pins, never copy unrelated files from a wheel cache."""
    if __package__:
        from .portable_windows import WHEELS, verified
    else:
        from portable_windows import WHEELS, verified
    result = {}
    for name, digest in WHEELS.items():
        path = directory / name
        verified(path, digest, fetch=False)
        result["wheels/" + name] = path
    return result


def check_web_build(picked: dict[str, Path]) -> None:
    """Validate the actual entry point, ignoring leftover chunks in a mixed build."""
    index = picked.get("dist/index.html")
    page = index.read_text("utf-8") if index and index.is_file() else ""
    entries = re.findall(r'<script\b[^>]*\bsrc="/(assets/[\w.-]+\.js)"', page)
    main = picked.get("dist/" + entries[0]) if len(entries) == 1 else None
    worker = picked.get("dist/field-sw.js")
    code = main.read_bytes() if main and main.is_file() else b""
    if (f'<meta name="application-version" content="{VERSION}">' not in page
            or not worker or not worker.is_file() or b"shunlu-field-" not in worker.read_bytes()
            or b"waitSeconds" not in code or b"inspections" not in code or b"shunlu-projects-v1" not in code
            or b"selectionBrief" not in code):
        raise SystemExit("缺少 V10 离线采集、网页入口、本机项目、等待试算或核验功能。请执行 npm run build 并重新打包。")


def check_web_snapshot(picked: dict[str, Path], expected: dict[str, str]) -> None:
    """Compare content, not mtimes. Copied builds can have newer timestamps than source."""
    actual = {name.removeprefix("dist/"): sha256(path.read_bytes()).hexdigest()
              for name, path in picked.items() if name.startswith("dist/")}
    if actual != expected:
        raise SystemExit("预构建网页与源码不一致或含多余文件。请清理构建目录后执行 npm run build。")


def current_web_hashes() -> dict[str, str]:
    # Rebuild in memory with the project's pinned Vite. No output directory,
    # workstation .env files or generated vite.config temp file are needed.
    script = """
        import {build} from 'vite';
        import {createHash} from 'node:crypto';
        const result = await build({configLoader:'runner', envFile:false,
                                  logLevel:'silent', build:{write:false}});
        const hashes = Object.fromEntries(result.output.map(file => [
          file.fileName, createHash('sha256')
            .update(file.type === 'chunk' ? file.code : file.source).digest('hex')
        ]));
        process.stdout.write(JSON.stringify(hashes));
    """
    try:
        result = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                                check=True, capture_output=True, timeout=120)
        hashes = json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        raise SystemExit("无法复核网页。请检查 Node.js 与本地依赖，运行 npm run build。") from error
    # Vite copies public/ outside of Rollup. The icon is our only public asset.
    hashes["mark.svg"] = sha256((ROOT / "public/mark.svg").read_bytes()).hexdigest()
    return hashes


def files(wheels: Path | None, *, dist: Path | None = None) -> dict[str, Path]:
    web = (dist or ROOT / "dist").resolve()
    required = [
        *DOCUMENTS, "scripts/check_docs.py", "scripts/check_v9.py", "scripts/check_v9.mjs", "scripts/acceptance.py",
        "scripts/check_v10.py", "scripts/check_area_monitor.mjs", "scripts/check_listing_refresh.mjs",
        "scripts/check_flow_review.mjs", "scripts/check_retail_advice.mjs", "scripts/check_preparation.mjs",
        "scripts/check_exit_finance.mjs", "scripts/check_decisions.mjs", "scripts/check_upgrade.mjs",
        "scripts/check_feed_bindings.mjs", "scripts/check_audience.mjs", "scripts/check_competitor_comparison.mjs",
        "scripts/check_priority.mjs", "scripts/check_industry_advice.mjs", "scripts/check_area_trends.mjs",
        "scripts/check_business_cases.mjs", "scripts/check_site_extensions.mjs",
        "scripts/release_checks.py", "scripts/release_bundle.py", "scripts/release_pages.py",
        "requirements-release.txt", "docs/china-division-LICENSE.txt", "server/selection_places.json", "scripts/public_districts.py",
        "scripts/check_v8.py",
        "server/selection_rules.json", "scripts/selection_examples.json", "scripts/check_v8.mjs",
        "server/main.py", "requirements.txt", ".env.example", "public/mark.svg",
        "start.cmd", "scripts/launch.py", "scripts/package_windows.py", "scripts/portable_windows.py",
        "start.py", "nginx.conf.example", "nginx-static-proxy.conf.example",
        "scripts/package_baota.py",
        "scripts/check_public_ui.py", "tests/conftest.py", "scripts/check_project_online.py",
        "scripts/check_appearance.py", "scripts/check_checklist_storage.py", "scripts/check_checklist_storage.mjs",
        "scripts/check_v7.py", "scripts/check_v7.mjs", "scripts/public_cities.py",
        "docs/templates/竞品导入模板.csv", "docs/templates/月报导入模板.csv",
        "scripts/check_v6.py", "scripts/check_v6.mjs", "docs/templates/铺位导入模板.csv", "docs/templates/客流导入模板.csv",
        "docs/templates/客群导入模板.csv", "docs/templates/商圈导入模板.csv", "docs/templates/招租导入模板.csv", "docs/templates/招租线索导入模板.csv",
        "scripts/check_improvements.py",
        "scripts/check_v5.py", "scripts/check_projects.mjs", "scripts/verify_engine.py",
        "scripts/online_check.py", "scripts/check_motion.py",
        "scripts/verify_browser_engine.py", "scripts/standalone.py", "scripts/check_ui.py", "scripts/check_online_ui.py",
        "scripts/check_v3.py", "scripts/check_v3_map.py", "scripts/check_live_map.py",
        "scripts/check_v4.py", "scripts/check_v4_map.py", "scripts/check_agent.mjs", "scripts/check_scenarios.mjs",
        "scripts/check_live_v4.py", "scripts/check_walk_v4.py",
        "scripts/check_initial_sites.py", "scripts/check_walk_anchors.py", "scripts/check_store_review.py",
        "package.json", "package-lock.json", "index.html", "amap.html", "tsconfig.json", "vite.config.ts",
        "Dockerfile", ".dockerignore", ".gitignore",
    ]
    picked = {name: ROOT / name for name in required}
    for page in ("index.html", "amap.html", "mark.svg", "field-sw.js"):
        picked["dist/" + page] = web / page
    for asset in web.glob("assets/*"):
        if asset.suffix in (".js", ".css") and asset.is_file() and not asset.name.startswith("."):
            picked["dist/assets/" + asset.name] = asset
    for pattern in ("server/*.py", "tests/test_*.py", "src/**/*.tsx", "src/**/*.ts", "src/**/*.css",
                    "src/**/*.svg"):
        for item in ROOT.glob(pattern):
            name = item.relative_to(ROOT)
            # The separate competition proposal tool and its python-docx dependency are not part of the app.
            if name.as_posix() == "tests/test_gaode2026_proposal.py":
                continue
            if item.is_file() and not any(part.startswith(".") for part in name.parts):
                picked[name.as_posix()] = item
    for name, file in picked.items():
        base = web if name.startswith("dist/") else ROOT
        if not file.is_file() or file.is_symlink() or not file.resolve().is_relative_to(base):
            raise SystemExit(f"打包文件缺失或位置异常。{name}")
        if name != ".env.example" and (file.name.lower().startswith(".env") or file.suffix.lower() in {".key", ".pem", ".pfx"}):
            raise SystemExit(f"禁止打包配置或证书。{name}")
        check_credentials(name, file.read_bytes())
    check_web_build(picked)
    package = json.loads(picked["package.json"].read_bytes())
    lock = json.loads(picked["package-lock.json"].read_bytes())
    if {package["version"], lock["version"], lock["packages"][""]["version"]} != {VERSION}:
        raise SystemExit("项目版本与 V10 发布版本不一致，请核对 package.json 和 package-lock.json。")
    check_web_snapshot(picked, current_web_hashes())
    for line in picked[".env.example"].read_text(encoding="utf-8-sig").splitlines():
        key, _, value = line.partition("=")
        if key.strip().endswith(("_KEY", "_SECURITY_CODE")) and value.strip().strip("\"'"):
            raise SystemExit("请清空 .env.example 里的密钥。")
    if wheels:
        picked.update(pinned_wheels(wheels))
    return picked


def web_notices() -> bytes:
    """Preserve npm notices in the offline page and both ZIP editions."""
    packages = json.loads((ROOT / "package-lock.json").read_bytes())["packages"]
    lines = ["顺路开店 · 数据和前端组件许可", "",
             "城市参考数据来自 GeoNames（https://www.geonames.org/）。",
             "来源 https://download.geonames.org/export/dump/cities15000.zip",
             "依据 CC BY 4.0（https://creativecommons.org/licenses/by/4.0/）筛选、整理并转换为城市索引。",
             "更新日为条目修改日，人口口径仅作城市背景参考。",
             "交通站点名称和编号由 GeoNames 中国条目筛选整理，依 CC BY 4.0 提供。",
             "来源 https://download.geonames.org/export/dump/CN.zip",
             "区划参考取自 china-division 2.7.0 的 pca-code.json，经精简和整理。数据截至 2023-06-30。",
             "来源 https://registry.npmjs.org/china-division/-/china-division-2.7.0.tgz",
             "npm 元数据标注 MIT，发布包 README 和 LICENSE 标注 WTFPL。以下为随包许可原文。",
             (ROOT / "docs/china-division-LICENSE.txt").read_text("utf-8-sig")]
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


def app_payload(picked: dict[str, Path]) -> dict[str, bytes]:
    payload = {name: path.read_bytes() for name, path in picked.items()}
    payload["start.cmd"] = payload["start.cmd"].replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    payload["THIRD_PARTY_NOTICES.txt"] = web_notices()
    check_credentials("THIRD_PARTY_NOTICES.txt", payload["THIRD_PARTY_NOTICES.txt"])
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="打包顺路开店 V10 源码和预构建网页。")
    parser.add_argument("--dist", type=Path, help="指定当前源码的前端构建目录，默认为 dist")
    parser.add_argument("--wheels", type=Path, help="可选的 Python 3.12 Windows x64 离线依赖目录")
    parser.add_argument("--output", type=Path, default=OUTPUT / "顺路开店-V10-源码与预构建网页.zip")
    parser.add_argument("--check", action="store_true", help="只检查文件清单，不写入 ZIP")
    args = parser.parse_args()
    picked = files(args.wheels, dist=args.dist)
    print(f"通过检查，共 {len(picked)} 个文件，其中 {sum(n.startswith('wheels/') for n in picked)} 个依赖包。")
    if args.check:
        return
    if args.output.suffix.lower() != ".zip" or args.output.exists():
        raise SystemExit("请使用 --output 指定一个尚未存在的 ZIP 路径。")
    payload = app_payload(picked)
    with staged_output(args.output) as stage:
        write_zip(stage, payload)
    print(args.output)
    print("SHA256", sha256(args.output.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
