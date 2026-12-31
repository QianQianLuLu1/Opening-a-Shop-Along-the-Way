"""Same-origin web app and stateless decision API. No route or POI database."""
import asyncio
import json
import logging
import os
import re
import secrets
import time
from collections import deque
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from . import PUBLIC_MODE

ROOT = Path(__file__).resolve().parents[1]
if not PUBLIC_MODE:
    from dotenv import load_dotenv
    from . import key_store

    load_dotenv(ROOT / ".env")

from . import amap_config, llm_config, providers, inspection, data_sources, planning, selection
from .llm_config import CurrentModel, ModelConfig, ModelInput
from .amap import AuthError, ConfigError, NetworkError, ProviderError, Throttled
from .amap_config import AMapConfig, COOKIE, KEY_LABELS
from .models import Network, OnlineOptions, Point, POI_ID_PATTERN, Settings, Industry, CustomProfile
from .profiles import defaults as industry_defaults
from .sample import demo_network, refresh_demo
from .engine import solve
from .advisor import scenario_intent, scenario_answer, respond, report

app = FastAPI(title="顺路开店", version="10.0.0")
providers_lock = asyncio.Semaphore(2)
ledger = deque()
sessions = amap_config.Sessions[AMapConfig]()
model_sessions = amap_config.Sessions[ModelConfig]()
if PUBLIC_MODE:
    WEB = JS = SECRET = LLM = ""
else:
    WEB = os.getenv("AMAP_WEB_KEY", "")
    JS = os.getenv("AMAP_JS_KEY", "")
    SECRET = os.getenv("AMAP_JS_SECURITY_CODE", "")
    LLM = os.getenv("LLM_API_KEY", "")
log = logging.getLogger(__name__)
AMAP_KEY_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_local_amap: AMapConfig | None = None
_local_llm: ModelConfig | None = None
_local_loaded = False


def reset_local():
    global _local_amap, _local_llm, _local_loaded
    _local_amap = None
    _local_llm = None
    _local_loaded = False


def _valid_revision(value) -> str | None:
    if isinstance(value, str) and value.strip() and len(value.strip()) <= 128:
        return value.strip()
    return None


def _parse_amap_section(section) -> AMapConfig | None:
    if not isinstance(section, dict):
        return None
    try:
        credentials = [section["webKey"], section["jsKey"], section["securityCode"]]
        if not all(isinstance(value, str) and AMAP_KEY_PATTERN.fullmatch(value) for value in credentials):
            return None
        web, js, secret = credentials
        if js in (web, secret):
            return None
        options = OnlineOptions.model_validate(section.get("options", {}))
        revision = _valid_revision(section.get("revision")) or secrets.token_urlsafe(12)
        return AMapConfig(web, js, secret, options, revision, "local")
    except (KeyError, TypeError, ValueError, ValidationError):
        return None


def _parse_llm_section(section) -> ModelConfig | None:
    if not isinstance(section, dict):
        return None
    try:
        data = {name: section[name] for name in ("apiKey", "baseUrl", "model")}
        revision = _valid_revision(section.get("revision"))
        return ModelInput.model_validate(data).config("local", revision)
    except (KeyError, TypeError, ValueError, ValidationError):
        return None


def _parse_local_sections(sections: dict) -> tuple[AMapConfig | None, ModelConfig | None]:
    amap = _parse_amap_section(sections.get("amap"))
    llm = _parse_llm_section(sections.get("llm"))
    if sections.get("amap") is not None and amap is None:
        log.warning("本机密钥文件中的高德配置无效，已忽略。")
    if sections.get("llm") is not None and llm is None:
        log.warning("本机密钥文件中的模型配置无效，已忽略。")
    return amap, llm


def _load_local() -> tuple[AMapConfig | None, ModelConfig | None]:
    global _local_amap, _local_llm, _local_loaded
    if PUBLIC_MODE:
        return None, None
    if not _local_loaded:
        try:
            sections = key_store.load_sections()
        except Exception:
            sections = {}
        _local_amap, _local_llm = _parse_local_sections(sections)
        _local_loaded = True
    return _local_amap, _local_llm


