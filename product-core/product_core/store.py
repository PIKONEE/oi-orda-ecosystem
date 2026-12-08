# -*- coding: utf-8 -*-
"""
Машинное хранилище продукта: лицензия v5, ключ устройства, отметки времени, данные
приложения (core.storage).

Где лежит (Windows):
    %ProgramData%\\Oi-Orda\\<slug>\\        ← основное (общее для всех учётных записей ПК;
                                              установщик создаёт папку с правом записи
                                              для пользователей)
    %LOCALAPPDATA%\\Oi-Orda\\<slug>\\       ← запасное, если ProgramData недоступна

Секретные файлы (ключ устройства, лицензия, отметка времени) защищены DPAPI в
режиме LOCAL_MACHINE: расшифровать их можно только на ЭТОЙ установке Windows.
Скопированный на другой ПК файл — мусор.

Вне Windows (разработка/тесты) DPAPI заменён обёрткой на ключе от machine-id —
это НЕ защита, только для удобства разработки.

Переопределение папки для тестов: переменная окружения OIORDA_STORE_DIR.
"""

import ctypes
import hashlib
import hmac
import os
import sys
import tempfile

_VENDOR = "Oi-Orda"
_dir_cache: dict = {}


# ─── Папки ───

def _candidates(slug: str) -> list:
    override = os.environ.get("OIORDA_STORE_DIR")
    if override:
        return [os.path.join(override, slug)]
    out = []
    if sys.platform == "win32":
        for var in ("ProgramData", "ALLUSERSPROFILE", "LOCALAPPDATA", "APPDATA"):
            base = os.environ.get(var)
            if base:
                out.append(os.path.join(base, _VENDOR, slug))
    else:
        base = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
        out.append(os.path.join(base, _VENDOR, slug))
    seen, uniq = set(), []
    for p in out:
        k = os.path.normcase(os.path.abspath(p))
        if k not in seen:
            seen.add(k)
            uniq.append(p)
    return uniq


def _writable(d: str) -> bool:
    try:
        os.makedirs(d, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".w", dir=d)
        os.close(fd)
        os.remove(tmp)
        return True
    except Exception:
        return False


def store_dir(slug: str) -> str:
    """Папка хранилища продукта (первая доступная на запись; результат кэшируется)."""
    key = (slug, os.environ.get("OIORDA_STORE_DIR"))
    if key in _dir_cache:
        return _dir_cache[key]
    cands = _candidates(slug)
    # если в какой-то из папок уже есть ключ устройства — продолжаем жить там
    for d in cands:
        if os.path.exists(os.path.join(d, "device.key")) and _writable(d):
            _dir_cache[key] = d
            return d
    for d in cands:
        if _writable(d):
            _dir_cache[key] = d
            return d
    d = os.path.join(tempfile.gettempdir(), _VENDOR, slug)   # крайний случай
    os.makedirs(d, exist_ok=True)
    _dir_cache[key] = d
    return d


def all_dirs(slug: str) -> list:
    return _candidates(slug)


def reset_cache():
    _dir_cache.clear()


# ─── Атомарная запись ───

def write_atomic(path: str, data: bytes) -> None:
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp", dir=d)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            try:
                os.fsync(f.fileno())
            except Exception:
                pass
        os.replace(tmp, path)
    except Exception:
        try:
            os.remove(tmp)
        except Exception:
            pass
        raise


def read_bytes(path: str):
    try:
        with open(path, "rb") as f:
            return f.read()
    except Exception:
        return None


# ─── DPAPI (Windows) ───

