"""Opt-in account storage. Existing single-device projects never enter this database on startup."""
from __future__ import annotations

from collections import defaultdict, deque
from contextlib import contextmanager
from hashlib import scrypt, sha256
import json
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time
from datetime import date
from typing import Literal, get_args
from unicodedata import normalize
from urllib.parse import unquote

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from starlette.concurrency import run_in_threadpool

from urllib.parse import urlsplit

from .models import Industry, CustomProfile

router = APIRouter(prefix="/api/team")
COOKIE = "shunlu_team"
SESSION_TTL = 7 * 86400
PHOTO_LIMIT = 2 * 1024 * 1024
PACK_LIMIT = 64 * 1024 * 1024
ID = re.compile(r"[a-f0-9]{32}")
_lock = threading.Lock()
_attempts = defaultdict(deque)
_hash_slots = threading.BoundedSemaphore(3)

SCHEMA = """
CREATE TABLE IF NOT EXISTS account(
 id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, verifier BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS session(
 token TEXT PRIMARY KEY, account INTEGER REFERENCES account ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS project(
 id TEXT PRIMARY KEY, owner INTEGER REFERENCES account, name TEXT NOT NULL, version INTEGER NOT NULL,
 updated INTEGER NOT NULL, body TEXT NOT NULL, photos INTEGER NOT NULL, contacts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS member(
 project TEXT REFERENCES project ON DELETE CASCADE, account INTEGER REFERENCES account ON DELETE CASCADE,
 role TEXT NOT NULL, PRIMARY KEY(project,account));
CREATE INDEX IF NOT EXISTS membership ON member(account);
CREATE TABLE IF NOT EXISTS photo(
 project TEXT REFERENCES project ON DELETE CASCADE, key TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY(project,key));
CREATE TABLE IF NOT EXISTS upload(
 account INTEGER REFERENCES account ON DELETE CASCADE, key TEXT NOT NULL, data BLOB NOT NULL,
 expires INTEGER NOT NULL, PRIMARY KEY(account,key));
"""


def directory():
    root = Path(__file__).resolve().parents[1]
    return Path(os.getenv("SHUNLU_DATA_DIR", "").strip() or root / "data")


@contextmanager
def database():
    if os.getenv("SHUNLU_TEAM", "1") == "0":
        raise HTTPException(503, "此站点暂未开启团队服务")
    path = directory() / "team.sqlite3"
    db = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        db = sqlite3.connect(path, timeout=8)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        if not db.execute("PRAGMA user_version").fetchone()[0]:
            with _lock:
                db.executescript(SCHEMA)
                db.execute("PRAGMA user_version=1")
                if os.name != 'nt':
                    path.chmod(0o600)
        with db:
            yield db
    except (OSError, sqlite3.Error) as e:
        raise HTTPException(503, "协作数据库不可用，请检查数据目录及剩余空间") from e
    finally:
        if db is not None:
            db.close()


def throttle(request: Request):
    key = (str(directory()), request.client.host if request.client else "local")
    now = time.monotonic()
    with _lock:
        if len(_attempts) > 1024:
            for k in list(_attempts):
                if not _attempts[k] or _attempts[k][-1] < now-60:
                    del _attempts[k]
        log = _attempts[key]
        while log and log[0] < now-60:
            log.popleft()
        if len(log) >= 18:
            raise HTTPException(429, "操作过于频繁，请一分钟后再试")
        log.append(now)


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Credentials(Input):
    username: str = Field(min_length=3, max_length=40)
    password: SecretStr = Field(min_length=8, max_length=128)
    code: SecretStr | None = Field(default=None, max_length=128)


def account_name(raw: str):
    name = normalize("NFKC",raw).strip().casefold()
    if not re.fullmatch(r"[\w.-]{3,40}", name):
        raise HTTPException(422,"账号使用 3 至 40 个汉字、字母、数字、点、下划线或短横线")
    return name


def verifier(secret: SecretStr, salt: bytes):
    with _hash_slots:
        return scrypt(secret.get_secret_value().encode(), salt=salt,n=2**14,r=8,p=2,maxmem=64*1024*1024)


def session_key(request:Request):
    return sha256(request.cookies.get(COOKIE,"").encode()).hexdigest()


