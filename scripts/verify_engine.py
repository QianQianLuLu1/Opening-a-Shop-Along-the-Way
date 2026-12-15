"""Independent decision audit. Run python -m scripts.verify_engine from the repository."""
from itertools import combinations
from math import inf, isclose
from pathlib import Path
from random import Random
from statistics import median, quantiles
from time import perf_counter

from server.engine import solve
from server.models import Network, Priorities, Settings
from server.sample import demo_network, refresh_demo


def _case(seed: int):
    rng = Random(seed)
    net = demo_network()
    net.stores = net.stores[:rng.randint(0, 3)]
    net.candidates = net.candidates[:rng.randint(3, 8)]
    for p in net.candidates:
        p.lng += rng.uniform(-.003, .003)
        p.lat += rng.uniform(-.002, .002)
        p.rent = rng.randrange(10, 41) * 1000
    net = refresh_demo(net)
    for row in net.times.values():
        for dest in row:
            if rng.random() < .03:
                row[dest] = None
    s = Settings(
        budget=rng.randrange(2, 12) * 10000, count=rng.randint(1, 4), limit=rng.randrange(1, 6) * 60,
        closed=rng.sample([p.id for p in net.exits], rng.randint(0, 2)),
        weights={p.id: rng.choice([.5, 1, 2, 3]) for p in net.exits},
        exclude=[p.id for p in net.candidates if rng.random() < .1],
        rents={p.id: rng.randrange(12, 37) * 1000 for p in net.candidates if rng.random() < .2},
    )
    return net, s


def oracle(net: Network, s: Settings):
    """No solver helpers or NumPy. Evaluate every subset and OD pair using plain loops."""
    contenders = [p for p in net.candidates if p.id not in s.exclude]
    best, best_ids, covered, checked = None, [], set(), 0
    for bits in range(1 << len(contenders)):
        if bits.bit_count() > s.count:
            continue
        group = [p for i, p in enumerate(contenders) if bits & (1 << i)]
        price = sum(s.rents.get(p.id, p.rent) for p in group)
        if price > s.budget:
            continue
        checked += int(bits != 0)
        total, extra, hits = 0., 0., set()
        for exit_ in net.exits:
            if exit_.id in s.closed:
                continue
            for office in net.offices:
                direct = net.times[exit_.id][office.id]
                if direct is None or direct > 900:
                    continue
                nearest = inf
                for point in net.stores + group:
                    first = net.times[exit_.id][point.id]
                    second = net.times[point.id][office.id]
                    if point in net.stores:
                        if first is None or second is None or first + second <= direct + s.limit:
                            break
                    elif first is not None and second is not None:
                        nearest = min(nearest, first + second)
                else:
                    if nearest <= direct + s.limit:
                        w = s.weights.get(exit_.id, 1)
                        total += w
                        extra += w * max(0., nearest - direct)
                        hits.add(exit_.id + "-" + office.id)
        ids = sorted(p.id for p in group)
        key = (-total, price, round(extra / total, 8) if total else 0., len(group), ids)
        if best is None or key < best:
            best, best_ids, covered = key, ids, hits
    return best_ids, covered, checked


def verify(cases=128):
    greater, equal, skip = 0, 0, 0
    for seed in range(cases):
        net, s = _case(seed)
        expected, covered, checked = oracle(net, s)
        result = solve(net, s)
        best, baseline = result["best"], result["baseline"]
        if (expected != best["ids"] or covered != set(best["covered"]) or checked != result["checked"]
                or best["weight"] < baseline["weight"]):
            raise AssertionError((seed, expected, covered, checked, best, baseline))
        if not expected:
            skip += 1
        elif best["weight"] > baseline["weight"]:
            greater += 1
        else:
            equal += 1
    return greater, equal, skip


