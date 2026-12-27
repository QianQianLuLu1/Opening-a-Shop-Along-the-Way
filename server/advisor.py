"""Only audited calculations reach the narrative, never model-generated numbers."""
import re
import unicodedata

from .models import Network, Settings
from .profiles import defaults, profile_for
from .money import ADJUST as _ADJUST, KEYS, MODIFIERS, PRICE_HINT, money_text


_DIGITS = str.maketrans("零〇一二两三四五六七八九", "001223456789")
_AMOUNT = r"(?:\d{1,12}(?:\.\d{1,4})?|[零〇一二两三四五六七八九十百千]{1,9}(?:点[零一二三四五六七八九]+)?)"
_PARAMETERS = re.compile(
    rf"(?P<key>{KEYS}){MODIFIERS}"
    rf"(?P<op>{_ADJUST})?(?P<to>到|至|为|成)?"
    r"(?P<num>[0-9]{1,10}(?:\.[0-9]{1,2})?)(?![0-9.万千])(?P<unit>%|成|折)?"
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


_WAIT = re.compile(
    rf"(?P<delta>多|少)?(?:排队(?:等候|等待|时长|时间)?|等候|等待|等|取餐耗时|结账耗时)"
    rf"(?:要|了|需要|为|是|调整为|调整到|改到|改成|改为|设为|到|用时|再)*"
    rf"(?P<adjust>增加|减少|多|少)?(?P<amount>{_AMOUNT})(?P<unit>秒钟?|分钟|分半|分(?!之))"
    rf"(?:(?P<tail>{_AMOUNT})秒)?"
)
_RENT_LABELS = {"月租金", "月租", "租金", "租"}
_EXIT = re.compile(r"(?<![A-Z0-9])(?:M\d+(?![A-Z0-9])|[A-Z](?:号?口|出入口|出口))")
_SHOP = re.compile(r"(?<![A-Z0-9])([A-Z]|S\d+)(?![A-Z0-9]|号?口|出入口|出口)")
_NEXT_SHOP = re.compile(r"(?<=[秒分元半万千%折成])(?:和|且|并|还有)?"
                        r"(?=(?:[A-Z]|S\d+)(?:店|号店|点位|点|号)?(?:再|的|排队|等|取餐耗时|结账耗时|报价|租金|房租|月租|涨租|降租|谈到))")
_NEGATIVE = re.compile(r"(?:等|等待|等候|取餐耗时|结账耗时|排队|报价|租金|房租|月租|预算)(?:要|了|需要|为|是|调整为|调整到|改到|改成|改为|设为|到|谈到|时间)*[-−]\d")
_FOLLOW_UP_PRICE = re.compile(rf"^(?P<target>(?:[A-Z]|S\d+)(?:店|号店|点位|点|号)?)?"
                              rf"(?:那|再|还能|能否|能不能)*(?P<op>降|减|涨|加|便宜|让)(?P<to>到|至)?"
                              rf"(?P<price>{_AMOUNT}(?:万|千|成|%|元))")


def scenario_intent(text, current, net, focus=None):
    """Resolve a follow-up only against an explicit, still present site."""
    clean = money_text(text)
    if clean is None:
        return {}, None, PRICE_HINT
    clean = _normalize(clean).replace("半分钟", "30秒")
    if re.search("重置|恢复默认", clean):
        return local_intent(clean, current, net), None, ""
    if _NEGATIVE.search(clean):
        return {}, None, "请填写非负的等待时间、月租或预算。本次未改变任何条件。"
    clean = _NEXT_SHOP.sub(",", clean)
    sites = {p.id:p for p in net.candidates + net.stores}
    site = sites.get(focus)
    waits = dict(current.waitSeconds)
    pieces = []
    for part in re.split(r"[,;。!?，、]|然后|同时|并且", clean):
        found = _SHOP.search(part)
        if len(set(_SHOP.findall(part))) > 1 and re.search("排队|等|耗时|租金|月租|报价|房租|谈到", part):
            return {}, None, "请分别说明每家店的等待时间或月租报价。本次未改变任何条件。"
        named = _candidate(part, net) or next((p for p in net.stores if len(p.name)>1 and _normalize(p.name) in part), None)
        if named or found:
            site = named or sites.get(found[1])
        elif _EXIT.search(part) or any(_normalize(p.name) in part for p in net.exits):
            # An explicit station supersedes the previous shop, even if its
            # exit letter is also a candidate identifier.
            site = None
        if found and not site and re.search("租金|月租|房租|报价|谈到", part):
            return {}, None, "请指定本轮候选店，未能识别这个点位。"
        wait = _WAIT.search(part)
        if wait:
            if not site:
                return {}, None, "请说明在哪家店排队，例如“C 店排队 15 秒”。本次未改变任何条件。"
            seconds = _number(wait["amount"])
            if seconds is None:
                return {}, site.id, "请填写 0 至 3600 秒的等待时间。"
            if wait["unit"].startswith("分"):
                seconds = seconds * 60 + (30 if wait["unit"] == "分半" else _number(wait["tail"] or "0") or 0)
            adjust = wait["adjust"] or wait["delta"]
            if adjust:
                seconds = waits.get(site.id, 0) + seconds * (-1 if adjust in ("减少", "少") else 1)
            if not 0 <= seconds <= 3600 or not float(seconds).is_integer():
                return {}, site.id, "等待时间需为 0 至 3600 整秒，本次未改变任何条件。"
            waits[site.id] = int(seconds)
            part = part[:wait.start()] + part[wait.end():]
        # Distinguish a shop's quote from an explicit total rent budget. A
        # second clause can refer back to the shop without repeating its ID.
        part = re.sub(r"(?:月租|租金|报价|房租)?(?:再)?谈到", "租金改为", part)
        part = re.sub(r"报价|房租", "租金", part)
        if follow := _FOLLOW_UP_PRICE.match(part):
            op = "降" if follow["op"] in ("便宜", "让") else follow["op"]
            part = (follow["target"] or "") + "租金" + op + (follow["to"] or "") + follow["price"] + part[follow.end():]
        if any(m["key"] in _RENT_LABELS for m in _PARAMETERS.finditer(part)):
            if not site or site not in net.candidates:
                return {}, None, "请指定谈租的候选店，例如“C 店租金谈到 23000 元”。调整总额请说“总预算”。"
            if not named and not found:
                part = site.id + "店" + part
            part = re.sub(r"(?<=元)再(?=降|减|涨|加)", "租金再", part)
        pieces.append(part)
    patch = local_intent(",".join(pieces), current, net)
    if any(not 0 <= value <= 1e9 for value in (patch.get("budget", 0), *patch.get("rents", {}).values())):
        return {}, None, PRICE_HINT
    if waits != current.waitSeconds:
        patch["waitSeconds"] = waits
    # A new hypothesis must not be labelled as an earlier verified observation.
    edited = {k for key in ("waitSeconds", "rents") for k,v in patch.get(key, {}).items()
              if getattr(current,key).get(k) != v}
    if edited.intersection(current.observedSites):
        patch["observedSites"] = [key for key in current.observedSites if key not in edited]
    return patch, site.id if site else None, ""


def _amounts(text, current, net, patch):
    rents = dict(patch.get("rents", current.rents))
    bound = _candidate(text, net)
    previous = 0
    for m in _PARAMETERS.finditer(text):
        label = m["key"]
        prefix = text[previous:m.start()]
        previous = m.end()
        site = None
        if label in _RENT_LABELS:
            target = re.search(r"([A-T])(?:点位|点|店|号)?的?$", prefix)
            site = _candidate(prefix, net) or (None if target else bound)
            if not site:  # Only an explicit total/预算 label may change the budget.
                continue
        key = {"客单价": "price", "客单": "price", "每单成本": "variable",
               "单均变动成本": "variable", "变动成本": "variable",
               "固定成本": "fixed", "固定支出": "fixed", "日均订单": "orders",
               "日订单": "orders"}.get(label, "budget")
        old = rents.get(site.id, site.rent) if site else patch.get(key, getattr(current, key))
        value = float(m["num"])
        before = re.search(rf"({_ADJUST})$", prefix)
        op = m["op"] or (before[1] if before else "")
        relative = op and not m["to"]
        direction = -1 if re.search("降|减|少|下|低|缩|砍|收紧", op) else 1
        if m["unit"] in ("%", "成", "折"):
            ratio = value / (10 if m["unit"] in ("成", "折") else 100)
            value = old * (1 + direction * ratio if relative else ratio)
        elif relative:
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
    text = money_text(text)
    if text is None:
        return {}
    text = _normalize(text)
    if re.search("重置|恢复默认", text):
        return defaults(net.industry).model_dump()
    patch = {}
    if re.search("切换|换成|改用|采用|查看|使用|选择",text):
        if "盈利优先" in text and any(b.projection for b in current.business.values()):
            patch["strategy"] = "profit"
        elif "综合" in text:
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
    if site in selected(s, r)["ids"]:
        result += f"{site} 已在推荐组合中。"
    elif single["rent"] > s.budget:
        result += "该点月租已超总预算。"
    else:
        result += "计算还要考虑到目的地的后半程、旧店覆盖和两店重复覆盖。"
    if s.strategy == "profit":
        return result + profit_summary(r)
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


def _portfolio_metrics(result, settings, ids):
    """Evaluate any old portfolio under today's waits, prices and route evidence."""
    gain = value = 0
    weight = elapsed = 0.
    sites = result["context"]["sites"]
    for row in result["routes"]:
        if row["old"] or row["unknown"]:
            continue
        hits = [i for i in ids if row["via"][i] is not None and row["via"][i] <= settings.limit]
        if not hits:
            continue
        gain += 1
        weight += row["weight"]
        elapsed += min(row["via"][i] for i in hits) * row["weight"]
        value += round(max(sites[i]["factor"] for i in hits) * row["weight"] * 1e8)
    return gain, round(weight*1e8)/1e8, value/1e8, round(elapsed/(weight or 1)*1e8)/1e8


def _display_pair(a, b, digits):
    precision = digits if round(a, digits) != round(b, digits) else 8
    return [f"{x:.{precision}f}".rstrip("0").rstrip(".") for x in (a, b)]


STRATEGIES = {"profit": "盈利优先", "coverage": "覆盖优先", "balanced": "综合权衡"}


def selected(s, r):
    return r["best" if s.strategy == "coverage" else s.strategy]


def profit_summary(r):
    chosen = r["profit"]
    if not chosen["ids"]:
        return r["profitReason"]
    amounts = chosen["earnings"]
    extra = "开店费用待补充。" if amounts["needed"] is None else (
        f"首年资金缺口 {_money(amounts['gap'])} 元，建议备款 {_money(amounts['needed'])} 元。")
    if amounts["payback"] is not None:
        extra += f"静态回本 {_money(amounts['payback'])} 个月。"
    return (f"盈利优先选 {pair(chosen)}，按已确认的经营假设，预计月营收 {_money(amounts['revenue'])} 元，"
            f"分流后稳定月结余 {_money(amounts['monthly'])} 元。" + extra)


def decision_reason(settings, result, previous=None, site_id=None):
    """Explain the first deciding condition in the current ranking."""
    if not settings.count:
        return "开店上限为 0 家，仅评估已有门店。"
    if settings.strategy == "profit":
        return profit_summary(result)
    best = selected(settings, result)
    alternatives = result.get("alternatives", {})
    runner = alternatives.get("runnerUp")
    if previous and previous["ids"] and previous["ids"] != best["ids"]:
        rival = previous["ids"]
    elif site_id in settings.exclude:
        return f"{site_id} 店已排除，本轮不参与比较。"
    else:
        rival = alternatives.get("bySite", {}).get(site_id, runner["ids"] if runner else [])
    rents = {row["id"]:round(row["rent"]*100) for row in result["finance"]}
    pick = pair(best)
    if not rival:
        if not best["ids"]:
            return "当前预算和时间上限内，没有可确认新增覆盖的组合。"
        if rents.get(site_id, 0) > round(settings.budget*100):
            return f"{site_id} 店月租超出总预算 {_money(rents[site_id]/100-settings.budget)} 元。"
        if site_id in alternatives.get("bySite", {}):
            if site_id in best["ids"]:
                return f"当前约束下，没有可替换 {site_id} 店的有效组合。"
            return f"当前约束下，包含 {site_id} 店的组合无法确认新增覆盖。"
        return f"当前约束下，只有 {pick} 能确认新增覆盖。"
    other = " + ".join(rival)
    excluded = [i for i in rival if i not in rents]
    if excluded:
        return f"{'、'.join(excluded)} 店已排除，原组合 {other} 不再可选。"
    if len(rival) > settings.count:
        return f"{other} 需要 {len(rival)} 家店，超过当前 {settings.count} 家上限。"
    rent = sum(rents[i] for i in rival)
    overspend = rent-round(settings.budget*100)
    if overspend > 0:
        return f"{other} 月租 {_money(rent/100)} 元，超出总预算 {_money(overspend/100)} 元。"
    if not best["ids"]:
        return f"{other} 已无可确认的正权重新增覆盖，暂缓开店。"
    gain, weight, value, avg = _portfolio_metrics(result, settings, best["ids"])
    other_gain, other_weight, other_value, other_avg = _portfolio_metrics(result, settings, rival)
    if settings.strategy == "balanced" and value != other_value:
        a,b = _display_pair(value, other_value, 3)
        return f"综合权衡按每条路线取最高点位系数。{pick} 得分 {a}，高于 {other} 的 {b}。"
    if weight != other_weight:
        if any(row["weight"] != 1 for row in result["routes"]):
            a,b = _display_pair(weight, other_weight, 8)
            return f"{pick} 加权新增覆盖 {a}，高于 {other} 的 {b}。"
        return f"按当前条件，{pick} 新增 {gain} 条，{other} 新增 {other_gain} 条。"
    tie = f"都新增 {gain} 条" if gain == other_gain else "加权新增覆盖相同"
    saving = rent - round(best["rent"]*100)
    if saving > 0:
        return f"{pick} 与 {other} {tie}，{pick} 每月少付 {_money(saving/100)} 元。"
    same = f"{pick} 与 {other} {tie}，月租同为 {_money(rent/100)} 元。"
    if avg != other_avg:
        a,b = _display_pair(avg, other_avg, 1)
        return same + f"{pick} 平均额外耗时 {a} 秒，短于 {other} 的 {b} 秒。"
    rule = "门店更少" if len(best["ids"]) != len(rival) else "点位编号顺序"
    return same + f"平均额外耗时也相同，按{rule}选 {pick}。"


def scenario_answer(net, settings, result, before, site_id, previous_settings=None):
    previous_settings = previous_settings or settings
    new = selected(settings, result)
    old = selected(previous_settings, before)
    edits = [p for p in net.candidates + net.stores if
             settings.waitSeconds.get(p.id) != previous_settings.waitSeconds.get(p.id)
             or settings.rents.get(p.id) != previous_settings.rents.get(p.id)]
    if edits and not any(p.id == site_id for p in edits):
        site_id = edits[0].id
    site = next((p for p in net.candidates + net.stores if p.id == site_id), None)
    if not site:
        return ""
    details = []
    for p in edits or [site]:
        detail = f"{p.id} 店等待 {settings.waitSeconds.get(p.id, 0)} 秒"
        if p in net.candidates:
            detail += f"，月租 {_money(settings.rents.get(p.id, p.rent))} 元"
        details.append(detail)
    if settings.budget != previous_settings.budget:
        details.append(f"总预算 {_money(settings.budget)} 元")
    if settings.limit != previous_settings.limit:
        details.append(f"额外耗时上限 {settings.limit} 秒")
    for p in net.exits:
        if settings.weights.get(p.id, 1) != previous_settings.weights.get(p.id, 1):
            details.append(f"{p.id} 权重 {settings.weights.get(p.id, 1):g}")
    intro = "。".join(details)
    if not settings.count:
        return f"{intro}。{decision_reason(settings, result)}{_existing_summary(result)}"
    if any(p in net.stores for p in edits):
        prior_count, current_count = before["existing"], result["existing"]
        intro += (f"。已有店覆盖 {prior_count} → {current_count} 条，新增覆盖 {old['gain']} → {new['gain']} 条，"
                  f"合计覆盖 {prior_count + old['gain']} → {current_count + new['gain']} 条")
    action = f"由 {pair(old)} 改选 {pair(new)}" if old["ids"] != new["ids"] else f"仍选 {pair(new)}"
    summary = f"{intro}。{action}。" if new["ids"] else f"{intro}。建议暂缓开店。"
    prior = {row["id"]:row for row in before["routes"]}
    lost = set(old["covered"]) - set(new["covered"])
    for row in result["routes"]:
        was = prior.get(row["id"], {}).get("via", {}).get(site_id)
        now = row["via"].get(site_id)
        if (site_id in old["ids"] and row["id"] in lost and was is not None and now is not None
                and was <= previous_settings.limit and now > settings.limit):
            origin = next(p.name for p in net.exits if p.id == row["exit"])
            dest = next(p.name for p in net.offices if p.id == row["office"])
            summary += f"从{origin}到{dest}，经 {site.id} 店共多用 {now:g} 秒，超过 {settings.limit} 秒上限。"
            break
    summary += decision_reason(settings, result, old, site_id)
    finance = next((f for f in result["finance"] if f["id"] == site.id), None)
    if settings.strategy == "coverage" and finance and finance["threshold"] is not None:
        summary += f"按覆盖优先，{site.id} 店能入选的整元月租上限为 {finance['threshold']:,} 元。"
    return summary


def inspection_summary(net, settings, result, site=None):
    checks = result["inspections"]
    task = next((item for item in checks if not site or item["site"] == site), None)
    if not task:
        return ""
    points = {p.id:p.name for p in net.exits + net.offices}
    prefix = f"先复核从{points[task['exit']]}经 {task['site']} 店到{points[task['office']]}的路线。"
    if task["walk"] is None:
        return prefix + "这条路线缺少可靠用时，请核准门店入口，在地图上对照直达和经店路线。"
    text = prefix + f"步行绕行 {task['walk']:g} 秒，等待 {task['wait']} 秒，上限 {settings.limit} 秒。"
    if task["after"] and task["testWait"] is not None:
        next_plan = task["after"]
        text += (f"将该店等待调到 {task['testWait']} 秒，重新比较后选 {pair(next_plan)}，"
                 f"新增 {next_plan['gain']} 条，月租 {_money(next_plan['rent'])} 元。")
    return text


def _field_lines(net, settings, result):
    def plain(value):
        return re.sub(r"[\x00-\x1f<>\x60\\*_\[\]|#]", " ", value).strip()
    lines = ["", "## 实勘记录与谈租条件",
             "步行绕行加上门店等待时间才是本次采用的额外耗时。报价与等待均由使用者提供或假设。"]
    finance = {x["id"]:x for x in result["finance"]}
    active = {r["id"] for r in result["routes"] if r.get("reviewed")}
    if active:
        lines.append(f"已在本轮采用详细步行规划的起终点对共 {len(active)} 条。")
    for p in net.candidates + net.stores:
        key = p.id
        if not (key in settings.observedSites or key in settings.waitSeconds or key in settings.fieldNotes or key in settings.rents):
            continue
        status = ("实勘演练" if net.source=="demo" else "现场录入") if key in settings.observedSites else "试算"
        price = settings.rents.get(key,p.rent)
        line = f"- {plain(key)} 店（{status}）等待 {settings.waitSeconds.get(key,0)} 秒"
        if p in net.candidates:
            line += f"，月租 {_money(price)} 元"
        cap = finance.get(key,{}).get("threshold")
        if cap is not None:
            line += f"，进入覆盖优先组合的整元月租上限为 {cap:,} 元"
        if key in settings.exclude:
            line += "，已排除出本轮选址"
        if note := plain(settings.fieldNotes.get(key, "")):
            line += f"。备注　{note}"
        lines.append(line + "。")
    if net.source=="demo" and result["inspections"]:
        lines += ["", "## 优先核查的路线",inspection_summary(net,settings,result)]
    return lines


def _existing_summary(result):
    return (f"已有门店覆盖 {result['existing']} / {result['total']} 条路线，"
            "新增覆盖 0 条，新增月租 0 元。")


def _investment_line(f):
    if f.get("investment") is None:
        return f"{f['id']} 店待补充装修、设备、加盟与转让费用。"
    cash = "待补充押金" if f["capital"] is None else _money(f["capital"]) + " 元"
    period = f"{f['payback'][1]:g} 个月" if f["payback"][1] is not None else "无法回本"
    roi = f"{f['annualRoi'][1]:g}%" if f["annualRoi"][1] is not None else "不适用"
    risk = "订单减少 20% 后亏损。" if f["conservative"] < 0 else ""
    full = "待补充" if f.get("fullCash") is None else _money(f["fullCash"]) + " 元"
    return (f"{f['id']} 店基础启动资金 {cash}，完整开店资金 {full}，基准月结余 {_money(f['base'])} 元，"
            f"回本期 {period}，静态年回报率 {roi}。{risk}")


def respond(text, net, s, r, patch, focus=None):
    b=selected(s, r)
    second=r.get("alternatives",{}).get("runnerUp", r["second"] if b==r["best"] else r["best"])
    profile = profile_for(net.industry,net.customProfile)
    first=(f"建议先考察 {pair(b)}，合计月租 {_money(b['rent'])} 元，可新增覆盖 {b['gain']} 条顺路样本。"
           if b["ids"] else "当前条件下建议暂缓开店。请核查预算、可用出口及门店覆盖。")
    if not s.count:
        first = "暂不新增门店。" + _existing_summary(r)
    elif patch:
        first=f"按最多 {s.count} 家、月租预算 {_money(s.budget)} 元、绕行 {s.limit} 秒重新测算。"+first
    if re.search("盈利优先|最赚钱|盈利推荐", text):
        return profit_summary(r)
    if re.search("回本|投资回报|启动资金|经营风险|对比铺位|比较铺位", text):
        ids = re.findall(r"(?<![A-Z0-9])([A-T])(?![A-Z0-9]|口)", _normalize(text)) or b["ids"]
        rows = [f for f in r["finance"] if not ids or f["id"] in ids]
        return "".join(map(_investment_line, rows)) or "请先在铺位对比中补充经营资料。"
    if not patch and re.search("为什么|为何|没选|同价|没入选|排序依据|推荐理由", text) and not re.search("最近|离地铁近|离站近", text):
        target = _candidate(_normalize(text), net)
        return first + decision_reason(s, r, site_id=target.id if target else focus)
    if re.search("风险|实勘|为什么选|临界|核查|会变|复核|优先查|推翻|排队",text):
        target = _candidate(_normalize(text),net)
        note = inspection_summary(net,s,r,target.id if target else None)
        if note:
            return first + note
    if re.search("缺口|未覆盖|盲区|补点",text):
        return (first if patch else "") + _describe_gap(net, r)
    if re.search("双方案|综合|覆盖优先|两套方案",text):
        if not s.count:
            return first + "两种策略都按已有门店计算。"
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
    if patch.keys() & {"exclude", "closed", "count", "limit", "budget", "weights"}:
        return first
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
        return first + decision_reason(s, r) + _compare(b, second, s)
    base=r["baseline"]
    return first+f"按单店排名选 {pair(base)} 可新增 {base['gain']} 条。组合计算会扣除已被老店覆盖的路线，同一条路线只计一次。"


def report(net, s, r):
    b=selected(s, r)
    alternative=r.get("alternatives",{}).get("runnerUp", r["second"] if b["ids"]==r["best"]["ids"] else r["best"])
    lines=[
        "# 顺路开店 · 扩店决策书", "",
        ("杭州钱江新城 · 合成案例，仅供演示" if net.source=="demo" else "在线会话 · 仅导出经营假设与复核清单，地图证据请在原应用查看"),
        "", "## 判断条件", f"业态为{profile_for(net.industry,net.customProfile)['name']}，当前采用{STRATEGIES[s.strategy]}方案。",
        f"最多新增 {s.count} 家，租金总预算 {_money(s.budget)} 元/月，额外耗时上限 {s.limit} 秒。",
        f"客单价 {s.price:g} 元，单均变动成本 {s.variable:g} 元，每店月固定成本（不含租金）{s.fixed:g} 元，月营业 {s.days} 日，日订单假设 {s.orders} 单。",
    ]
    if s.strategy == "profit":
        lines += ["", "## 盈利优先", profit_summary(r),
                  "优先比较稳定月结余，同额时依次比较各店资金缺口合计、回本期、加权覆盖、租金和绕行。"]
    lines += ["","## 双方案对照",f"覆盖优先 {pair(r['best'])}，综合权衡 {pair(r['balanced'])}。",
              "覆盖、配套、竞争的有效权重比为 " + " / ".join(map(str,r["context"]["weights"])) + "。", *r["context"]["notes"]]
    if not s.count and net.source=="live":
        lines.append("开店上限为 0 家，仅评估已有门店。新增覆盖 0 条，新增月租 0 元。")
    if net.source=="demo":
        lines += [respond("双方案",net,s,r,{}),respond("配套",net,s,r,{}),
                  "", "## 未覆盖路线与扩店假设", _describe_gap(net, r)]
        lines += ["","## 建议与对照",respond("备选",net,s,r,{}),
                  f"老店已覆盖 {r['existing']}/{r['total']} 条样本。与老店重合 {b['overlap']} 条，新店彼此重复 {b['duplicate']} 条。存在信息缺口的样本共 {r['uncertain']} 条。",
                  "","| 方法 | 组合 | 新增样本 | 月租（元） |","|---|---|---:|---:|"]
        for m in r["methods"]:
            lines.append(f"| {m['label']} | {pair(m)} | {m['gain']} | {_money(m['rent'])} |")
        lines.append(f"| 综合权衡 | {pair(r['balanced'])} | {r['balanced']['gain']} | {_money(r['balanced']['rent'])} |")
        if r["profit"]["ids"]:
            row = r["profit"]
            lines.append(f"| 盈利优先 | {pair(row)} | {row['gain']} | {_money(row['rent'])} |")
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
    if s.business:
        lines += ["", "## 单店投入与静态回本", "分店经营参数优先。押金计入启动资金，不计入一次性投入。"]
        lines += ["- " + _investment_line(f) for f in r["finance"] if f["id"] in s.business]
    lines += _field_lines(net,s,r)
    lines+=["","## 现场核验","- 走一遍直达和经过铺位的目标路线，计时并检查门禁、过街和垂直交通。",
            "- 记录分时段人流、排队长度及门头能见度，核验订单假设。","- 确认房源、租约、转让费、装修成本及物业费后复算。",
            "","样本覆盖不能推导实际客流或营业收入。结果仅用于筛选待考察位置。"]
    return "\n".join(lines)+"\n"