def current(request:Request):
    if not request.cookies.get(COOKIE):
        raise HTTPException(401,"请先登录本站账号")
    with database() as db:
        row = db.execute("""SELECT a.id, a.name FROM session s JOIN account a ON s.account=a.id
                          WHERE s.token=? AND s.expires>?""",(session_key(request),time.time())).fetchone()
        if not row:
            raise HTTPException(401,"登录已失效，请重新登录")
        expected=request.headers.get("x-team-account")
        if expected is not None and unquote(expected)!=row["name"]:
            raise HTTPException(401,"当前账号已变化，请重新登录")
        return row["id"]


def start_session(db, account, name, request, response):
    token = secrets.token_urlsafe(32)
    db.execute("DELETE FROM session WHERE expires<=? OR token=?", (time.time(),session_key(request)))
    db.execute("INSERT INTO session VALUES(?,?,?)",(sha256(token.encode()).hexdigest(),account,int(time.time())+SESSION_TTL))
    response.set_cookie(COOKIE,token,path="/api/team",max_age=SESSION_TTL,httponly=True,
                        secure=request.url.scheme=='https',samesite="strict")
    return {"username":name}


@router.post("/register")
def register(body:Credentials,request:Request,response:Response):
    throttle(request)
    invite = os.getenv("SHUNLU_SIGNUP_CODE","")
    if invite and not secrets.compare_digest(invite.encode(),(body.code.get_secret_value() if body.code else "").encode()):
        raise HTTPException(403,"请向网站管理员获取有效的注册邀请码")
    name = account_name(body.username)
    salt = secrets.token_bytes(16)
    digest = verifier(body.password,salt)
    with database() as db:
        try:
            account = db.execute("INSERT INTO account(name,salt,verifier) VALUES(?,?,?)",(name,salt,digest)).lastrowid
        except sqlite3.IntegrityError:
            raise HTTPException(409,"此账号已注册，请登录或换一个账号")
        return start_session(db,account,name,request,response)


@router.post("/login")
def login(body:Credentials,request:Request,response:Response):
    throttle(request)
    name = account_name(body.username)
    with database() as db:
        row = db.execute("SELECT * FROM account WHERE name=?",(name,)).fetchone()
        digest = verifier(body.password,row["salt"] if row else secrets.token_bytes(16))
        if not row or not secrets.compare_digest(row["verifier"],digest):
            raise HTTPException(401,"账号或密码不正确")
        return start_session(db,row["id"],name,request,response)


@router.get("/me")
def me(uid:int=Depends(current)):
    with database() as db:
        return {"username":db.execute("SELECT name FROM account WHERE id=?",(uid,)).fetchone()[0]}


@router.post("/logout")
def logout(request:Request,response:Response):
    from . import webdav
    key = session_key(request)
    webdav.forget(key)
    with database() as db:
        db.execute("DELETE FROM session WHERE token=?",(key,))
    response.delete_cookie(COOKIE,path="/api/team")
    return {"ok":True}


class Submission(Input):
    project: dict
    version: int | None = Field(default=None,ge=1)
    photos: bool = False
    contacts: bool = False
    keepScope: bool | Literal["photos","contacts"] = False


class Grant(Input):
    username: str = Field(min_length=3,max_length=40)
    role: Literal['editor','viewer','remove']


def invalid():
    raise HTTPException(422,"项目格式错误。请在工作台检查资料，仅同步实勘项目")


def fields(data, names, complex_keys=()):
    if not isinstance(data,dict) or set(data).difference(names.split(),complex_keys):
        invalid()
    for k,v in data.items():
        if k not in complex_keys and (isinstance(v,(list,dict)) or isinstance(v,float) and not math.isfinite(v)
                                      or isinstance(v,str) and len(v)>800):
            invalid()


def check_text(value, limit=100):
    if (not isinstance(value,str) or not value.strip() or len(value.encode('utf-16-le','surrogatepass'))>limit*2
            or re.search(r"[\x00-\x1f\ud800-\udfff]",value)):
        invalid()


def number(value, high=10**9, low=0, digits=2):
    if (type(value) not in (int,float) or not low<=value<=high or round(value,digits)!=value):
        invalid()


def check_date(value):
    try:
        if date.fromisoformat(value).isoformat()!=value:
            invalid()
    except (TypeError,ValueError):
        invalid()


def check_month(value):
    if not isinstance(value,str) or not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])",value):
        invalid()