def verify_balanced(cases=256):
    """Re-score the disclosed rows with simple loops, without solver tensor masks."""
    weights = [(60, 20, 20), (30, 50, 20), (0, 0, 1), (0, 1, 0), (75, 0, 25), (100, 0, 0)]
    changed = 0
    for seed in range(cases):
        net, settings = _case(seed)
        a, b, c = weights[seed % len(weights)]
        settings.priorities = Priorities(coverage=a, amenities=b, competition=c)
        settings.strategy = "balanced"
        result = solve(net, settings)
        ctx = result["context"]
        costs = {p.id: settings.rents.get(p.id, p.rent) for p in net.candidates if p.id not in settings.exclude}
        options = []
        for count in range(settings.count + 1):
            for ids in combinations(sorted(costs), count):
                rent = sum(costs[k] for k in ids)
                if rent > settings.budget:
                    continue
                value = weight = extra = 0
                for row in result["routes"]:
                    if row["old"] or row["unknown"]:
                        continue
                    served = [i for i in ids if row["via"][i] is not None and row["via"][i] <= settings.limit]
                    if not served:
                        continue
                    weight += row["weight"]
                    extra += min(row["via"][i] for i in served) * row["weight"]
                    value += round(max(ctx["sites"][i]["factor"] for i in served) * row["weight"] * 1e8)
                options.append((-value, -weight, rent, round(extra / weight, 8) if weight else 0, count, ids))
        pick = min(options)
        if list(pick[-1]) != result["balanced"]["ids"] or not isclose(
            -pick[0] / 1e8, ctx["balancedValue"], rel_tol=0, abs_tol=1e-8
        ):
            raise AssertionError((seed, pick, result["balanced"], ctx["balancedValue"]))
        changed += result["balanced"]["ids"] != result["best"]["ids"]
    return changed


def _benchmark(n):
    net = demo_network()
    for i in range(8, n):
        p = net.candidates[i % 8]
        net.candidates.append(p.model_copy(update={"id": chr(65 + i), "lng": p.lng + .00015 * i}))
    net = refresh_demo(net)
    s = Settings(count=4 if n > 8 else 2, budget=150000 if n > 8 else 60000)
    sample = solve(net, s)
    timings = []
    for _ in range(30):
        start = perf_counter()
        solve(net, s)
        timings.append((perf_counter() - start) * 1000)
    return f'| {n} | {s.count} | {sample["checked"]} | {median(timings):.2f} | {quantiles(timings, n=20, method="inclusive")[18]:.2f} |'


