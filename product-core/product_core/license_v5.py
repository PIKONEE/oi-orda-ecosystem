# -*- coding: utf-8 -*-
"""
Лицензия v5 на стороне приложения (Windows): активация «кодом класса».

Способы получить лицензию (все приводят к install_license):
  1. Онлайн:   activate_online(code)  → сервер → OL5-…  (интернет нужен ОДИН раз)
  2. Пакет:    install_from_bundle(file.itlic)  (класс без интернета: флешка)
  3. Вручную:  install_license("OL5-…")         (поддержка)

Дальше всё офлайн до exp. Что проверяется при каждом запуске (status()):
  • подпись лицензии → сертификат сервера → корневой ключ (из _secret.py);
  • лицензия выписана на ключ ЭТОГО устройства (X25519, хранится под DPAPI);
  • отпечаток железа совпадает по большинству компонентов;
  • ключ контента расшифровывается только приватным ключом устройства;
  • время: часы не раньше выдачи; не отстают от «высшей отметки» больше чем на
    7 дней; эффективное время = max(часы, отметка) не перешло за exp.
"""

import json
import logging
import os
import socket
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

from . import fingerprint as fpmod
from . import store
from . import v5

_ROOT_PUB: bytes | None = None
_PRODUCT_ID: int | None = None
_SLUG: str = "product"
_SERVER: str = ""
_APP_VER: str = ""

_LIC_FILE = "license.v5"
_KEY_FILE = "device.key"
_CLOCK_FILE = "clock.dat"
_CODE_FILE = "class.code"

_cache: dict = {}            # проверенная лицензия: {"s", "p", "ck"}
_mono_base = None            # (monotonic, hwm) на момент последней отметки


def configure(root_public_key: bytes, product_id: int, slug: str,
              server_url: str = "", app_version: str = "") -> None:
    global _ROOT_PUB, _PRODUCT_ID, _SLUG, _SERVER, _APP_VER
    _ROOT_PUB, _PRODUCT_ID, _SLUG = root_public_key, int(product_id), slug
    _SERVER = (server_url or "").rstrip("/")
    _APP_VER = app_version or ""
    _cache.clear()


def configured() -> bool:
    return _ROOT_PUB is not None and _PRODUCT_ID is not None


def server_url() -> str:
    return _SERVER


# ─── Ключ устройства ───

def device_private_key() -> bytes:
    k = store.load_secret(_SLUG, _KEY_FILE)
    if k and len(k) == 32:
        return k
    priv, _pub = v5.x_keypair()
    store.save_secret(_SLUG, _KEY_FILE, priv)
    return priv


def device_public_key() -> bytes:
    return v5.x_public(device_private_key())


def device_code() -> str:
    """Короткий код устройства для поддержки (показывается на экране активации)."""
    return fpmod.short_code()


def hostname() -> str:
    try:
        return os.environ.get("COMPUTERNAME") or socket.gethostname()
    except Exception:
        return ""


def make_request() -> dict:
    return v5.build_request(_PRODUCT_ID, fpmod.collect(), device_public_key(),
                            hostname(), _APP_VER)


# ─── Время: «высшая отметка» (hwm) ───

def _clock_key() -> bytes:
    import hashlib
    return hashlib.sha256(b"oi-orda-clock|" + device_private_key()).digest()


def _pack_clock(t: int) -> bytes:
    body = json.dumps({"hwm": int(t)}).encode()
    return store.mac(_clock_key(), body) + body


def _unpack_clock(raw) -> int:
    if not raw or len(raw) < 17:
        return 0
    tag, body = raw[:16], raw[16:]
    import hmac as _h
    if not _h.compare_digest(tag, store.mac(_clock_key(), body)):
        return 0
    try:
        return int(json.loads(body.decode())["hwm"])
    except Exception:
        return 0


def load_hwm() -> int:
    vals = [_unpack_clock(store.load_secret(_SLUG, _CLOCK_FILE))]
    reg = store.reg_get(_SLUG, "t")
    if reg:
        vals.append(_unpack_clock(store.unprotect(reg, f"{_SLUG}/reg-t")))
    return max(vals)