def once(seen,key):
    if key in seen:
        invalid()
    seen.add(key)


OPS={"orders":(10**6,0,0),"price":(10**6,),"variable":(10**6,),"days":(31,1,0),"fixed":()}
SHOP_AMOUNTS={**OPS,"area":(10**6,.01),"lease":(1200,1,0),"waiting":(3600,0,0),"rivals":(10000,0,0),"walkSeconds":(86400,0,0),
              "lng":(180,-180,9),"lat":(90,-90,9),"loss":(100,),
              "passers":(10**9,0,0),"delivery":(10**6,0,0),"targetNet":(10**12,),"rentMonths":(1200,1,0)}
OPTIONAL_LABELS={"address":160,"payment":64,"contact":64,"phone":64,"source":100,"note":160,
                 "brand":160,"branchId":80,"hours":160,"period":160,"product":160,"review":160,
                 "walkPath":120,"walkDate":10,"walkSource":100}


def survey_key(row):
    """Mirror competitorIdentity.ts without rewriting the submitted labels."""
    def normal(text):
        # ECMAScript whitespace includes the byte-order mark, but excludes NEL.
        spaces = r"[\t-\r \xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]"
        return re.sub(spaces, "", normalize("NFKC", text)).lower()

    branch = normal(row.get("branchId", ""))
    competitor = ("b", branch) if branch else ("n", normal(row["name"]))
    period = normal(row.get("period", ""))
    times = re.fullmatch(r"([0-9]{1,2}):([0-9]{2})[-–—~至]([0-9]{1,2}):([0-9]{2})", period)
    if times:
        h1, m1, h2, m2 = map(int, times.groups())
        if m1 < 60 and m2 < 60 and h1*60+m1 < h2*60+m2 <= 1440:
            period = f"{h1:02}:{m1:02}-{h2:02}:{m2:02}"
    return row["id"], competitor, row["date"], period, normal(row.get("product", ""))


def check_public_link(value):
    check_text(value,600)
    try:
        link=urlsplit(value)
        if link.scheme not in ("http","https") or not link.hostname or link.username or link.password:
            invalid()
    except ValueError:
        invalid()


