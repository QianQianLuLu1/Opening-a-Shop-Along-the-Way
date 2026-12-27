"""手工构造的街区示意图。所有坐标、门店、报价及时间均为教学假设。"""
from .models import Network, Point, Industry
from .profiles import PROFILES

_EXITS = [
    ("钱江路 A 口", 245, 260), ("市民中心 B 口", 425, 505),
    ("江锦路 C 口", 605, 335), ("钱江路 D 口", 790, 210),
]
_OFFICES = [
    ("华联大厦", 175, 410), ("市民中心西楼", 305, 575),
    ("钱江国际", 240, 635), ("城市阳台", 425, 680),
    ("财富金融中心", 395, 180), ("来福士北塔", 350, 350),
    ("华润大厦", 580, 150), ("杭州平安金融中心", 675, 270),
    ("万象城写字楼", 695, 410), ("迪凯国际", 770, 470),
    ("杭州大剧院", 575, 635), ("高德置地中心", 655, 565),
]
_STORES = [("庆春店", 285, 425), ("市民中心店", 175, 535), ("江锦路店", 770, 350)]
_CANDIDATES = [
    ("市民中心东", 565, 425, 27000), ("来福士南", 475, 485, 28000),
    ("万象城西", 650, 220, 29000), ("富春路", 340, 500, 32000),
    ("森林路", 455, 310, 26000), ("庆春东路", 290, 195, 32000),
    ("新业路", 590, 585, 25000), ("江锦路西", 545, 240, 23000),
]
_COMPETITORS = [
    ("咖啡店 1", 390, 245), ("咖啡店 2", 675, 485), ("咖啡店 3", 205, 340),
    ("咖啡店 4", 735, 280), ("咖啡店 5", 515, 610), ("咖啡店 6", 325, 635),
]


def _point(key: str, name: str, x: float, y: float, rent: int = 0) -> Point:
    return Point(id=key, name=name, lng=round(120.201 + x * .000023, 6),
                 lat=round(30.258 - y * .000020, 6), rent=rent)


def _xy(p: Point) -> tuple[float, float]:
    return round((p.lng - 120.201) / .000023, 4), round((30.258 - p.lat) / .000020, 4)


def _walk(a: Point, b: Point) -> int | None:
    x, y = _xy(a)
    u, v = _xy(b)
    # 同侧正交路网，异侧须经过三处指定路口中的一处。
    vertical = (abs(y - v) if (x < 500) == (u < 500)
                else min(abs(y - k) + abs(v - k) for k in [230, 460, 650]))
    seconds = round((abs(x - u) + vertical) * 1.65)
    return seconds if seconds <= 86400 else None


def refresh_demo(net: Network) -> Network:
    """Recalculate the schematic network on manual moves, without touching live evidence."""
    if net.source != 'demo':
        raise ValueError("合成路网只能用于演示")
    shops = net.stores + net.candidates
    times = {a.id: {b.id: _walk(a, b) for b in net.offices + shops} for a in net.exits}
    times.update({a.id: {b.id: _walk(a, b) for b in net.offices} for a in shops})
    return net.model_copy(update={'times': times})


_MALLS = [
    ("万象城东门", 730, 370), ("来福士广场", 370, 325), ("江岸影城", 674, 521),
    ("市民广场", 500, 533), ("城市阳台商业街", 465, 645), ("悦汇购物中心", 283, 253),
    ("滨江影厅", 580, 593), ("新业里", 475, 298), ("时光影城", 710, 264),
    ("森林商业街", 288, 468), ("中心商场", 525, 420), ("银幕影院", 592, 251),
]
_HOMES = [
    ("采荷里北门", 190, 620), ("新城家园", 270, 562), ("春晓苑", 210, 350),
    ("江畔小区", 430, 710), ("庆春花园", 355, 389), ("市民新村", 322, 642),
    ("和风里", 596, 541), ("文苑南门", 360, 233), ("新业雅居", 535, 650),
    ("花园公寓", 685, 455), ("钱江苑", 811, 158), ("晴川里", 185, 170),
]
_AMENITY_XY = {
    "coffee": ([(210,360),(355,385),(260,565),(448,503),(710,505),(655,521),(365,205)],
               [(179,415),(449,495),(413,296),(260,584),(585,547),(775,428)]),
    "tea": ([(382,373),(689,364),(608,310),(543,526),(680,600),(541,433),(286,334)],
            [(718,276),(627,358),(704,476),(330,335),(732,530),(204,515)]),
    "convenience": ([(180,312),(282,488),(495,544),(374,683),(696,439),(335,226)],
                    [(245,550),(402,629),(352,436),(173,368),(646,474),(519,566)]),
}


