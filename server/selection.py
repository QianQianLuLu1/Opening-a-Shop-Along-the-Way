"""Extract a draft only. Neither projects nor provider settings are edited here."""
import json
import re
import unicodedata
from pathlib import Path

import httpx
from pydantic import BaseModel, ConfigDict, Field

from . import llm_transport
from .llm_config import ModelConfig
from .models import Industry

from .money import literal_cents

# The offline page uses the same vocabulary and money grammar. City names are
# derived from the attributed GeoNames index, with common names supplemented.
RULES = json.loads(Path(__file__).with_name("selection_rules.json").read_text("utf-8"))
PLACES = json.loads(Path(__file__).with_name("selection_places.json").read_text("utf-8"))
CITIES = "|".join(sorted(set(RULES["cities"].split("|")) | set(PLACES["cities"]), key=lambda x: (-len(x), x)))
MONEY = re.compile(f"({RULES['rent']}|{RULES['capital']}){RULES['qualifier']}({RULES['number']})(元|块)?")
SUFFIX = re.compile(f"({RULES['number']})(?:元|块)?(?:的)?(月租|租金|房租|投资|启动资金|预算)")
PERIOD = re.compile(RULES["period"])
NEXT_CITY = re.compile(RULES["otherCity"] + f"({CITIES})")
RANGE_BEFORE = re.compile(RULES["rangeBefore"])
RANGE_AFTER = re.compile(RULES["rangeAfter"])


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    text: str = Field(min_length=1, max_length=500)
    useModel: bool = Field(default=False, strict=True)


