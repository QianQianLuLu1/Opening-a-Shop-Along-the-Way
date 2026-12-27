"""Public request models. All walking times are directional and expressed in seconds."""
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def _currency(x: float) -> float:
    return float(Decimal(str(x)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP))


class _FiniteModel(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)


class OnlineOptions(_FiniteModel):
    """Sampling and request limits for a single online configuration."""
    model_config = ConfigDict(extra="forbid", strict=True)
    radius: int = Field(default=1500, ge=500, le=2500)
    exits: int = Field(default=4, ge=1, le=12)
    offices: int = Field(default=12, ge=1, le=25)
    candidates: int = Field(default=8, ge=1, le=20)
    competitors: int = Field(default=25, ge=1, le=25)
    rent: float = Field(default=25000, ge=0, le=1e9)
    qps: int = Field(default=3, ge=1, le=30)
    maxRequests: int = Field(default=60, ge=1, le=200)

    @field_validator("rent")
    @classmethod
    def rent_to_fen(cls, value):
        return _currency(value)


POI_ID_PATTERN = r"^[A-Za-z0-9_-]{1,128}$"
Industry = Literal["coffee", "tea", "convenience", "restaurant", "fastfood", "bakery", "pharmacy", "fruit"]


class Indoor(_FiniteModel):
    cpid: str = Field(min_length=1, max_length=128)
    floor: int | None = Field(default=None, exclude_if=lambda v: v is None)
    truefloor: str | None = Field(default=None, max_length=32, exclude_if=lambda v: v is None)


class Point(_FiniteModel):
    id: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=180)
    lng: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)
    rent: float = Field(default=0, ge=0, le=1e9)
    # The synthetic case and user-placed pins have no provider identity.
    poiId: str | None = Field(default=None, pattern=POI_ID_PATTERN, exclude_if=lambda v: v is None)
    address: str | None = Field(default=None, max_length=500, exclude_if=lambda v: v is None)
    category: str | None = Field(default=None, max_length=180, exclude_if=lambda v: v is None)
    group: str | None = Field(default=None, max_length=32, exclude_if=lambda v: v is None)
    brand: str | None = Field(default=None, max_length=80, exclude_if=lambda v: v is None)
    rating: float | None = Field(default=None, ge=0, le=5, exclude_if=lambda v: v is None)
    hours: str | None = Field(default=None, max_length=160, exclude_if=lambda v: v is None)
    indoor: Indoor | None = Field(default=None, exclude_if=lambda v: v is None)
    anchor: Literal["entrance", "exit", "poi", "stop"] | None = Field(default=None, exclude_if=lambda v: v is None)
    observed: bool = Field(default=False, exclude_if=lambda v: not v)
    # Candidate queries that returned this POI. Dropping one origin must not
    # remove a shared result still supported by a different, unchanged query.
    sampledBy: list[str] = Field(default_factory=list, max_length=20, exclude_if=lambda v: not v)

    @field_validator('rent')
    @classmethod
    def rent_to_fen(cls, value):
        return _currency(value)


class Priorities(_FiniteModel):
    coverage: int = Field(default=60, ge=0, le=100)
    amenities: int = Field(default=20, ge=0, le=100)
    competition: int = Field(default=20, ge=0, le=100)


class TemplateWeights(Priorities):
    model_config = ConfigDict(extra="forbid", strict=True)


Destination = Literal["写字楼","购物中心","电影院","住宅小区","商务园区","医院","菜市场","商业街","商业广场"]
Amenity = Literal["公交站","商务园区","便利店","购物中心","咖啡","餐厅","休闲娱乐","社区服务","快递站","诊所","医院","菜市场"]


class CustomProfile(_FiniteModel):
    """A project's sampling rules. Financial assumptions stay in project settings."""
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    name: str = Field(min_length=1,max_length=24,pattern=r"^[\p{L}\p{N}·＆&（）() +_-]+$")
    rival: str = Field(min_length=1,max_length=32,pattern=r"^[\p{L}\p{N}·＆&（）() +_-]+$")
    origin: Literal["metro","bus","mixed"]
    destinations: list[Destination] = Field(min_length=1,max_length=2)
    amenities: list[Amenity] = Field(min_length=1,max_length=2)
    priorities: TemplateWeights

    @model_validator(mode="after")
    def validate_rules(self):
        if any(len(set(items))!=len(items) for items in (self.destinations,self.amenities)):
            raise ValueError("同一组的检索类别不能重复")
        if self.priorities.model_fields_set!={"coverage","amenities","competition"} or not any(self.priorities.model_dump().values()):
            raise ValueError("请填写三项权重，至少一项大于 0")
        for label,limit in [(self.name,24),(self.rival,32)]:
            if not any(c.isalnum() for c in label) or len(label.encode("utf-16-le"))>limit*2:
                raise ValueError("请检查业态名称与竞品关键词")
        return self