if sys.platform == "win32":
    from ctypes import wintypes

    class _BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    _crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _crypt32.CryptProtectData.argtypes = [
        ctypes.POINTER(_BLOB), wintypes.LPCWSTR, ctypes.POINTER(_BLOB),
        ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_BLOB)]
    _crypt32.CryptProtectData.restype = wintypes.BOOL
    _crypt32.CryptUnprotectData.argtypes = [
        ctypes.POINTER(_BLOB), ctypes.c_void_p, ctypes.POINTER(_BLOB),
        ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_BLOB)]
    _crypt32.CryptUnprotectData.restype = wintypes.BOOL
    _kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    _kernel32.LocalFree.restype = ctypes.c_void_p

    _CRYPTPROTECT_UI_FORBIDDEN = 0x1
    _CRYPTPROTECT_LOCAL_MACHINE = 0x4

    def _blob(data: bytes):
        buf = ctypes.create_string_buffer(data, len(data))
        return _BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), buf

    def _dpapi(data: bytes, entropy: bytes, protect: bool):
        src, _k1 = _blob(data)
        ent, _k2 = _blob(entropy)
        out = _BLOB()
        flags = _CRYPTPROTECT_UI_FORBIDDEN | (_CRYPTPROTECT_LOCAL_MACHINE if protect else 0)
        fn = _crypt32.CryptProtectData if protect else _crypt32.CryptUnprotectData
        if not fn(ctypes.byref(src), None, ctypes.byref(ent), None, None, flags,
                  ctypes.byref(out)):
            return None
        try:
            return ctypes.string_at(out.pbData, out.cbData)
        finally:
            _kernel32.LocalFree(out.pbData)

    def protect(data: bytes, purpose: str) -> bytes:
        res = _dpapi(data, b"oi-orda|" + purpose.encode(), True)
        if res is None:
            raise OSError("DPAPI: CryptProtectData failed")
        return b"DP1" + res

    def unprotect(blob: bytes, purpose: str):
        if not blob or not blob.startswith(b"DP1"):
            return None
        return _dpapi(blob[3:], b"oi-orda|" + purpose.encode(), False)

else:
    # Разработка/тесты: НЕ защита, только совместимый формат.
    def _dev_key(purpose: str) -> bytes:
        mid = b""
        for p in ("/etc/machine-id", "/var/lib/dbus/machine-id"):
            try:
                with open(p, "rb") as f:
                    mid = f.read().strip()
                break
            except Exception:
                continue
        return hashlib.sha256(b"oi-orda-dev|" + mid + b"|" + purpose.encode()).digest()

    def protect(data: bytes, purpose: str) -> bytes:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        nonce = os.urandom(12)
        return b"DV1" + nonce + AESGCM(_dev_key(purpose)).encrypt(nonce, data, None)

    def unprotect(blob: bytes, purpose: str):
        if not blob or not blob.startswith(b"DV1"):
            return None
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        try:
            return AESGCM(_dev_key(purpose)).decrypt(blob[3:15], blob[15:], None)
        except Exception:
            return None


def save_secret(slug: str, name: str, data: bytes) -> str:
    path = os.path.join(store_dir(slug), name)
    write_atomic(path, protect(data, f"{slug}/{name}"))
    return path


def load_secret(slug: str, name: str):
    """Ищет файл во всех папках хранилища, возвращает первое удачно расшифрованное."""
    first = os.path.join(store_dir(slug), name)
    paths = [first] + [os.path.join(d, name) for d in all_dirs(slug)
                       if os.path.join(d, name) != first]
    for p in paths:
        raw = read_bytes(p)
        if raw:
            data = unprotect(raw, f"{slug}/{name}")
            if data is not None:
                return data
    return None


# ─── Зеркало в реестре HKCU (отметка времени) ───

def reg_get(slug: str, name: str):
    if sys.platform != "win32":
        return None
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, rf"Software\{_VENDOR}\{slug}") as k:
            val, _ = winreg.QueryValueEx(k, name)
            return bytes(val) if isinstance(val, (bytes, bytearray)) else None
    except Exception:
        return None


def reg_set(slug: str, name: str, data: bytes) -> None:
    if sys.platform != "win32":
        return
    try:
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, rf"Software\{_VENDOR}\{slug}") as k:
            winreg.SetValueEx(k, name, 0, winreg.REG_BINARY, data)
    except Exception:
        pass


def mac(key: bytes, data: bytes) -> bytes:
    return hmac.new(key, data, hashlib.sha256).digest()[:16]
