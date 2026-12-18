"""Atomic local credential file for the single-user deployment.

Values are plaintext JSON with owner-only permissions where the platform
supports them. Callers must never log or echo section contents.
"""
from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from pathlib import Path

log = logging.getLogger(__name__)
ROOT = Path(__file__).resolve().parents[1]
SECTIONS = ("amap", "llm")
_LOCK = threading.Lock()


class StorageError(RuntimeError):
    """Raised when the local credentials file cannot be written."""


def data_dir() -> Path:
    override = os.getenv("SHUNLU_DATA_DIR", "").strip()
    return Path(override) if override else ROOT / "data"


def store_path() -> Path:
    return data_dir() / "credentials.json"


def _read_raw() -> dict:
    try:
        raw = json.loads(store_path().read_text("utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        log.warning("本机密钥文件无法读取或已损坏，已忽略。")
        return {}
    if not isinstance(raw, dict):
        log.warning("本机密钥文件格式无效，已忽略。")
        return {}
    return raw


def _sections(raw: dict) -> dict[str, dict]:
    return {name: raw[name] for name in SECTIONS if isinstance(raw.get(name), dict)}


def load_sections() -> dict[str, dict]:
    with _LOCK:
        return _sections(_read_raw())


def _atomic_write(sections: dict[str, dict]) -> None:
    target = store_path()
    directory = target.parent
    temp: Path | None = None
    try:
        directory.mkdir(parents=True, exist_ok=True)
        if os.name == "posix":
            os.chmod(directory, 0o700)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=directory, delete=False,
                                         prefix=".credentials-", suffix=".tmp") as handle:
            temp = Path(handle.name)
            json.dump({"version": 1, **sections}, handle, ensure_ascii=False, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        if os.name == "posix":
            os.chmod(temp, 0o600)
        os.replace(temp, target)
        temp = None
    except OSError:
        raise StorageError("无法写入本机密钥文件，请检查目录权限后重试。") from None
    finally:
        if temp is not None:
            try:
                temp.unlink()
            except OSError:
                pass


def _delete() -> None:
    try:
        store_path().unlink()
    except FileNotFoundError:
        return
    except OSError:
        raise StorageError("无法写入本机密钥文件，请检查目录权限后重试。") from None


def save_amap(section: dict) -> None:
    with _LOCK:
        sections = _sections(_read_raw())
        sections["amap"] = section
        _atomic_write(sections)


def save_llm(section: dict) -> None:
    with _LOCK:
        sections = _sections(_read_raw())
        sections["llm"] = section
        _atomic_write(sections)


def clear_amap() -> None:
    with _LOCK:
        sections = _sections(_read_raw())
        sections.pop("amap", None)
        if sections:
            _atomic_write(sections)
        else:
            _delete()


def clear_llm() -> None:
    with _LOCK:
        sections = _sections(_read_raw())
        sections.pop("llm", None)
        if sections:
            _atomic_write(sections)
        else:
            _delete()


def replace_all(amap: dict | None, llm: dict | None) -> None:
    sections = {name: value for name, value in (("amap", amap), ("llm", llm)) if value is not None}
    with _LOCK:
        if sections:
            _atomic_write(sections)
        else:
            _delete()


def clear_all() -> None:
    with _LOCK:
        _delete()


def export_sections() -> dict:
    sections = load_sections()
    result: dict[str, dict | None] = {}
    for name in SECTIONS:
        section = sections.get(name)
        if section is None:
            result[name] = None
        else:
            copy = dict(section)
            if isinstance(copy.get("options"), dict):
                copy["options"] = dict(copy["options"])
            copy.pop("revision", None)
            result[name] = copy
    return result
