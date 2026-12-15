"""Business scenarios. Financial defaults are user-editable teaching assumptions."""
from .models import Industry, Settings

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