@app.middleware("http")
async def boundaries(request: Request, call_next):
    private = request.url.path.startswith(("/api/", "/_AMapService/"))
    if private:
        origin = request.headers.get("origin")
        if (origin and origin != str(request.base_url).rstrip("/")) or request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "请通过同域页面访问", "code": "data"}, 403, headers={"Cache-Control":"no-store"})
    inspecting = request.method == "POST" and request.url.path == "/api/llm/inspect-photo"
    if inspecting or (request.method == "PUT" and request.url.path.startswith("/api/team/")):
        photo = inspecting or request.url.path.startswith("/api/team/uploads/")
        mime = "image/jpeg" if photo else "application/octet-stream"
        size = request.headers.get("content-length","")
        limit = 2 * 1024 * 1024 if photo else 64 * 1024 * 1024
        if request.headers.get("content-type","").split(";")[0] != mime:
            return JSONResponse({"detail":"文件类型不符"},415,headers={"Cache-Control":"no-store"})
        if not size.isdigit() or len(size)>10 or not 0<int(size)<=limit:
            return JSONResponse({"detail":"文件过大或为空"},413,headers={"Cache-Control":"no-store"})
    elif request.method == "POST":
        if request.headers.get("content-type","").split(";")[0] != "application/json":
            return JSONResponse({"detail": "需要 JSON 请求", "code": "data"}, 415, headers={"Cache-Control":"no-store"})
        maximum = 9 * 1024 * 1024 if request.url.path.startswith("/api/team/projects") else 1_000_000
        if not request.headers.get("content-length","").isdigit() or len(request.headers["content-length"])>10 or int(request.headers["content-length"]) > maximum:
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
    if request.url.path == "/api/selection/intent":
        return JSONResponse({"code":"data", "detail":"请用 1 至 500 个字描述开店需求。"}, 422)
    if request.url.path.startswith("/api/data/"):
        return JSONResponse({"code":"data","detail":"请核对数据源参数，使用无查询串的公网 HTTPS 地址。"},422)
    if request.url.path.startswith("/api/team/"):
        return JSONResponse({"code":"data","detail":"请检查提交的项目、账号和连接信息。账号至少 3 个字符，密码至少 8 个字符。"},422)
    if request.url.path == "/api/llm/industry-advice":
        return JSONResponse({"code":"data","detail":"业态摘要无效，请重新比较并核对发送内容。"},422)
    if request.url.path.startswith("/api/llm/"):
        return JSONResponse({"code":"data", "detail":"请检查模型名称、Base URL 和 API Key，三项均需完整填写。"}, 422)
    if request.url.path == "/api/amap/config":
        # Never echo a submitted value or an arbitrary field name.
        field = err["loc"][-1]
        if field in KEY_LABELS:
            return JSONResponse(ConfigError(f"{KEY_LABELS[field]} 格式无效，请检查后重试。", field=field).payload(), 422)
        if field in OnlineOptions.model_fields:
            return JSONResponse(ProviderError("在线参数超出范围，请检查后重试。", field=field).payload(), 422)
        return JSONResponse(ProviderError("在线配置格式无效，请检查后重试。").payload(), 422)
    if request.url.path.startswith("/api/storage/"):
        parts = [str(part) for part in err["loc"][1:]]
        field = parts[-1] if parts else ""
        if parts and parts[0] == "llm":
            name = field if field in ("apiKey", "baseUrl", "model") else "llm"
            return JSONResponse({"code": "config", "field": name,
                                 "detail": "请检查模型名称、Base URL 和 API Key，三项均需完整填写。"}, 422)
        if field in KEY_LABELS:
            return JSONResponse(ConfigError(f"{KEY_LABELS[field]} 格式无效，请检查后重试。", field=field).payload(), 422)
        if field in OnlineOptions.model_fields or "options" in parts:
            name = field if field in OnlineOptions.model_fields else "options"
            return JSONResponse(ProviderError("在线参数超出范围，请检查后重试。", field=name).payload(), 422)
        if field == "mode":
            return JSONResponse({"code": "config", "field": "mode",
                                 "detail": "保存方式仅支持本机保存或浏览器缓存。"}, 422)
        return JSONResponse({"code": "config", "detail": "参数无效，请检查后重试。"}, 422)
    return JSONResponse({"code": "data", "detail": "参数无效 · " + ".".join(map(str,err["loc"][1:])) + " " + err["msg"][:150]},422)


@app.exception_handler(ProviderError)
async def upstream_error(request, exc: ProviderError):
    return JSONResponse(exc.payload(), exc.status)


