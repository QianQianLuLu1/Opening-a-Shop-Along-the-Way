"""Only audited calculations reach the narrative, never model-generated numbers."""
import re
import unicodedata

from .models import Network, Settings
from .profiles import defaults, PROFILES


_DIGITS = str.maketrans("零〇一二两三四五六七八九", "001223456789")
_AMOUNT = r"(?:\d{1,12}(?:\.\d{1,4})?|[零〇一二两三四五六七八九十百千]{1,9}(?:点[零一二三四五六七八九]+)?)"
_ADJUST = r"提高|增加|上涨|上调|调高|加|涨|提升|降低|减少|下降|下调|调低|缩减|削减|下浮|降|减|少|压缩|砍掉|收紧|缩短|放宽|延长"
_PARAMETERS = re.compile(
    r"(?P<key>月租总预算|租金预算|总预算|预算|总月租|月租总额|总租金|月租金?|租金?|"
    r"客单价?|每单成本|单均变动成本|变动成本|固定成本|固定支出|日均订单|日订单)"
    rf"(?:上限|最高|只剩|剩下|只有|仅有|再|为|是|按|改成|调整|改|设|打|调)*"
    rf"(?P<op>{_ADJUST})?(?P<to>到|至|为|成)?(?P<percent>百分之)?"
    rf"(?P<num>{_AMOUNT})(?P<unit>%|成|折|万|千)?(?P<minor>\d千|[一二两三四五六七八九]千)?"
)


def _number(token):
    integer, _, tail = token.replace("点", ".").translate(_DIGITS).partition(".")
    value = 0
    for unit, factor in (("千", 1000), ("百", 100), ("十", 10)):
        if unit in integer:
            head, integer = integer.split(unit, 1)
            if head and not head.isdecimal():
                return None
            value += int(head or 1) * factor
    if integer and not integer.isdecimal():
        return None
    return value + int(integer or 0) + float("0." + tail)


def _normalize(text):
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", text)
    return re.sub(r"\s+", "", text).upper()


def _candidate(text, net):
    # M2 and 江锦路C口 denote exits, even when M or C names a store.
    for point in net.candidates:
        if len(point.name) > 1 and _normalize(point.name) in text:
            return point
    for match in re.finditer(r"(?<![A-Z0-9])([A-T])(?![A-Z0-9]|号?口|出入口|出口)", text):
        point = next((p for p in net.candidates if p.id == match[1]), None)
        if point:
            return point
    return None


def _amounts(text, current, net, patch):
    rents = dict(patch.get("rents", current.rents))
    previous = 0
    for m in _PARAMETERS.finditer(text):
        label = m["key"]
        prefix = text[previous:m.start()]
        previous = m.end()
        site = None
        if label in {"月租金", "月租", "租金", "租"}:
            target = re.search(r"([A-T])(?:点位|点|店|号)?的?$", prefix)
            site = _candidate(prefix, net)
            if target and not site:  # Unknown point must not change the total budget.
                continue
        key = {"客单价": "price", "客单": "price", "每单成本": "variable",
               "单均变动成本": "variable", "变动成本": "variable",
               "固定成本": "fixed", "固定支出": "fixed", "日均订单": "orders",
               "日订单": "orders"}.get(label, "budget")
        old = rents.get(site.id, site.rent) if site else patch.get(key, getattr(current, key))
        value = _number(m["num"])
        if value is None:
            continue
        before = re.search(rf"({_ADJUST})$", prefix)
        op = m["op"] or (before[1] if before else "")
        relative = op and not m["to"]
        direction = -1 if re.search("降|减|少|下|低|缩|砍|收紧", op) else 1
        if m["unit"] in ("%", "成", "折") or m["percent"]:
            ratio = value / (10 if m["unit"] in ("成", "折") else 100)
            value = old * (1 + direction * ratio if relative else ratio)
        else:
            value *= {"万": 10000, "千": 1000}.get(m["unit"], 1)
            if m["minor"]:
                value += _number(m["minor"][0]) * 1000
            if relative:
                value = old + direction * value
        if site:
            rents[site.id] = round(value, 4)
        else:
            patch[key] = round(value, 4)
    if rents != current.rents:
        patch["rents"] = rents
    else:
        patch.pop("rents", None)