def validate_rows(p):
    """Check desktop import invariants before publishing a new team version."""
    if p["industry"] not in get_args(Industry):
        invalid()
    for key,limit in (("name",120),("city",80),("area",160),("summary",400)):
        if key in p:
            check_text(p[key],limit)
    number(p.get("updated"),8640000000000000,0,0)
    number(p.get("budget"))
    number(p.get("count"),4,0,0)
    number(p.get("limit"),3600,0,0)
    for k,bounds in OPS.items():
        number(p["ops"].get(k),*bounds)
    goals={"cash":(2*10**10,),"months":(1200,1,0),"minFlow":(999999,0,0),"maxRivals":(10000,0,0)}
    for k,v in p["goals"].items():
        if k=="strictPayback":
            if type(v) is not bool or (v and "months" not in p["goals"]):
                invalid()
        else:
            number(v,*goals[k])

    if "reviewDays" in p:
        number(p["reviewDays"],365,1,0)
    market_keys, scopes = set(), set()
    today = date.today().isoformat()
    for row in p["markets"]:
        once(market_keys,row["id"])
        check_text(row.get("source"))
        check_text(row.get("scope"))
        check_date(row.get("date"))
        if "people" in row or "period" in row:
            check_text(row.get("period"),80)
        if any(k in row for k in ("planName","planKind","planStage","expectedOn")):
            check_text(row.get("planName"),120)
            if (row.get("planKind") not in ("轨道交通","住宅小区","商业综合体","其他")
                    or row.get("planStage") not in ("规划中","建设中","已落地","已延期","已取消")
                    or row["date"] > today):
                invalid()
            if "expectedOn" in row:
                check_date(row["expectedOn"])
        once(scopes,tuple(row.get(k,"").strip() for k in ("scope","date","source","period","planName","planKind")))
        if "verified" in row and type(row["verified"]) is not bool:
            invalid()
        if "sourceUrl" in row:
            check_public_link(row["sourceUrl"])
        if "amenities" in row:
            check_text(row["amenities"],300)
        extra=row.get("extra",[])
        if not isinstance(extra,list) or len(extra)>20:
            invalid()
        names=set()
        for item in extra:
            fields(item,"name unit value")
            check_text(item.get("name"),32)
            once(names,item["name"])
            check_text(item.get("unit"),16)
            number(item.get("value"),10**12,-10**12,4)
        if not extra and not any(k in row for k in ("people","spend","residents","workers","amenities","planName")):
            invalid()
        for key in ("people","residents","workers"):
            if key in row:
                number(row[key],10**9,0,0)
        if "spend" in row:
            number(row["spend"],10**6)
    leads=set()
    for lead in p["listings"]:
        once(leads,lead["id"])
        for k,size in (("name",100),("city",80),("district",100),("source",100)):
            check_text(lead.get(k),size)
        check_date(lead.get("date"))
        if "validUntil" in lead:
            check_date(lead["validUntil"])
        if "sourceUrl" in lead:
            check_public_link(lead["sourceUrl"])
        if lead.get("availability","unknown") not in ("available","unavailable","unknown","leased","expired"):
            invalid()
        for k in ("rent","area","lease","transfer"):
            if k in lead:
                number(lead[k],*SHOP_AMOUNTS.get(k,()))
        for k in ("address","payment"):
            if k in lead:
                check_text(lead[k],OPTIONAL_LABELS[k])
    shops,locations,keys,profiles,launches,months,surveys=set(),set(),set(),set(),set(),set(),set()
    for s in p["shops"]:
        once(shops,s["id"])
        walk = {"walkSeconds","walkPath","walkDate","walkSource"}
        if walk.intersection(s):
            if not walk.issubset(s):
                invalid()
            check_date(s["walkDate"])
        if "checks" in s:
            checks=s["checks"]
            allowed="title use fire license power drain exhaust cold pharmacy".split()
            fields(checks,"",allowed)
            for check in checks.values():
                fields(check,"date status note")
                if check.get("status") not in ("pending","passed","failed","exempt"):
                    invalid()
                check_date(check.get("date"))
                if "note" in check:
                    check_text(check["note"],160)
        if "preparation" in s:
            progress=s["preparation"]
            fields(progress,"","contract license fitout equipment staff trial review".split())
            for task in progress.values():
                fields(task,"done due")
                if type(task.get("done")) is not bool:
                    invalid()
                if "due" in task:
                    check_date(task["due"])
        if "exitPlan" in s:
            plan=s["exitPlan"]
            amounts="depositRefund prepaidRefund stockResale equipmentResale penalty clearance"
            fields(plan,"month "+amounts)
            number(plan.get("month"),12,1,0)
            for key in amounts.split():
                number(plan.get(key))
        check_text(s.get("name"))
        if s.get("availability","unknown") not in ("available","unavailable","unknown","leased","expired") or ("lng" in s)!=("lat" in s):
            invalid()
        for k,v in s.items():
            if k not in OPTIONAL_LABELS and k not in ("id","name","availability","date","curve","stress","validUntil","sourceUrl","checks","preparation","exitPlan"):
                number(v,*SHOP_AMOUNTS.get(k,()))
        once(locations,(s["name"],s.get("address"),s.get("lng"),s.get("lat")))
    if "applied" in p:
        filters=p["applied"]
        check_date(filters.get("at"))
        if len(filters["ids"])>20 or not set(filters["ids"]).issubset(shops):
            invalid()
        for k,v in filters["rules"].items():
            if k=="maxNeeded":
                number(v,10**15)
            elif k=="maxCapital":
                number(v,2*10**10)
            elif k=="maxPayback":
                number(v,1200,1,0)
            elif type(v) is not bool:
                invalid()

    intervals=defaultdict(set)
    for section in ("shops","flow","visits","quotes","audience","surveys","launches","actuals"):
        for r in p[section]:
            code=r["id"]
            if section=="flow" and r.get("kind")=="origin":
                if not re.fullmatch(r"[MT][0-9]{1,3}",code):
                    invalid()
            elif code not in shops:
                invalid()
            for k,v in r.items():
                if k in OPTIONAL_LABELS:
                    check_text(v,OPTIONAL_LABELS[k])
            if section in ("flow","visits","audience","surveys"):
                check_text(r.get("source"))
                check_date(r.get("date"))
            elif "date" in r:
                check_date(r["date"])
            if "stress" in r:
                a = r["stress"]
                fields(a,"from labor rentRise unitRise tax")
                number(a.get("from"),12,1,0)
                number(a.get("labor"))
                for k in ("rentRise","unitRise","tax"):
                    number(a.get(k),100 if k=="tax" else 300)
            if "validUntil" in r:
                check_date(r["validUntil"])
            if "sourceUrl" in r:
                check_public_link(r["sourceUrl"])
            if "curve" in r:
                for pct in r["curve"]:
                    number(pct,300)
            if section in ("visits","surveys"):
                key=r.get("key")
                if not isinstance(key,str) or not ID.fullmatch(key):
                    invalid()
                once(keys,key)
            if section in ("flow","visits"):
                if not isinstance(r.get("time"),str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]",r["time"]):
                    invalid()
            if section=="flow":
                if r.get("kind") not in ("shop","origin") or r["time"]>"23:45":
                    invalid()
                number(r.get("people"),999999,0,0)
                start=int(r["time"][:2])*60+int(r["time"][3:])
                occupied=intervals[r["kind"],code,r["date"]]
                if any(i in occupied for i in range(start-14,start+15)):
                    invalid()
                occupied.add(start)
            elif section=="visits":
                if "waiting" in r:
                    number(r["waiting"],3600,0,0)
                if "position" in r:
                    pos=r["position"]
                    number(pos.get("lng"),180,-180,9)
                    number(pos.get("lat"),90,-90,9)
                    number(pos.get("accuracy"),10**8)
            elif section=="surveys":
                check_text(r.get("name"))
                if "status" in r and r["status"] not in ("营业中","暂停营业","已停业","待核实"):
                    invalid()
                if "sales" in r and "period" not in r:
                    invalid()
                for k in ("rating","price","queue","distance","sales"):
                    if k in r:
                        number(r[k],5 if k=="rating" else 10**8,0,2 if k in ("price","rating") else 0)
                once(surveys,survey_key(r))
            elif section=="quotes":
                if r.get("availability","unknown") not in ("available","unavailable","unknown","leased","expired"):
                    invalid()
                number(r.get("rent"))
            elif section=="audience":
                once(profiles,code)
                if "sampleSize" in r:
                    number(r["sampleSize"],10**7,1,0)
                if "period" in r:
                    check_text(r["period"],100)
                if "spend" in r:
                    number(r["spend"],10**6)
                if not any(k in r for k in ("spend","young","office")):
                    invalid()
                for group in (("young","adult","middle","senior"),("office","resident","student","visitor")):
                    if any(k in r for k in group):
                        for k in group:
                            number(r.get(k),100)
                        if sum(round(r[k]*100) for k in group)!=10000:
                            invalid()
            elif section=="launches":
                once(launches,code)
                check_month(r.get("start"))
                if "lockedOn" in r:
                    check_date(r["lockedOn"])
                if "curve" not in r:
                    invalid()
                for k,bounds in OPS.items():
                    number(r.get(k),*bounds)
                number(r.get("rent"))
                number(r.get("investment"),5*10**9)
                number(r.get("loss"),100)
            elif section=="actuals":
                check_month(r.get("month"))
                once(months,(code,r["month"]))
                number(r.get("orders"),31000000,0,0)
                number(r.get("days"),31,0,0)
                number(r.get("revenue"),10**12)
                number(r.get("cost"),10**12)
                if "profit" in r:
                    number(r["profit"],10**12,-10**12)
                if r["days"]==0 and (r["orders"] or r["revenue"]):
                    invalid()


