"""Model transport checks with simulated DNS, TCP and TLS, without live traffic."""
import asyncio
import json
import socket
import ssl

import httpcore
import httpx
import pytest

from server.llm_transport import normalize_base_url, post_chat


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    def unexpected(*args, **kwargs):
        pytest.fail("Unexpected network call")

    monkeypatch.setattr(socket, "getaddrinfo", unexpected)
    monkeypatch.setattr(asyncio.BaseEventLoop, "getaddrinfo", unexpected)
    monkeypatch.setattr(httpcore.AnyIOBackend, "connect_tcp", unexpected)


@pytest.mark.parametrize(("raw", "normalized"), [
    (" HTTPS://Models.Example:443/v1/// ", "https://models.example/v1"),
    ("https://models.example:8443/proxy/v1/", "https://models.example:8443/proxy/v1"),
    ("https://8.8.8.8/", "https://8.8.8.8"),
    ("https://[2606:4700:4700::1111]:9443/", "https://[2606:4700:4700::1111]:9443"),
])
def test_normalize_without_dns(raw, normalized):
    assert normalize_base_url(raw) == normalized


@pytest.mark.parametrize("raw", [
    "", "not-a-url", "http://models.example", "file:///tmp/model", "https:///v1",
    "https://user:secret@models.example", "https://@models.example", "https://models.example?v=secret",
    "https://models.example#", "https://models.example?", "https://models.example/v1#secret",
    "https://models.example:0", "https://models.example:65536", "https://models.example:",
    "https://models.example:+443", "https://models.example:443:443", "https://models.example\\@other.example",
    "https://models.example\n/secret", "https://%31%32%37.0.0.1", "https://bad..example",
    "https://localhost", "https://models.localhost", "https://internal.local", "https://internal",
    "https://0.0.0.0", "https://127.0.0.1", "https://127.1", "https://2130706433", "https://0x7f000001",
    "https://0177.0.0.1", "https://10.0.0.1", "https://192.168.0.1", "https://172.16.1.5",
    "https://169.254.169.254", "https://100.64.0.1", "https://224.0.0.1", "https://203.0.113.1",
    "https://[::1]", "https://[::]", "https://[::ffff:127.0.0.1]", "https://[64:ff9b::7f00:1]",
    "https://[fe80::1%25eth0]", "https://[fc00::1]", "https://[ff0e::1]", "https://[fec0::1]",
])
def test_invalid_url_has_a_constant_error(raw):
    with pytest.raises(ValueError) as err:
        normalize_base_url(raw)
    assert str(err.value) == "请填写有效的公网 HTTPS 服务地址，不能包含用户信息、查询参数或片段。"


def mock_dns(monkeypatch, addresses):
    lookups = []

    async def resolve(self, host, port, *, type):
        lookups.append((host, port))
        assert type == socket.SOCK_STREAM
        return [(socket.AF_INET6 if ":" in ip else socket.AF_INET, type, 6, "", (ip, port))
                for ip in addresses]

    monkeypatch.setattr(asyncio.BaseEventLoop, "getaddrinfo", resolve)
    return lookups


@pytest.mark.parametrize("addresses", [
    [], ["10.1.2.3"], ["8.8.8.8", "127.0.0.1"], ["8.8.8.8", "::ffff:169.254.169.254"],
    ["2606:4700:4700::1111", "fe80::1"], ["8.8.8.8", "224.0.0.1"],
])
def test_reject_all_before_connecting_if_any_address_is_unsafe(monkeypatch, addresses):
    mock_dns(monkeypatch, addresses)
    with pytest.raises(ValueError, match="公网"):
        asyncio.run(post_chat("https://models.example/v1", "test-token", {}))


@pytest.mark.parametrize(("base", "ip", "port", "authority", "status"), [
    ("https://models.example/v1/", "8.8.8.8", 443, "models.example", 200),
    ("https://models.example:8443/v1", "2606:4700:4700::1111", 8443, "models.example:8443", 307),
    ("https://models.example:9443/v1", "8.8.4.4", 9443, "models.example:9443", 401),
])
def test_pinned_tls_request_uses_original_name(monkeypatch, base, ip, port, authority, status):
    monkeypatch.setenv("HTTPS_PROXY", "http://localhost:3333")
    monkeypatch.setenv("NO_PROXY", "")
    lookups = mock_dns(monkeypatch, [ip, "1.1.1.1"])
    connected, verified, sent = [], [], bytearray()

    class Stream(httpcore.AsyncMockStream):
        async def start_tls(self, ssl_context, server_hostname=None, timeout=None):
            assert ssl_context.check_hostname and ssl_context.verify_mode == ssl.CERT_REQUIRED
            verified.append(server_hostname)
            return self

        async def write(self, buffer, timeout=None):
            assert verified
            sent.extend(buffer)

    async def connect(self, host, port, **kwargs):
        connected.append((host, port))
        assert 0 < kwargs["timeout"] <= 10
        return Stream([f"HTTP/1.1 {status} Result\r\n".encode() +
                       b"Location: https://other.example/\r\nContent-Length: 2\r\n\r\n{}"])

    monkeypatch.setattr(httpcore.AnyIOBackend, "connect_tcp", connect)
    payload = {"model": "test-model", "messages": []}
    result = asyncio.run(post_chat(base, "test-token", payload))
    assert result.status_code == status and result.json() == {}
    assert lookups == [("models.example", port)]
    assert connected == [(ip, port)] and verified == ["models.example"]
    headers, body = sent.split(b"\r\n\r\n", 1)
    assert headers.startswith(b"POST /v1/chat/completions HTTP/1.1\r\n")
    assert b"host: " + authority.encode() in headers.lower().splitlines()
    assert b"authorization: bearer test-token" in headers.lower().splitlines()
    assert json.loads(body) == payload
    assert "Authorization" not in result.request.headers and result.next_request is None


def test_resolution_error_does_not_echo_provider_details(monkeypatch):
    async def fail(*args, **kwargs):
        raise socket.gaierror("secret-provider-details")

    monkeypatch.setattr(asyncio.BaseEventLoop, "getaddrinfo", fail)
    with pytest.raises(httpx.RequestError) as error:
        asyncio.run(post_chat("https://models.example", "test-token", {}))
    assert "secret" not in str(error.value) and "test-token" not in str(error.value)


def test_transport_timeout_does_not_echo_details(monkeypatch):
    mock_dns(monkeypatch, ["1.1.1.1"])

    async def timeout(*args, **kwargs):
        raise httpcore.ConnectTimeout("secret-provider-details")

    monkeypatch.setattr(httpcore.AnyIOBackend, "connect_tcp", timeout)
    with pytest.raises(httpx.TimeoutException, match="超时") as error:
        asyncio.run(post_chat("https://models.example", "test-token", {}))
    assert "secret" not in str(error.value) and "test-token" not in str(error.value)


def test_invalid_header_value_rejected_before_lookup():
    with pytest.raises(ValueError, match="Key") as error:
        asyncio.run(post_chat("https://models.example", "test-token\r\nOther: secret", {}))
    assert "secret" not in str(error.value) and "test-token" not in str(error.value)
