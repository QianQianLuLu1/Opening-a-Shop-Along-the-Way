"""Small, request-scoped AMap REST and Streamable HTTP MCP clients.

Never put upstream request URLs (which include the service key) in user errors.
The optional verification guard is used only in a dedicated local test process.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from functools import wraps
from typing import Any

import httpx

from .amap_config import current


def _safe_request_log(record: logging.LogRecord) -> bool:
    # HTTPX logs the entire URL (key, jscode and location parameters) at INFO.
    return not any(isinstance(arg, httpx.URL) and arg.host.endswith(".amap.com") for arg in record.args or ())


logging.getLogger("httpx").addFilter(_safe_request_log)


class ProviderError(ValueError):
    """A safe diagnostic which may be returned to the UI."""
    code = "data"
    status = 422

    def __init__(self, message: str, *, field: str = "", infocode: str = ""):
        super().__init__(message)
        self.field = field
        self.infocode = infocode

    def payload(self, label: str = "detail") -> dict:
        result = {label: str(self)[:200], "code": self.code}
        if self.field:
            result["field"] = self.field
        if self.infocode:
            result["infocode"] = self.infocode
        return result


class ConfigError(ProviderError):
    code = "config"
    status = 503


class BudgetError(ProviderError):
    """Do not continue making requests on this job."""
    code = "budget"


class AuthError(BudgetError):
    code = "auth"
    status = 403


class QuotaError(BudgetError):
    code = "quota"
    status = 429


class Throttled(ProviderError):
    """Transient rate limiting."""
    code = "rate"
    status = 429


class NetworkError(ProviderError):
    code = "network"
    status = 502


_pace_lock = threading.Lock()
_next_slot = 0.0
_request_count = 0


@dataclass
class Verification:
    limit: int
    start: int
    stopped: str | None = None

    @property
    def calls(self):
        return process_call_count() - self.start

    def halt(self, reason: str):
        with _pace_lock:
            if not self.stopped:
                self.stopped = reason


_verification: Verification | None = None


@contextmanager
def limited_verification(max_calls: int):
    """One isolated run. Share the cap across browser, ASGI and provider jobs."""
    global _verification
    if type(max_calls) is not int or not 1 <= max_calls <= 60:
        raise ValueError("杭州联调需指定 1 至 60 次请求上限。")
    with _pace_lock:
        if _verification is not None:
            raise RuntimeError("已有联调任务在运行。")
        _verification = audit = Verification(max_calls, _request_count)
    try:
        yield audit
    finally:
        with _pace_lock:
            _verification = None


def _stop_on_rejection(call):
    @wraps(call)
    async def invoke(*args, **kwargs):
        try:
            return await call(*args, **kwargs)
        except (BudgetError, Throttled) as error:
            if _verification is not None:
                _verification.halt(error.code)
            raise
    return invoke


def process_call_count() -> int:
    """Count all REST and MCP HTTP attempts in this process, excluding JS proxy calls."""
    with _pace_lock:
        return _request_count


def _test_limit() -> int:
    raw = os.getenv("AMAP_TEST_MAX_CALLS")
    if raw is None:
        return 0
    if not raw.isdecimal() or len(raw)>9 or int(raw)<1:
        raise ConfigError("AMAP_TEST_MAX_CALLS 需要填写正整数。")
    return int(raw)


def remaining_calls(job_remaining: int) -> int:
    """Estimate budget for optional work. The hard check is atomic at dispatch."""
    limit = _test_limit()
    with _pace_lock:
        if _verification:
            if _verification.stopped:
                return 0
            job_remaining=min(job_remaining, max(0, _verification.limit+_verification.start-_request_count))
        return min(job_remaining, max(0, limit - _request_count)) if limit else job_remaining


def _count_dispatch() -> None:
    # Reserve immediately before dispatch, after the cancellable QPS wait.
    # A shared lock covers concurrent jobs, including distinct ASGI event loops.
    global _request_count
    with _pace_lock:
        limit = _test_limit()
        if _verification:
            if _verification.stopped or _request_count >= _verification.start+_verification.limit:
                _verification.stopped = _verification.stopped or "budget"
                raise BudgetError("本轮杭州联调已停止，未继续请求。")
        if limit and _request_count >= limit:
            raise BudgetError("高德联调已达进程请求上限（AMAP_TEST_MAX_CALLS），本次未发出请求。")
        _request_count += 1


async def _pace(qps: int) -> None:
    # Using a lock only for slot reservation keeps this safe across event loops.
    global _next_slot
    with _pace_lock:
        slot = max(time.monotonic(), _next_slot)
        _next_slot = slot + 1 / qps + .01
    await asyncio.sleep(max(slot - time.monotonic(), 0))


def _check_http(response: httpx.Response, *, mcp: bool = False) -> None:
    if response.status_code == 429:
        raise Throttled("高德请求过于频繁，稍后再试。")
    if response.status_code in {401, 403}:
        if mcp:
            raise AuthError("高德 MCP 授权失败，请检查 Web 服务 Key 及工具权限。", field="webKey")
        raise AuthError("高德 Web 服务授权失败，请检查 Key、IP 白名单及服务权限。", field="webKey")
    if not response.is_success:
        raise NetworkError(f"高德服务暂不可用（HTTP {response.status_code}），请检查网络后重试。")


_AUTH_HINTS = {
    "10001": "Web 服务 Key 无效或已过期",
    "10002": "当前 Key 未开通所需服务，请核对接口权限",
    "10005": "请将服务器出口 IP 加入 Web 服务 Key 的白名单",
    "10006": "请核对绑定的域名",
    "10007": "数字签名校验失败，请检查 Web 服务 Key 的签名设置",
    "10008": "安全码校验失败，请核对 Key 的平台类型",
    "10009": "Key 类型不符，请使用 Web 服务 Key",
    "10012": "当前 Key 缺少接口权限",
    "10013": "Key 已被删除，请更换 Web 服务 Key",
    "10022": "请检查 Web 服务 Key 和账号权限",
    "10023": "请检查 Web 服务 Key 和账号权限",
    "10026": "账号已被停用，请检查高德控制台",
    "10041": "接口权限已到期，请检查高德控制台",
}


def _check_rest(data: Any) -> dict:
    if not isinstance(data, dict):
        raise NetworkError("高德响应格式异常，请重试。")
    if str(data.get("status")) == "1":
        return data
    code = str(data.get("infocode", ""))
    if code in {"10004", "10014", "10015", "10019", "10020", "10021", "10029"}:
        raise Throttled("高德请求过于频繁，请稍后重试，或降低每秒请求数（AMAP_QPS）。", infocode=code)
    if code in {"10003", "10010", "10044", "10045"}:
        raise QuotaError("高德调用配额已用尽，请在控制台核对可用额度与 IP 限制。", infocode=code)
    if code in _AUTH_HINTS:
        raise AuthError(f"高德授权失败（{code}），{_AUTH_HINTS[code]}。", field="webKey", infocode=code)
    if code in {"10011", "10016", "10017"}:
        raise NetworkError(f"高德服务暂不可用（{code}），请稍后重试。", infocode=code)
    safe_code = code if code.isdecimal() and len(code) <= 8 else ""
    raise ProviderError(f"高德服务请求失败（{safe_code or '未知错误'}），请复核查询参数。", infocode=safe_code)


async def _rpc_result(response: httpx.Response, expected: int) -> dict:
    if "text/event-stream" in response.headers.get("content-type", "").lower():
        # Servers can emit progress notifications before the result and leave
        # the stream open. Consume one matching response, not the whole body.
        lines: list[str] = []
        async for line in response.aiter_lines():
            if line.startswith("data:"):
                lines.append(line[5:].lstrip())
            if not line and lines:
                data = json.loads("\n".join(lines))
                lines.clear()
                if isinstance(data, dict) and data.get("id") == expected:
                    return data
        if lines:
            return json.loads("\n".join(lines))
        raise ProviderError("高德 MCP 事件流未返回结果。")
    return json.loads(await response.aread())


class AMap:
    def __init__(self, client: httpx.AsyncClient) -> None:
        self.client = client
        config = current()
        self.key = config.web
        if not self.key:
            raise ConfigError("尚未配置 AMAP_WEB_KEY，无法请求实时高德数据。", field="webKey")
        self.limit = self.remaining = config.options.maxRequests
        self.qps = config.options.qps
        self.tools: list[str] = []
        self._session: str | None = None
        self._sequence = 0
        self._version = "2025-06-18"
        self._available: dict[str, dict] | None = None

    @property
    def calls(self) -> int:
        return self.limit - self.remaining

    async def _reserve(self) -> None:
        if self.remaining <= 0:
            raise BudgetError("本次高德调用已达预算上限，请减少点位或调整 AMAP_MAX_REQUESTS。")
        self.remaining -= 1
        try:
            await _pace(self.qps)
            _count_dispatch()
        except (asyncio.CancelledError, BudgetError):
            self.remaining += 1
            raise

    def record(self, name: str) -> None:
        if name not in self.tools:
            self.tools.append(name)

    @_stop_on_rejection
    async def rest(self, path: str, **params: Any) -> dict:
        for attempt in range(2):
            await self._reserve()
            try:
                response = await self.client.get(
                    f"https://restapi.amap.com/{path}", params={**params, "key": self.key, "output": "json"}
                )
                _check_http(response)
                data = _check_rest(response.json())
                self.record(f"Web · {path}")
                return data
            except Throttled:
                if attempt or _verification:
                    raise
                await asyncio.sleep(1.1)
            except (httpx.ConnectTimeout, httpx.ConnectError):
                # The connection failed before a request was sent. Re-enter
                # _reserve so even this retry counts toward the job budget.
                if attempt:
                    raise NetworkError("无法连接高德服务，请检查网络后重试。") from None
            except (httpx.HTTPError, json.JSONDecodeError, UnicodeError):
                raise NetworkError("高德服务连接或解析失败，请核对网络后重试。") from None
        raise ProviderError("高德请求失败。")

    async def _rpc(self, method: str, params: dict) -> dict:
        await self._reserve()
        self._sequence += 1
        headers = {"Accept": "application/json, text/event-stream"}
        if method != "initialize":
            headers["MCP-Protocol-Version"] = self._version
        if self._session:
            headers["Mcp-Session-Id"] = self._session
        body = {"jsonrpc": "2.0", "method": method, "params": params}
        if not method.startswith("notifications/"):
            body["id"] = self._sequence
        try:
            async with asyncio.timeout(14):
                for attempt in range(2):
                    try:
                        async with self.client.stream(
                            "POST", "https://mcp.amap.com/mcp",
                            headers=headers, params={"key": self.key}, json=body,
                        ) as response:
                            _check_http(response, mcp=True)
                            if method == "initialize":
                                self._session = response.headers.get("Mcp-Session-Id")
                            if "id" not in body:
                                return {}
                            result = await _rpc_result(response, self._sequence)
                            break
                    except (httpx.ConnectTimeout, httpx.ConnectError):
                        # Never replay a tool invocation after sending its body.
                        if attempt:
                            raise
                        await self._reserve()
        except (TimeoutError, httpx.HTTPError, UnicodeError, json.JSONDecodeError):
            raise NetworkError("高德 MCP 连接超时或响应格式异常。") from None
        if isinstance(result, dict) and str(result.get("status")) == "0":
            _check_rest(result)
        if (not isinstance(result, dict) or result.get("id") != self._sequence
                or "error" in result or not isinstance(result.get("result"), dict)
                or (result["result"].get("isError") and method != "tools/call")):
            raise ProviderError("高德 MCP 未完成请求，请核对工具权限或重试。")
        return result["result"]

    async def _discover(self) -> None:
        init = await self._rpc("initialize", {
            "protocolVersion": self._version,
            "capabilities": {},
            "clientInfo": {"name": "shunlu-store", "version": "4.0.0"},
        })
        version = init.get("protocolVersion")
        if version not in {"2025-03-26", "2025-06-18", "2025-11-25"}:
            raise ProviderError("高德 MCP 协议协商失败。")
        self._version = version
        await self._rpc("notifications/initialized", {})
        found, params = {}, {}
        for _ in range(4):
            response = await self._rpc("tools/list", params)
            for tool in response.get("tools") or []:
                if isinstance(tool, dict) and isinstance(tool.get("name"), str):
                    found[tool["name"]] = tool.get("inputSchema") or {}
            if not response.get("nextCursor"):
                break
            params = {"cursor": response["nextCursor"]}
        self._available = found
        self.record("MCP · tools/list")

    @_stop_on_rejection
    async def mcp(self, name: str, **args: Any) -> Any:
        if self._available is None:
            await self._discover()
        if name not in self._available:
            raise ProviderError(f"当前高德 MCP 暂未提供 {name} 工具。")
        schema = self._available[name]
        if not isinstance(schema, dict) or any(field not in args for field in (schema.get("required") or [])):
            raise ProviderError(f"高德工具 {name} 的参数定义已变化，请更新接口。")
        result = await self._rpc("tools/call", {"name": name, "arguments": args})
        value = result.get("structuredContent")
        if value is None:
            parts = [x.get("text", "") for x in result.get("content") or []
                     if isinstance(x, dict) and isinstance(x.get("text"), str)]
            raw = "\n".join(parts).strip()
            if not raw:
                raise ProviderError("高德 MCP 未返回可用结果。")
            try:
                value = json.loads(raw)
            except json.JSONDecodeError:
                value = raw
        # Tool errors can carry a structured AMap infocode. Preserve fatal
        # authorization/quota failures instead of retrying via another product.
        if isinstance(value, dict) and str(value.get("status", "1")) == "0":
            _check_rest(value)
        if result.get("isError"):
            raise ProviderError(f"高德工具 {name} 暂时不可用。")
        self.record(f"MCP · {name}")
        return value
