"""Build a Windows distribution using an allow-list. Never include live .env files."""
from __future__ import annotations

import argparse
from hashlib import sha256
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def files(wheels: Path | None) -> dict[str, Path]:
    required = [
        "dist/index.html", "server/main.py", "requirements.txt", ".env.example", "README.md",
        "start.cmd", "scripts/launch.py", "scripts/package_windows.py", "scripts/verify_engine.py",
        "docs/高德接入.md", "docs/validation.md", "scripts/online_check.py", "scripts/check_motion.py",
        "scripts/verify_browser_engine.py", "scripts/standalone.py", "scripts/check_ui.py", "scripts/check_online_ui.py",
        "scripts/check_v3.py", "scripts/check_v3_map.py", "scripts/check_live_map.py", "docs/V3验收与演示.md",
        "package.json", "package-lock.json", "index.html", "amap.html", "dist/amap.html", "tsconfig.json", "vite.config.ts",
        "Dockerfile", ".dockerignore", ".gitignore",
    ]
    picked = {name: ROOT / name for name in required}
    for pattern in ("server/*.py", "tests/test_*.py", "src/**/*.tsx", "src/**/*.ts", "src/**/*.css",
                    "src/**/*.svg", "public/**/*", "dist/**/*"):
        for item in ROOT.glob(pattern):
            name = item.relative_to(ROOT)
            if item.is_file() and not any(part.startswith(".") for part in name.parts):
                picked[name.as_posix()] = item
    if not any(name.startswith("dist/assets/") and name.endswith(".js") for name in picked):
        raise SystemExit("缺少前端构建产物，请先执行 npm run build。")
    for name, file in picked.items():
        if not file.is_file() or not file.resolve().is_relative_to(ROOT):
            raise SystemExit(f"打包文件缺失或位置异常。{name}")
        if name != ".env.example" and (file.name.startswith(".env") or file.suffix in {".key", ".pem", ".pfx"}):
            raise SystemExit(f"禁止打包配置或证书。{name}")
    for line in picked[".env.example"].read_text(encoding="utf-8-sig").splitlines():
        key, _, value = line.partition("=")
        if key.strip().endswith(("_KEY", "_SECURITY_CODE")) and value.strip().strip("\"'"):
            raise SystemExit("请清空 .env.example 里的密钥。")
    if wheels:
        packages = sorted(wheels.glob("*.whl"))
        if not packages:
            raise SystemExit("指定目录没有 Python wheel 包。")
        for package in packages:
            if package.is_symlink():
                raise SystemExit("wheel 目录不应包含符号链接。")
            picked[f"wheels/{package.name}"] = package
    return picked


def main() -> None:
    parser = argparse.ArgumentParser(description="打包已构建的顺路开店 Windows 版。")
    parser.add_argument("--wheels", type=Path, help="可选的 Python 3.12 Windows x64 离线依赖目录")
    parser.add_argument("--output", type=Path, default=ROOT / "deliverables/顺路开店-V3-高德联调版-Windows.zip")
    parser.add_argument("--check", action="store_true", help="只检查文件清单，不写入 ZIP")
    args = parser.parse_args()
    picked = files(args.wheels)
    print(f"通过检查，共 {len(picked)} 个文件，其中 {sum(n.startswith('wheels/') for n in picked)} 个依赖包。")
    if args.check:
        return
    if args.output.suffix.lower() != ".zip" or args.output.exists():
        raise SystemExit("请使用 --output 指定一个尚未存在的 ZIP 路径。")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.output, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for name, path in sorted(picked.items()):
            archive.write(path, f"Shunlu/{name}")
    with zipfile.ZipFile(args.output) as archive:
        invalid = archive.testzip()
        if invalid:
            raise SystemExit(f"压缩校验失败。{invalid}")
    print(args.output)
    print("SHA256", sha256(args.output.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
