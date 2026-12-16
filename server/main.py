"""Same-origin web app and stateless decision API. No route or POI database."""
import asyncio
import json
import os
import re
import secrets
import time
from collections import deque
from pathlib import Path
from typing import Literal

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")

from . import amap_config, providers
from .amap import AuthError, ConfigError, NetworkError, ProviderError, Throttled
from .amap_config import AMapConfig, COOKIE, KEY_LABELS
from .models import Network, OnlineOptions, Point, POI_ID_PATTERN, Settings, Industry
from .profiles import defaults as industry_defaults
from .sample import demo_network, refresh_demo
from .engine import solve
from .advisor import scenario_intent, scenario_answer, respond, report

app = FastAPI(title="顺路开店", version="4.0")
providers_lock = asyncio.Semaphore(2)
ledger = deque()
sessions = amap_config.Sessions()
WEB = os.getenv("AMAP_WEB_KEY", "")
JS = os.getenv("AMAP_JS_KEY", "")
SECRET = os.getenv("AMAP_JS_SECURITY_CODE", "")
LLM = os.getenv("LLM_API_KEY", "")


@app.middleware("http")
async def boundaries(request: Request, call_next):
    private = request.url.path.startswith(("/api/", "/_AMapService/"))
    if private:
        origin = request.headers.get("origin")
        if (origin and origin != str(request.base_url).rstrip("/")) or request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "请通过同域页面访问", "code": "data"}, 403, headers={"Cache-Control":"no-store"})
    if request.method == "POST":
        if request.headers.get("content-type","").split(";")[0] != "application/json":
            return JSONResponse({"detail": "需要 JSON 请求", "code": "data"}, 415, headers={"Cache-Control":"no-store"})
        if not request.headers.get("content-length","").isdigit() or int(request.headers["content-length"]) > 1_000_000:
            return JSONResponse({"detail":"输入过大，请缩小选区", "code": "data"},413, headers={"Cache-Control":"no-store"})
    result = await call_next(request)
    if private:
        result.headers["Cache-Control"] = "no-store"
    result.headers["X-Content-Type-Options"] = "nosniff"
    result.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return result


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    err = exc.errors()[0]
    if request.url.path == "/api/amap/config":
        # Never echo a submitted value or an arbitrary field name.
        field = err["loc"][-1]
        if field in KEY_LABELS:
            return JSONResponse(ConfigError(f"{KEY_LABELS[field]} 格式无效，请检查后重试。", field=field).payload(), 422)
        if field in OnlineOptions.model_fields:
            return JSONResponse(ProviderError("在线参数超出范围，请检查后重试。", field=field).payload(), 422)
        return JSONResponse(ProviderError("在线配置格式无效，请检查后重试。").payload(), 422)
    return JSONResponse({"code": "data", "detail": "参数无效 · " + ".".join(map(str,err["loc"][1:])) + " " + err["msg"][:150]},422)


@app.exception_handler(ProviderError)
async def upstream_error(request, exc: ProviderError):
    return JSONResponse(exc.payload(), exc.status)


@app.exception_handler(ValueError)
async def invalid_value(request, exc):
    return JSONResponse({"detail": str(exc)[:180], "code": "data"},422)


def charge():
    """Per-process ceiling in addition to the provider's QPS limit."""
    now=time.monotonic()
    while ledger and ledger[0]<now-60:
        ledger.popleft()
    if len(ledger)>=int(os.getenv("MAX_REMOTE_CALLS_PER_MINUTE","24")):
        raise Throttled("本分钟联网次数已用完，请稍后重试")
    ledger.append(now)


def defaults() -> AMapConfig:
    web, js, secret = WEB.strip(), JS.strip(), SECRET.strip()
    # Guard against an accidentally duplicated server key in the public field.
    return AMapConfig(web, js if js not in (web, secret) else "", secret)


def public_status(config: AMapConfig) -> dict:
    return {**config.status(), "llm": bool(LLM), "model": os.getenv("LLM_MODEL", "qwen-plus") if LLM else "本地规则"}


def resolve(request: Request, *, online: bool = False) -> AMapConfig:
    token = request.cookies.get(COOKIE, "")
    config = sessions.get(token) if token else defaults()
    revision = request.headers.get("X-AMap-Revision")
    # Scripts can still use .env without a browser session.
    if (not config or (revision is not None and revision != config.revision)
            or (online and not revision and (token or "origin" in request.headers))):
        raise ConfigError("高德配置已过期或已在其他页面更改，请重新打开在线配置。")
    if online:
        if config.missing:
            fields = "、".join(KEY_LABELS[k] for k in config.missing)
            raise ConfigError(f"请先配置高德{fields}。", field=config.missing[0])
        charge()
    return config


