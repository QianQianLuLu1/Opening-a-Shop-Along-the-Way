"""HTTPS transport for user-supplied, OpenAI-compatible model endpoints."""
import asyncio
import ipaddress
import re
import socket

import httpx


_INVALID_URL = "请填写有效的公网 HTTPS 服务地址，不能包含用户信息、查询参数或片段。"
_DOMAIN = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?")


def _public_ip(value: str) -> str:
    ip = ipaddress.ip_address(value)
    if (not ip.is_global or ip.is_multicast or ip.is_reserved
            or isinstance(ip, ipaddress.IPv6Address) and (
                ip.is_site_local or ip.scope_id or ip.ipv4_mapped or ip.sixtofour or ip.teredo)):
        raise ValueError(_INVALID_URL)
    return str(ip)


def normalize_base_url(value: str) -> str:
    """Check syntax and literal addresses without DNS or any network calls."""
    raw = value.strip() if isinstance(value, str) else ""
    scheme, _, rest = raw.partition("://")
    authority = rest.partition("/")[0]
    if (scheme.lower() != "https" or len(raw) > 2048
            or re.search(r"[\s\x00-\x1f\x7f?#\\]|%(?![0-9a-fA-F]{2})", raw)
            or not re.fullmatch(r"(?:\[[0-9a-fA-F:.]+\]|[^:%@\[\]]+)(?::[0-9]{1,5})?", authority)):
        raise ValueError(_INVALID_URL)
    try:
        url = httpx.URL("https://" + rest)
        host = url.raw_host.decode("ascii")
        if url.port is not None and not 1 <= url.port <= 65535:
            raise ValueError
        if _DOMAIN.fullmatch(host):
            if len(host) > 253 or host.endswith((".localhost", ".local", ".internal", ".home.arpa")):
                raise ValueError
        else:
            # Reject ambiguous numeric forms such as abbreviated or octal IPv4.
            _public_ip(host)
        return str(url).rstrip("/")
    except (ValueError, httpx.InvalidURL):
        raise ValueError(_INVALID_URL) from None


async def post_chat(base_url: str, api_key: str, payload: dict) -> httpx.Response:
    url = httpx.URL(normalize_base_url(base_url) + "/chat/completions")
    host = url.raw_host.decode("ascii")
    if not re.fullmatch(r"[\x21-\x7e]+", api_key):
        raise ValueError("模型 API Key 格式无效。")
    try:
        async with asyncio.timeout(20):
            records = await asyncio.get_running_loop().getaddrinfo(host, url.port or 443, type=socket.SOCK_STREAM)
            # Validate every result, then connect to a numeric address so a second
            # DNS lookup cannot change the destination between the check and TLS.
            addresses = [_public_ip(record[4][0]) for record in records]
            if not addresses:
                raise ValueError(_INVALID_URL)
            async with httpx.AsyncClient(timeout=httpx.Timeout(10, connect=6), trust_env=False,
                                         follow_redirects=False) as client:
                response = await client.post(
                    url.copy_with(host=addresses[0]), json=payload,
                    headers={"Host": url.netloc.decode("ascii"), "Authorization": f"Bearer {api_key}"},
                    # httpcore uses this name for both TLS SNI and certificate verification.
                    extensions={"sni_hostname": host},
                )
    except (TimeoutError, httpx.TimeoutException):
        raise httpx.TimeoutException("模型服务请求超时。") from None
    except (OSError, httpx.HTTPError, httpx.InvalidURL):
        raise httpx.RequestError("无法连接模型服务，请检查服务地址及网络。") from None
    # Keep status/JSON handling available without retaining the Bearer header.
    response.request = httpx.Request("POST", url)
    response.next_request = None
    return response
