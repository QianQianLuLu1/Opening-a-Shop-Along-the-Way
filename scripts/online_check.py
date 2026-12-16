"""Run the in-process API against live AMap services. Never log provider responses."""
import asyncio
import json
import logging
from pathlib import Path
import sys
from time import perf_counter

import httpx

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from server import main


LOCATIONS = (("杭州", "钱江新城"), ("上海", "陆家嘴"), ("深圳", "南山科技园"), ("北京", "国贸"))


class StopCheck(Exception):
    """No further cities should consume calls for this account."""


def _check_account(event: dict) -> None:
    code = event.get("stopReason") or event.get("code")
    if code in {"config", "auth"}:
        raise StopCheck("高德配置或授权不可用")
    if code == "quota":
        raise StopCheck("高德配额已用尽")
    if code in {"budget", "rate"}:
        raise StopCheck("已达请求上限或受到限流")


def _status(error: str) -> str:
    # Only return categories from this allow-list. An upstream error can contain
    # query parameters, user data or the complete URL including the key.
    for match, category in (
        ("授权", "请核对开发者权限"), ("权限", "请核对开发者权限"),
        ("配额", "配额不足"), ("频繁", "触发限流"), ("请求预算", "请求预算不足"),
        ("出口", "有效地铁出口不足"), ("写字楼", "有效楼宇不足"),
        ("办公楼", "有效楼宇不足"), ("实勘", "候选点不足"), ("定位", "商圈未定位"),
    ):
        if match in error:
            return category
    return "未获得有效响应"


async def _check(client: httpx.AsyncClient, city: str, area: str, metrics: dict) -> tuple[bool, str]:
    start = perf_counter()
    response = await client.post("/api/analyze", json={"source":"live", "city":city, "area":area})
    if response.status_code != 200:
        _check_account(response.json())
        return False, f"分析接口 HTTP {response.status_code}"
    if "no-store" not in response.headers.get("cache-control", ""):
        return False, "缺少禁止缓存响应头"
    data = preview = None
    for line in response.iter_lines():
        event = json.loads(line)
        if "error" in event:
            _check_account(event)
            return False, _status(event["error"])
        if "preview" in event:
            preview = event["preview"]
        if "data" in event:
            data = event["data"]
    elapsed = perf_counter() - start
    if data is None or preview is None or not metrics.get("preview"):
        return False, "分析流不完整"
    net, result = data["network"], data["result"]
    _check_account(net)
    if net["source"] != "live" or city != net["city"] or area != net["area"]:
        return False, "数据来源或商圈不匹配"
    if not {"Web · v5/place/around", "Web · v3/distance"}.issubset(net["tools"]):
        return False, "未核实 POI 搜索和距离测量"
    mcp_area = ("MCP · maps_search_detail" in net["tools"] and
                not any(t in net["tools"] for t in ["Web · v5/place/text", "Web · v3/geocode/geo"]))
    if not result["routes"] or not result["checked"]:
        return False, "无有效通勤样本或无可行组合"
    best = result["best"]
    if preview["result"]["best"] != best:
        return False, "覆盖预览与最终覆盖方案不一致"
    balanced, context = result["balanced"], result["context"]
    if (context["balancedValue"] < context["coverageValue"] or
            balanced["gain"] != len(set(balanced["covered"])) or
            balanced["rent"] > data["settings"]["budget"] or
            len(balanced["ids"]) > data["settings"]["count"]):
        return False, "综合方案未通过一致性检查"
    surveys = sum(len(net.get("sampled", {}).get(p["id"], [])) for p in net["candidates"])
    expected_surveys = len(net["candidates"])*3
    if not (best["gain"] == len(set(best["covered"])) <= best["upper"] <= result["total"]
            and best["weight"] >= result["baseline"]["weight"]
            and best["rent"] <= data["settings"]["budget"]
            and len(best["ids"]) <= data["settings"]["count"]):
        return False, "组合结果未通过一致性检查"
    points = {p["id"]:p for p in net["exits"] + net["offices"] + net["candidates"]}
    # Prefer an actually added sample. No-gain can be a valid business decision.
    rows = sorted(result["routes"], key=lambda r: r["id"] not in best["covered"])
    options = best["ids"] or [p["id"] for p in net["candidates"]]
    triples = ([points[row["exit"]], points[cid], points[row["office"]]]
               for row in rows for cid in sorted(options, key=lambda k: (
                   row["via"][k] is None, row["via"][k]))
               if row["via"][cid] is not None)
    triple = next((t for t in triples if len({(p["lng"], p["lat"]) for p in t}) == 3), None)
    if triple is None:
        return False, "无可复核的完整绕行路线"
    response = await client.post("/api/route", json={"points":triple,"compareDirect":True})
    if response.status_code != 200:
        _check_account(response.json())
        return False, f"步行复核 HTTP {response.status_code}"
    route = response.json()
    _check_account(route)
    if not (route["seconds"] > 0 and route["meters"] > 0 and len(route["path"]) >= 2
            and "Web · v5/direction/walking" in route["tools"]):
        return False, "步行路线无效"
    if (len(route.get("legs", [])) != 2 or any(len(leg["path"])<2 for leg in route["legs"])
            or len((route.get("direct") or {}).get("path",[]))<2):
        return False, "经店分段或直达路径缺失"
    mcp_walk = route.get("mcpFirstLegSeconds") is not None
    return mcp_area and mcp_walk and surveys==expected_surveys, (
        f"首份覆盖 {metrics['preview']:.1f} 秒，完整分析 {elapsed:.1f} 秒，{'达到 30 秒目标' if elapsed <= 30 else '超出 30 秒目标'}，"
        f"分析阶段请求 {net['calls']} 次，周边核验 {surveys}/{expected_surveys} 项，配套 {len(net['amenities'])}，"
        f"出口 {len(net['exits'])}，楼宇 {len(net['offices'])}，候选 {len(net['candidates'])}，"
        f"竞品 {len(net['competitors'])}，通勤样本 {result['total']}，组合 {result['checked']}，"
        f"组合与步行复核有效，MCP 地点{'正常' if mcp_area else '降级'}，"
        f"MCP 步行{'正常' if mcp_walk else '降级'}"
    )


