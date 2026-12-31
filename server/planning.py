"""Opt-in narrative suggestions. Only categorical inputs cross the model boundary."""
import json
import re
from typing import Literal

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import llm_transport
from .llm_config import ModelConfig
from .models import Industry


class PlanDigest(BaseModel):
    model_config=ConfigDict(extra="forbid")
    edition:Literal["owner","partner"]
    industry:Industry | Literal["custom"]
    checks:Literal["failed","pending","passed"]
    profit:Literal["positive","loss","unknown"]
    traffic:Literal["missing","review","sampled"]
    lease:Literal["available","unavailable","unknown"]
    funding:Literal["gap","missing","ready"]
    competition:Literal["missing","recorded"]


class IndustryResult(BaseModel):
    """Only the status of each local estimate may cross the model boundary."""
    model_config = ConfigDict(extra="forbid")
    industry: Industry
    downside: Literal["positive", "even", "loss", "unknown"]
    quotes: Literal["available", "missing"]


class IndustryDigest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rent: Literal["entered", "unknown"]
    funding: Literal["short", "partial", "unknown"]
    candidates: list[IndustryResult] = Field(min_length=1, max_length=8)

    @model_validator(mode="after")
    def check_comparison(self):
        if len({r.industry for r in self.candidates}) != len(self.candidates):
            raise ValueError("重复业态")
        if self.rent == "unknown" and any(r.downside != "unknown" for r in self.candidates):
            raise ValueError("缺少月租时无法判断淡季结余")
        return self


FORMAT=(
    "请仅返回 JSON 对象，focus 为判断依据，action 为行动建议。每个值为一段简明中文，最多一百六十字，"
    "不用数字、金额、百分比、网址、标题、Markdown 或换行。"
)
INDUSTRY_PROMPT=(
    "为正在比较店型的创业者解读本地试算。按候选列表顺序解释差异，给出一项实地核实方法。"
    "downside 表示订单少两成后的月结余，positive 有盈余，even 保本，loss 亏损，unknown 资料不足。"
    "quotes 只代表本地是否有已核实报价，不能据此推断销量或需求。"
    "funding 为 short 时投入超过资金，partial 时只核算了部分投入，unknown 时还需补齐。"
    "未填月租时只提示如何核实。禁止承诺利润、杜撰当地行情、调整排序或代替用户决定。"
) + FORMAT
PROMPT=(
    "为开店规划书提供补充建议。owner 面向一线店主，partner 面向投资合伙人。"
    "只根据提供的状态，说明下一项要核实的经营问题和执行方法。遇到 failed、unavailable 或 loss 请提示暂缓签约。"
    "不预测收益，不杜撰调查结果或承诺开业，不改变系统的测算与推荐。"
)+FORMAT


async def advice(config:ModelConfig,digest:PlanDigest | IndustryDigest):
    comparison = isinstance(digest, IndustryDigest)
    payload={"model":config.model,"max_tokens":600,"messages":[
        {"role":"system","content":INDUSTRY_PROMPT if comparison else PROMPT},
        {"role":"user","content":digest.model_dump_json()}]}
    try:
        response=await llm_transport.post_chat(config.base_url,config.key,payload)
        if response.status_code!=200 or len(response.content)>128000:
            raise ValueError
        raw=response.json()["choices"][0]["message"]["content"]
        if not isinstance(raw,str) or len(raw)>3000:
            raise ValueError
        raw=raw.strip()
        if raw.startswith(("\x60\x60\x60json\n","\x60\x60\x60\n")) and raw.endswith("\x60\x60\x60"):
            raw=raw.partition("\n")[2][:-3]
        result=json.loads(raw)
        if not isinstance(result,dict) or set(result)!={"focus","action"}:
            raise ValueError
        for text in result.values():
            if (not isinstance(text,str) or not text.strip() or len(text.encode("utf-16-le"))>320 or
                re.search(r"[\d¥￥%％<>#\[\]|\x00-\x1f]|https?://|保证盈利|[一二两三四五六七八九十百千万亿]+(?:元|万|成|单|个月|%|％)",text,re.I)
                or (len(config.key)>=6 and config.key in text)):
                raise ValueError
        return {k:v.strip() for k,v in result.items()}
    except (httpx.HTTPError,ValueError,TypeError,LookupError,RecursionError,TimeoutError):
        message = "未收到可用解读，已保留本地业态比较。" if comparison else "未收到可用建议，已保留本地规划书。"
        raise HTTPException(502,message) from None
