"""Build the public, precompiled Linux distribution. Run with python -m scripts.package_baota."""
import argparse
from hashlib import sha256
from pathlib import Path

from scripts.package_windows import ROOT, check_credentials, files, staged_output, web_notices, write_zip


OUTPUT = ROOT / "deliverables" / "V10" / "顺路开店-V10-宝塔部署版.zip"
MODULES = ("__init__", "advisor", "amap", "amap_config", "context", "data_sources", "planning", "selection", "engine", "key_store",
           "llm_config", "llm_transport", "inspection", "main", "models", "money", "profiles", "providers", "sample", "team", "webdav")
EXAMPLE = """# 默认监听 localhost:8000。更改端口时同步更新宝塔项目和所用的 Nginx 代理配置。
# 可选配置。在宝塔环境变量或同目录 .env 中修改后重启。访客密钥仅在网页中填写。
PORT=8000
AMAP_MAX_REQUESTS=60
AMAP_QPS=3
MAX_REMOTE_CALLS_PER_MINUTE=24
SHUNLU_TEAM=1
# SHUNLU_SIGNUP_CODE=
# SHUNLU_DATA_DIR=
"""


def deployment_payload() -> dict[str, bytes]:
    # Reuse the source release's checks against a fresh in-memory Vite build.
    sources = files(None)
    required = ["start.py", "nginx.conf.example", "nginx-static-proxy.conf.example", "requirements.txt", "server/selection_rules.json",
                "server/selection_places.json",
                *(f"server/{module}.py" for module in MODULES),
                *(name for name in sources if name.startswith("dist/"))]
    payload = {name: sources[name].read_bytes() for name in required}
    # Keep the workstation's version range, but give the panel exact versions.
    requirements = payload["requirements.txt"].decode("utf-8-sig").splitlines()
    for i, line in enumerate(requirements):
        if line.strip() == "python-dotenv>=1.1,<2":
            requirements[i] = "python-dotenv==1.2.4"
    if "python-dotenv==1.2.4" not in requirements:
        raise SystemExit("依赖清单已变化，请核对宝塔版的 python-dotenv 固定版本。")
    payload["requirements.txt"] = ("\n".join(requirements).rstrip() + "\n").encode("utf-8")
    payload["宝塔部署说明.md"] = sources["docs/宝塔部署说明.md"].read_bytes()
    payload[".env.example"] = EXAMPLE.encode("utf-8")
    payload["THIRD_PARTY_NOTICES.txt"] = web_notices()
    for name, data in payload.items():
        check_credentials(name, data)
    return payload


def main():
    parser = argparse.ArgumentParser(description="打包顺路开店宝塔公开版。")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--check", action="store_true", help="仅校验文件和构建内容")
    args = parser.parse_args()
    if not args.check and (args.output.suffix.lower() != ".zip" or args.output.exists()):
        raise SystemExit("请使用 --output 指定一个尚未存在的 ZIP 路径。")
    payload = deployment_payload()
    print(f"宝塔版校验通过，共 {len(payload)} 个文件。")
    if not args.check:
        with staged_output(args.output) as stage:
            write_zip(stage, payload, folder="shunlu", unix=True)
        print(args.output)
        print("SHA256", sha256(args.output.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