if not PUBLIC_MODE:
    @app.exception_handler(key_store.StorageError)
    async def storage_error(request, exc: key_store.StorageError):
        return JSONResponse({"code": "storage", "detail": str(exc)[:200]}, 503)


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
    if PUBLIC_MODE:
        return AMapConfig("", "", "")
    web, js, secret = WEB.strip(), JS.strip(), SECRET.strip()
    # Guard against an accidentally duplicated server key in the public field.
    return AMapConfig(web, js if js not in (web, secret) else "", secret)


def fallback_amap() -> AMapConfig:
    local_amap, _ = _load_local()
    return local_amap or defaults()


def current_model(request: Request, response: Response) -> ModelConfig:
    token = request.cookies.get(llm_config.COOKIE, "")
    config = model_sessions.get(token) if token else None
    if token and not config:
        response.delete_cookie(llm_config.COOKIE, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    if config:
        return config
    _, local_llm = _load_local()
    return local_llm or ModelConfig.defaults(LLM)


class ModelChanged(ProviderError):
    code = "model_changed"
    status = 409


class MigrationError(ProviderError):
    code = "config"
    status = 422


def resolve_model(request: Request, response: Response) -> ModelConfig:
    """A stale tab must never send a prompt to a different model or spend its quota."""
    model = current_model(request, response)
    revision = request.headers.get("X-LLM-Revision")
    if ((llm_config.COOKIE in request.cookies and not model.session)
            or (revision is not None and revision != model.revision)
            or (not revision and (model.session or (model.key and "origin" in request.headers)))):
        raise ModelChanged("模型配置已过期或已在其他页面更改，请在设置中确认当前模型。")
    return model


def public_status(config: AMapConfig, request: Request, response: Response,
                  model: ModelConfig | None = None) -> dict:
    local_amap, local_llm = _load_local()
    result = {"publicMode": PUBLIC_MODE, **config.status(), **(model or current_model(request, response)).status()}
    result["amap"]["persisted"] = local_amap is not None
    result["llmConfig"]["persisted"] = local_llm is not None
    return result


def resolve(request: Request, *, online: bool = False) -> AMapConfig:
    token = request.cookies.get(COOKIE, "")
    config = sessions.get(token) if token else fallback_amap()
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


def _session_amap(request: Request, response: Response) -> AMapConfig | None:
    token = request.cookies.get(COOKIE, "")
    config = sessions.get(token) if token else None
    if token and not config:
        response.delete_cookie(COOKIE, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    return config


@app.get("/api/status")
async def status(request: Request, response: Response):
    return public_status(_session_amap(request, response) or fallback_amap(), request, response)


def _llm_section(config: ModelConfig) -> dict:
    return {"apiKey": config.key, "baseUrl": config.base_url, "model": config.model, "revision": config.revision}


def _amap_section(config: AMapConfig) -> dict:
    return {"webKey": config.web, "jsKey": config.js, "securityCode": config.secret,
            "options": config.options.model_dump(), "revision": config.revision}


Storage = Literal["local", "browser", "session"]


def _default_storage() -> Storage:
    return "session" if PUBLIC_MODE else "local"


def _check_storage(storage: Storage):
    if PUBLIC_MODE and storage != "session":
        raise HTTPException(403, "公开部署仅支持当前会话，禁止访问服务器密钥文件。")
    if not PUBLIC_MODE and storage == "session":
        raise HTTPException(422, "请选择本机保存或浏览器缓存。")


class ModelConfigInput(ModelInput):
    storage: Storage = Field(default_factory=_default_storage)


@app.post("/api/selection/intent")
async def selection_intent(req: selection.Request, request: Request, response: Response):
    draft = selection.parse(req.text)
    if not req.useModel:
        return {"source": "rules", "intent": draft}
    if request.headers.get("X-Selection-Consent") != "once":
        raise HTTPException(403, "请确认本次发送的选址需求。")
    if not request.headers.get("X-LLM-Revision"):
        raise ModelChanged("请先确认当前模型服务。")
    config = resolve_model(request, response)
    if not config.key:
        raise ConfigError("请先配置选址助手。")
    charge()
    return await selection.augment(config, req.text, draft)


@app.post("/api/data/test")
async def test_source(req: data_sources.SourceRequest):
    charge()
    return await data_sources.query(req,True)


@app.post("/api/data/query")
async def read_source(req: data_sources.SourceRequest):
    charge()
    return await data_sources.query(req,False)


@app.post("/api/llm/config")
async def configure_model(req: ModelConfigInput, request: Request, response: Response):
    _check_storage(req.storage)
    resolve_model(request, response)
    config = req.config()
    if not PUBLIC_MODE:
        if req.storage == "local":
            key_store.save_llm(_llm_section(config))
        else:
            key_store.clear_llm()
        reset_local()
    token = model_sessions.replace(request.cookies.get(llm_config.COOKIE, ""), config)
    response.set_cookie(llm_config.COOKIE, token, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    result = config.status()
    result["llmConfig"]["persisted"] = req.storage == "local"
    return result


@app.delete("/api/llm/config")
async def clear_model(request: Request, response: Response):
    token = request.cookies.get(llm_config.COOKIE, "")
    if PUBLIC_MODE:
        # A tab may keep an old revision past expiry. Only a live session needs protection.
        current = model_sessions.get(token)
        if current and request.headers.get("X-LLM-Revision") != current.revision:
            raise ModelChanged("模型配置已在其他页面更改，请刷新后重试。")
    else:
        resolve_model(request, response)
        key_store.clear_llm()
        reset_local()
    model_sessions.clear(token)
    response.delete_cookie(llm_config.COOKIE, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    result = ModelConfig.defaults(LLM).status()
    result["llmConfig"]["persisted"] = False
    return result


@app.get("/api/llm/plan-target")
async def plan_target(request:Request, response:Response):
    return inspection.destination(current_model(request,response))


def confirmed_model(request: Request, response: Response, consent: str, subject: str):
    if request.headers.get(consent)!="once":
        raise HTTPException(403,"请单独确认本次"+subject)
    if not request.headers.get("X-LLM-Revision"):
        raise ModelChanged("请先确认当前模型服务")
    config=resolve_model(request,response)
    if not inspection.destination(config)["enabled"]:
        raise ConfigError("请先配置 HTTPS 模型服务")
    charge()
    return config


@app.post("/api/llm/plan")
async def plan_advice(digest:planning.PlanDigest, request:Request, response:Response):
    return await planning.advice(confirmed_model(request,response,"X-Plan-Consent","规划书摘要"),digest)


@app.post("/api/llm/industry-advice")
async def industry_advice(digest:planning.IndustryDigest, request:Request, response:Response):
    return await planning.advice(confirmed_model(request,response,"X-Industry-Consent","业态摘要"),digest)


@app.get("/api/llm/photo-target")
async def photo_target(request: Request, response: Response):
    return inspection.destination(current_model(request,response))


@app.post("/api/llm/inspect-photo")
async def inspect_photo(request: Request, response: Response):
    if request.headers.get("X-Photo-Consent") != "once":
        raise HTTPException(403, "请单独确认本次照片分析")
    if not request.headers.get("X-LLM-Revision"):
        raise ModelChanged("请先确认当前照片分析服务")
    config = resolve_model(request,response)
    if not inspection.destination(config)["enabled"]:
        raise ConfigError("请先配置支持图片的 HTTPS 模型服务，或手工填写")
    image = await request.body()
    inspection.validate_photo(image)
    charge()
    return await inspection.inspect_photo(config,image)


@app.post("/api/llm/test")
async def test_model(req: ModelInput | CurrentModel, request: Request, response: Response):
    config = resolve_model(request, response)
    if isinstance(req, ModelInput):
        config = req.config()
    if not config.key:
        raise ConfigError("请先填写模型服务地址、模型名称和 API Key。")
    charge()
    result = await providers.parse_intent("最多开一家店", Settings(), config)
    if result.get("count") != 1:
        raise ProviderError("模型未正确返回测试参数，请确认模型支持 JSON 结构化输出。")
    return {"ok": True}


class OnlineConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    webKey: str = Field("", pattern=r"^[A-Za-z0-9_-]{0,128}$", repr=False)
    jsKey: str = Field("", pattern=r"^[A-Za-z0-9_-]{0,128}$")
    securityCode: str = Field("", pattern=r"^[A-Za-z0-9_-]{0,128}$", repr=False)
    options: OnlineOptions = Field(default_factory=OnlineOptions)
    storage: Storage = Field(default_factory=_default_storage)


@app.post("/api/amap/config")
async def configure(req: OnlineConfig, request: Request, response: Response):
    _check_storage(req.storage)
    token = request.cookies.get(COOKIE, "")
    credentials = (req.webKey, req.jsKey, req.securityCode)
    if any(credentials):
        for name, value in zip(KEY_LABELS, credentials):
            if not value:
                raise ConfigError(f"更换高德凭据时请完整填写三项，缺少{KEY_LABELS[name]}。", field=name)
        if req.jsKey in (req.webKey, req.securityCode):
            raise ConfigError("JS API Key 与 Web 服务 Key、JS 安全密钥应分别填写。", field="jsKey")
        previous = sessions.get(token) or fallback_amap()
    else:
        previous = resolve(request)
        if previous.missing:
            fields = "、".join(KEY_LABELS[k] for k in previous.missing)
            raise ConfigError(f"请先配置高德{fields}。", field=previous.missing[0])
        credentials = (previous.web, previous.js, previous.secret)
    options = previous.options.model_copy(update=req.options.model_dump(exclude_unset=True))
    config = AMapConfig(*credentials, options, secrets.token_urlsafe(12), "session")
    if not PUBLIC_MODE:
        if req.storage == "local":
            key_store.save_amap(_amap_section(config))
        else:
            key_store.clear_amap()
        reset_local()
    session = sessions.replace(token, config)
    response.set_cookie(COOKIE, session, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    return public_status(config, request, response)


@app.delete("/api/amap/config")
async def clear_config(request: Request, response: Response):
    token = request.cookies.get(COOKIE, "")
    if PUBLIC_MODE:
        current = sessions.get(token)
        if current and request.headers.get("X-AMap-Revision") != current.revision:
            raise ConfigError("高德配置已在其他页面更改，请刷新后重试。")
    else:
        if request.headers.get("X-AMap-Revision"):
            resolve(request)
        key_store.clear_amap()
        reset_local()
    sessions.clear(token)
    response.delete_cookie(COOKIE, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    return public_status(defaults(), request, response)


class EmptyPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")


class StoredAMap(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    webKey: str = Field(pattern=r"^[A-Za-z0-9_-]{1,128}$", repr=False)
    jsKey: str = Field(pattern=r"^[A-Za-z0-9_-]{1,128}$")
    securityCode: str = Field(pattern=r"^[A-Za-z0-9_-]{1,128}$", repr=False)
    options: OnlineOptions = Field(default_factory=OnlineOptions)


class StorageModeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["local", "browser"]
    amap: StoredAMap | None = None
    llm: ModelInput | None = None


@app.post("/api/storage/export")
async def export_storage(req: EmptyPayload):
    _check_storage("local")
    local_amap, local_llm = _load_local()
    return {
        "amap": {"webKey": local_amap.web, "jsKey": local_amap.js,
                 "securityCode": local_amap.secret, "options": local_amap.options.model_dump()}
                if local_amap else None,
        "llm": {"apiKey": local_llm.key, "baseUrl": local_llm.base_url, "model": local_llm.model}
               if local_llm else None,
    }


@app.post("/api/storage/mode")
async def storage_mode(req: StorageModeInput, request: Request, response: Response):
    _check_storage(req.mode)
    if req.mode == "browser":
        if "amap" in req.model_fields_set or "llm" in req.model_fields_set:
            raise MigrationError("浏览器缓存模式不接受密钥数据。")
        key_store.clear_all()
        reset_local()
        return public_status(_session_amap(request, response) or fallback_amap(), request, response)
    if req.amap is None and req.llm is None:
        raise MigrationError("没有可迁移的密钥。")
    amap_config_obj = None
    llm_config_obj = None
    if req.amap is not None:
        if req.amap.jsKey in (req.amap.webKey, req.amap.securityCode):
            raise MigrationError("JS API Key 与 Web 服务 Key、JS 安全密钥应分别填写。", field="jsKey")
        amap_config_obj = AMapConfig(req.amap.webKey, req.amap.jsKey, req.amap.securityCode,
                                     req.amap.options, secrets.token_urlsafe(12), "local")
    if req.llm is not None:
        llm_config_obj = req.llm.config("local")
    key_store.replace_all(_amap_section(amap_config_obj) if amap_config_obj else None,
                          _llm_section(llm_config_obj) if llm_config_obj else None)
    reset_local()
    secure = request.url.scheme == "https"
    if amap_config_obj is not None:
        token = sessions.replace(request.cookies.get(COOKIE, ""), amap_config_obj)
        response.set_cookie(COOKIE, token, httponly=True, secure=secure, samesite="strict")
    else:
        sessions.clear(request.cookies.get(COOKIE, ""))
        response.delete_cookie(COOKIE, httponly=True, secure=secure, samesite="strict")
    if llm_config_obj is not None:
        token = model_sessions.replace(request.cookies.get(llm_config.COOKIE, ""), llm_config_obj)
        response.set_cookie(llm_config.COOKIE, token, httponly=True, secure=secure, samesite="strict")
    else:
        model_sessions.clear(request.cookies.get(llm_config.COOKIE, ""))
        response.delete_cookie(llm_config.COOKIE, httponly=True, secure=secure, samesite="strict")
    return public_status(amap_config_obj or fallback_amap(), request, response, model=llm_config_obj)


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
    customProfile:CustomProfile|None=None
    source:Literal["demo","live"]="demo"
    city:str=Field("杭州",min_length=1,max_length=80)
    area:str=Field("钱江新城",min_length=1,max_length=80)
    centerPoiId:str|None=Field(default=None,pattern=POI_ID_PATTERN)
    stores:list[Point]=Field(default_factory=list,max_length=40)
    candidates:list[Point]=Field(default_factory=list,max_length=20)
    supplementCandidates:bool = Field(default=False, strict=True)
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
    if req.customProfile and req.source!="live":
        raise HTTPException(400,"自定义业态请在实勘项目中连接高德。")
    if req.network and "customProfile" in req.model_fields_set and req.customProfile!=req.network.customProfile:
        raise HTTPException(400,"业态规则已改变，请重新采样。")
    industry = req.network.industry if req.network else req.industry or "coffee"
    if "settings" not in req.model_fields_set:
        req.settings = industry_defaults(industry)
        profile = req.network.customProfile if req.network else req.customProfile
        if profile:
            req.settings.priorities = profile.priorities
    if req.network and req.source!=req.network.source:
        raise HTTPException(400,"数据来源与选区不匹配")
    if req.source == "live" and not req.network:
        points = req.stores + req.candidates
        if len({p.id for p in points}) != len(points):
            raise HTTPException(422, "已有门店和候选点须使用不同的编号。")
        if len({(p.name.strip(), round(p.lng, 6), round(p.lat, 6)) for p in points}) != len(points):
            raise HTTPException(422, "自有点位中存在名称和坐标相同的重复记录，请检查后重试。")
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
                                                               progress, config.options, req.centerPoiId, industry, preview,
                                                               req.supplementCandidates,
                                                               **({"custom_profile":req.customProfile} if req.customProfile else {}))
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
async def chat(req:Chat, request:Request, response:Response):
    from .advisor import decision_reason
    warning=""
    patch={}
    explicit, focus, clarification = scenario_intent(req.text, req.settings, req.network, req.focusSite)
    if clarification:
        return dict(text=clarification, focusSite=focus, settings=req.settings.model_dump(),
                    result=await run_in_threadpool(solve,req.network,req.settings))
    scenario = "waitSeconds" in explicit or "rents" in explicit
    # Unambiguous local operations should not be reinterpreted by a model.
    model_changed = False
    if not scenario and not re.search(r"(?i)(?:[a-f0-9]{32}|sk-[a-z0-9_-]{16,})", req.text):
        try:
            model = resolve_model(request, response)
            if model.key:
                charge()
                patch=await providers.parse_intent(req.text,req.settings,model)
        except ModelChanged as error:
            model_changed = True
            warning = str(error) + "本次使用本地规则。"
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
                    search={"city":city,"area":area},settings=req.settings.model_dump(),modelChanged=model_changed,
                    result=await run_in_threadpool(solve,req.network,req.settings))
    result=await run_in_threadpool(solve,req.network,settings)
    query=req.text+" "+TOPICS.get(topic,"")
    answer = respond(query,req.network,settings,result,patch,focus)
    if settings != req.settings and patch.keys() & {"budget","limit","count","exclude","closed","strategy","weights","rents","waitSeconds"}:
        before = await run_in_threadpool(solve, req.network, req.settings)
        previous = before["best" if req.settings.strategy == "coverage" else req.settings.strategy]
        if scenario and not re.search("重置|恢复默认", req.text):
            answer = scenario_answer(req.network, settings, result, before, focus, req.settings)
        else:
            answer += decision_reason(settings, result, previous, focus)
    return dict(text=warning+answer,modelChanged=model_changed,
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


from . import team, webdav

app.include_router(team.router)
app.include_router(webdav.router)

if (ROOT/"dist"/"index.html").exists():
    app.mount("/",StaticFiles(directory=ROOT/"dist",html=True),name="workbench")