def local_intent(text: str, current: Settings, net: Network) -> dict:
    text = _normalize(text)
    if re.search("重置|恢复默认", text):
        return defaults(net.industry).model_dump()
    patch = {}
    if re.search("切换|改用|采用|查看|使用|选择",text):
        if "综合" in text:
            patch["strategy"] = "balanced"
        elif "覆盖优先" in text:
            patch["strategy"] = "coverage"
    closed, exclude, weights = set(current.closed), set(current.exclude), dict(current.weights)
    for s in re.split(r"[,;。!?，]|然后|同时|并且", text):
        _amounts(s, current, net, patch)
        for key, pattern in (
            ("count", rf"(?:开|选|留|最多|只要|只做|不超过|调回|改为|改成|^)(至多|最多)?({_AMOUNT})家"),
            ("orders", rf"(?:每天|每日|日均|^)(?:卖|售出|按|能卖)?({_AMOUNT})单"),
            ("days", rf"(?:营业|营业天数)(?:改为|调整为|按)?({_AMOUNT})[天日]"),
        ):
            m = re.search(pattern, s)
            if m and (num := _number(m.groups()[-1])) is not None:
                patch[key] = num
        m = re.search(rf"(?P<op>{_ADJUST})?(?P<val>{_AMOUNT})(?P<unit>分钟|分半|分(?!之)|秒)(?:({_AMOUNT})秒)?", s)
        time_request = re.search("绕行|绕路|多走|多花|上限|限制|延长|缩短|放宽|改到|改为|调为", s)
        if m and (time_request or m.span()==(0,len(s))) and (num := _number(m["val"])) is not None:
            seconds = num if m["unit"] == "秒" else num*60 + (30 if m["unit"] == "分半" else _number(m[4] or "0") or 0)
            if m["op"]:
                seconds = current.limit + seconds * (-1 if re.search("降|减|少|下|低|缩|收紧", m["op"]) else 1)
            patch["limit"] = round(seconds)
        for p in net.exits:
            name = _normalize(p.name)
            if not (re.search(rf"(?<![A-Z0-9]){re.escape(p.id)}(?![A-Z0-9])", s)
                    or name in s or name.replace("口", "出口") in s):
                continue
            if re.search("关闭|封闭|停用|封路|关掉|封了", s):
                closed.add(p.id)
            if re.search("恢复|开放|启用|打开", s):
                closed.discard(p.id)
            if "权重翻倍" in s:
                weights[p.id] = weights.get(p.id, 1) * 2
            elif m := re.search(rf"权重(?:改为|调为|设为|为)?({_AMOUNT})", s):
                if (value := _number(m[1])) is not None:
                    weights[p.id] = value
        site = _candidate(s, net)
        if site and re.search("排除|移除|去掉|不考虑", s):
            exclude.add(site.id)
        elif site and re.search("恢复|重新纳入", s):
            exclude.discard(site.id)
    if closed != set(current.closed):
        patch["closed"] = sorted(closed)
    if exclude != set(current.exclude):
        patch["exclude"] = sorted(exclude)
    if weights != current.weights:
        patch["weights"] = weights
    return patch


def pair(p):
    return " + ".join(p["ids"]) if p["ids"] else "暂缓开店"


def _money(value):
    return f"{value:,.2f}".rstrip("0").rstrip(".")


def _compare(best, other, s):
    # In fen, fixed costs include one full non-rent overhead per shop.
    def cost(option):
        return round(option["rent"] * 100) + len(option["ids"]) * round(s.fixed * 100)

    gap = cost(best) - cost(other)
    daily = s.days * (round(s.price * 100) - round(s.variable * 100))
    intro = (f"备选 {pair(other)} 月租 {_money(other['rent'])} 元，新增 {other['gain']} 条。"
             f"计入每店非租金固定成本后，首选和备选每月固定支出分别为"
             f" {_money(cost(best)/100)} 元和 {_money(cost(other)/100)} 元。")
    if not gap:
        return intro + "两者固定支出相同。"
    higher = "首选" if gap > 0 else "备选"
    if daily <= 0:
        return intro + "单均贡献不为正，增加销量无法补齐成本差额。"
    extra = (abs(gap) + daily - 1) // daily
    return intro + (f"{higher}每月多花 {_money(abs(gap)/100)} 元，所有新店合计每天至少多卖"
                    f" {extra} 单才能补齐差额。")