class Network(_FiniteModel):
    industry: Industry = "coffee"
    customProfile: CustomProfile | None = Field(default=None, exclude_if=lambda v: v is None)
    center: tuple[float, float] | None = None
    centerPoiId: str | None = Field(default=None, pattern=POI_ID_PATTERN)
    amenities: list[Point] = Field(default_factory=list, max_length=1000)
    # Successfully sampled categories by site. An empty result is distinct from a failed query.
    sampled: dict[str, list[str]] = Field(default_factory=dict)
    clipped: dict[str, list[str]] = Field(default_factory=dict, exclude_if=lambda v: not v)
    measured: dict[str, str] = Field(default_factory=dict)
    calls: int = Field(default=0, ge=0, le=200)
    stopReason: Literal["auth", "budget", "quota", "rate"] | None = Field(default=None, exclude_if=lambda v: v is None)
    city: str = Field(min_length=1, max_length=80)
    area: str = Field(min_length=1, max_length=160)
    source: Literal['demo', 'live']
    exits: list[Point] = Field(max_length=12)
    offices: list[Point] = Field(max_length=40)
    stores: list[Point] = Field(max_length=40)
    candidates: list[Point] = Field(max_length=20)
    competitors: list[Point] = Field(default_factory=list, max_length=600)
    times: dict[str, dict[str, float | None]] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    tools: list[str] = Field(default_factory=list)
    historyTools: list[str] = Field(default_factory=list)

    @model_validator(mode='after')
    def check_network(self):
        if self.customProfile and self.source != "live":
            raise ValueError("自定义业态需要对应的高德样本，不能套用合成案例")
        ids = [p.id for p in self.exits + self.offices + self.stores + self.candidates + self.amenities + self.competitors]
        if len(ids) != len(set(ids)):
            raise ValueError("站口、楼宇、门店和候选点的标识须彼此不同")
        if any(t is not None and not 0 <= t <= 86400 for row in self.times.values() for t in row.values()):
            raise ValueError("步行用时需为有效秒数，未知用 null")
        return self


class RouteReview(_FiniteModel):
    """Detailed walking times for exactly one exit → site → destination triple."""
    exit: str = Field(min_length=1, max_length=128)
    site: str = Field(min_length=1, max_length=128)
    office: str = Field(min_length=1, max_length=128)
    direct: float = Field(gt=0, le=86400, strict=True)
    first: float = Field(gt=0, le=86400, strict=True)
    second: float = Field(gt=0, le=86400, strict=True)
    coords: str = Field(min_length=1, max_length=96)


class Stress(_FiniteModel):
    model_config = ConfigDict(extra="forbid", serialize_by_alias=True)
    rentRise: float = Field(ge=0, le=300)
    start_month: int = Field(alias="from", ge=1, le=12)
    labor: float = Field(ge=0, le=1e9)
    unitRise: float = Field(ge=0, le=300)
    tax: float = Field(ge=0, le=100)

    @field_validator("rentRise", "labor", "unitRise", "tax")
    @classmethod
    def rounded(cls, value):
        return _currency(value)


class Projection(_FiniteModel):
    """Presence means that the operator adopted these assumptions for ranking."""
    model_config = ConfigDict(extra="forbid")
    stress: Stress | None = Field(default=None, exclude_if=lambda v: v is None)
    loss: float = Field(default=0, ge=0, le=100)
    curve: list[Annotated[float, Field(ge=0, le=300)]] = Field(default_factory=lambda: [100] * 12,
                                                               min_length=12, max_length=12)

    @field_validator("curve")
    @classmethod
    def curve_rates(cls, rates):
        return [_currency(x) for x in rates]

    @field_validator("loss")
    @classmethod
    def rate(cls, value):
        return _currency(value)