@app.get("/api/status")
async def status(request: Request, response: Response):
    token = request.cookies.get(COOKIE, "")
    config = sessions.get(token) if token else None
    if token and not config:
        response.delete_cookie(COOKIE, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    return public_status(config or defaults())


class OnlineConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    webKey: str = Field("", pattern=r"^[A-Za-z0-9_-]{0,128}$", repr=False)
    jsKey: str = Field("", pattern=r"^[A-Za-z0-9_-]{0,128}$")
    securityCode: str = Field("", pattern=r"^[A-Za-z0-9_-]{0,128}$", repr=False)
    options: OnlineOptions = Field(default_factory=OnlineOptions)


@app.post("/api/amap/config")
async def configure(req: OnlineConfig, request: Request, response: Response):
    token = request.cookies.get(COOKIE, "")
    credentials = (req.webKey, req.jsKey, req.securityCode)
    if any(credentials):
        for name, value in zip(KEY_LABELS, credentials):
            if not value:
                raise ConfigError(f"更换高德凭据时请完整填写三项，缺少{KEY_LABELS[name]}。", field=name)
        if req.jsKey in (req.webKey, req.securityCode):
            raise ConfigError("JS API Key 与 Web 服务 Key、JS 安全密钥应分别填写。", field="jsKey")
        previous = sessions.get(token) or defaults()
    else:
        previous = resolve(request)
        if previous.missing:
            fields = "、".join(KEY_LABELS[k] for k in previous.missing)
            raise ConfigError(f"请先配置高德{fields}。", field=previous.missing[0])
        credentials = (previous.web, previous.js, previous.secret)
    options = previous.options.model_copy(update=req.options.model_dump(exclude_unset=True))
    config = AMapConfig(*credentials, options, secrets.token_urlsafe(12))
    session = sessions.replace(token, config)
    response.set_cookie(COOKIE, session, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    return public_status(config)


@app.delete("/api/amap/config")
async def clear_config(request: Request, response: Response):
    if request.headers.get("X-AMap-Revision"):
        resolve(request)
    sessions.clear(request.cookies.get(COOKIE, ""))
    response.delete_cookie(COOKIE, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    return public_status(defaults())


class Location(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    city: str = Field(min_length=1, max_length=80)


class ConnectionTest(Location):
    area: str = Field(min_length=1, max_length=80)


class Search(Location):
    types: str = Field(default="", pattern=r"^(?:[0-9]{6}(?:\|[0-9]{6}){0,9})?$")
    page: int = Field(default=1, ge=1, le=100)
    size: int = Field(default=10, ge=1, le=25)
    center: tuple[float,float] | None = None
    radius: int = Field(default=500, ge=1, le=50000)
    polygon: list[tuple[float,float]] = Field(default_factory=list,max_length=16)
    keywords: str = Field(default="", max_length=80)


class Detail(BaseModel):
    poiId: str | None = Field(default=None, pattern=POI_ID_PATTERN)
    lng: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)


@app.post("/api/amap/test")
async def test_connection(req: ConnectionTest, request: Request):
    with amap_config.bind(resolve(request, online=True)):
        await providers.search(req.city, req.area)
    return {"ok": True}


@app.post("/api/amap/search")
async def search(req: Search, request: Request):
    with amap_config.bind(resolve(request, online=True)):
        if not req.keywords and not req.types:
            raise HTTPException(422, "请填写关键词或选择地点类别。")
        if (req.center and req.polygon) or (req.polygon and len(req.polygon)<3):
            raise HTTPException(422,"请选择一个范围或至少三个多边形顶点。")
        if any(not (-180<=x<=180 and -90<=y<=90) for x,y in (req.polygon or ([req.center] if req.center else []))):
            raise HTTPException(422,"请核对检索范围。")
        if req.polygon:
            if req.polygon[-1]==req.polygon[0]:
                req.polygon.pop()
            if not providers.valid_polygon(req.polygon):
                raise HTTPException(422, "请绘制不交叉、有面积的多边形。")
        if req.model_fields_set - {"city","keywords"}:
            return await providers.explore(req.city,req.keywords,req.types,req.page,req.size,
                                           req.center,req.radius,req.polygon)
        return {"items": await providers.search(req.city, req.keywords)}


@app.post("/api/amap/detail")
async def detail(req: Detail, request: Request):
    with amap_config.bind(resolve(request, online=True)):
        return await providers.detail(req.poiId, req.lng, req.lat, extended=True)


def _jsonp(callback: str, content: bytes) -> Response:
    # The JS SDK loads JSONP as a script. AMap sometimes labels that script
    # application/json or application/octet-stream, which nosniff blocks.
    # Only re-emit a verified callback and JSON object, never arbitrary JS.
    try:
        body = content.decode("utf-8-sig").strip().removesuffix(";").strip()
        if body.startswith(callback + "(") and body.endswith(")"):
            body = body[len(callback) + 1:-1]
        value = json.loads(body)
        if not isinstance(value, dict):
            raise ValueError
        payload = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
    except (ValueError, RecursionError):
        raise NetworkError("高德地图回调格式异常，请稍后重试。") from None
    return Response(f"{callback}({payload});", media_type="application/javascript")


@app.get("/_AMapService/{subpath:path}")
async def js_service(subpath:str,request:Request):
    # Only JS SDK service prefixes on the two official upstream hosts.
    config = resolve(request)
    if not config.secret or not config.js or request.query_params.get("key") != config.js:
        raise AuthError("JS API Key 与当前会话不匹配，请检查地图授权。", field="jsKey")
    if not re.fullmatch(r"(?:v[345]|rest|maps|service|assets)/[A-Za-z0-9/_-]+",subpath):
        raise HTTPException(400,"地图请求路径无效")
    base = "https://webapi.amap.com/" if subpath.startswith("v4/map/styles") else "https://restapi.amap.com/"
    query = dict(request.query_params)
    callback = query.get("callback")
    if callback is not None and not re.fullmatch(r"jsonp_[A-Za-z0-9_]{1,100}", callback):
        raise HTTPException(400, "地图回调名称无效")
    query.update(jscode=config.secret, key=config.js)
    try:
        async with providers._client() as client:
            for attempt in range(2):
                try:
                    answer = await client.get(base + subpath, params=query, headers={"Referer": str(request.base_url)})
                    break
                except (httpx.ConnectTimeout, httpx.ConnectError):
                    if attempt:
                        raise
            if config.secret.encode() in answer.content:
                raise NetworkError("高德地图响应异常，请重新检查 JS 授权。")
            if callback and answer.is_success:
                return _jsonp(callback, answer.content)
            return Response(answer.content,status_code=answer.status_code,media_type=answer.headers.get("content-type","application/json"))
    except httpx.HTTPError:
        raise NetworkError("地图服务连接失败，请检查网络后重试。") from None


class Analysis(BaseModel):
    industry:Industry|None=None
    source:Literal["demo","live"]="demo"
    city:str=Field("杭州",min_length=1,max_length=80)
    area:str=Field("钱江新城",min_length=1,max_length=80)
    centerPoiId:str|None=Field(default=None,pattern=POI_ID_PATTERN)
    stores:list[Point]=Field(default_factory=list,max_length=40)
    candidates:list[Point]=Field(default_factory=list,max_length=20)
    network:Network|None=None
    settings:Settings=Field(default_factory=Settings)


class Case(BaseModel):
    network:Network
    settings:Settings


class Chat(Case):
    text:str=Field(min_length=1,max_length=600)
    focusSite:str|None=Field(default=None,max_length=128)


class RouteQuery(BaseModel):
    compareDirect:bool=False
    points:list[Point]=Field(min_length=2,max_length=3)


class TripQuery(BaseModel):
    points:list[Point]=Field(min_length=1,max_length=8)


def payload(net,settings):
    return dict(network=net.model_dump(),settings=settings.model_dump(),result=solve(net,settings))


@app.get("/api/demo")
def demo(industry:Industry="coffee"):
    return payload(demo_network(industry),industry_defaults(industry))


@app.post("/api/analyze")
async def analyze(req:Analysis, request:Request):
    if req.network and req.industry and req.industry!=req.network.industry:
        raise HTTPException(400,"切换业态需要重新采样。")
    industry = req.network.industry if req.network else req.industry or "coffee"
    if "settings" not in req.model_fields_set:
        req.settings = industry_defaults(industry)
    if req.network and req.source!=req.network.source:
        raise HTTPException(400,"数据来源与选区不匹配")
    config = resolve(request, online=True) if req.source == "live" else None

    async def stream():
        queue=asyncio.Queue()
        async def progress(text):
            await queue.put({"stage":text})
        async def preview(network):
            await queue.put({"preview":await run_in_threadpool(payload,network,req.settings)})
        async def run():
            try:
                if config is not None:
                    async with providers_lock:
                        await progress("连接高德地图服务")
                        with amap_config.bind(config):
                            if req.network:
                                net=await providers.refresh(req.network,progress,True)
                            else:
                                net = await providers.discover(req.city, req.area, req.stores, req.candidates,
                                                               progress, config.options, req.centerPoiId, industry, preview)
                else:
                    await progress("计算示意路网的过街与绕行时间")
                    net=refresh_demo(req.network) if req.network else demo_network(industry)
                await progress("核对已有覆盖，比较预算内的选址组合")
                data=await run_in_threadpool(payload,net,req.settings)
                await queue.put({"data":data})
            except ProviderError as e:
                await queue.put(e.payload("error"))
            except ValueError as e:
                message = "点位数据无效，请检查输入" if config or isinstance(e, ValidationError) else str(e)[:200]
                await queue.put({"code":"data", "error":message})
            except Exception:
                await queue.put({"code":"network", "error":"分析未完成，请检查服务连接、权限和配额。已保留原方案。"})
            finally:
                await queue.put(None)
        job=asyncio.create_task(run())
        try:
            while (line:=await queue.get()) is not None:
                yield json.dumps(line,ensure_ascii=False,allow_nan=False)+"\n"
        finally:
            if not job.done():
                job.cancel()
            await asyncio.gather(job,return_exceptions=True)
    return StreamingResponse(stream(),media_type="application/x-ndjson",headers={"X-Accel-Buffering":"no"})


@app.post("/api/simulate")
def simulate(req:Case):
    return solve(req.network,req.settings)


@app.post("/api/chat")
async def chat(req:Chat):
    from .advisor import decision_reason
    warning=""
    patch={}
    explicit, focus, clarification = scenario_intent(req.text, req.settings, req.network, req.focusSite)
    if clarification:
        return dict(text=clarification, focusSite=focus, settings=req.settings.model_dump(),
                    result=await run_in_threadpool(solve,req.network,req.settings))
    scenario = "waitSeconds" in explicit or "rents" in explicit
    # Unambiguous local operations should not be reinterpreted by a model.
    if LLM and not scenario and not re.search(r"(?i)(?:[a-f0-9]{32}|sk-[a-z0-9_-]{16,})", req.text):
        from .providers import parse_intent
        charge()
        try:
            patch=await parse_intent(req.text,req.settings)
        except Exception:
            warning="模型不可用，已改用本地规则。"
    from .providers import TOPICS
    topic = patch.pop("topic",None)
    city,area = patch.pop("city",None),patch.pop("area",None)
    if not city:
        for c,a in [("北京","国贸"),("上海","陆家嘴"),("深圳","南山科技园"),("深圳","科技园"),("杭州","钱江新城")]:
            if c in req.text and a in req.text:
                city,area=c,a
                break
    if "rents" in explicit and "budget" not in explicit:
        patch.pop("budget",None)
    patch.update(explicit)
    try:
        settings=Settings.model_validate({**req.settings.model_dump(),**patch})
    except ValidationError:
        raise HTTPException(422,"请检查参数。最多开 4 家，绕行上限 0 至 60 分钟，预算不能为负。") from None
    if city and area and (city.removesuffix("市"),area)!=(req.network.city.removesuffix("市"),req.network.area):
        return dict(text=warning+f"当前仍在查看{req.network.city}{req.network.area}。请确认要分析的区域，检索后再按新商圈计算。",
                    search={"city":city,"area":area},settings=req.settings.model_dump(),
                    result=await run_in_threadpool(solve,req.network,req.settings))
    result=await run_in_threadpool(solve,req.network,settings)
    query=req.text+" "+TOPICS.get(topic,"")
    answer = respond(query,req.network,settings,result,patch,focus)
    if settings != req.settings and patch.keys() & {"budget","limit","count","exclude","closed","strategy","weights","rents","waitSeconds"}:
        before = await run_in_threadpool(solve, req.network, req.settings)
        previous = before["balanced" if req.settings.strategy == "balanced" else "best"]
        if scenario and not re.search("重置|恢复默认", req.text):
            answer = scenario_answer(req.network, settings, result, before, focus, req.settings)
        else:
            answer += decision_reason(settings, result, previous, focus)
    return dict(text=warning+answer,
                settings=settings.model_dump(),result=result,focusSite=focus)


@app.post("/api/report")
def make_report(req:Case):
    return {"markdown":report(req.network,req.settings,solve(req.network,req.settings))}


@app.post("/api/route")
async def walking(req:RouteQuery, request:Request):
    with amap_config.bind(resolve(request, online=True)):
        if req.compareDirect and len(req.points)==3:
            return await providers.route(req.points, compare_direct=True)
        return await providers.route(req.points)


@app.post("/api/trip")
async def itinerary(req:TripQuery, request:Request):
    with amap_config.bind(resolve(request, online=True)):
        return {"url":await providers.trip(req.points)}


if (ROOT/"dist"/"index.html").exists():
    app.mount("/",StaticFiles(directory=ROOT/"dist",html=True),name="workbench")

