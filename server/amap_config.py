"""AMap credentials held in memory or in the optional local credential file.

Credentials are never logged or echoed by status responses; only the explicit
migration export returns them.
"""
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
import os
import secrets
import time
from typing import Generic, Literal, TypeVar

from . import PUBLIC_MODE
from .models import OnlineOptions


COOKIE = "shunlu_amap"
IDLE_SECONDS = 2 * 60 * 60
ENV_REVISION = secrets.token_urlsafe(12)
KEY_LABELS = {"webKey": "Web 服务 Key", "jsKey": "JS API Key", "securityCode": "JS 安全密钥"}


def _int_env(name: str, default: int, upper: int) -> int:
    try:
        return max(1, min(int(os.getenv(name, str(default))), upper))
    except ValueError:
        return default


def default_options() -> OnlineOptions:
    return OnlineOptions(qps=_int_env("AMAP_QPS", 3, 30), maxRequests=_int_env("AMAP_MAX_REQUESTS", 60, 200))


@dataclass(frozen=True)
class AMapConfig:
    web: str = field(repr=False)
    js: str = field(repr=False)
    secret: str = field(repr=False)
    options: OnlineOptions = field(default_factory=default_options)
    revision: str = ENV_REVISION
    origin: Literal["env", "session", "local"] = "env"

    @property
    def missing(self) -> list[str]:
        return [name for name, value in zip(KEY_LABELS, (self.web, self.js, self.secret)) if not value]

    def status(self) -> dict:
        present = any((self.web, self.js, self.secret))
        source = self.origin if self.origin != "env" or present else "none"
        return {
            "live": not self.missing, "web": bool(self.web), "jsKey": self.js if self.secret else "",
            "amap": {"source": source, "missing": self.missing, "options": self.options.model_dump(),
                     "revision": self.revision},
        }


_active: ContextVar[AMapConfig | None] = ContextVar("amap_config", default=None)


@contextmanager
def bind(config: AMapConfig):
    """Keep a stable snapshot for a whole analysis, including child tasks."""
    token = _active.set(config)
    try:
        yield
    finally:
        _active.reset(token)


def current() -> AMapConfig:
    # Provider functions can also be used independently of the web app.
    return _active.get() or AMapConfig("" if PUBLIC_MODE else os.getenv("AMAP_WEB_KEY", "").strip(), "", "")


T = TypeVar("T")


class Sessions(Generic[T]):
    """Bounded in-memory sessions. Accessed on the single ASGI event loop."""

    def __init__(self):
        self._entries: dict[str, tuple[float, T]] = {}

    def _expire(self, now: float):
        # Insertion order follows most recent access.
        while self._entries:
            oldest = next(iter(self._entries))
            if self._entries[oldest][0] + IDLE_SECONDS > now:
                break
            del self._entries[oldest]

    def get(self, token: str) -> T | None:
        now = time.monotonic()
        self._expire(now)
        entry = self._entries.pop(token, None)
        if entry is not None:
            self._entries[token] = (now, entry[1])
            return entry[1]
        return None

    def replace(self, previous: str, config: T) -> str:
        self.clear(previous)
        now = time.monotonic()
        self._expire(now)
        if len(self._entries) >= 256:
            del self._entries[next(iter(self._entries))]
        # The browser-visible revision is never usable as a session token.
        token = secrets.token_urlsafe(32)
        self._entries[token] = (now, config)
        return token

    def clear(self, token: str):
        self._entries.pop(token, None)