def _nearest(net, s, r):
    walks = [(t, e.id, p.id) for e in net.exits if e.id not in s.closed
             for p in net.candidates if p.id not in s.exclude
             if (t := net.times.get(e.id, {}).get(p.id)) is not None]
    if not walks:
        return "没有可核对的出口到候选点步行时间，无法判断哪处最近。"
    seconds, exit_id, site = min(walks)
    single = next(v for v in r["singles"] if site in v["ids"])
    result = (f"按已知步行时间，最近的是 {exit_id} 出口到 {site} 点，用时 {seconds:g} 秒。"
              f"该点单独新增 {single['gain']} 条样本。")
    if site in (r["balanced"] if s.strategy == "balanced" else r["best"])["ids"]:
        result += f"{site} 已在推荐组合中。"
    elif single["rent"] > s.budget:
        result += "该点月租已超总预算。"
    else:
        result += "计算还要考虑到目的地的后半程、旧店覆盖和两店重复覆盖。"
    if s.strategy=="balanced":
        return result + "综合方案对每条新增路线取可服务点位中的最高综合系数，再按路线权重求和。"
    return result + "排序依据是预算内加权新增覆盖，同分优先低租金，再比较平均绕行。"


def _site_info(site, r):
    f = next((v for v in r["finance"] if v["id"] == site.id), None)
    if not f:
        return f"{site.id} 点已排除。请先恢复该点，再比较租金。"
    single = next(v for v in r["singles"] if site.id in v["ids"])
    intro = (f"{site.id} 点月租 {_money(f['rent'])} 元，单独新增 {single['gain']} 条。"
             + (f"每天至少 {f['breakEven']} 单保本。" if f["breakEven"] is not None else "单均贡献不足，无法保本。"))
    cap = f["threshold"]
    if cap is None:
        return intro + "按当前约束，仅靠降租无法使它入选。"
    note = f"其余条件不变，能进入覆盖优先组合的整元月租上限是 {cap:,} 元。"
    if site.id not in r["best"]["ids"] and f["rent"] > cap:
        note += f"需至少下调 {_money(f['rent'] - cap)} 元至该整元报价。"
    return intro + note


def _describe_gap(net, r):
    audit = r["gap"]
    unknown = f"另有 {audit['unknown']} 条路线待核实。" if audit["unknown"] else ""
    if not audit["missed"]:
        return "当前没有确认未覆盖的正权重路线。" + unknown
    names = {p.id:p.name for p in net.exits}
    tops = "、".join(f"{names[x['id']]} {x['count']} 条" for x in audit["origins"][:2])
    text = f"当前有 {len(audit['missed'])} 条正权重路线确认未覆盖。按权重看，优先核验{tops}。" + unknown
    if not audit["options"]:
        return text + "其余候选点均无法确认补上这些路线，可在缺口附近另选点复核。"
    extra = audit["options"][0]
    text += (f"保留当前组合，再加 {extra['id']} 点可补 {len(extra['covered'])} 条，"
             f"月租增加 {_money(extra['rent'])} 元。")
    if extra["extraSlots"]:
        text += "需多开 1 家。"
    if extra["extraBudget"]:
        text += f"预算还差 {_money(extra['extraBudget'])} 元。"
    return text + "这是扩店假设，未改变当前推荐。"


