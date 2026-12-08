# -*- coding: utf-8 -*-
"""
Протокол лицензий v5 — «код класса» + онлайн/пакетная активация (общий для
приложения, keygen и сервера активации).

Ключевые отличия от v4:
  • Срок — АБСОЛЮТНАЯ дата (exp), подписанная сервером, + время выдачи (iat).
  • Привязка к многокомпонентному отпечатку (fingerprint v2, нечёткое совпадение)
    И к ключу устройства X25519, который рождается на ПК и не покидает его.
  • Ключ контента в лицензии ЗАШИФРОВАН под ключ устройства (X25519 + HKDF +
    AES-GCM). Утёкшая лицензия / пакет / файл-запрос не дают ключ контента.
  • Подписывает сервер своим ключом; ключ сервера заверен СЕРТИФИКАТОМ от
    корневого ключа экосистемы (тот же Ed25519, что в v4 — его публичная часть уже
    в _secret.py каждого продукта). Ключ сервера можно менять без обновления
    программ; корень остаётся офлайн у разработчика.

Строка лицензии:  OL5-<b64url(payload-json)>.<b64url(подпись Ed25519)>
Код класса:       XXXX-XXXX-XXXX-XXXX-XXXX-XXXX (Crockford base32, 22 символа
                  случайности ≈110 бит + 2 символа контрольной суммы)
Файл-запрос:      *.itreq  (JSON, t="itreq")
Пакет лицензий:   *.itlic  (JSON, t="itlic", список строк OL5-…)
"""

import base64
import hashlib
import json
import os
import re
import secrets
import time

from . import fingerprint as fpmod

LICENSE_PREFIX = "OL5-"
CK_INFO = b"oi-orda-ck-v5"
MAX_CLOCK_BACK_DAYS = 7          # насколько часы ПК могут «отстать» без блокировки
ISSUE_SKEW_SEC = 2 * 86400       # допуск к iat (часовые пояса/кривые часы)


# ─── Утилиты ───

def canon(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def b64d(s: str) -> bytes:
    s = (s or "").strip()
    return base64.urlsafe_b64decode(s + "=" * ((4 - len(s) % 4) % 4))


def now() -> int:
    return int(time.time())


# ─── Ed25519 / X25519 ───

def ed_keypair():
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives import serialization as s
    sk = Ed25519PrivateKey.generate()
    return (sk.private_bytes(s.Encoding.Raw, s.PrivateFormat.Raw, s.NoEncryption()),
            sk.public_key().public_bytes(s.Encoding.Raw, s.PublicFormat.Raw))


def ed_sign(priv: bytes, msg: bytes) -> bytes:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    return Ed25519PrivateKey.from_private_bytes(priv).sign(msg)


def ed_verify(pub: bytes, sig: bytes, msg: bytes) -> bool:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    try:
        Ed25519PublicKey.from_public_bytes(pub).verify(sig, msg)
        return True
    except Exception:
        return False


def x_keypair():
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
    from cryptography.hazmat.primitives import serialization as s
    sk = X25519PrivateKey.generate()
    return (sk.private_bytes(s.Encoding.Raw, s.PrivateFormat.Raw, s.NoEncryption()),
            sk.public_key().public_bytes(s.Encoding.Raw, s.PublicFormat.Raw))


def x_public(priv: bytes) -> bytes:
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
    from cryptography.hazmat.primitives import serialization as s
    return X25519PrivateKey.from_private_bytes(priv).public_key().public_bytes(
        s.Encoding.Raw, s.PublicFormat.Raw)


def _kdf(shared: bytes, dpub: bytes) -> bytes:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None,
                info=CK_INFO + dpub).derive(shared)


def wrap_key(key: bytes, device_pub: bytes, aad: bytes) -> dict:
    """Шифрует ключ контента под публичный X25519-ключ устройства."""
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives import serialization as s
    eph = X25519PrivateKey.generate()
    shared = eph.exchange(X25519PublicKey.from_public_bytes(device_pub))
    nonce = os.urandom(12)
    ct = AESGCM(_kdf(shared, device_pub)).encrypt(nonce, key, aad)
    epk = eph.public_key().public_bytes(s.Encoding.Raw, s.PublicFormat.Raw)
    return {"epk": b64e(epk), "n": b64e(nonce), "ct": b64e(ct)}


