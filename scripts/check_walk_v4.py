"""One bounded service-only continuation, only for an interrupted Hangzhou walk.

The original receipt stays intact. No JS SDK, no /api/analyze, no .env input,
no original provider data saved or loaded. New public-place lookups are distinct
from the original around-search. Only aggregate verification flags leave memory.
"""
from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timedelta, timezone
from getpass import getpass
import json
import logging
from pathlib import Path
import sys
from unittest.mock import patch

import httpx

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))

from scripts.check_live_v4 import NOTES
from server import providers, amap
from server.amap_config import AMapConfig, bind
from server.models import Network, Point, RouteReview, Settings
from server.engine import solve


LOCATIONS = (("M", "江锦路地铁站-C口", "江锦路"),
             ("C", "杭州万象城-西门", "万象城"),
             ("O", "杭州平安金融中心", "平安金融中心"))


def available(receipt, limit):
    used=receipt.get("webCalls")
    if (type(limit) is not int or not 1<=limit<=60 or type(used) is not int or used<1 or limit-used<16 or
            receipt.get("city")!="杭州" or receipt.get("area")!="钱江新城" or not receipt.get("analysis")
            or receipt.get("walking") or receipt.get("handoffCalls")!=0 or
            any(NOTES[k] in receipt.get("notes",[]) for k in ("auth","config","quota","budget","rate"))):
        raise ValueError("前次状态或剩余额度不适合补测。没有发送请求。")
    return min(20,limit-used)


async def follow_up(web, cap, client=None):
    counts={"poi":False, "matrix":False, "walking":False, "mcpWalking":False, "trip":False,
            "applied":False, "fallbackLegs":0}
    stage="poi"
    failure=None
    hints=[]

    async def progress(_): pass

    async def observe(response):
        if response.request.url.path!="/v5/direction/walking":
            return
        await response.aread()
        try:
            payload=response.json()
            info=str(payload.get("infocode",""))
            if info.isdecimal() and len(info)==5 and info!="10000":
                hints.append(info)
            elif not providers._walk_options(payload):
                hints.append("no-valid-geometry")
        except (UnicodeError,ValueError,AttributeError,TypeError):
            hints.append("unreadable")

    def factory():
        return httpx.AsyncClient(timeout=httpx.Timeout(12,connect=6),trust_env=False,follow_redirects=False,
                                 event_hooks={"response":[observe]})

    with amap.limited_verification(cap) as audit, bind(AMapConfig(web,"","")), \
            patch.object(providers,"_client",client or factory):
        try:
            points=[]
            for code,query,expected in LOCATIONS:
                matches=await providers.search("杭州",query)
                place=next((p for p in matches if expected in p["name"] and
                            120.18<p["lng"]<120.26 and 30.21<p["lat"]<30.28),None)
                if not place:
                    raise amap.ProviderError("缺少目标点。")
                points.append(Point(id=code,poiId=place["poiId"],name=place["name"],lng=place["lng"],
                                    lat=place["lat"],rent=25000 if code=="C" else 0))
            if len({p.poiId for p in points})<3 or len({providers._xy(p) for p in points})<3:
                raise amap.ProviderError("点位重合。")
            counts["poi"]=True
            start,site,end=points
            stage="matrix"
            # Measure only the two distinct destination columns for this
            # triple. Do not call discovery, neighbourhood search or Loca.
            net=Network(source="live",city="杭州",area="钱江新城",exits=[start],offices=[end],
                        candidates=[site],stores=[])
            net=await providers.refresh(net,progress)
            counts["matrix"]=all(net.times.get(a.id,{}).get(b.id) is not None
                                 for a,b in ((start,end),(start,site),(site,end)))
            stage="walking"
            detail=await providers.route(points,compare_direct=True)
            if detail.get("stopReason") or not detail.get("direct") or len(detail.get("legs",[]))!=2:
                raise amap.ProviderError("复核未完成。")
            legs=detail["legs"]
            direct=detail["direct"]
            counts["walking"]=all(row["seconds"]>0 and row["meters"]>0 and len(row["path"])>=2
                                  for row in [direct,*legs])
            counts["fallbackLegs"]=sum(bool(row.get("coordinateFallback")) for row in [direct,*legs])
            counts["mcpWalking"]=bool(detail.get("mcpFirstLegSeconds"))
            stage="applied"
            review=RouteReview(exit=start.id,site=site.id,office=end.id,direct=direct["seconds"],
                               first=legs[0]["seconds"],second=legs[1]["seconds"],
                               coords="|".join(providers._xy(p) for p in points))
            if counts["walking"] and review.direct<=900 and review.first+review.second>=review.direct-1:
                updated=solve(net,Settings(reviews=[review],waitSeconds={site.id:16}))
                expected=max(0,review.first+review.second-review.direct)+16
                counts["applied"]=any(site.id in row["reviewed"] and row["via"][site.id]==expected
                                      for row in updated["routes"])
            stage="trip"
            if counts["walking"] and amap.remaining_calls(cap)>=4:
                link=await providers.trip(points)
                counts["trip"]=link in providers._links(link)
            stage="end"
        except amap.ProviderError as err:
            failure=audit.stopped or err.code
        except Exception:
            if client:
                raise
            failure="unexpected"
        total=audit.calls
    passed=all(counts[k] for k in ("poi","matrix","walking","mcpWalking","applied","trip"))
    return dict(date=datetime.now(timezone(timedelta(hours=8))).date().isoformat(),city="杭州",
                area="钱江新城",mode="one-service-only-triple",ok=passed and not failure,webCalls=total,
                stage=stage,stopReason=failure,walkingDiagnostics=hints,**counts)


def cli():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live",action="store_true",required=True)
    parser.add_argument("--max-calls",type=int,required=True)
    args=parser.parse_args()
    first=ROOT/".artifacts/v4-live-summary.json"
    second=ROOT/".artifacts/v4-walk-summary.json"
    if second.exists() or not first.exists() or not sys.stdin.isatty():
        parser.error("需有前次独立摘要、交互式终端，且不可重复补测。")
    receipt=json.loads(first.read_text("utf8"))
    try:
        cap=available(receipt,args.max_calls)
    except ValueError as exc:
        parser.error(str(exc))
    web=getpass("仅 Web 服务（隐藏输入）").strip()
    if not web:
        parser.error("需要 Web 服务测试授权。")
    logging.disable(logging.CRITICAL)
    result=asyncio.run(follow_up(web,cap))
    result["cumulativeCalls"]=receipt["webCalls"]+result["webCalls"]
    with second.open("x",encoding="utf8") as f:
        json.dump(result,f,ensure_ascii=False,indent=2)
    print(json.dumps(result,ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__=="__main__":
    raise SystemExit(cli())