def respond(text, net, s, r, patch):
    b=r["balanced"] if s.strategy=="balanced" else r["best"]
    second=r["second"] if b==r["best"] else r["best"]
    profile = PROFILES[net.industry]
    first=(f"建议先考察 {pair(b)}，合计月租 {_money(b['rent'])} 元，可新增覆盖 {b['gain']} 条顺路样本。"
           if b["ids"] else "当前条件下建议暂缓开店。请核查预算、可用出口及门店覆盖。")
    if patch:
        first=f"按最多 {s.count} 家、月租预算 {_money(s.budget)} 元、绕行 {s.limit} 秒重新测算。"+first
    if re.search("缺口|未覆盖|盲区|补点",text):
        return (first if patch else "") + _describe_gap(net, r)
    if re.search("双方案|综合|覆盖优先|两套方案",text):
        coverage, balanced = r["best"], r["balanced"]
        if coverage["ids"] == balanced["ids"]:
            return first + "两种策略选址一致。可改变预算或调整配套和竞争权重，查看决策是否稳定。" + "".join(r["context"]["notes"])
        return (f"覆盖优先选 {pair(coverage)}，新增 {coverage['gain']} 条。综合权衡选 {pair(balanced)}，"
                f"新增 {balanced['gain']} 条。后者月租变化 {balanced['rent']-coverage['rent']:+,.0f} 元，"
                f"平均绕行变化 {balanced['detour']-coverage['detour']:+.1f} 秒。综合方案同时考虑 500 米内的配套与竞争。")
    if re.search("配套|区位|竞品|竞争|同行|对手|周边",text):
        ids = re.findall(r"(?<![A-Z0-9])([A-T])(?![A-Z0-9]|口)",_normalize(text))
        if not ids and re.search("配套|区位|周边",text):
            ids = b["ids"] or list(r["context"]["sites"])[:2]
        details = []
        for key in dict.fromkeys(ids):
            v = r["context"]["sites"].get(key)
            if not v:
                continue
            label = "，".join(f"{k} {n if n is not None else '未知'}" for k,n in v["counts"].items())
            near = f"，最近约 {v['nearest']} 米" if v["nearest"] is not None else ""
            walk = f"最近起点步行 {v['walking']:g} 秒，" if v["walking"] is not None else ""
            rivals = v["rivals"] if v["rivals"] is not None else "未知"
            details.append(f"{key} 点{walk}500 米内{label}，同业 {rivals}{near}。")
        if details:
            return (first if patch else "") + "".join(details) + "统计限本轮样本，距离按直线计算。"
    if re.search("竞品|竞争|同行|对手",text):
        kind = "合成样板" if net.source == "demo" else "本轮周边检索"
        return (first if patch else "") + f"{kind}含 {sum(not p.observed for p in net.competitors)} 个{profile['name']}同业样本。样本数量不代表商圈全部竞品或市场份额。"
    if re.search("最近|离地铁近|离站近", text):
        return first + _nearest(net, s, r)
    if re.search("客流|热力|销量|营收|人流|多少人",text):
        return (first if patch else "") + "热力以可步行路线的起点和终点各占一半权重计算。缺少实际客流与转化率。可在目标时段按 15 分钟分组记录经过人数与进店人数，再核对保本门槛。"
    if site := _candidate(_normalize(text), net):
        return first + _site_info(site, r)
    if not b["ids"]:
        return first
    if re.search("实勘|核实|考察|风险|现场",text):
        return f"优先走访 {pair(b)}。请在目标营业时段实测交通节点绕经铺位到{profile['target']}的时间，检查通道开放时段、门头可见性，再核实含物业费的月租和转让费。"
    if re.search("降租|租金降|谈租|租金上限",text):
        return "".join(_site_info(p,r) for p in net.candidates if p.id in b["ids"])
    if re.search("保本|经营|利润|生意|盈利",text):
        return "按当前经营假设，"+"，".join(f"{f['id']} 点每天至少 {f['breakEven']} 单" if f["breakEven"] is not None else f"{f['id']} 点单均贡献不足" for f in r["finance"] if f["id"] in b["ids"])+"。实际订单量需要实勘验证。"
    if re.search("次选|备选|值得|次优",text) and second and second['ids']:
        return first + _compare(b, second, s)
    base=r["baseline"]
    return first+f"按单店排名选 {pair(base)} 可新增 {base['gain']} 条。组合计算会扣除已被老店覆盖的路线，同一条路线只计一次。"


