"""Business scenarios. Financial defaults are user-editable teaching assumptions."""
from .models import Industry, Settings, CustomProfile

# AMap's published POI classification table (V1.06), grouped by our query
# vocabulary. A parent code ending in 00 includes its more specific subtypes.
# https://lbs.amap.com/api/webservice/download
POI_TYPES = {
    "地铁站": "150500", "地铁出入口": "150501", "公交站": "150700",
    "写字楼": "120201", "购物中心": "060100", "电影院": "080601", "住宅小区": "120302",
    "咖啡": "050500", "奶茶": "050700|050900", "便利店": "060200",
    "商务园区": "120100", "餐厅": "050100|050200|050300", "休闲娱乐": "080300|080500",
    "社区服务": "070000|120304", "快递站": "070500|070401",
    "中餐厅": "050100", "快餐": "050300", "面包店": "050800", "医院": "090100",
    "药房": "090601", "诊所": "090300", "水果店": "060000", "菜市场": "060700",
    "商业街": "061000", "商业广场": "060100|061000", "沿街商铺": "060000",
}

PROFILES = {
    "restaurant": dict(name="正餐", target="写字楼与商场", destinations=("写字楼", "购物中心"), rival="中餐厅",
                amenities=("休闲娱乐", "公交站"),
                finance=dict(price=78, variable=33, fixed=52000, orders=86)),
    "fastfood": dict(name="快餐", target="办公楼与园区", destinations=("写字楼", "商务园区"), rival="快餐",
                amenities=("便利店", "公交站"),
                finance=dict(price=26, variable=12, fixed=30000, orders=175)),
    "bakery": dict(name="烘焙", target="写字楼与社区", destinations=("写字楼", "住宅小区"), rival="面包店",
                amenities=("咖啡", "购物中心"),
                finance=dict(price=32, variable=13, fixed=29000, orders=125)),
    "pharmacy": dict(name="药店", target="医院与社区", destinations=("医院", "住宅小区"), rival="药房",
                amenities=("社区服务", "诊所"),
                finance=dict(price=56, variable=36, fixed=26000, orders=115)),
    "fruit": dict(name="水果店", target="小区与菜市场", destinations=("住宅小区", "菜市场"), rival="水果店",
                amenities=("快递站", "社区服务"),
                finance=dict(price=38, variable=24, fixed=19000, orders=140)),
    "coffee": dict(name="咖啡", target="办公楼", destinations=("写字楼",), rival="咖啡",
                   amenities=("商务园区", "公交站"), finance={}),
    "tea": dict(name="茶饮", target="商场与影院", destinations=("购物中心", "电影院"), rival="奶茶",
                amenities=("餐厅", "休闲娱乐"),
                finance=dict(price=18, variable=7, fixed=22000, orders=165)),
    "convenience": dict(name="便利店", target="住宅小区", destinations=("住宅小区",), rival="便利店",
                        amenities=("社区服务", "快递站"),
                        finance=dict(price=25, variable=18, fixed=18000, orders=230)),
}


def profile_for(industry: Industry, custom: CustomProfile | None = None) -> dict:
    if custom is None:
        return PROFILES[industry]
    return {**custom.model_dump(), "target": "与".join(custom.destinations)}


def defaults(industry: Industry) -> Settings:
    return Settings(**PROFILES[industry]["finance"])
