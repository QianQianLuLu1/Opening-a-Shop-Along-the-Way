"""Session-only WebDAV backups for authenticated users. No provider credentials in projects."""
from __future__ import annotations

import asyncio
import base64
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import re
import secrets
import socket
import threading
import time
from urllib.parse import quote, unquote, urlsplit
from xml.etree import ElementTree

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import Field, SecretStr
from starlette.concurrency import run_in_threadpool

from .llm_transport import normalize_base_url, _public_ip
from .team import Input, current, session_key, PACK_LIMIT, PHOTO_LIMIT, ID, Submission, clean, throttle

router = APIRouter(prefix="/api/team/dav", dependencies=[Depends(current)])
file_name = re.compile(r"shunlu-[0-9]{8}-[0-9]{6}-[a-f0-9]{12}\.shunlu")
PROPS = b'<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/></D:prop></D:propfind>'
_sessions = {}
_lock = threading.Lock()
_slots = asyncio.Semaphore(4)


class Config(Input):
    url: str = Field(min_length=1,max_length=2048)
    user: str = Field(min_length=1,max_length=180)
    password: SecretStr = Field(min_length=1,max_length=1024)
    folder: str = Field(default="Shunlu",min_length=1,max_length=100)


class Restore(Input):
    name: str = Field(max_length=80)


@dataclass
class Connection:
    base:str
    folder:str
    user:str
    password:SecretStr
    expires:float
    # A device must not silently switch its automatic backups to a new destination.
    revision:str


def forget(key):
    with _lock:
        _sessions.pop(key,None)


def get(request):
    now=time.monotonic()
    with _lock:
        for k,conn in list(_sessions.items()):
            if conn.expires<=now:
                del _sessions[k]
        conn=_sessions.get(session_key(request))
    if not conn:
        raise HTTPException(409,"云盘未连接或授权已过期，请重新连接")
    rev=request.headers.get("x-dav-revision")
    if rev is not None and rev!=conn.revision:
        raise HTTPException(409,"云盘配置已变化，请重新选择备份位置")
    return conn


async def transport(method,url,user,password,headers=None,data=None,limit=1048576):
    """Pin DNS resolution and TLS host; never forward a Basic header on redirect."""
    target=httpx.URL(url)
    host=target.raw_host.decode("ascii")
    async with _slots, asyncio.timeout(110):
        addresses=await asyncio.get_running_loop().getaddrinfo(host,target.port or 443,type=socket.SOCK_STREAM)
        ips=[_public_ip(record[4][0]) for record in addresses]
        if not ips:
            raise OSError("no address")
        auth=base64.b64encode((user+":"+password.get_secret_value()).encode()).decode("ascii")
        metadata={**(headers or {}),"Host":target.netloc.decode("ascii"),
                  "Authorization":"Basic "+auth,"Accept-Encoding":"identity"}
        async with httpx.AsyncClient(trust_env=False,follow_redirects=False,timeout=httpx.Timeout(45,connect=8)) as client:
            async with client.stream(method,target.copy_with(host=ips[0]),content=data,headers=metadata,
                                     extensions={"sni_hostname":host}) as response:
                if response.headers.get("content-encoding","identity").lower()!="identity":
                    raise HTTPException(502,"云盘返回了不支持的压缩格式")
                out=bytearray()
                async for chunk in response.aiter_raw():
                    if len(out)+len(chunk)>limit:
                        raise HTTPException(413,"云盘响应过大，请选用较小的备份目录或资料包")
                    out.extend(chunk)
                return response.status_code,bytes(out)


async def call(conn,method,suffix="",**kwargs):
    try:
        code,content=await transport(method,conn.base+suffix,conn.user,conn.password,**kwargs)
    except (ValueError,httpx.HTTPError,OSError,TimeoutError) as e:
        raise HTTPException(502,"云盘连接失败，请核对公网 HTTPS 地址、证书和网络") from e
    if code in (401,403):
        raise HTTPException(403,"云盘拒绝访问，请检查应用密码和目录权限")
    if code in (429,507):
        raise HTTPException(503,"云盘限流或空间不足，请稍后重试")
    if 300<=code<400:
        raise HTTPException(502,"请直接填写最终 WebDAV 地址，不支持跳转")
    return code,content