def check_selection(v, area):
    fields(v, "group budget district minArea maxArea investment comparedOn budgetOrigin priority", ("areas",))
    if "priority" in v and v["priority"] not in ("profit","payback","downside"):
        invalid()
    if "district" in v:
        check_text(v["district"],40)
    if "comparedOn" in v:
        check_date(v["comparedOn"])
    if "investment" in v:
        number(v["investment"],2*10**10)
    if "budgetOrigin" in v and v["budgetOrigin"] not in ("guidance","entered"):
        invalid()
    for key in ("minArea","maxArea"):
        if key in v:
            number(v[key],10**6,0.01)
    if v.get("minArea",0)>v.get("maxArea",10**6):
        invalid()
    if "budget" in v:
        number(v["budget"])
    rows = v.get("areas")
    if (not isinstance(v.get("group"),str) or not ID.fullmatch(v["group"]) or
            not isinstance(rows,list) or not 1 <= len(rows) <= 3):
        invalid()
    seen = set()
    for row in rows:
        fields(row, "name source date count rent leadSource leadDate people period spend residents workers "
                    "verified stops destinations rivals mapDate anchor")
        check_text(row.get("name"),80)
        once(seen, row["name"].strip())
        check_date(row.get("date"))
        check_text(row.get("source"))
        for k in ("count","people","workers","residents","stops","destinations","rivals"):
            if k in row:
                number(row[k],10**9,0,0)
        if "verified" in row and type(row["verified"]) is not bool:
            invalid()
        if "rent" in row:
            number(row["rent"])
        if "spend" in row:
            number(row["spend"],10**6)
        if "people" in row and "period" not in row:
            invalid()
        for k in ("period","leadSource","anchor"):
            if k in row:
                check_text(row[k])
        for k in ("mapDate","leadDate"):
            if k in row:
                check_date(row[k])
    if not isinstance(area, str) or area not in seen:
        invalid()


