"""Exact maximum coverage for a small store network. No model output enters the objective."""
from dataclasses import dataclass
from functools import cache
from itertools import combinations
from math import cos, hypot, radians

import numpy as np

from .models import Network, Point, Settings
from .context import coverage_gap, evidence, inspections


def _metres(a: Point, b: Point):
    # Short local segments, equirectangular approximation for the straight-line baseline only.
    return 111195 * hypot(a.lat - b.lat, (a.lng - b.lng) * cos(radians((a.lat + b.lat) * .5)))


def _leg(net, a, b):
    value = net.times.get(a.id, {}).get(b.id)
    return np.nan if value is None else value


@dataclass
class _Data:
    pairs: list
    candidates: list
    stores: list
    walking: np.ndarray
    walk_detour: np.ndarray
    detour: np.ndarray
    reviewed: np.ndarray
    straight: np.ndarray
    weights: np.ndarray
    rents: np.ndarray
    missing: int
    inconsistent: int
    stale: int
    outside: int

    @classmethod
    def prepare(cls, net: Network, s: Settings):
        candidates = sorted((p for p in net.candidates if p.id not in s.exclude), key=lambda p: p.id)
        sites = candidates + net.stores
        # A review belongs to three exact anchors. Even when the shop keeps
        # its ID after a move, never copy the old journey onto the new pin.
        coords = {p.id: f"{p.lng:.6f},{p.lat:.6f}" for p in net.exits + sites + net.offices} if s.reviews else {}
        reviews = {(v.exit, v.site, v.office): v for v in s.reviews}
        pairs, missing = [], 0
        for a in net.exits:
            if a.id in s.closed:
                continue
            for b in net.offices:
                direct = _leg(net, a, b)
                if np.isnan(direct):
                    missing += 1
                elif direct <= 900:
                    pairs.append((a, b, direct))
        shape = (len(sites), len(pairs))
        walking, walk_detour, straight = [np.empty(shape) for _ in range(3)]
        reviewed = np.zeros(shape, dtype=bool)
        inconsistent = stale = outside = 0
        for i, site in enumerate(sites):
            for j, (a, b, direct) in enumerate(pairs):
                walking[i, j] = _leg(net, a, site)
                review = reviews.get((a.id, site.id, b.id))
                if review and review.coords != "|".join((coords[a.id], coords[site.id], coords[b.id])):
                    stale += 1
                    review = None
                # Use a matched triple as a whole. Mixing a detailed first
                # leg with a matrix direct time breaks detour comparisons.
                if review:
                    via = review.first + review.second
                    reference = review.direct
                else:
                    via = walking[i, j] + _leg(net, site, b)
                    reference = direct
                # One second is possible when separately rounded. Larger shortcuts
                # point to incompatible route snaps or costs and require verification.
                if reference > 900:
                    outside += 1
                    walk_detour[i, j] = np.nan
                elif via < reference - 1:
                    inconsistent += 1
                    walk_detour[i, j] = np.nan
                else:
                    walk_detour[i, j] = max(via - reference, 0.)
                    reviewed[i, j] = review is not None
                straight[i, j] = _metres(a, site)
        # Compare walking times before adding a queue. A wait must never
        # turn an inconsistent pair of legs into credible evidence.
        waits = np.array([s.waitSeconds.get(p.id, 0) for p in sites], dtype=float)
        detour = walk_detour + waits[:, None]
        return cls(pairs, candidates, net.stores, walking, walk_detour, detour, reviewed, straight,
                   np.array([s.weights.get(a.id, 1) for a, _, _ in pairs], dtype=float),
                   np.array([s.rents.get(p.id, p.rent) for p in candidates], dtype=float),
                   missing, inconsistent, stale, outside)

    @property
    def route_ids(self):
        return [f"{a.id}-{b.id}" for a, b, _ in self.pairs]


def _sets(n, k):
    return [c for size in range(1, min(n, k) + 1) for c in combinations(range(n), size)]