async def listing(conn,base=False):
    path="" if base else quote(conn.folder,safe="")+"/"
    code,raw=await call(conn,"PROPFIND",path,headers={"Depth":"0" if base else "1","Content-Type":"application/xml"},data=PROPS)
    if not base and code==404:
        return None
    if code not in (200,207):
        raise HTTPException(502,"未能读取 WebDAV 目录，请核对服务地址")
    try:
        text=raw.decode("utf-8-sig")
        if "<!" in text.upper() or "\x00" in text:
            raise ValueError()
        root=ElementTree.fromstring(text)
        if root.tag!="{DAV:}multistatus":
            raise ValueError()
        names=set()
        for node in root.iter("{DAV:}href"):
            value=unquote(urlsplit(node.text or "").path.rsplit("/",1)[-1])
            if file_name.fullmatch(value):
                names.add(value)
    except (ValueError,ElementTree.ParseError,UnicodeError) as e:
        raise HTTPException(502,"此地址没有返回有效的 WebDAV 目录") from e
    return sorted(names,reverse=True)


def validate_pack(blob):
    try:
        if len(blob)>PACK_LIMIT or not re.fullmatch(rb"SLP2\n[0-9]{8}\n",blob[:14]):
            raise ValueError()
        length=int(blob[5:13])
        if not 0<length<=8*1024*1024:
            raise ValueError()
        offset=14+length
        doc=json.loads(blob[14:offset].decode("utf-8"))
        if set(doc)!={"schema","project","items"} or doc["schema"]!="shunlu.project.v2":
            raise ValueError()
        p=clean(Submission(project=doc["project"],contacts=True,photos=True))
        keys={x for v in p['visits'] for x in v['photos']}
        for item in doc["items"]:
            key=item['key']
            size=item['bytes']
            if not ID.fullmatch(key) or type(size)!=int or not 5<=size<=PHOTO_LIMIT or key not in keys:
                raise ValueError()
            if blob[offset:offset+3]!=b'\xff\xd8\xff' or blob[offset+size-2:offset+size]!=b'\xff\xd9':
                raise ValueError()
            keys.remove(key)
            offset+=size
        if keys or offset!=len(blob):
            raise ValueError()
    except (KeyError,TypeError,ValueError,UnicodeError,RecursionError) as e:
        raise HTTPException(422,"云盘资料包不完整或格式错误") from e


@router.post("/connect")
async def connect(config:Config,request:Request):
    throttle(request)
    folder=config.folder.strip()
    if (not re.fullmatch(r"[\w. -]{1,100}",folder) or folder in {'.','..'}
            or re.search(r"[:\x00-\x1f]",config.user) or not config.user.strip()):
        raise HTTPException(422,"请输入有效的云盘账号和单层目录名")
    base=normalize_base_url(config.url)+"/"
    conn=Connection(base,folder,config.user,config.password,time.monotonic()+7200,secrets.token_hex(16))
    await listing(conn,base=True)
    files=await listing(conn)
    with _lock:
        for k,v in list(_sessions.items()):
            if v.expires<=time.monotonic():
                del _sessions[k]
        _sessions[session_key(request)]=conn
    return {"files":files or [],"folder":folder,"revision":conn.revision,"host":urlsplit(base).hostname}


@router.delete("/connect")
def disconnect(request:Request):
    forget(session_key(request))
    return {"ok":True}


@router.get("/files")
async def files(request:Request):
    conn=get(request)
    return {"files":await listing(conn) or [],"folder":conn.folder,"revision":conn.revision,"host":urlsplit(conn.base).hostname}


@router.put("/backup")
async def backup(request:Request):
    conn=get(request)
    data=await request.body()
    await run_in_threadpool(validate_pack,data)
    path=quote(conn.folder,safe="")+"/"
    if await listing(conn) is None:
        code,_=await call(conn,"MKCOL",path)
        if code not in (200,201,204,405):
            raise HTTPException(502,"创建备份目录失败，请先在云盘创建同名目录")
    name=datetime.now(timezone.utc).strftime("shunlu-%Y%m%d-%H%M%S-")+secrets.token_hex(6)+".shunlu"
    status,_=await call(conn,"PUT",path+name,headers={"If-None-Match":"*","Content-Type":"application/octet-stream"},data=data)
    if status not in (200,201,204):
        raise HTTPException(502,"云盘没有确认写入，已保留本机项目")
    return {"name":name}


@router.post("/restore")
async def restore(req:Restore,request:Request):
    conn=get(request)
    if not file_name.fullmatch(req.name):
        raise HTTPException(422,"请选择顺路开店生成的备份文件")
    status,data=await call(conn,"GET",quote(conn.folder,safe="")+"/"+req.name,limit=PACK_LIMIT)
    if status!=200:
        raise HTTPException(502,"云盘文件不可用，请刷新备份列表")
    await run_in_threadpool(validate_pack,data)
    return Response(data,media_type="application/octet-stream")
