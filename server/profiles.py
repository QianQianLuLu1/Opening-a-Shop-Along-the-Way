"""Business scenarios. Financial defaults are user-editable teaching assumptions."""
from .models import Industry, Settings

# AMap's published POI classification table (V1.06), grouped by our query
# vocabulary. A parent code ending in 00 includes its more specific subtypes.
# https://lbs.amap.com/api/webservice/download
POI_TYPES = {
    "地铁站": "150500", "地铁出入口": "150501", "公交站": "150700",
    "写字楼": "120201", "购物中心": "060100", "电影院": "080601", "住宅小区": "120302",
    "咖啡": "050500", "奶茶": "050700|050900", "便利店": "060200",
    "商务园区": "120100", "餐厅": "050100|050200|050300", "休闲娱乐": "080300|080500",
    "社区服务": "070000|120304", "快递站": "070500|070401",
    "商业街": "061000", "商业广场": "060100|061000", "沿街商铺": "060000",
}

PROFILES = {
    "coffee": dict(name="咖啡", target="办公楼", destinations=("写字楼",), rival="咖啡",
                   amenities=("商务园区", "公交站"), finance={}),
    "tea": dict(name="茶饮", target="商场与影院", destinations=("购物中心", "电影院"), rival="奶茶",
                amenities=("餐厅", "休闲娱乐"),
                finance=dict(price=18, variable=7, fixed=22000, orders=165)),
    "convenience": dict(name="便利店", target="住宅小区", destinations=("住宅小区",), rival="便利店",
                        amenities=("社区服务", "快递站"),
                        finance=dict(price=25, variable=18, fixed=18000, orders=230)),
}


def defaults(industry: Industry) -> Settings:
    return Settings(**PROFILES[industry]["finance"])