async def run(locations=LOCATIONS) -> int:
    required = {"AMAP_WEB_KEY":main.WEB, "AMAP_JS_KEY":main.JS, "AMAP_JS_SECURITY_CODE":main.SECRET}
    missing = [name for name, value in required.items() if not value.strip()]
    if missing:
        print("跳过联网验收，未发起请求。请在 .env 配置 " + "、".join(missing) + "。")
        return 2
    passed = 0
    # httpx buffers in-process ASGI streams. Time the actual event on send,
    # retaining only elapsed seconds and no response payloads.
    metrics = {}
    async def instrumented(scope, receive, send):
        started = perf_counter()
        async def timed(message):
            if scope["path"]=="/api/analyze" and message.get("body",b"").startswith(b'{"preview":'):
                metrics["preview"] = perf_counter()-started
            await send(message)
        await main.app(scope, receive, timed)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=instrumented), base_url="http://testserver") as client:
        for city, area in locations:
            metrics.clear()
            start = perf_counter()
            try:
                ok, note = await asyncio.wait_for(_check(client, city, area, metrics), timeout=120)
            except StopCheck as error:
                print(f"{city}  {error}，已停止联网验收。此前通过 {passed} 城。", flush=True)
                return 1
            except TimeoutError:
                ok, note = False, "120 秒超时"
            except Exception:
                ok, note = False, "接口或响应解析异常"
            print(f"{city}  {'通过' if ok else '未通过'}  总耗时 {perf_counter()-start:.1f} 秒  {note}", flush=True)
            passed += int(ok)
    print(f"通过 {passed} / {len(locations)} 城。浏览器地图展示、专属地图、模型和真实经营表现另行核验。")
    return 0 if passed == len(locations) else 1


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    from server.amap import limited_verification
    with limited_verification(60):
        raise SystemExit(asyncio.run(run(LOCATIONS[:1])))