def main():
    greater, equal, skip = verify()
    changed = verify_balanced()
    r = solve(demo_network(), Settings())
    table = "\n".join(
        f'| {m["label"]} | {" + ".join(m["ids"])} | {m["rent"]:,.0f} | {m["gain"]} |'
        for m in [*r["methods"][:2], {**r["baseline"], "label": "单店排名依次选入"},
                  {**r["best"], "label": "覆盖优先"}, {**r["balanced"], "label": "综合权衡"}]
    )
    report = f"""# 顺路开店 · 组合决策复核

全部实验仅使用合成样本。结果说明给定假设下算法是否正确、不同决策规则有何差异。实测客流、成交、利润与实体门店优劣仍待独立验证。

## 01 / 同一批点位，五种选法

月租预算 60,000 元，最多开 2 家，8 个候选点和 3 家旧店，穷举预算内 {r["checked"]} 个非空组合。
地铁口和办公入口两两配对，48 对中 {r["total"]} 对直达步行不超过 15 分钟。每对样本等权，旧店可在额外绕行 180 秒内覆盖 {r["existing"]} 对。
直线法用半径 300 米，入口步行法用 4 分钟，均按出口到店计算，并分别扣除该方法认定的旧店覆盖。
为比较通勤任务，无论按哪种规则选点，最后都用同一额外绕行 180 秒标准复核新增样本。

| 选点规则 | 组合 | 月租（元） | 新增样本 |
|---|---|---:|---:|
{table}

表中组合按点位编号显示。单店排名先选 B，再选 A，两家店重复覆盖 {r["baseline"]["duplicate"]} 条样本。组合优化后该值为 {r["best"]["duplicate"]} 条。
组合优化比单店排序每月多付 2,000 元，多覆盖 4 条样本。按每单贡献 14 元、每月 30 天计算，两家合计平均每天至少要多卖 5 单才能抵消租金差额。
上述对照以绕行作为评分目标，不能据此断言该方法能预测真实消费行为。

## 02 / 独立枚举复核

固定随机种子 0 至 127，对每一组分别生成门店位置、闭站、稀疏缺失、租金、排除点、出口权重、预算和绕行上限。
参考程序使用 Python 整数位掩码枚举全部子集，逐个出口、楼宇及候选店遍历。
生产引擎使用 NumPy 批量比较组合。两者对照最优集合、确定新增的逐条样本和可行组合数。

- 一致组数为 128 / 128。加权新增量低于单店顺选的组数为 0。
- {greater} 组严格优于单店顺选，{equal} 组加权新增相同，{skip} 组没有可确认的正新增组合。
- 测试范围为 3 至 8 个候选点，0 至 3 家旧店，最多开 1 至 4 家。随机样本的优劣比例不外推至真实城市。

## 03 / 综合权衡如何计分

在默认样板中，覆盖优先选择 {" + ".join(r["best"]["ids"])}，综合权衡选择 {" + ".join(r["balanced"]["ids"])}。
后者少覆盖 {r["best"]["gain"] - r["balanced"]["gain"]} 条，月租节省 {r["best"]["rent"] - r["balanced"]["rent"]:,.0f} 元，平均额外步行缩短 {r["best"]["detour"] - r["balanced"]["detour"]:.1f} 秒。

1. 每个点位按半径 500 米的直线距离取样，距离四舍五入到米。配套分等于有样本的配套类别数除以该业态需要的类别数。竞争分为 500 / (500 + Σ(500 − 竞品距离))，只计算范围内的同业样本，自选观察点不计分。
2. 点位系数为基础覆盖分 1、配套分与竞争分的加权平均，默认相对权重 60、20、20。任一参选点缺少一项采样时，所有参选点均舍去该项。若可用权重全为零，回到覆盖优先。达到检索上限的样本仍计分并提示截断。
3. 对每条确定新增的路线，只取能覆盖它的最高点位系数，乘以出口权重后汇总。同分时沿用覆盖优先的排序。默认样板两案的综合得分分别为 {r["context"]["coverageValue"]:.4f} 和 {r["context"]["balancedValue"]:.4f}。系数代表决策偏好，无法解释为到店概率或预期收入。
4. 使用 256 组随机输入、6 种权重组合，以公开的逐条绕行和点位系数为输入，单独枚举可负担方案。选中集合与得分均通过 256 / 256 组对照。其中 {changed} 组的综合权衡选择不同于覆盖优先。该步骤检验组合求解，配套与竞争取样由单元测试另行验证。

## 04 / 本机计算用时

使用相同街区的 4 个出口、12 个楼宇入口，预热一次后每组运行 30 次完整求解，包含经营、基线与敏感性分析。以下时间排除网络请求、模型调用和界面渲染。

| 候选点 | 最多开店 | 预算内组合 | 中位数 ms | P95 ms |
|---:|---:|---:|---:|---:|
{_benchmark(8)}
{_benchmark(20)}

## 复现

在[源码环境](../README.md#从源码启动)中使用已安装项目依赖的 Python，运行 `python -X utf8 -m scripts.verify_engine` 重新生成本报告。本机耗时会随环境变化。安装 pytest 后运行 `python -m pytest tests/test_engine.py tests/test_v3.py -q` 可检查缺失、阈值和边界情况。
"""
    dest = Path(__file__).resolve().parents[1] / "docs" / "validation.md"
    dest.parent.mkdir(exist_ok=True)
    dest.write_text(report, encoding="utf8")
    print(report)


if __name__ == "__main__":
    main()