def clean(body:Submission):
    p = body.project
    allowed = "id name city area industry demo updated budget count limit summary reviewDays"
    sections={
        "markets":(1000,"id scope date source period residents workers spend people amenities verified sourceUrl "
                        "planName planKind planStage expectedOn",("extra",)),
        "listings":(1000,"id name city district address date source sourceUrl availability rent lease area payment validUntil transfer",()),
        "shops":(20,"id name address availability rent area lease lng lat source date note rivals waiting payment "
                    "contact phone price orders variable days fixed renovation equipment franchise transfer deposit "
                    "stock prepaid promotion reserve loss validUntil sourceUrl passers delivery targetNet rentMonths "
                    "walkSeconds walkPath walkDate walkSource",('curve','stress','checks','preparation','exitPlan')),
        "visits":(2000,"key id date time note source waiting",('photos','position','assessments')),
        "flow":(5000,"kind id date time people source",()),
        "audience":(20,"id spend date source young adult middle senior office resident student visitor sampleSize period",()),
        "quotes":(5000,"id rent date source payment validUntil sourceUrl availability",()),
        "surveys":(2000,"id key name branchId date source brand distance rating hours price queue sales period note product review status",()),
        "actuals":(2400,"id month days orders revenue cost profit",()),
        "launches":(20,"id start lockedOn rent orders price variable days fixed loss investment",('curve','stress')),
    }
    fields(p,allowed,(*sections,"ops","goals","applied","customProfile","selection"))
    if "selection" in p:
        check_selection(p["selection"],p.get("area"))
    if "customProfile" in p:
        try:
            p["customProfile"] = CustomProfile.model_validate(p["customProfile"]).model_dump()
        except ValueError:
            invalid()
    if (p.get("demo") is not False or not isinstance(p.get('id'),str) or not ID.fullmatch(p["id"])
        or any(not isinstance(p.get(k),str) or not p[k].strip() or len(p[k])>n
               for k,n in [('name',120),('area',160),('city',80),('industry',24)])):
        invalid()
    fields(p.get("ops"),"orders days price variable fixed")
    fields(p.get("goals"),"months cash minFlow maxRivals strictPayback")
    if "applied" in p:
        a=p["applied"]
        fields(a,"at",("rules","ids"))
        fields(a.get("rules"),"availableOnly fullCapital weighted profit maxPayback maxCapital maxNeeded")
        if not isinstance(a.get("ids"),list) or any(not isinstance(x,str) for x in a["ids"]):
            invalid()
    for name,(limit,props,complex_keys) in sections.items():
        rows=p.setdefault(name,[])
        if not isinstance(rows,list) or len(rows)>limit:
            invalid()
        for row in rows:
            fields(row,props,complex_keys)
            if not isinstance(row.get("id"),str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,23}",row['id']):
                invalid()
            if "curve" in row and (not isinstance(row['curve'],list) or len(row['curve'])!=12
                                  or any(type(x) not in (float,int) or not 0<=x<=300 for x in row['curve'])):
                invalid()
    for shop in p["shops"]:
        if not body.contacts:
            shop.pop('contact',None)
            shop.pop('phone',None)
    for visit in p["visits"]:
        if 'position' in visit:
            fields(visit['position'],"lng lat accuracy")
        notes = visit.get("assessments", [])
        if not isinstance(notes,list) or len(notes)>9:
            invalid()
        seen=set()
        for row in notes:
            fields(row,"photo ai visibility sign obstructions access frontage retake")
            if (type(row.get("photo")) is not int or not 0<=row["photo"]<=8
                    or type(row.get("ai")) is not bool or (row["ai"] and not row["photo"]) or len(row)<3):
                invalid()
            once(seen,row["photo"])
            for k in set(row)-{"photo","ai"}:
                check_text(row[k],120)
        files = visit.get('photos')
        if not isinstance(files,list) or len(files)>8 or any(not isinstance(x,str) or not ID.fullmatch(x) for x in files):
            invalid()
        if len(set(files))!=len(files):
            invalid()
        if not body.photos:
            visit['photos']=[]
    validate_rows(p)
    return p


