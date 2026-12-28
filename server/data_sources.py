"""A single user-initiated table request. No saved credentials or automatic redirects."""
import asyncio
import csv
import io
import json
import math
import re
import socket
from typing import Literal

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

from .llm_transport import _public_ip, normalize_base_url

LIMIT=2*1024*1024
slots=asyncio.Semaphore(4)


class SourceRequest(BaseModel):
    model_config=ConfigDict(extra="forbid",str_strip_whitespace=True)
    url:str=Field(min_length=1,max_length=2048)
    token:SecretStr=Field(default=SecretStr(""),max_length=2048)
    path:str=Field(default="",max_length=160)
    format:Literal["csv","json"]="json"
    city:str=Field(default="",max_length=80)
    district:str=Field(default="",max_length=160)

    @field_validator("url")
    @classmethod
    def endpoint(cls,v):
        normalize_base_url(v)
        if httpx.URL(v).port not in (None,443):
            raise ValueError("仅支持 HTTPS 默认端口")
        return v


async def read_public(cfg: SourceRequest) -> bytes:
    dest=httpx.URL(cfg.url)
    params={k:v for k,v in {"city":cfg.city,"district":cfg.district}.items() if v}
    if params:
        dest=dest.copy_merge_params(params)
    host=dest.raw_host.decode("ascii")
    token=cfg.token.get_secret_value()
    headers={"Host":dest.netloc.decode("ascii"),"Accept-Encoding":"identity",
             "Accept":"text/csv" if cfg.format=="csv" else "application/json"}
    if token:
        if not re.fullmatch(r"[\x21-\x7e]+",token):
            raise HTTPException(422,"请检查访问令牌格式")
        headers["Authorization"]="Bearer "+token
    try:
        async with slots,asyncio.timeout(18):
            targets=await asyncio.get_running_loop().getaddrinfo(host,443,type=socket.SOCK_STREAM)
            # Resolve only once and use that validated IP for this TLS connection.
            ips=[_public_ip(info[4][0]) for info in targets]
            if not ips:
                raise OSError()
            async with httpx.AsyncClient(trust_env=False,follow_redirects=False,timeout=12) as client:
                async with client.stream("GET",dest.copy_with(host=ips[0]),headers=headers,
                                         extensions={"sni_hostname":host}) as response:
                    if response.status_code in (401,403):
                        raise HTTPException(403,"数据源拒绝访问，请核对授权和令牌")
                    if response.status_code!=200:
                        raise HTTPException(502,"数据源未成功响应，请直接使用最终接口地址")
                    if response.headers.get("content-encoding","identity")!="identity":
                        raise HTTPException(502,"请将接口设为未压缩的 UTF-8 数据")
                    buf=bytearray()
                    async for part in response.aiter_raw():
                        if len(buf)+len(part)>LIMIT:
                            raise HTTPException(413,"数据超过 2 MB，请缩小查询范围")
                        buf.extend(part)
                    return bytes(buf)
    except ValueError:
        raise HTTPException(422,"请使用公网 HTTPS 接口地址") from None
    except (OSError,TimeoutError,httpx.HTTPError):
        raise HTTPException(502,"数据源暂时无法连接，检查地址、证书和网络后重试") from None


def table(content:bytes,cfg:SourceRequest):
    def unique(items):
        d=dict(items)
        if len(d)!=len(items):
            raise ValueError
        return d
    try:
        text=content.decode("utf-8-sig")
        if cfg.format=="csv":
            reader=csv.reader(io.StringIO(text,newline=""),strict=True)
            keys=[k.strip() for k in next(reader)]
            if len(keys)!=len(set(keys)) or len(keys)>80:
                raise ValueError
            rows=[]
            for data in reader:
                if not data:
                    continue
                if len(data)!=len(keys) or len(rows)>=5000:
                    raise ValueError
                rows.append(dict(zip(keys,data)))
        else:
            rows=json.loads(text,object_pairs_hook=unique)
            if cfg.path:
                for k in cfg.path.split("."):
                    if not isinstance(rows,dict):
                        raise ValueError
                    rows=rows[k]
        if not isinstance(rows,list) or not 1<=len(rows)<=5000:
            raise ValueError
        columns={}
        cells=0
        for row in rows:
            if not isinstance(row,dict) or not row:
                raise ValueError
            for k,v in row.items():
                columns[k]=True
                cells+=1
                if (not k.strip() or len(k)>100 or len(columns)>80 or cells>150000 or
                    isinstance(v,(dict,list)) or isinstance(v,str) and len(v)>4000 or
                    type(v) is float and not math.isfinite(v) or type(v) is int and abs(v)>9007199254740991):
                    raise ValueError
        return list(columns),rows
    except (StopIteration,KeyError,ValueError,TypeError,RecursionError,csv.Error):
        raise HTTPException(422,"请核对格式和数组路径。需要含表头的 UTF-8 CSV 或 1 至 5000 条扁平 JSON 记录，最多 80 列") from None


async def query(cfg:SourceRequest,probe:bool):
    raw=await read_public(cfg)
    columns,rows=table(raw,cfg)
    token=cfg.token.get_secret_value()
    if token and (any(token in col for col in columns) or
                  any(token in value for row in rows for value in row.values() if isinstance(value,str))):
        raise HTTPException(422,"数据源响应包含访问令牌，请检查接口返回字段")
    result={"count":len(rows),"columns":columns}
    if not probe:
        result["rows"]=rows
    return result