class _Scores:
    def __init__(self, data: _Data, costs, limit: int, count: int, *, options=None):
        self.data = data
        n = len(data.candidates)
        self.options = _sets(n, max(count, 1)) if options is None else list(options)
        self.index = {c: i for i, c in enumerate(self.options)}
        self.options.append(())  # always available, including zero-budget cases
        self.index[()] = len(self.options) - 1
        self.sizes = np.array(list(map(len, self.options)))
        self.mask = np.zeros((len(self.options), n), dtype=bool)
        for i, option in enumerate(self.options):
            self.mask[i, list(option)] = True
        self.rent = (self.mask * data.rents).sum(axis=1).round(2)
        self.hits = costs[:n] <= limit
        self.missing = np.isnan(costs[:n])
        self.old = (costs[n:] <= limit).any(axis=0)
        self.unknown = np.isnan(costs[n:]).any(axis=0) & ~self.old
        # Each row of minima represents one combination. Infinity encodes a miss;
        # the missing mask above preserves uncertainty separately for each route.
        self.minima = np.full((len(self.options), len(data.pairs)), np.inf)
        for j in range(count or 1):
            ix = np.flatnonzero(self.sizes > j)
            if ix.size:
                site = [self.options[i][j] for i in ix]
                self.minima[ix] = np.fmin(self.minima[ix], costs[site])
        self.confirmed = (self.minima <= limit) & ~(self.old | self.unknown)
        self.minima[~self.confirmed] = 0
        self.gain = self.confirmed.sum(axis=1)
        self.weight, self.avg = self.metrics(data.weights)
        self.order = self.rank(self.weight, self.rent, self.avg)

    def metrics(self, weights):
        weight = (self.confirmed * weights).sum(axis=1)
        avg = (self.minima * weights).sum(axis=1) / np.where(weight > 0, weight, 1)
        return weight.round(8), avg.round(8)

    @staticmethod
    def rank(weight, rent, avg):
        # Stable sort leaves size then lexicographic candidate ID as final tie-breakers.
        return np.lexsort((avg, rent, -weight))

    def investment_ok(self, s, rents=None, *, ignore_rent_for=None):
        """Keep every feasible portfolio, including the empty portfolio, in every comparison."""
        if not s.limits:
            return np.ones(len(self.options), dtype=bool)
        current = self.data.rents if rents is None else rents.round(2)
        entries = [investment_window(p.id, s) for p in self.data.candidates]
        valid = [cash is not None and (j == ignore_rent_for or ceiling is None or
                 round(float(current[j]) * 100) <= ceiling) for j, (cash, ceiling) in enumerate(entries)]
        result = ~(self.mask & ~np.array(valid, dtype=bool)).any(axis=1)
        if s.limits.maxCapital is not None:
            cash = np.array([v or 0 for v, _ in entries], dtype=np.int64)
            result &= self.mask @ cash <= round(s.limits.maxCapital * 100)
        return result

    def feasible(self, s):
        return (self.sizes <= s.count) & (self.rent <= s.budget) & self.investment_ok(s)

    def best(self, s, *, budget=None, weights=None, rents=None):
        w, avg = (self.weight, self.avg) if weights is None else self.metrics(weights)
        rent = self.rent if rents is None else (self.mask * rents.round(2)).sum(axis=1).round(2)
        order = self.order if weights is None and rents is None else self.rank(w, rent, avg)
        eligible = (self.sizes <= s.count) & (rent <= (s.budget if budget is None else round(budget, 2))) & (w > 0)
        if s.limits:
            eligible &= self.investment_ok(s, rents)
        return next((int(i) for i in order if eligible[i]), self.index[()]), w

    def ids(self, i):
        return [self.data.candidates[j].id for j in self.options[i]]

    def plan(self, i):
        sites = list(self.options[i])
        hits = self.hits[sites].sum(axis=0)
        possible = ((hits > 0) | self.missing[sites].any(axis=0)) & ~self.old
        return {
            "ids": self.ids(i), "rent": round(float(self.rent[i]), 2),
            "gain": int(self.gain[i]), "upper": int(possible.sum()),
            "weight": float(self.weight[i]), "detour": round(float(self.avg[i]), 1),
            "overlap": int(((hits > 0) & self.old).sum()), "duplicate": int((hits > 1).sum()),
            "covered": [key for key, hit in zip(self.data.route_ids, self.confirmed[i]) if hit],
        }

    def baseline(self, s):
        selected, cost = [], 0.
        accepted = self.investment_ok(s)
        for i in self.order:
            if len(selected) >= s.count:
                break
            next_cost = round(cost + float(self.rent[i]), 2)
            if self.sizes[i] == 1 and self.weight[i] > 0 and next_cost <= s.budget:
                if not accepted[self.index[tuple(sorted([*selected, int(i)]))]]:
                    continue
                selected.append(int(i))  # first n combinations are singletons
                cost = next_cost
        return self.index[tuple(sorted(selected))]

    def threshold(self, j, s, feasible):
        """Highest whole yuan rent where a portfolio containing j beats all without j."""
        included = self.mask[:, j]
        rival = next(int(i) for i in self.order if not included[i] and feasible[i])
        potential = included & (self.sizes <= s.count) & (self.weight > 0)
        potential &= self.weight >= self.weight[rival]
        if s.limits:
            potential &= self.investment_ok(s, ignore_rent_for=j)
        ix = np.flatnonzero(potential)
        if not ix.size:
            return None
        other_cost = np.rint((self.rent[ix] - self.data.rents[j]) * 100).astype(np.int64)
        cap = np.full(len(ix), s.budget, dtype=float)
        same = self.weight[ix] == self.weight[rival]
        loses = (self.avg[ix] > self.avg[rival]) | ((self.avg[ix] == self.avg[rival]) & (ix > rival))
        cap[same] = np.minimum(cap[same], self.rent[rival] - loses[same] * .01)
        result = int((np.rint(cap * 100).astype(np.int64) - other_cost).max()) // 100
        if s.limits:
            ceiling = investment_window(self.data.candidates[j].id, s)[1]
            if ceiling is not None:
                result = min(result, ceiling // 100)
        return result if result >= 0 else None

    def routes(self):
        sites = self.data.candidates + self.data.stores
        return [
            {"id": f"{a.id}-{b.id}", "exit": a.id, "office": b.id,
             "direct": direct, "weight": float(self.data.weights[i]),
             "old": bool(self.old[i]), "unknown": bool(self.unknown[i]),
               "reviewed": [p.id for p, used in zip(sites, self.data.reviewed[:, i]) if used],
               "walkVia": {p.id: None if np.isnan(t) else float(t)
                           for p, t in zip(sites, self.data.walk_detour[:, i])},
             "via": {p.id: None if np.isnan(t) else float(t)
                     for p, t in zip(sites, self.data.detour[:, i])}}
            for i, (a, b, direct) in enumerate(self.data.pairs)
        ]


def _ratio(numerator, denominator):
    """Two decimals, half away from zero. Both operands are integer cents."""
    amount = (abs(numerator) * 200 + denominator) // (2 * denominator)
    return (-amount if numerator < 0 else amount) / 100


def shop_finance(site, rent, s):
    own = s.business.get(site)

    def value(key):
        custom = getattr(own, key, None)
        return getattr(s, key) if custom is None else custom

    daily = (round(value("price") * 100) - round(value("variable") * 100)) * value("days")
    fixed = round(value("fixed") * 100)
    overhead = fixed + round(rent * 100)
    contribution = daily * value("orders")
    # Denominator five never produces a half-cent tie.
    profits = [(contribution * k + 2) // 5 - overhead for k in (4, 5, 6)]
    out = dict(id=site, rent=rent, breakEven=(overhead + daily - 1) // daily if daily > 0 else None,
               maxRent=(contribution - fixed) / 100, conservative=profits[0] / 100,
               base=profits[1] / 100, optimistic=profits[2] / 100)
    if own is not None:
        items = [own.renovation, own.equipment, own.franchise, own.transfer, own.promotion or 0]
        cost = None if None in items else sum(round(v * 100) for v in items)
        cash = None if cost is None or own.deposit is None else cost + round(own.deposit * 100)
        extra = (own.stock, own.prepaid, own.reserve)
        full = None if cash is None or None in extra or own.promotion is None else cash + sum(round(v * 100) for v in extra)
        out.update(fullCash=full / 100 if full is not None else None,
                   investment=cost / 100 if cost is not None else None,
                   capital=cash / 100 if cash is not None else None,
                   payback=[_ratio(cost, p) if cost is not None and p > 0 else None for p in profits],
                   annualRoi=[_ratio(p * 1200, cost) if cost else None for p in profits])
    return out


def investment_window(site, s):
    """Minimum cash tied up and maximum rent in cents. Missing capital disqualifies a strict limit."""
    own = s.business.get(site)
    limits = s.limits
    if not limits:
        return 0, None
    if limits.availableOnly and (own is None or own.availability != "available"):
        return None, None
    f = shop_finance(site, 0, s)
    cash, ceiling = 0, None
    if limits.maxCapital is not None:
        value = f.get("fullCash" if limits.fullCapital else "capital")
        if value is None:
            return None, None
        cash = round(value * 100)
    if limits.maxPayback is not None:
        if f.get("investment") is None:
            return None, None
        amount = round(f["investment"] * 100)
        required = max(1, (amount + limits.maxPayback - 1) // limits.maxPayback)
        ceiling = round(f["base"] * 100) - required
    return cash, ceiling


def _finance(scores, s, feasible):
    results = []
    for i, candidate in enumerate(scores.data.candidates):
        values = shop_finance(candidate.id, float(scores.data.rents[i]), s)
        results.append({**values, "threshold": scores.threshold(i, s, feasible)})
    return results


def _stability(scores, s, net, best):
    data = scores.data
    rows = []
    def add(label, model=scores, **kwargs):
        i, w = model.best(s, **kwargs)
        rows.append({"label": label, "ids": model.ids(i), "gain": int(model.gain[i]),
                     "weight": float(w[i])})

    for seconds in (max(0, s.limit - 60), min(3600, s.limit + 60)):
        if seconds == s.limit:
            continue
        add(f"绕行 {seconds} 秒", _Scores(data, data.detour, seconds, s.count))
    for ratio, label in [(.8, "预算减少 20%"), (1.2, "预算增加 20%")]:
        add(label, budget=s.budget * ratio)
    for j in scores.options[best]:
        rents = data.rents.copy()
        rents[j] *= 1.2
        add(f"{data.candidates[j].id} 月租上涨 20%", rents=rents)
    for p in net.exits:
        if p.id in s.closed:
            continue
        related = np.array([a.id == p.id for a, _, _ in data.pairs], dtype=bool)
        if not related.any():
            continue
        # Removing a station changes the actual number of covered samples too.
        new_weights = data.weights * ~related
        i, w = scores.best(s, weights=new_weights)
        rows.append({"label": f"关闭 {p.id} 出口", "ids": scores.ids(i),
                     "gain": int((scores.confirmed[i] & ~related).sum()), "weight": float(w[i])})
        add(f"{p.id} 权重翻倍", weights=data.weights * (1 + related))
    return rows


def _adjusted_values(scores: _Scores, quality, count: int):
    """Each covered route contributes at most one site's coefficient."""
    adjusted = np.zeros_like(scores.minima)
    for j in range(count):
        ix = np.flatnonzero(scores.sizes > j)
        if ix.size:
            site = np.array([scores.options[i][j] for i in ix])
            adjusted[ix] = np.maximum(adjusted[ix], scores.hits[site] * quality[site, None])
    # Sum rounded contributions as integers to avoid different reduction orders in JS.
    return np.rint(adjusted * scores.confirmed * scores.data.weights * 1e8).sum(axis=1) / 1e8


def _earnings(scores, s):
    # Calculate each shop once, then combine integer cents for every feasible set.
    rows = []
    for point, rent in zip(scores.data.candidates, scores.data.rents):
        own = s.business.get(point.id)
        if not own or not own.projection or own.availability == "unavailable":
            rows.append(None)
            continue
        f = shop_finance(point.id, float(rent), s)
        def get(key):
            return getattr(s, key) if getattr(own, key) is None else getattr(own, key)
        projection = own.projection
        price, variable, fixed = (round(get(key) * 100) for key in ("price", "variable", "fixed"))
        rent = round(rent * 100)
        volume = get("orders") * get("days") * (10000 - round(projection.loss * 100))

        stress = projection.stress
        def portion(amount, rate):
            return (amount * rate + 5000) // 10000
        if stress:
            fixed += round(stress.labor * 100)
            variable = portion(variable, 10000 + round(stress.unitRise * 100))

        def month(rate, number):
            units = volume * round(rate * 100)
            revenue, cost = ((units * amount + 50000000) // 100000000 for amount in (price, variable))
            lease = portion(rent, 10000 + round(stress.rentRise * 100)) if stress and number >= stress.start_month else rent
            tax = portion(revenue, round(stress.tax * 100)) if stress else 0
            return revenue, cost, revenue - cost - lease - fixed - tax, lease

        revenue, _, profit, _ = month(100, 12)
        gap = needed = None
        if f["fullCash"] is not None:
            stock, prepaid, balance = (round(v * 100) for v in (own.stock, own.prepaid, own.reserve))
            gap = 0
            for i, rate in enumerate(projection.curve, 1):
                _, cost, net, lease = month(rate, i)
                used, paid = min(stock, cost), min(prepaid, lease)
                stock -= used
                prepaid -= paid
                balance += net + used + paid
                gap = max(gap, -balance)
            needed = round(f["fullCash"] * 100) + gap
        investment = round(f["investment"] * 100) if f["investment"] is not None else None
        rows.append((revenue, profit, gap, needed, investment))

    def summarize(index):
        entries = [rows[j] for j in scores.options[index]]
        if not entries or None in entries:
            return None
        # Each store holds its own working capital. Do not silently pool negative balances.
        revenue, monthly, gap, needed, cost = [None if None in col else sum(col) for col in zip(*entries)]
        return dict(revenue=revenue / 100, monthly=monthly / 100,
                    gap=None if gap is None else gap / 100, needed=None if needed is None else needed / 100,
                    payback=_ratio(cost, monthly) if cost is not None and monthly > 0 else None)

    return summarize


def _wait_trials(scores: _Scores, order: list[int], totals, quality, s: Settings, profit_key):
    """Rescore just the portfolios that can win after increasing one queue.

    Longer waits cannot add coverage, improve quality or shorten a covered
    walk. In the original ranking the first portfolio without this site is
    an unchanged alternative. All portfolios below it can be skipped.
    """
    indices = {p.id: j for j, p in enumerate(scores.data.candidates)}

    @cache
    def contenders(j):
        prefix = []
        for i in order:
            prefix.append(i)
            if j not in scores.options[i]:
                break
        # Preserve size/lexical tie breaking in the reduced search.
        ix = np.array(sorted(prefix), dtype=int)
        weights = scores.data.weights
        # In a dense network one critical site can occur in 1,160 portfolios.
        # Sweep its thresholds once. Only tied leaders need a new average
        # detour. For arbitrary decimal weights retain the full sum order to
        # avoid changing an 8-digit rounding tie by subtracting in stages.
        if s.strategy == "profit" or len(ix) < 12 or not np.all(weights * 1024 == np.rint(weights * 1024)):
            return lambda wait: ix
        routes = np.flatnonzero(scores.confirmed[j] & (weights > 0))
        walk = scores.data.walk_detour[j, routes]
        event_order = np.argsort(-walk)
        routes = routes[event_order]
        triggers = np.floor(s.limit - walk[event_order]) + 1
        without = np.array([scores.index[tuple(k for k in scores.options[i] if k != j)] for i in ix])
        changed = scores.mask[ix, j, None]
        lost = changed & ~scores.confirmed[np.ix_(without, routes)]
        loss = np.cumsum(lost * weights[routes], axis=1)
        if s.strategy == "balanced":
            # A shared trip may lose quality without losing coverage.
            alternative = np.zeros_like(loss)
            for k, factor in enumerate(quality):
                if k != j:
                    served = scores.mask[ix, k, None] & scores.hits[k, routes]
                    np.maximum(alternative, factor, where=served, out=alternative)
            diff = np.rint(quality[j] * weights[routes] * 1e8) - np.rint(alternative * weights[routes] * 1e8)
            value_loss = np.cumsum(changed * np.maximum(0, diff), axis=1)

        def leaders(wait):
            event = np.searchsorted(triggers, wait, side="right") - 1
            if event < 0:
                return ix
            weight = scores.weight[ix] - loss[:, event]
            keep = weight > 0
            if not keep.any():
                return ix[keep]
            if s.strategy == "balanced":
                value = np.rint(totals[ix] * 1e8) - value_loss[:, event]
                keep &= value == value[keep].max()
            keep &= weight == weight[keep].max()
            keep &= scores.rent[ix] == scores.rent[ix][keep].min()
            return ix[keep]

        return leaders

    @cache
    def trial(site: str, wait: int) -> dict:
        j = indices[site]
        times = scores.data.detour.copy()
        times[j] = scores.data.walk_detour[j] + wait
        options = [scores.options[i] for i in contenders(j)(wait)]
        tested = _Scores(scores.data, times, s.limit, s.count, options=options)
        eligible = [int(i) for i in tested.order if tested.weight[i] > 0]
        selected = eligible[0] if eligible else tested.index[()]
        if eligible and s.strategy == "balanced":
            values = _adjusted_values(tested, quality, s.count)
            selected = min(eligible, key=lambda i: -values[i])
        if eligible and s.strategy == "profit":
            selected = min(eligible, key=lambda i: profit_key(scores.index[tested.options[i]]))
        return tested.plan(selected)

    return trial


def solve(net: Network, settings: Settings) -> dict:
    """Solve all valid portfolios, including those using fewer than the allowed stores."""
    s = settings
    data = _Data.prepare(net, s)
    scores = _Scores(data, data.detour, s.limit, s.count)
    feasible = scores.feasible(s)
    best, _ = scores.best(s)
    ranked = [int(i) for i in scores.order if feasible[i] and scores.weight[i] > 0]
    plans = [scores.plan(i) for i in ranked[:10]]
    singles = [scores.plan(i) for i in scores.order if scores.sizes[i] == 1]
    warnings = list(net.warnings)
    if data.missing:
        warnings.append(f"{data.missing} 条直达路线缺失，未纳入 15 分钟样本。")
    if data.inconsistent:
        warnings.append(f"{data.inconsistent} 个经过门店的用时比直达少超过 1 秒，已按未知处理，请核对导航入口。")
    if data.stale:
        warnings.append(f"{data.stale} 条复核记录与当前坐标不符，已忽略并沿用步行矩阵。")
    if data.outside:
        warnings.append(f"{data.outside} 条详细复核的直达用时超过 15 分钟，相关经店路径按未知处理。")
    unknown = int((scores.unknown | scores.missing.any(axis=0)).sum())
    if unknown:
        warnings.append(f"{unknown} 条样本存在未核实路段，按确定新增下界排序。")
    if s.count and not ranked:
        warnings.append("当前约束下没有可确认新增覆盖的可行组合，建议暂缓开店。")
    if s.price <= s.variable:
        warnings.append("单均贡献不为正，当前经营假设无法通过增加单量保本。")
    methods = []
    for label, costs, limit in [("直线距离", data.straight, 300), ("入口步行", data.walking, 240)]:
        model = _Scores(data, costs, limit, s.count)
        i, _ = model.best(s)
        methods.append({"label": label, "ids": scores.ids(i),
                        "gain": int(scores.gain[i]), "rent": float(scores.rent[i])})
    methods.append({"label": "通勤绕行" if not net.customProfile and net.industry=="coffee" else "顺路绕行", "ids": scores.ids(best),
                    "gain": int(scores.gain[best]), "rent": float(scores.rent[best])})
    context = evidence(net, settings, data.candidates)
    quality = np.array([context["sites"][p.id]["factor"] for p in data.candidates])
    totals = _adjusted_values(scores, quality, s.count)
    balanced = min(ranked, key=lambda i: -totals[i], default=best)
    context.update(coverageValue=float(totals[best]), balancedValue=float(totals[balanced]))
    routes = scores.routes()
    preferred, alternative = scores.plan(best), scores.plan(balanced)
    summarize = _earnings(scores, s)
    metrics = {i: m for i in ranked if (m := summarize(i))}
    def profit_key(i):
        row = metrics[i]
        return (-row["monthly"], *(row[key] if row[key] is not None else float("inf") for key in ("gap", "payback")))

    ceiling = s.limits.maxNeeded if s.limits else None
    within = [i for i, m in metrics.items() if ceiling is None or
              (m["needed"] is not None and m["needed"] <= ceiling)]
    profitable = sorted((i for i in within if metrics[i]["monthly"] > 0), key=profit_key)
    reason = "" if profitable else (
        "开店数量为 0，仅评估已有门店。" if not s.count else
        "没有满足条件且能新增覆盖的组合。" if not ranked else
        "请先确认候选铺位的经营参数，并检查出租状态。" if not metrics else
        "建议备款超出上限或开店费用未填全。" if not within else
        "分流后没有月结余为正的可行组合，建议暂缓开店。")
    if reason and s.strategy == "profit" and ranked:
        warnings.append(reason)
    def profit_plan(i):
        return {**scores.plan(i), "earnings": metrics[i]}
    profit = profit_plan(profitable[0]) if profitable else scores.plan(scores.index[()])
    if profitable:
        context["profitValue"] = float(totals[profitable[0]])
    active = profit if s.strategy == "profit" else alternative if s.strategy == "balanced" else preferred
    if s.strategy == "profit":
        plans = [profit_plan(i) for i in profitable[:10]]
    second = plans[1] if len(plans) >= 2 else None
    # These alternatives use the active objective and every feasible row.
    # A rejected shop's best portfolio can fall well outside the top ten.
    order = sorted(ranked, key=lambda i: -totals[i]) if s.strategy == "balanced" else ranked
    if s.strategy == "profit":
        order = profitable
    runner_up = (profit_plan if s.strategy == "profit" else scores.plan)(order[1]) if len(order) > 1 else None
    challengers = {}
    for j, p in enumerate(data.candidates):
        selected = p.id in active["ids"]
        challengers[p.id] = next((scores.ids(i) for i in order if (j in scores.options[i]) != selected), [])
    allowed = scores.investment_ok(s)
    eligible = [p for p in singles if allowed[next(i for i, c in enumerate(data.candidates) if c.id == p["ids"][0])]]
    extras = eligible
    if s.limits and s.limits.maxCapital is not None:
        cash = {p.id: investment_window(p.id, s)[0] or 0 for p in data.candidates}
        remaining = round(s.limits.maxCapital * 100) - sum(cash[k] for k in active["ids"])
        extras = [p for p in eligible if cash[p["ids"][0]] <= remaining]
    if s.strategy == "profit":
        viable = {k for i in order for k in scores.ids(i)}
        eligible = [v for v in eligible if v["ids"][0] in viable]
        extras = [v for v in extras if v["ids"][0] in viable]
        if ceiling is not None and profitable:
            # The site may fit alone but not on top of the chosen portfolio.
            remaining = round(ceiling * 100) - round(profit["earnings"]["needed"] * 100)
            needs = {p.id: summarize(scores.index[(i,)]) for i,p in enumerate(data.candidates)}
            extras = [v for v in extras if (m := needs[v["ids"][0]]) is not None
                      and m["needed"] is not None and round(m["needed"] * 100) <= remaining]
    gap = coverage_gap(routes, active, extras, s)
    checks = inspections(routes, active, runner_up, eligible, net.stores, s,
                         _wait_trials(scores, order, totals, quality, s, profit_key))
    return {
        "alternatives": {"runnerUp": runner_up, "bySite": challengers},
        "profit": profit, "profitReason": reason, "balanced": alternative, "context": context, "gap": gap, "inspections": checks,
        "best": preferred, "second": second,
        "baseline": scores.plan(scores.baseline(s)), "singles": singles, "plans": plans,
        "total": len(data.pairs), "existing": int(scores.old.sum()),
        "checked": int(feasible.sum()) - 1, "uncertain": unknown,
        "routes": routes, "finance": _finance(scores, s, feasible),
        "stability": _stability(scores, s, net, best), "methods": methods, "warnings": warnings,
    }
