"""Read the entire quoted amount before the general dialogue tokenizer."""
import re
import unicodedata


ADJUST = "提高|增加|上涨|上调|调高|加|涨|提升|降低|减少|下降|下调|调低|缩减|削减|下浮|降|减|少|压缩|砍掉|收紧|缩短|放宽|延长"
KEYS = ("月租总预算|租金预算|总预算|预算|总月租|月租总额|总租金|月租金?|租金?|"
        "客单价?|每单成本|单均变动成本|变动成本|固定成本|固定支出|日均订单|日订单")
MODIFIERS = r"(?:上限|最高|只剩|剩下|只有|仅有|再|为|是|按|改成|调整|改|设|打|调)*"
PRICE_HINT = "请填写完整的非负金额，例如 22,999.99 元或 2.299999 万元。金额精确到分，本次未改变任何条件。"
_DIGITS = str.maketrans("零〇一二两三四五六七八九点", "001223456789.")
_NUM = r"0-9零〇一二两三四五六七八九十百千万亿点."
# Match the full literal, even if it is invalid. Never truncate to a valid
# prefix before deciding what scale (元/千/万) or decimal accuracy was used.
_PRICE = re.compile(
    rf"(?P<head>(?:{KEYS}|报价|房租|谈到){MODIFIERS}(?:{ADJUST})?(?:到|至|为|成)?|"
    rf"(?:降|减|涨|加|便宜|让)(?:到|至)?(?=(?:百分之|[-−负+¥]?[{_NUM}]+(?:元|万|千|成|%|折))))"
    rf"(?P<percent>百分之)?¥?(?P<number>[-−负+]?[{_NUM}]+)(?P<unit>元|%|折|成)?"
)
_SECTION = re.compile(r"(?:([1-9])千)?(?:0?([1-9])百)?(?:0?([1-9])十)?(0?[1-9])?")
_POWERS = {"十": 1, "百": 2, "千": 3, "万": 4, "": 0}
_UNFINISHED = re.compile(
    rf"(?:{KEYS}|报价|房租|谈到){MODIFIERS}(?:{ADJUST})?(?:到|至|为|成|改为|设为|调整为|谈到)"
    r"(?:[-−负+¥])?(?=$|[,;。!、])"
)
_INVALID_TAIL = re.compile(
    rf"(?:到|至|或|或者|[-−~+]|E[+-]?)[{_NUM}]|[KW角分几]|多元|左右|上下|[{_NUM}]"
)


def _section(token, *, minor=False):
    if token.isdecimal():
        # 两万三 follows the existing conversational convention of 23,000.
        # 两万零三 explicitly means 20,003. A bare 两万二三 is ambiguous.
        if minor and len(token) == 1:
            return int(token) * 1000
        if minor and (len(token) > 4 or (len(token) < 4 and not token.startswith("0"))):
            return None
        return int(token)
    match = _SECTION.fullmatch("1" + token if token.startswith("十") else token)
    if not match or not token:
        return None
    thousands, hundreds, tens, ones = match.groups()
    if ones and not tens and not ones.startswith("0"):
        return None  # 两千三 needs an explicit 百 or 零.
    return int(thousands or 0)*1000 + int(hundreds or 0)*100 + int(tens or 0)*10 + int(ones or 0)


def literal_cents(token):
    token = token.translate(_DIGITS)
    if len(token) > 40:
        return None
    plain = re.fullmatch(r"([0-9]+)(?:\.([0-9]+))?([十百千万]?)", token)
    if plain:
        precision = 2 + _POWERS[plain[3]]
        fraction = plain[2] or ""
        if len(fraction) > precision:
            return None
        # Shift the decimal point in text to retain the last cent.
        return int(plain[1] + fraction.ljust(precision, "0"))
    # A fraction may also follow a complete Chinese integer, e.g. 一万零一元
    # written as 一万零一点零五 when an additional five fen are quoted.
    whole, dot, fraction = token.partition(".")
    if dot and (not whole or not whole[-1].isdigit() or not re.fullmatch("[0-9]{1,2}", fraction)):
        return None
    major, separator, rest = whole.partition("万")
    high = _section(major)
    low = _section(rest, minor=True) if rest else 0
    if high is None or low is None:
        return None
    return (high * (10000 if separator else 1) + low) * 100 + int(fraction.ljust(2, "0"))


def money_text(text: str) -> str | None:
    """Canonical yuan text, or None to reject this turn without partial edits."""
    text = re.sub(r"\s+", "", unicodedata.normalize("NFKC", text)).upper()
    if not re.search(rf"{KEYS}|报价|房租|谈到|降|减|涨|加|便宜|让", text):
        return text
    if _UNFINISHED.search(text) or re.search(r"[0-9],{2,}[0-9]", text):
        return None
    for group in re.findall(r"[0-9]+(?:,[0-9]+)+", text):
        if not re.fullmatch(r"[0-9]{1,3}(?:,[0-9]{3})+", group):
            return None
    text = re.sub(r"(?<=[0-9]),(?=[0-9])", "", text)
    out, start = [], 0
    for m in _PRICE.finditer(text):
        cents = literal_cents(m["number"])
        tail = text[m.end():]
        if (cents is None or cents > 100_000_000_000
                or _INVALID_TAIL.match(tail)
                or m["percent"] and m["unit"]):
            return None
        unit = "%" if m["percent"] else m["unit"] or ""
        if not unit and re.search("[千万]", m["number"]):
            unit = "元"
        number = str(cents // 100) if cents % 100 == 0 else f"{cents // 100}.{cents % 100:02d}"
        out.extend((text[start:m.start()], m["head"], number, unit))
        start = m.end()
    return "".join(out) + text[start:]
