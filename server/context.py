"""Comparable site evidence. Distances are local straight lines, never walking times."""
from math import cos, floor, hypot, radians
from .models import Network, Settings, Point
from .profiles import PROFILES


def distance(a: Point, b: Point) -> int:
    return floor(.5 + 111195 * hypot(a.lat - b.lat, (a.lng - b.lng) * cos(radians((a.lat + b.lat) * .5))))


def evidence(net: Network, settings: Settings, candidates: list[Point]) -> dict:
    groups = PROFILES[net.industry]["amenities"]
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