class Suggestion(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    city: str | None = Field(default=None, pattern=r"^[一-龥·]{2,25}$")
    district: str | None = Field(default=None, min_length=2, max_length=40)
    areas: list[str] | None = Field(default=None, max_length=3)
    industry: Industry | None = None
    cash: float | None = Field(default=None, ge=0, le=2e10)
    budget: float | None = Field(default=None, ge=0, le=1e9)
    count: int | None = Field(default=None, ge=0, le=4)
    months: int | None = Field(default=None, ge=1, le=1200)


async def augment(config: ModelConfig, text: str, draft: dict) -> dict:
    prompt = ("只提取用户明确说明的选址条件，不能回答问题、预测、推荐或补充假设。只输出 JSON 对象。"
              "字段 city 城市原文，industry 限 coffee/tea/convenience/restaurant/fastfood/bakery/pharmacy/fruit，"
              "cash 一次性可用资金（元），budget 所有门店合计的月租上限（元），count 打算开的店数，"
              "district 区县原文，areas 最多3个明确指定的商圈或地标原文。months 回本期限（月）。忽略未提到或含义不清的字段，不得把资金用作租金。")
    payload = {"model": config.model, "max_tokens": 240, "messages": [
        {"role": "system", "content": prompt}, {"role": "user", "content": text}]}
    try:
        res = await llm_transport.post_chat(config.base_url, config.key, payload)
        if res.status_code != 200 or len(res.content) > 128000:
            raise ValueError
        raw = res.json()["choices"][0]["message"]["content"]
        if not isinstance(raw, str) or len(raw) > 1500 or (len(config.key) >= 6 and config.key in raw):
            raise ValueError
        fields = Suggestion.model_validate_json(raw).model_dump(exclude_none=True)
        if fields.get("city", "") not in text or any(round(n, 2) != n for n in fields.values() if isinstance(n, float)):
            raise ValueError
        if fields.get("district", "") not in text or any(
            not 2 <= len(a) <= 80 or a not in text for a in fields.get("areas", [])
        ):
            raise ValueError
        if not fields.get("areas"):
            fields.pop("areas", None)
        # Models can suggest alternate wording, never invent a financial target.
        # Require both a relevant cue and the actual amount in the original text.
        q = normalized(text)
        amounts = {number(m[0]) for m in re.finditer(RULES["number"], q)}
        for k in ("cash", "budget"):
            if k in fields and (k in draft or not supported_amount(q, k, fields[k], draft)):
                fields.pop(k)
        for k, pattern in (("count", "家|间|个店|分店"), ("months", "回本|收回")):
            if k in fields and (not re.search(pattern, q) or
                                (fields[k] not in amounts and (k != "months" or fields[k]/12 not in amounts))):
                fields.pop(k)
        return {"source": "model", "intent": {**fields, **draft}}
    except (httpx.HTTPError, LookupError, TypeError, ValueError, TimeoutError, RecursionError):
        return {"source": "rules", "intent": draft, "warning": "模型未返回可用条件，已保留规则识别结果。"}


def number(token):
    cents = literal_cents(token)
    return None if cents is None else cents / 100


def normalized(text: str) -> str:
    q = re.sub(r"\s+", "", unicodedata.normalize("NFKC", text.replace("，", "、")))
    return re.sub(r"(?<=[0-9]),(?=[0-9]{3}(?![0-9]))", "", q)


def supported_amount(q: str, key: str, value: float, draft: dict) -> bool:
    """Only supplement money with an unambiguous cue in that same clause."""
    if value == draft.get("cash" if key == "budget" else "budget"):
        return False
    for part in re.split(r"[、,。;!?]", q):
        is_rent = re.search(RULES["rent"] + "|房东|月付|场地费", part)
        if bool(is_rent) != (key == "budget") or re.search(r"年租|每年|年付|按年|季度|季付", part):
            continue
        if key == "cash" and not re.search(r"资金|积蓄|存款|现金|投入|投资|预算|本金", part):
            continue
        for m in re.finditer(RULES["number"], part):
            before, after = part[:m.start()], part[m.end():]
            if RANGE_BEFORE.search(before) or RANGE_AFTER.match(after.removeprefix("元")):
                continue
            if not re.match(r"家|个|年|月|天|折|%|单|[wkWK]", after) and number(m[0]) == value:
                return True
    return False


def parse(text: str) -> dict:
    q = normalized(text)
    fields = {}
    city = re.search(CITIES, q)
    if city:
        other = NEXT_CITY.match(q[city.end():])
        if not other or other[1] == city[0]:
            fields["city"] = city[0]
    else:
        city = re.search(RULES["cityFallback"], q)
        if city and not re.search("想|我|在|预算|准备|计划", city[1]):
            fields["city"] = city[1]
    key = fields.get("city", "").removesuffix("市")
    districts = PLACES["cities"].get(key, ["", []])[1]
    matches = [x for x in districts if x in q]
    if len(matches) == 1:
        fields["district"] = matches[0]
    areas = [x for x in RULES["landmarks"].get(key, []) if x in q and not any(x in d for d in matches)]
    areas.sort(key=q.index)
    label = re.search(RULES["areaLabel"], q)
    if label and label[1] not in areas:
        areas.append(label[1])
    if areas:
        fields["areas"] = areas[:3]
    size = re.search(RULES["size"], q, re.I)
    if size:
        a, b = number(size[2]), number(size[3] or size[2])
        if a and b and a <= b <= 1e6:
            if size[3] or not (size[1] in ("不超过", "至多", "最大", "最多", "小于等于") or size[4] in ("以内", "以下")):
                fields["minArea"] = a
            if size[3] or not (size[1] in ("至少", "不小于", "最低", "不低于", "大于等于") or size[4] == "以上"):
                fields["maxArea"] = b
    upfront = re.search(RULES["upfront"], q)
    if upfront:
        value = number(upfront[1])
        if value is not None and value <= 2e10 and not RANGE_AFTER.match(q[upfront.end():]):
            fields["investment"] = value
        q = q.replace(upfront[0], "、", 1)
    kinds = [key for key, expr in RULES["industries"].items() if re.search(expr, q, re.I)]
    if len(kinds) == 1:
        fields["industry"] = kinds[0]
    labelled = set()
    for m in MONEY.finditer(q):
        key = "budget" if re.fullmatch(RULES["rent"], m[1]) else "cash"
        rest = q[m.end():]
        if key == "cash" and rest.startswith(("的月租", "的租金", "的房租")):
            continue
        labelled.add(m.start(2))
        if RANGE_AFTER.match(rest) or (key == "budget" and q[:m.start()].endswith("年")):
            continue
        if not m[3] and re.match(r"家|个|年|月(?!租|房租)|天|平|m2|万|千|角|分|折|%|,[0-9]|[wkWK]", rest):
            continue
        price = number(m[2])
        if price is not None and price <= (1e9 if key == "budget" else 2e10):
            fields[key] = price
    for m in SUFFIX.finditer(q):
        if m.start() in labelled or RANGE_BEFORE.search(q[:m.start()]):
            continue
        key = "budget" if re.fullmatch(RULES["rent"], m[2]) else "cash"
        price = number(m[1])
        if price is not None and price <= (1e9 if key == "budget" else 2e10):
            fields.setdefault(key, price)
    count = re.search(f"({RULES['number']})家", q)
    if count and (v := number(count[1])) is not None and v.is_integer() and 0 <= v <= 4:
        fields["count"] = int(v)
    for m in PERIOD.finditer(q):
        if RANGE_BEFORE.search(q[:m.start()]) or RANGE_AFTER.match(q[m.end():]):
            continue
        if not (re.match(r"(?:之内|以内|左右|内|能|就|可|实现|收支平衡)*(?:回本|收回)", q[m.end():])
                or re.search(r"(?:回本|收回成本)(?:时间|期|周期|目标)?(?:为|在|不超过|控制在|:)?$", q[:m.start()])):
            continue
        months = 6 if m[0] == "半年" else (number(m[1] or "0") or 0)*12 + (6 if m[2] else 0) + (number(m[3] or m[4] or "0") or 0)
        if 1 <= months <= 1200 and months == int(months):
            fields["months"] = int(months)
    return fields