def save_hwm(t: int) -> None:
    blob = _pack_clock(t)
    try:
        store.save_secret(_SLUG, _CLOCK_FILE, blob)
    except Exception:
        logging.exception("clock save")
    try:
        store.reg_set(_SLUG, "t", store.protect(blob, f"{_SLUG}/reg-t"))
    except Exception:
        pass


def effective_now() -> tuple:
    """(сейчас по часам, эффективное время, hwm). Эффективное не идёт назад и растёт
    хотя бы на время работы программы (даже если часы ПК «заморожены»)."""
    global _mono_base
    wall = int(time.time())
    hwm = load_hwm()
    if _mono_base is not None:
        mono0, hwm0 = _mono_base
        hwm = max(hwm, hwm0 + int(time.monotonic() - mono0))
    return wall, max(wall, hwm), hwm


def touch() -> None:
    """Продвинуть отметку времени (вызывается при старте и периодически оболочкой)."""
    global _mono_base
    if not configured() or not _cache:
        return
    wall, eff, hwm = effective_now()
    if wall < hwm - v5.MAX_CLOCK_BACK_DAYS * 86400:
        return                      # часы сбиты — отметку не трогаем
    save_hwm(eff)
    _mono_base = (time.monotonic(), eff)


# ─── Установка и проверка ───

_MSG = {
    "format": "Неверный формат лицензии",
    "signature": "Лицензия не подлинная (подпись не сходится)",
    "product": "Лицензия от другого продукта",
    "device": "Лицензия выписана для другого компьютера",
    "hardware": "Оборудование этого компьютера не совпадает с лицензией",
    "content": "Лицензия повреждена (ключ контента не расшифрован)",
    "expired": "Срок действия лицензии истёк",
    "clock": "На компьютере неверная дата. Установите правильную дату и время и перезапустите программу",
    "none": "Программа не активирована",
}


def _check(s: str, persist_time: bool):
    """Полная проверка строки лицензии. (ok, payload | код, content_key | None)."""
    ok, p = v5.verify_license(_ROOT_PUB, s, _PRODUCT_ID)
    if not ok:
        return False, p, None
    if p.get("dpub") != v5.b64e(device_public_key()):
        return False, "device", None
    if not fpmod.match(p.get("fp") or {}, fpmod.collect()):
        return False, "hardware", None
    ck = v5.content_key_from(p, device_private_key())
    if ck is None:
        return False, "content", None
    wall, eff, hwm = effective_now()
    if wall < int(p["iat"]) - v5.ISSUE_SKEW_SEC:
        return False, "clock", None
    if hwm and wall < hwm - v5.MAX_CLOCK_BACK_DAYS * 86400:
        return False, "clock", None
    if persist_time:                 # запоминаем и после истечения — иначе откат часов «оживит»
        save_hwm(max(eff, int(p["iat"])))
    if eff >= int(p["exp"]):
        return False, "expired", None
    return True, p, ck


def install_license(s: str) -> tuple:
    """Проверяет и сохраняет лицензию. (ok, сообщение)."""
    if not configured():
        return False, "Продукт не настроен для лицензий v5"
    s = (s or "").strip()
    ok, p, ck = _check(s, persist_time=True)
    if not ok:
        return False, _MSG.get(p, p)
    # не заменяем действующую лицензию на более короткую
    cur = _load_valid()
    if cur and int(cur["p"]["exp"]) > int(p["exp"]):
        return True, success_message(cur["p"])
    store.save_secret(_SLUG, _LIC_FILE, s.encode())
    _cache.clear()
    _cache.update({"s": s, "p": p, "ck": ck})
    touch()
    return True, success_message(p)


def success_message(p: dict) -> str:
    exp = datetime.fromtimestamp(int(p["exp"]), tz=timezone.utc).astimezone()
    return f"Активация успешна! Лицензия действует до {exp:%d.%m.%Y}."


def _load_valid():
    if _cache.get("s"):
        return _cache
    raw = store.load_secret(_SLUG, _LIC_FILE)
    if not raw:
        return None
    s = raw.decode("utf-8", "ignore")
    ok, p, ck = _check(s, persist_time=False)
    if not ok:
        return None
    _cache.update({"s": s, "p": p, "ck": ck})
    return _cache


