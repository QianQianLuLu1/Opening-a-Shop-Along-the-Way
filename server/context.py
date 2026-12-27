"""Comparable site evidence. Distances are local straight lines, never walking times."""
from collections.abc import Callable
from math import cos, floor, hypot, radians
from .models import Network, Settings, Point
from .profiles import profile_for


def distance(a: Point, b: Point) -> int:
    return floor(.5 + 111195 * hypot(a.lat - b.lat, (a.lng - b.lng) * cos(radians((a.lat + b.lat) * .5))))


def evidence(net: Network, settings: Settings, candidates: list[Point]) -> dict:
    groups = profile_for(net.industry, net.customProfile)["amenities"]
    known = lambda p, key: net.source == "demo" or key in net.sampled.get(p.id, [])
    # Compare only dimensions available for every eligible site.
    amenities = all(known(p, key) for p in candidates for key in groups)
    rivals = all(known(p, "competition") for p in candidates)
    w = settings.priorities
    weights = [w.coverage, w.amenities if amenities else 0, w.competition if rivals else 0]
    if not any(weights):
        weights = [1, 0, 0]
    notes = []
    if not amenities:
        notes.append("部分点位缺少配套检索结果，本轮所有点位均不计配套权重。")
    if not rivals:
        notes.append("部分点位缺少竞品检索结果，本轮所有点位均不计竞争权重。")
    sites = {}
    for p in net.candidates:
        nearby = [(distance(p, x), x) for x in net.amenities]
        counts = {key: sum(d <= 500 and x.group == key for d, x in nearby) if known(p, key) else None
                  for key in groups}
        support = sum(bool(n) for n in counts.values()) / len(groups) if None not in counts.values() else None
        distances = [d for x in net.competitors if not x.observed and (d := distance(p, x)) <= 500]
        # Integer metres keep browser/server rankings identical near thresholds.
        relief = 500 / (500 + sum(500 - d for d in distances)) if known(p, "competition") else None
        factor = (weights[0] + weights[1] * (support or 0) + weights[2] * (relief or 0)) / sum(weights)
        walking = [t for x in net.exits if x.id not in settings.closed
                   and (t := net.times.get(x.id, {}).get(p.id)) is not None]
        sites[p.id] = dict(counts=counts, amenities=support, rivals=len(distances) if relief is not None else None,
                           nearest=min(distances, default=None) if relief is not None else None,
                           walking=min(walking, default=None), competition=None if relief is None else floor(relief*1e6+.5)/1e6,
                           factor=floor(factor*1e6+.5)/1e6)
    return dict(sites=sites, weights=weights, notes=notes)


def coverage_gap(routes: list[dict], plan: dict, singles: list[dict], settings: Settings) -> dict:
    """Audit the current plan. A missing leg never counts as an unmet trip."""
    served = set(plan["covered"])
    origins, missed, unknown = {}, set(), 0
    for row in routes:
        if row["old"] or row["id"] in served or row["weight"] <= 0:
            continue
        if row["unknown"] or any(row["via"][site] is None for site in plan["ids"]):
            unknown += 1
            continue
        missed.add(row["id"])
        key = row["exit"]
        entry = origins.setdefault(key, dict(id=key, count=0, weight=0))
        entry["count"] += 1
        entry["weight"] += row["weight"]
    # Compare adding exactly one candidate without removing any current shop.
    options = []
    for item in singles:
        covered = [key for key in item["covered"] if key in missed]
        if not covered:
            continue
        hits = set(covered)
        weight = 0.
        for row in routes:
            if row["id"] in hits:
                weight += row["weight"]
        extra = max(0, round(item["rent"] * 100) + round(plan["rent"] * 100) - round(settings.budget * 100))
        options.append(dict(id=item["ids"][0], covered=covered, weight=weight, rent=item["rent"],
                            extraBudget=extra/100, extraSlots=int(len(plan["ids"]) >= settings.count)))
    return dict(missed=sorted(missed), unknown=unknown,
                origins=sorted(origins.values(), key=lambda x: (-x["weight"], -x["count"], x["id"])),
                options=sorted(options, key=lambda x: (-x["weight"], x["rent"], x["id"])))


def inspections(routes: list[dict], plan: dict, other: dict | None, singles: list[dict],
                stores: list[Point], s: Settings, trial: Callable[[str, int], dict]) -> list[dict]:
    """Choose up to three specific walks that can resolve a decision.

    Test a queue for every route served by exactly one selected site. The
    queue applies to that entire site, so rank by the actual winning portfolio
    after the change. A missing leg offers a verification task, never a guess.
    """
    affordable = [x["ids"][0] for x in singles if x["rent"] <= s.budget]
    if not affordable or not s.count:
        return []
    compared = set(other["covered"]) if other else set()
    priority = list(dict.fromkeys(plan["ids"] + (other["ids"] if other else []) + affordable))
    probes, pending = [], []
    for row in routes:
        if row["old"] or row["weight"] <= 0:
            continue
        via = row["via"]
        unique = [i for i in plan["ids"] if via[i] is not None and via[i] <= s.limit]
        if row["unknown"]:
            if not any(via[i] is None or via[i] <= s.limit for i in affordable):
                continue
            site = next(p.id for p in stores if via[p.id] is None)
            reason = "旧店路径待核实，影响新增判定"
            rank = 0
        elif len(unique) == 1:
            site = unique[0]
            different = other is not None and row["id"] not in compared
            reason = "备选未覆盖这条路线" if different else "当前组合仅此店可覆盖"
            rank = 0 if different else 1
        elif not unique:
            site = next((i for i in priority if via[i] is None), None)
            if site is None:
                continue
            reason = "经店路径待核实，暂未计入覆盖"
            rank = 1 if site in plan["ids"] else 2
        else:
            continue

        walk = row["walkVia"][site]
        wait = s.waitSeconds.get(site, 0)
        slack = None if walk is None else s.limit - via[site]
        # The current limit is inclusive. Report the first whole second
        # above it as an absolute wait, even after an earlier field edit.
        trigger = None if walk is None else floor(s.limit - walk) + 1
        item = dict(exit=row["exit"], office=row["office"], site=site, routeId=row["id"],
                    walk=walk, wait=wait, slack=slack, testWait=trigger if trigger and trigger <= 3600 else None,
                    after=None, reason=reason)
        key = (rank, slack or 0, -row["weight"], row["id"], site)
        (pending if walk is None else probes).append((key, item))

    flips, stable = [], []
    for _, item in sorted(probes, key=lambda pair: pair[0]):
        if item["testWait"] is not None:
            item["after"] = trial(item["site"], item["testWait"])
            if item["after"]["ids"] != plan["ids"]:
                item["reason"] += "，试算后推荐改变"
                flips.append(item)
                if len(flips) == 3:
                    return flips
                continue
        stable.append(item)
    uncertain = [item for _, item in sorted(pending, key=lambda pair: pair[0])]
    return (flips + uncertain + stable)[:3]