class ShopBudget(_FiniteModel):
    """Only assumptions adopted for a calculation. Personal field data stays local."""
    model_config = ConfigDict(extra="forbid")
    projection: Projection | None = Field(default=None, exclude_if=lambda v: v is None)
    availability: Literal["available", "unknown", "unavailable"] = "unknown"
    price: float | None = Field(default=None, ge=0, le=1e6)
    variable: float | None = Field(default=None, ge=0, le=1e6)
    fixed: float | None = Field(default=None, ge=0, le=1e9)
    orders: int | None = Field(default=None, ge=0, le=1e6)
    days: int | None = Field(default=None, ge=1, le=31)
    renovation: float | None = Field(default=None, ge=0, le=1e9)
    equipment: float | None = Field(default=None, ge=0, le=1e9)
    franchise: float | None = Field(default=None, ge=0, le=1e9)
    transfer: float | None = Field(default=None, ge=0, le=1e9)
    deposit: float | None = Field(default=None, ge=0, le=1e9)

    stock: float | None = Field(default=None, ge=0, le=1e9)
    prepaid: float | None = Field(default=None, ge=0, le=1e9)
    reserve: float | None = Field(default=None, ge=0, le=1e9)
    promotion: float | None = Field(default=None, ge=0, le=1e9)

    @field_validator("price", "variable", "fixed", "renovation", "equipment", "franchise", "transfer",
                     "deposit", "stock", "prepaid", "reserve", "promotion")
    @classmethod
    def amount(cls, value):
        return None if value is None else _currency(value)


class InvestmentLimits(_FiniteModel):
    model_config = ConfigDict(extra="forbid")
    availableOnly: bool = False
    fullCapital: bool = False
    maxPayback: int | None = Field(default=None, ge=1, le=1200)
    maxCapital: float | None = Field(default=None, ge=0, le=2e10)

    maxNeeded: float | None = Field(default=None, ge=0, le=1e15, exclude_if=lambda v: v is None)

    @field_validator("maxCapital", "maxNeeded")
    @classmethod
    def amount(cls, value):
        return None if value is None else _currency(value)


class Settings(_FiniteModel):
    business: dict[str, ShopBudget] = Field(default_factory=dict, max_length=20, exclude_if=lambda v: not v)
    limits: InvestmentLimits | None = Field(default=None, exclude_if=lambda v: v is None)
    priorities: Priorities = Field(default_factory=Priorities)
    strategy: Literal["coverage", "balanced", "profit"] = "coverage"
    budget: float = Field(default=60000, ge=0, le=1e9)
    count: int = Field(default=2, ge=0, le=4)
    limit: int = Field(default=180, ge=0, le=3600)
    closed: list[str] = Field(default_factory=list)
    exclude: list[str] = Field(default_factory=list)
    rents: dict[str, float] = Field(default_factory=dict)
    waitSeconds: dict[str, Annotated[int, Field(strict=True, ge=0, le=3600)]] = Field(default_factory=dict)
    reviews: list[RouteReview] = Field(default_factory=list)
    fieldNotes: dict[str, Annotated[str, Field(max_length=160)]] = Field(default_factory=dict)
    observedSites: list[str] = Field(default_factory=list)
    weights: dict[str, float] = Field(default_factory=dict)
    price: float = Field(default=22, ge=0, le=1e6)
    variable: float = Field(default=8, ge=0, le=1e6)
    fixed: float = Field(default=24000, ge=0, le=1e9)
    days: int = Field(default=30, ge=1, le=31)
    orders: int = Field(default=150, ge=0, le=1e6)

    @field_validator('budget', 'price', 'variable', 'fixed')
    @classmethod
    def amount_to_fen(cls, value):
        return _currency(value)

    @model_validator(mode='after')
    def check_assumptions(self):
        if not sum(self.priorities.model_dump().values()):
            raise ValueError("至少设置一项大于零的评价权重")
        if any(not 0 <= v <= 1e9 for v in self.rents.values()):
            raise ValueError("月租金须为非负数")
        self.rents = {key: _currency(value) for key, value in self.rents.items()}
        if any(not 0 <= v <= 1000 for v in self.weights.values()):
            raise ValueError("出口样本权重须在 0 至 1000 之间")
        return self