def status() -> dict:
    """{valid, reason, code, variant_id, expires_at, days_left, client_id, seat, version}."""
    res = {"valid": False, "reason": _MSG["none"], "code": "none", "variant_id": None,
           "expires_at": None, "days_left": None, "version": 5}
    if not configured():
        return res
    raw = store.load_secret(_SLUG, _LIC_FILE)
    if not raw:
        return res
    s = raw.decode("utf-8", "ignore")
    ok, p, ck = _check(s, persist_time=True)
    if not ok:
        res.update(reason=_MSG.get(p, p), code=p)
        if p == "expired":
            d = v5.decode_license(s)
            if d:
                res["expires_at"] = _iso(d[0].get("exp"))
        _cache.clear()
        return res
    _cache.update({"s": s, "p": p, "ck": ck})
    _, eff, _ = effective_now()
    res.update(valid=True, reason="OK", code="ok", variant_id=p["var"], client_id=p["cli"],
               seat=p["seat"], expires_at=_iso(p["exp"]),
               days_left=max(0, (int(p["exp"]) - eff) // 86400))
    return res


def _iso(t):
    try:
        return datetime.fromtimestamp(int(t), tz=timezone.utc).astimezone() \
            .replace(tzinfo=None).isoformat(timespec="seconds")
    except Exception:
        return None


def content_key():
    c = _cache if _cache.get("ck") else _load_valid()
    return c["ck"] if c else None


def has_license_file() -> bool:
    return bool(store.load_secret(_SLUG, _LIC_FILE))


# ─── Код класса ───

def save_class_code(code: str) -> bool:
    if not v5.is_class_code(code):
        return False
    store.save_secret(_SLUG, _CODE_FILE, v5.format_code(code).encode())
    return True


def saved_class_code() -> str:
    raw = store.load_secret(_SLUG, _CODE_FILE)
    if raw:
        c = raw.decode("ascii", "ignore")
        if v5.is_class_code(c):
            return c
    for d in search_dirs():
        for name in ("class.key", "class.txt"):
            try:
                with open(os.path.join(d, name), "r", encoding="utf-8-sig") as f:
                    c = f.read().strip()
                if v5.is_class_code(c):
                    return v5.format_code(c)
            except Exception:
                continue
    return ""


# ─── Онлайн-активация ───

_NET_MSG = {
    "bad_code": "Код класса введён с ошибкой",
    "not_found": "Такой код класса не найден",
    "expired": "Срок действия этого кода класса истёк",
    "revoked": "Код класса отозван. Обратитесь к поставщику",
    "no_seats": "Все места по этому коду уже заняты. Обратитесь к поставщику, чтобы добавить места",
    "wrong_product": "Этот код класса — для другой программы",
    "weak_fingerprint": "Не удалось определить оборудование компьютера. Обратитесь в поддержку",
    "rate_limited": "Слишком много попыток. Подождите минуту и попробуйте снова",
    "bad_request": "Ошибка запроса. Обновите программу",
    "server_error": "Сервер активации временно недоступен. Попробуйте позже",
    "no_server": "Онлайн-активация не настроена в этой сборке. Используйте файл лицензий",
    "offline": "Нет подключения к серверу активации. Проверьте интернет или используйте активацию через флешку",
}


def activate_online(code: str, timeout: float = 15.0) -> tuple:
    """(ok, сообщение, код_ошибки|None)."""
    if not configured():
        return False, "Продукт не настроен", "bad_request"
    if not v5.is_class_code(code):
        return False, _NET_MSG["bad_code"], "bad_code"
    if not _SERVER:
        return False, _NET_MSG["no_server"], "no_server"
    body = json.dumps({"code": v5.format_code(code), "req": make_request()}).encode()
    rq = urllib.request.Request(_SERVER + "/v1/activate", data=body, method="POST",
                                headers={"Content-Type": "application/json",
                                         "User-Agent": f"oi-orda-{_SLUG}/{_APP_VER}"})
    try:
        with urllib.request.urlopen(rq, timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            data = json.loads(e.read().decode("utf-8"))
        except Exception:
            return False, _NET_MSG["server_error"], "server_error"
    except Exception as e:
        logging.warning("activation: network error: %s", e)
        return False, _NET_MSG["offline"], "offline"
    if not data.get("ok"):
        err = data.get("error") or "server_error"
        return False, _NET_MSG.get(err, data.get("msg") or _NET_MSG["server_error"]), err
    save_class_code(code)
    ok, msg = install_license(data.get("license", ""))
    return ok, msg, (None if ok else "install")


# ─── Пакеты лицензий и файлы-запросы ───

def install_from_bundle(data) -> tuple:
    """Ищет в пакете лицензию ЭТОГО устройства. (ok, сообщение)."""
    lics = v5.parse_bundle(data)
    if not lics:
        return False, "Файл не содержит лицензий"
    last = "В пакете нет лицензии для этого компьютера"
    for s in lics:
        ok, msg = install_license(s)
        if ok:
            return True, msg
        if "дата" in msg or "истёк" in msg:
            last = msg
    return False, last


def write_request(directory: str) -> str:
    """Записывает <ИМЯ-ПК>.itreq в папку. Возвращает путь."""
    os.makedirs(directory, exist_ok=True)
    name = "".join(ch for ch in (hostname() or "PC") if ch.isalnum() or ch in "-_") or "PC"
    path = os.path.join(directory, f"{name}-{fpmod.short_code().replace('-', '')}.itreq")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(make_request(), f, ensure_ascii=False, indent=1)
    return path


def _removable_roots() -> list:
    if sys.platform != "win32":
        return []
    import ctypes
    import string
    k32 = ctypes.WinDLL("kernel32")
    mask = k32.GetLogicalDrives()
    out = []
    for i, letter in enumerate(string.ascii_uppercase):
        if mask & (1 << i):
            root = f"{letter}:\\"
            if k32.GetDriveTypeW(ctypes.c_wchar_p(root)) == 2:      # DRIVE_REMOVABLE
                out.append(root)
    return out


def search_dirs(extra=None) -> list:
    """Где искать class.key / *.itlic: рядом с программой, хранилище, корни флешек
    (+ подпапки Oi-Orda и Oi-Orda\\<slug>)."""
    dirs = list(extra or [])
    dirs.append(store.store_dir(_SLUG))
    try:
        dirs.append(os.path.dirname(os.path.abspath(sys.executable if getattr(sys, "frozen", False)
                                                    else sys.argv[0])))
    except Exception:
        pass
    for root in _removable_roots():
        dirs += [root, os.path.join(root, "Oi-Orda"), os.path.join(root, "Oi-Orda", _SLUG)]
    seen, out = set(), []
    for d in dirs:
        k = os.path.normcase(os.path.abspath(d))
        if k not in seen and os.path.isdir(d):
            seen.add(k)
            out.append(d)
    return out


def find_bundles(extra=None) -> list:
    out = []
    for d in search_dirs(extra):
        try:
            for n in os.listdir(d):
                if n.lower().endswith(".itlic"):
                    out.append(os.path.join(d, n))
        except Exception:
            continue
    return out


def auto_activate(extra_dirs=None, online: bool = True) -> dict:
    """Пробует всё без участия пользователя: пакеты на флешке/рядом → код класса онлайн.

    Возвращает {"ok": bool, "msg": str, "how": "already|bundle|online|none", "code": err}.
    """
    st = status()
    if st["valid"]:
        return {"ok": True, "msg": "OK", "how": "already", "code": None}
    if st["code"] == "clock":
        return {"ok": False, "msg": st["reason"], "how": "none", "code": "clock"}
    last = {"ok": False, "msg": _MSG["none"], "how": "none", "code": "none"}
    for path in find_bundles(extra_dirs):
        try:
            with open(path, "rb") as f:
                ok, msg = install_from_bundle(f.read())
        except Exception:
            continue
        if ok:
            return {"ok": True, "msg": msg, "how": "bundle", "code": None}
    code = saved_class_code()
    if online and code and _SERVER:
        ok, msg, err = activate_online(code)
        if ok:
            return {"ok": True, "msg": msg, "how": "online", "code": None}
        last = {"ok": False, "msg": msg, "how": "online", "code": err}
    return last
