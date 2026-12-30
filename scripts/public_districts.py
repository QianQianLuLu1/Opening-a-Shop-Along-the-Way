"""Rebuild the offline place-name index from the public data noted in the app.

Usage: python -m scripts.public_districts [--divisions pca-code.json] [--geo CN.zip]
Only names and GeoNames IDs are shipped. A name is not evidence of footfall.
"""
import argparse
import base64
import hashlib
import io
import json
import re
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIVISIONS = "https://registry.npmjs.org/china-division/-/china-division-2.7.0.tgz"
GEO = "https://download.geonames.org/export/dump/CN.zip"
INTEGRITY = "4uUPAT+1WfqDh5jytq7omdCmHNk3j+k76zEG/2IqaGcYB90c2SwcixttcypdsZ3T/9tN1TTpBDoeZn+Yw/qBEA=="


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "ShunluSitePlanner / public place references"}), timeout=60) as f:
        return f.read(75_000_000)


def divisions():
    data = fetch(DIVISIONS)
    if base64.b64encode(hashlib.sha512(data).digest()).decode() != INTEGRITY:
        raise ValueError("区划数据版本不符")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        return tar.extractfile("package/dist/pca-code.json").read()


def build(data, geo):
    areas, codes = {}, {}
    for province in json.loads(data):
        prov = province["name"]
        for item in province["children"]:
            city, code = item["name"], item["code"]
            if "直辖县级" in city:
                for place in item.get("children", []):
                    areas[place["name"].removesuffix("市")] = [prov, []]
                continue
            city = (prov if prov.endswith("市") else city).removesuffix("市")
            codes[code] = city
            names = areas.setdefault(city, [prov, []])[1]
            for place in item.get("children", []):
                name = place["name"]
                if name not in ("市辖区", "城区", "郊区") and len(name) >= 2 and name not in names:
                    names.append(name)
    # Select a small list of named transit landmarks. Do not import GeoNames
    # coordinates (WGS-84) as AMap walking endpoints (GCJ-02).
    stations = {}
    with zipfile.ZipFile(io.BytesIO(geo)) as z:
        for line in z.open("CN.txt"):
            row = line.decode("utf8").split("\t")
            if row[7] not in ("RSTN", "BUSTN", "MTRO"):
                continue
            city = codes.get(row[11]) or {"22":"北京", "28":"天津", "23":"上海", "33":"重庆"}.get(row[10])
            if not city:
                continue
            labels = [s for s in row[3].split(",") if re.fullmatch(r"[\u4e00-\u9fff]{2,20}站", s)]
            if labels:
                stations.setdefault(city, {})[min(labels, key=len)] = int(row[0])
    if len(areas) < 300 or "上城区" not in areas["杭州"][1] or len(stations) < 20:
        raise ValueError("区县或地标索引不完整")
    return {"source": "china-division 2.7.0 · 2023-06-30 / GeoNames CN CC BY 4.0",
            "cities": areas, "stations": stations}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--divisions", type=Path)
    parser.add_argument("--geo", type=Path)
    args = parser.parse_args()
    result = build(args.divisions.read_bytes() if args.divisions else divisions(),
                   args.geo.read_bytes() if args.geo else fetch(GEO))
    path = ROOT / "server" / "selection_places.json"
    path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf8")
    print(len(result["cities"]), sum(len(v[1]) for v in result["cities"].values()), sum(len(v) for v in result["stations"].values()))