# Each pair alternates two destination types. All names/locations are illustrative.
_PARKS = [(f"科创园 {i} 号楼", x + 12, y - 21) for i, (_, x, y) in enumerate(_OFFICES, 1)]
_CLINICS = [(f"社区医院 {i} 号门", x - 18, y + 35) for i, (_, x, y) in enumerate(_HOMES, 1)]
_MARKETS = [(f"邻里菜场 {i} 号门", x - 13, y + 10) for i, (_, x, y) in enumerate(_MALLS, 1)]
_EXTRA = {
    "restaurant": (_OFFICES, _MALLS, ("江畔小馆", "味庭", "里巷食堂")),
    "fastfood": (_OFFICES, _PARKS, ("小碗集", "午间简餐", "快食坊")),
    "bakery": (_HOMES, _OFFICES, ("晨麦", "小满烘焙", "暖炉面包")),
    "pharmacy": (_CLINICS, _HOMES, ("安心药房", "邻里药店", "惠康药房")),
    "fruit": (_HOMES, _MARKETS, ("果篮子", "四季鲜果", "甜橙铺")),
}


def demo_network(industry: Industry = "coffee") -> Network:
    profile = PROFILES[industry]
    destinations = {"coffee": _OFFICES, "tea": _MALLS, "convenience": _HOMES}.get(industry)
    if industry in _EXTRA:
        a, b, _ = _EXTRA[industry]
        destinations = [(a if i % 2 else b)[i] for i in range(12)]
    origins = list(_EXITS)
    if industry != "coffee":
        origins[0] = ("庆春公交站", 248, 385)
        origins[-1] = ("江锦路公交站", 733, 445)
    brands = {"coffee": ("晨屿咖啡", "岸边咖啡", "浅焙社"),
              "tea": ("青沫茶饮", "果园日记", "柚子茶铺"),
              "convenience": ("邻家便利", "街口小站", "早安便利")}.get(industry) or _EXTRA[industry][2]
    rivals = []
    for i, (_, x, y) in enumerate(_COMPETITORS, 1):
        if industry == "tea":
            x, y = [(405,305),(678,364),(620,295),(268,597),(529,369),(580,520)][i-1]
        if industry == "convenience":
            x, y = [(260,564),(540,440),(364,490),(257,345),(463,650),(711,385)][i-1]
        if industry in _EXTRA:
            shift = (list(_EXTRA).index(industry) + 1) * 13
            x += shift if i % 2 else -shift
            y += shift // 2
        brand = brands[(i-1) % 3]
        shop = _point(f"K{i}", f"{brand} {i} 店", x, y)
        rivals.append(shop.model_copy(update=dict(brand=brand, category=profile["rival"],
                           rating=round(3.6+i*.2, 1), hours="07:00-22:00" if i % 2 else "08:30-21:00")))
    amenities = []
    for kind, locations in zip(profile["amenities"], _AMENITY_XY.get(industry, _AMENITY_XY["convenience"])):
        for i, (x, y) in enumerate(locations, 1):
            item = _point(f"P{len(amenities)+1}", f"{kind} · {i}", x, y)
            amenities.append(item.model_copy(update=dict(group=kind, category=kind)))
    return refresh_demo(Network(
        city="杭州", area="钱江新城", source="demo", industry=industry, center=(120.212178,30.24964),
        exits=[_point(f"M{i}", *p) for i, p in enumerate(origins, 1)],
        offices=[_point(f"O{i}", *p) for i, p in enumerate(destinations, 1)],
        stores=[_point(f"S{i}", *p) for i, p in enumerate(_STORES if industry=="coffee" else
                [("东区店", 719, 316)] if industry=="tea" else [("西区店", 282, 580)], 1)],
        candidates=[_point(chr(65 + i), *p) for i, p in enumerate(_CANDIDATES)],
        competitors=rivals, amenities=amenities,
        warnings=["合成样本，位置、步行时间及租金均为假设，无法代表实测客流。"],
        tools=["合成街区步行路网", "步行绕行测算", "预算约束组合枚举", "500 米配套与同业对照"],
    ))