def unwrap_key(wrapped: dict, device_priv: bytes, aad: bytes):
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    try:
        sk = X25519PrivateKey.from_private_bytes(device_priv)
        shared = sk.exchange(X25519PublicKey.from_public_bytes(b64d(wrapped["epk"])))
        return AESGCM(_kdf(shared, x_public(device_priv))).decrypt(
            b64d(wrapped["n"]), b64d(wrapped["ct"]), aad)
    except Exception:
        return None


# ─── Код класса ───

CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
CODE_BODY = 22
CODE_LEN = 24


def _code_check(body: str) -> str:
    h = int.from_bytes(hashlib.sha256(b"oi-orda-class|" + body.encode()).digest()[:2], "big")
    return CROCKFORD[(h >> 5) & 31] + CROCKFORD[h & 31]


def normalize_code(s: str) -> str:
    s = (s or "").upper().translate(str.maketrans({"O": "0", "I": "1", "L": "1", "U": "V"}))
    return re.sub(r"[^0-9A-Z]", "", s)


def is_class_code(s: str) -> bool:
    c = normalize_code(s)
    return (len(c) == CODE_LEN and all(ch in CROCKFORD for ch in c)
            and _code_check(c[:CODE_BODY]) == c[CODE_BODY:])


def format_code(s: str) -> str:
    c = normalize_code(s)
    return "-".join(c[i:i + 4] for i in range(0, len(c), 4))


def new_class_code() -> str:
    body = "".join(secrets.choice(CROCKFORD) for _ in range(CODE_BODY))
    return format_code(body + _code_check(body))


def code_hash(code: str) -> str:
    """Хэш кода (то, что хранится/логируется вместо самого кода при желании)."""
    return hashlib.sha256(b"oi-orda-class|" + normalize_code(code).encode()).hexdigest()


# ─── Файл-запрос устройства (.itreq) ───

def build_request(product_id: int, fp: dict, device_pub: bytes, host: str = "",
                  app_ver: str = "") -> dict:
    return {"t": "itreq", "v": 1, "pid": int(product_id), "fp": fpmod.normalize(fp),
            "dpub": b64e(device_pub), "host": (host or "")[:64], "ver": (app_ver or "")[:32],
            "ts": now(), "nonce": b64e(os.urandom(12))}


def parse_request(req) -> dict:
    """Проверяет запрос извне. Возвращает нормализованный dict или бросает ValueError."""
    if isinstance(req, (str, bytes)):
        req = json.loads(req)
    if not isinstance(req, dict) or req.get("t") != "itreq":
        raise ValueError("bad_request")
    try:
        pid = int(req["pid"])
        dpub = b64d(req["dpub"])
    except Exception:
        raise ValueError("bad_request")
    if len(dpub) != 32 or not (0 <= pid <= 255):
        raise ValueError("bad_request")
    fp = fpmod.normalize(req.get("fp"))
    if len(fp) < 2:   # совсем без отпечатка (1 компонент — слишком слабо) не выдаём
        raise ValueError("weak_fingerprint")
    host = re.sub(r"[^\w.\-() ]", "", str(req.get("host", "")))[:64]
    return {"pid": pid, "fp": fp, "dpub": b64e(dpub), "host": host,
            "ver": str(req.get("ver", ""))[:32]}


# ─── Сертификат ключа сервера ───

def make_cert(root_priv: bytes, server_pub: bytes, product_ids, nbf: int, naf: int,
              kid: str = "") -> dict:
    body = {"kid": kid or b64e(hashlib.sha256(server_pub).digest()[:6]),
            "spub": b64e(server_pub), "pids": sorted(int(p) for p in product_ids),
            "nbf": int(nbf), "naf": int(naf)}
    return dict(body, sig=b64e(ed_sign(root_priv, b"OLC1" + canon(body))))