def report(net, s, r):
    b=r["balanced"] if s.strategy=="balanced" else r["best"]
    alternative=r["second"] if b["ids"]==r["best"]["ids"] else r["best"]
    lines=[
        "# 顺路开店 · 扩店决策书", "",
        ("杭州钱江新城 · 合成案例，仅供演示" if net.source=="demo" else "在线会话 · 仅导出经营假设与复核清单，地图证据请在原应用查看"),
        "", "## 判断条件", f"业态为{PROFILES[net.industry]['name']}，当前采用{'综合权衡' if s.strategy=='balanced' else '覆盖优先'}方案。",
        f"最多新增 {s.count} 家，租金总预算 {_money(s.budget)} 元/月，可额外步行 {s.limit} 秒。",
        f"客单价 {s.price:g} 元，单均变动成本 {s.variable:g} 元，每店月固定成本（不含租金）{s.fixed:g} 元，月营业 {s.days} 日，日订单假设 {s.orders} 单。",
    ]
    lines += ["","## 双方案对照",f"覆盖优先 {pair(r['best'])}，综合权衡 {pair(r['balanced'])}。",
              "覆盖、配套、竞争的有效权重比为 " + " / ".join(map(str,r["context"]["weights"])) + "。", *r["context"]["notes"]]
    if net.source=="demo":
        lines += [respond("双方案",net,s,r,{}),respond("配套",net,s,r,{}),
                  "", "## 未覆盖路线与扩店假设", _describe_gap(net, r)]
        lines += ["","## 建议与对照",respond("备选",net,s,r,{}),
                  f"老店已覆盖 {r['existing']}/{r['total']} 条样本。与老店重合 {b['overlap']} 条，新店彼此重复 {b['duplicate']} 条。存在信息缺口的样本共 {r['uncertain']} 条。",
                  "","| 方法 | 组合 | 新增样本 | 月租（元） |","|---|---|---:|---:|"]
        for m in r["methods"]:
            lines.append(f"| {m['label']} | {pair(m)} | {m['gain']} | {_money(m['rent'])} |")
        lines.append(f"| 综合权衡 | {pair(r['balanced'])} | {r['balanced']['gain']} | {_money(r['balanced']['rent'])} |")
        for tag, plan in (("首选",b),("次选",alternative)):
            if plan and plan["ids"]:
                rows = [f for f in r["finance"] if f["id"] in plan["ids"]]
                balances = [_money(sum(f[key] for f in rows)) for key in ("conservative","base","optimistic")]
                lines += ["", f"{tag} {pair(plan)} 新店合计月结余（保守 / 基准 / 乐观）为 {' / '.join(balances)} 元。"]
        lines+=["","## 情境变化 · 覆盖优先"]+[f"- {v['label']}，{pair(v)}，新增 {v['gain']} 条。" for v in r["stability"]]
    lines+=["","## 单店经营门槛","以下金额按假设测算，保守、基准、乐观分别采用日订单的 80%、100%、120%。",
            "", "| 点位 | 月租 | 保本单量/日 | 保守月结余 | 基准月结余 | 乐观月结余 |", "|---|---:|---:|---:|---:|---:|"]
    for f in r["finance"]:
        lines.append(f"| {f['id']} | {_money(f['rent'])} | {f['breakEven'] if f['breakEven'] is not None else '无法保本'} | {_money(f['conservative'])} | {_money(f['base'])} | {_money(f['optimistic'])} |")
    lines+=["","## 现场核验","- 走一遍直达和经过铺位的目标路线，计时并检查门禁、过街和垂直交通。",
            "- 记录分时段人流、排队长度及门头能见度，核验订单假设。","- 确认房源、租约、转让费、装修成本及物业费后复算。",
            "","样本覆盖不能推导实际客流或营业收入。结果仅用于筛选待考察位置。"]
    return "\n".join(lines)+"\n"

