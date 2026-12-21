"""Model credentials are independent of the map provider and never sent back to the UI."""
from dataclasses import dataclass, field
import os
import secrets
from urllib.parse import unquote

from pydantic import BaseModel, ConfigDict, Field

from . import PUBLIC_MODE
from .llm_transport import normalize_base_url

COOKIE = "shunlu_llm"
ENV_REVISION = secrets.token_urlsafe(12)


@dataclass(frozen=True)
class ModelConfig:
    key: str = field(repr=False)
    base_url: str
    model: str
    revision: str = ENV_REVISION
    origin: str = "env"

    @classmethod
    def defaults(cls, key: str | None = None) -> "ModelConfig":
        if PUBLIC_MODE:
            return cls("", "", "")
        if key is None:
            key = os.getenv("LLM_API_KEY", "")
        base_url = os.getenv("LLM_BASE_URL", "").strip() or "https://dashscope.aliyuncs.com/compatible-mode/v1"
        model = os.getenv("LLM_MODEL", "").strip() or "qwen-plus"
        return cls(key.strip(), base_url.rstrip("/"), model)

    @property
    def session(self) -> bool:
        # Locally persisted credentials are user-supplied and use the stricter transport.
        return self.origin in ("session", "local")

    def status(self) -> dict:
        model = self.model if self.key else "本地规则"
        info = {"source": self.origin if self.key else "none",
                "model": model, "revision": self.revision}
        if self.origin in ("session", "local"):
            info["baseUrl"] = self.base_url
        return {"llm": bool(self.key), "model": model, "llmConfig": info}


class ModelInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    apiKey: str = Field(repr=False, min_length=1, max_length=512, pattern=r"^[!-~]+$")
    baseUrl: str = Field(min_length=1, max_length=512)
    model: str = Field(min_length=1, max_length=128, pattern=r"^\S+$")

    def config(self, origin: str = "session", revision: str | None = None) -> ModelConfig:
        url = normalize_base_url(self.baseUrl)
        if url.endswith("/chat/completions"):
            raise ValueError("Base URL 请填写服务根地址，去掉末尾的 /chat/completions。")
        if self.apiKey in (url, self.model) or (len(self.apiKey) >= 8 and
                (self.apiKey in unquote(url) or self.apiKey in self.model)):
            raise ValueError("模型名称、服务地址和 API Key 应分别填写。")
        return ModelConfig(self.apiKey, url, self.model, revision or secrets.token_urlsafe(12), origin)


class CurrentModel(BaseModel):
    """Only an empty object may select saved credentials for a probe."""
    model_config = ConfigDict(extra="forbid")