def verify_cert(root_pub: bytes, cert: dict) -> bool:
    try:
        body = {k: cert[k] for k in ("kid", "spub", "pids", "nbf", "naf")}
        return ed_verify(root_pub, b64d(cert["sig"]), b"OLC1" + canon(body))
    except Exception:
        return False


# ─── Лицензия ───

def issue_license(server_priv: bytes, cert: dict, content_key: bytes, req: dict, *,
                  variant_id: int, client_id: int, license_id: str, seat: int,
                  exp: int, iat: int | None = None) -> str:
    """Выпускает лицензию OL5 под устройство из НОРМАЛИЗОВАННОГО запроса (parse_request)."""
    iat = int(iat if iat is not None else now())
    dpub = b64d(req["dpub"])
    payload = {
        "v": 5, "pid": int(req["pid"]), "var": int(variant_id), "cli": int(client_id),
        "lic": str(license_id), "seat": int(seat), "iat": iat, "exp": int(exp),
        "fp": fpmod.normalize(req["fp"]), "dpub": req["dpub"], "host": req.get("host", ""),
        "cert": cert,
    }
    payload["ck"] = wrap_key(content_key, dpub, _ck_aad(payload))
    pb = canon(payload)
    return LICENSE_PREFIX + b64e(pb) + "." + b64e(ed_sign(server_priv, b"OL5" + pb))


def _ck_aad(p: dict) -> bytes:
    return f"{p['pid']}|{p['lic']}|{p['seat']}|{p['exp']}|{p['dpub']}".encode()


def decode_license(s: str):
    """(payload_dict, payload_bytes, sig) или None."""
    s = re.sub(r"\s+", "", s or "")
    if not s.startswith(LICENSE_PREFIX) or "." not in s:
        return None
    try:
        body, sig = s[len(LICENSE_PREFIX):].split(".", 1)
        pb = b64d(body)
        return json.loads(pb.decode()), pb, b64d(sig)
    except Exception:
        return None


def verify_license(root_pub: bytes, s: str, product_id: int):
    """Подпись и цепочка (лицензия → сертификат → корень). Без проверки устройства/срока.

    Возвращает (True, payload) или (False, код_ошибки).
    """
    d = decode_license(s)
    if d is None:
        return False, "format"
    p, pb, sig = d
    if p.get("v") != 5:
        return False, "format"
    cert = p.get("cert") or {}
    if not verify_cert(root_pub, cert):
        return False, "signature"
    try:
        if int(p["pid"]) != int(product_id):
            return False, "product"
        if int(p["pid"]) not in cert["pids"]:
            return False, "signature"
        if not (cert["nbf"] - ISSUE_SKEW_SEC <= int(p["iat"]) <= cert["naf"]):
            return False, "signature"
        if not ed_verify(b64d(cert["spub"]), sig, b"OL5" + pb):
            return False, "signature"
        if int(p["exp"]) <= int(p["iat"]):
            return False, "format"
    except Exception:
        return False, "format"
    return True, p


def content_key_from(p: dict, device_priv: bytes):
    return unwrap_key(p.get("ck") or {}, device_priv, _ck_aad(p))


# ─── Пакет лицензий (.itlic) ───

def make_bundle(product_id: int, licenses: list, note: str = "") -> dict:
    return {"t": "itlic", "v": 1, "pid": int(product_id), "note": note[:200],
            "licenses": list(licenses)}


def parse_bundle(data) -> list:
    """Строки лицензий из пакета (JSON) или из текста с OL5-строками."""
    if isinstance(data, bytes):
        data = data.decode("utf-8", "ignore")
    if isinstance(data, str):
        txt = data.strip()
        if txt.startswith("{"):
            try:
                data = json.loads(txt)
            except Exception:
                return []
        else:
            return re.findall(r"OL5-[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+", txt)
    if isinstance(data, dict) and data.get("t") == "itlic":
        return [x for x in data.get("licenses", []) if isinstance(x, str)]
    return []
