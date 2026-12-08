# -*- coding: utf-8 -*-
"""
Постоянное хранилище данных приложения — мост core.storage.

Зачем: webview2-оболочка отдаёт контент с локального сервера 127.0.0.1:<порт>.
Для браузерного движка каждый порт — отдельный «сайт», и localStorage/IndexedDB
привязаны к нему. Если порт меняется, прогресс пропадает. core.storage пишет в файлы
машинного хранилища (%ProgramData%\\Oi-Orda\\<slug>\\data), общего для всех учётных
записей Windows на ПК (в кабинете информатики их часто несколько).

Ключ: [A-Za-z0-9_.-], 1–100 символов. Значение: строка (обычно JSON) ≤ 4 МБ.
Данные НЕ секретные (прогресс, настройки) и не шифруются.
"""

import os
import re

from . import store

_KEY_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,100}$")
MAX_VALUE = 4 * 1024 * 1024


def _dir(slug: str) -> str:
    d = os.path.join(store.store_dir(slug), "data")
    os.makedirs(d, exist_ok=True)
    return d


def _path(slug: str, key: str) -> str:
    if not isinstance(key, str) or not _KEY_RE.match(key) or key.startswith("."):
        raise ValueError("bad key")
    return os.path.join(_dir(slug), key + ".val")


def get(slug: str, key: str):
    try:
        with open(_path(slug, key), "r", encoding="utf-8") as f:
            return f.read()
    except (FileNotFoundError, ValueError):
        return None


def set(slug: str, key: str, value) -> bool:
    if value is None:
        return remove(slug, key)
    value = str(value)
    if len(value.encode("utf-8")) > MAX_VALUE:
        raise ValueError("value too large")
    store.write_atomic(_path(slug, key), value.encode("utf-8"))
    return True


def remove(slug: str, key: str) -> bool:
    try:
        os.remove(_path(slug, key))
        return True
    except (FileNotFoundError, ValueError):
        return False


def keys(slug: str, prefix: str = "") -> list:
    try:
        names = os.listdir(_dir(slug))
    except Exception:
        return []
    out = [n[:-4] for n in names if n.endswith(".val") and not n.startswith(".")]
    return sorted(k for k in out if k.startswith(prefix or ""))