def access(db,pid,uid,level='viewer'):
    row=db.execute("""SELECT p.*,m.role,a.name AS username FROM project p
                   JOIN member m ON m.project=p.id JOIN account a ON a.id=p.owner
                   WHERE p.id=? AND m.account=?""",(pid,uid)).fetchone()
    if not row:
        raise HTTPException(404,"找不到项目或已取消共享")
    if (level=='owner' and row['role']!='owner') or (level=='editor' and row['role']=='viewer'):
        raise HTTPException(403,"当前账号没有此操作权限")
    return row


def info(row):
    return dict(id=row["id"],name=row["name"],owner=row["username"],version=row["version"],
                role=row["role"],updated=row["updated"],photos=bool(row["photos"]),contacts=bool(row["contacts"]))


def stage(uid,key,data):
    with database() as db:
        db.execute("DELETE FROM upload WHERE expires<?",(time.time(),))
        used=db.execute("SELECT COALESCE(SUM(length(data)),0) FROM upload WHERE account=? AND key<>?",(uid,key)).fetchone()[0]
        if used+len(data)>PACK_LIMIT:
            raise HTTPException(413,"暂存照片过多，请稍后重试")
        db.execute("INSERT OR REPLACE INTO upload VALUES(?,?,?,?)",(uid,key,data,int(time.time())+1200))
    return {"key":key}


@router.put("/uploads/{key}")
async def upload(key:str,request:Request,uid:int=Depends(current)):
    if not ID.fullmatch(key):
        invalid()
    data=await request.body()
    if len(data)>PHOTO_LIMIT or not data.startswith(b'\xff\xd8\xff') or not data.endswith(b'\xff\xd9'):
        raise HTTPException(422,"请提交 2 MB 以内的 JPEG 实勘照片")
    return await run_in_threadpool(stage,uid,key,data)


def store_photos(db,pid,uid,p,body_size):
    keep={key for row in p["visits"] for key in row["photos"]}
    old={row[0]:row[1] for row in db.execute("SELECT key,length(data) FROM photo WHERE project=?",(pid,))}
    for key in old.keys()-keep:
        db.execute("DELETE FROM photo WHERE project=? AND key=?",(pid,key))
    size = body_size
    for key in keep:
        if key in old:
            size+=old[key]
        else:
            staged=db.execute("SELECT data FROM upload WHERE account=? AND key=? AND expires>?",(uid,key,time.time())).fetchone()
            if not staged:
                raise HTTPException(422,"照片未上传或已过期，请重新同步")
            size+=len(staged[0])
            db.execute("INSERT INTO photo VALUES(?,?,?)",(pid,key,staged[0]))
        db.execute("DELETE FROM upload WHERE account=? AND key=?",(uid,key))
        if size>PACK_LIMIT:
            raise HTTPException(413,"单项目资料及照片合计不得超过 64 MB")


def save(db,pid,uid,body,create):
    db.execute("BEGIN IMMEDIATE")
    now=int(time.time()*1000)
    p=clean(body)
    if create:
        if db.execute("SELECT count(*) FROM project WHERE owner=?",(uid,)).fetchone()[0]>=100:
            raise HTTPException(409,"每个账号最多保留 100 个在线项目")
        db.execute("INSERT INTO project VALUES(?,?,?,0,?,'{}',0,0)",(pid,uid,p["name"],now))
        db.execute("INSERT INTO member VALUES(?,?,'owner')",(pid,uid))
    else:
        current_row=access(db,pid,uid,"editor")
        if current_row['version']!=body.version:
            raise HTTPException(409,"服务器已有新版本，请先核对冲突")
        if current_row['role']=='editor' or body.keepScope:
            old=json.loads(current_row['body'])
            # Only an owner can change disclosure settings. Preserve the owner's private
            # fields when an editor submits a version with those options turned off.
            for flag,section,key,props in (
                ('contacts','shops','id',('contact','phone')),('photos','visits','key',('photos',))):
                if current_row['role']=='owner' and body.keepScope is not True and body.keepScope!=flag:
                    continue
                enabled=bool(current_row[flag])
                if getattr(body,flag) and not enabled:
                    raise HTTPException(403,"项目所有者未开启此类资料共享")
                if enabled and not getattr(body,flag):
                    records={r[key]:r for r in old[section] if key in r}
                    for r in p[section]:
                        prior=records.get(r.get(key),{})
                        if prior.get('id')!=r['id']:
                            continue
                        for col in props:
                            if col in prior:
                                r[col]=prior[col]
                setattr(body,flag,enabled)
    try:
        raw=json.dumps(p,ensure_ascii=False,allow_nan=False,separators=(',',':'))
        size=len(raw.encode())
    except (TypeError,ValueError,UnicodeError):
        invalid()
    if size>8*1024*1024:
        raise HTTPException(413,"项目资料超过 8 MB")
    db.execute("UPDATE project SET name=?,body=?,updated=?,version=version+1,photos=?,contacts=? WHERE id=?",
               (p['name'],raw,now,body.photos,body.contacts,pid))
    store_photos(db,pid,uid,p,size)
    return info(access(db,pid,uid))


@router.get("/projects")
def projects(uid:int=Depends(current)):
    with database() as db:
        return [info(row) for row in db.execute("""SELECT p.id,p.name,p.version,p.updated,p.photos,p.contacts,
          m.role,a.name AS username FROM member m JOIN project p ON p.id=m.project
          JOIN account a ON a.id=p.owner WHERE m.account=? ORDER BY p.updated DESC""",(uid,))]


@router.post("/projects")
def create_project(body:Submission,uid:int=Depends(current)):
    with database() as db:
        return save(db,secrets.token_hex(16),uid,body,True)


@router.post("/projects/{pid}")
def change_project(pid:str,body:Submission,uid:int=Depends(current)):
    with database() as db:
        return save(db,pid,uid,body,False)


@router.get("/projects/{pid}")
def download(pid:str,uid:int=Depends(current)):
    with database() as db:
        row=access(db,pid,uid)
        return {**info(row),"project":json.loads(row['body'])}


@router.get("/projects/{pid}/photos/{key}")
def photo(pid:str,key:str,uid:int=Depends(current)):
    with database() as db:
        access(db,pid,uid)
        row=db.execute("SELECT data FROM photo WHERE project=? AND key=?",(pid,key)).fetchone()
        if not row:
            raise HTTPException(404,"未找到照片")
        return Response(row[0],media_type="image/jpeg")


def list_members(db,pid):
    return [dict(username=x[0],role=x[1]) for x in db.execute(
        "SELECT a.name,m.role FROM member m JOIN account a ON a.id=m.account WHERE m.project=? ORDER BY a.name",(pid,))]


@router.get("/projects/{pid}/members")
def members(pid:str,uid:int=Depends(current)):
    with database() as db:
        access(db,pid,uid,"owner")
        return list_members(db,pid)


@router.post("/projects/{pid}/members")
def grant(pid:str,body:Grant,uid:int=Depends(current)):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        access(db,pid,uid,"owner")
        account=db.execute("SELECT id FROM account WHERE name=?",(account_name(body.username),)).fetchone()
        if not account:
            raise HTTPException(404,"该成员需先在本站注册")
        if account[0]==uid:
            raise HTTPException(422,"不能更改所有者本人的权限")
        if body.role=='remove':
            db.execute("DELETE FROM member WHERE project=? AND account=?",(pid,account[0]))
        else:
            db.execute("INSERT OR REPLACE INTO member VALUES(?,?,?)",(pid,account[0],body.role))
        return list_members(db,pid)


@router.delete("/projects/{pid}")
def remove_project(pid:str,uid:int=Depends(current)):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        access(db,pid,uid,'owner')
        db.execute("DELETE FROM project WHERE id=?",(pid,))
    return {"ok":True}
