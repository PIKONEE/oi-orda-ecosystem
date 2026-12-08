# -*- coding: utf-8 -*-
"""Тесты лицензий v5 (код класса): протокол, клиент, сервер, обходы.

Запуск:  cd product-core && python -m pytest -q tests
"""

import json
import os
import shutil
import struct
import sys
import threading
import time
from http.server import ThreadingHTTPServer

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
CORE = os.path.dirname(HERE)
sys.path.insert(0, CORE)
sys.path.insert(0, os.path.join(os.path.dirname(CORE), "activation-server"))

from product_core import _protocol as proto          # noqa: E402
from product_core import appdata, fingerprint, license_v5, licensing, store, v5  # noqa: E402
import server as act                                  # noqa: E402

PID = 9
DAY = 86400

FP_A = {"uuid": ["a1" * 8], "disk": ["a2" * 8], "mac": ["a3" * 8], "mguid": ["a4" * 8]}
FP_B = {"uuid": ["b1" * 8], "disk": ["b2" * 8], "mac": ["b3" * 8], "mguid": ["b4" * 8]}
FP_C = {"uuid": ["c1" * 8], "disk": ["c2" * 8], "mac": ["c3" * 8], "mguid": ["c4" * 8]}


# ─── окружение: корень, ключ сервера, БД, «устройства» ───

class World:
    def __init__(self, tmp):
        self.tmp = tmp
        self.root_priv, self.root_pub = v5.ed_keypair()
        self.content_master = os.urandom(32)
        self.ck = proto.derive_content_key(self.content_master, PID)
        spriv, spub = v5.ed_keypair()
        now = int(time.time())
        cert = v5.make_cert(self.root_priv, spub, [PID], now - DAY, now + 365 * DAY)
        self.keys_path = os.path.join(tmp, "server.keys")
        with open(self.keys_path, "w") as f:
            json.dump({"server_priv": spriv.hex(), "cert": cert,
                       "content_keys": {str(PID): self.ck.hex()}}, f)
        self.keys = act.Keys(self.keys_path)
        self.db_path = os.path.join(tmp, "activation.db")
        self.conn = act.db_open(self.db_path)

    def new_class(self, seats=2, days=180, product=PID):
        code = v5.new_class_code()
        self.conn.execute(
            "INSERT INTO classes (code, license_id, product_id, variant_id, client_id, school, seats, "
            "expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (code, "lic-" + code[:4] + code[-4:], product, 0, 77, "Школа", seats, int(time.time()) + days * DAY,
             int(time.time())))
        return code


@pytest.fixture
def world(tmp_path):
    return World(str(tmp_path))


@pytest.fixture
def device(monkeypatch, tmp_path, world):
    """Переключатель «текущего компьютера»: своё хранилище + свой отпечаток."""
    state = {}

    def use(name, fp, server=""):
        d = os.path.join(str(tmp_path), "pc-" + name)
        monkeypatch.setenv("OIORDA_STORE_DIR", d)
        store.reset_cache()
        monkeypatch.setattr(fingerprint, "collect", lambda force=False: dict(fp))
        license_v5._mono_base = None
        license_v5.configure(world.root_pub, PID, "it-lab", server, "1.0")
        state["name"] = name
        return d
    return use


def request_for_current():
    return license_v5.make_request()


# ─── протокол ───

def test_class_code_roundtrip_and_typos():
    c = v5.new_class_code()
    assert v5.is_class_code(c) and len(c) == 29
    assert v5.is_class_code(c.lower().replace("-", " "))
    body = v5.normalize_code(c)
    flipped = body[:5] + ("A" if body[5] != "A" else "B") + body[6:]
    assert not v5.is_class_code(flipped)           # опечатка ловится контрольной суммой
    assert not v5.is_class_code("ABCDE-ABCDE-ABCDE-ABCDE")   # старый короткий ключ — не код класса


def test_fingerprint_majority_and_junk():
    assert fingerprint.match(FP_A, FP_A)
    one_changed = dict(FP_A, disk=["ff" * 8])
    assert fingerprint.match(FP_A, one_changed)            # замена диска — ок
    clone = dict(FP_B, mguid=FP_A["mguid"])                # клон образа на другом железе
    assert not fingerprint.match(FP_A, clone)
    assert fingerprint.required_matches(3) == 2 and fingerprint.required_matches(6) == 4
    for junk in ("To be filled by O.E.M.", "00000000-0000-0000-0000-000000000000",
                 "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF", "03000200-0400-0500-0006-000700080009",
                 "Default string", ""):
        assert fingerprint.is_junk(junk), junk
    assert not fingerprint.is_junk("4C4C4544-0035-3010-8052-B4C04F564432")


def test_smbios_parser():
    def struct_(stype, formatted_tail, strings):
        fmt = bytes([stype, 4 + len(formatted_tail)]) + b"\x00\x00" + formatted_tail
        s = b"".join(x + b"\x00" for x in strings) + b"\x00"
        return fmt + (s if strings else b"\x00\x00")
    uuid = bytes(range(16))
    t1 = struct_(1, bytes([1, 2, 0, 3]) + uuid + bytes([6, 0, 0]), [b"Vendor", b"Model", b"SN-123"])
    t2 = struct_(2, bytes([1, 2, 0, 3]), [b"Board", b"X", b"MB-999"])
    t0 = struct_(0, b"", [])
    end = bytes([127, 4, 0, 0]) + b"\x00\x00"
    table = t0 + t1 + t2 + end
    raw = bytes([0, 3, 2, 0]) + struct.pack("<I", len(table)) + table
    out = fingerprint.parse_smbios(raw)
    assert out == {"sysserial": "SN-123", "uuid": uuid.hex(), "board": "MB-999"}


def test_is_encrypted_content_covers_both_formats():
    key = os.urandom(32)
    enc = proto.encrypt_content(b"<html>hi</html>", key)
    assert enc.startswith(proto.CONTENT_MAGIC2) and proto.is_encrypted_content(enc)
    assert proto.is_encrypted_content(proto.CONTENT_MAGIC + b"xx")
    assert not proto.is_encrypted_content(b"<html>")
    assert proto.decrypt_content(enc, key) == b"<html>hi</html>"


# ─── сервер + клиент ───

def test_seats_reissue_and_limits(world, device):
    code = world.new_class(seats=2)
    device("A", FP_A)
    lic_a = act.issue_for(world.conn, world.keys, code, request_for_current())
    ok, msg = license_v5.install_license(lic_a)
    assert ok, msg
    st = license_v5.status()
    assert st["valid"] and st["seat"] == 1 and st["client_id"] == 77
    assert license_v5.content_key() == world.ck

    # тот же ПК после переустановки (новый ключ устройства) → то же место
    shutil.rmtree(device("A", FP_A))
    device("A", FP_A)
    lic_a2 = act.issue_for(world.conn, world.keys, code, request_for_current())
    assert v5.decode_license(lic_a2)[0]["seat"] == 1
    assert license_v5.install_license(lic_a2)[0]

    device("B", FP_B)
    lic_b = act.issue_for(world.conn, world.keys, code, request_for_current())
    assert v5.decode_license(lic_b)[0]["seat"] == 2

    device("C", FP_C)
    with pytest.raises(act.ActivationError) as e:
        act.issue_for(world.conn, world.keys, code, request_for_current())
    assert e.value.code == "no_seats"


def test_copied_license_and_cloned_disk_are_rejected(world, device, tmp_path):
    code = world.new_class(seats=5)
    dir_a = device("A", FP_A)
    lic = act.issue_for(world.conn, world.keys, code, request_for_current())
    assert license_v5.install_license(lic)[0]

    # 1) строку лицензии вставили на другом ПК
    device("B", FP_B)
    ok, msg = license_v5.install_license(lic)
    assert not ok and "другого компьютера" in msg

    # 2) склонировали диск (вместе с ключом устройства) на другое железо
    dir_clone = os.path.join(str(tmp_path), "pc-clone")
    shutil.copytree(dir_a, dir_clone)
    device("clone", FP_B)
    st = license_v5.status()
    assert not st["valid"] and st["code"] == "hardware"

    # 3) утёкшая лицензия не раскрывает ключ контента без ключа устройства
    p = v5.decode_license(lic)[0]
    assert v5.content_key_from(p, v5.x_keypair()[0]) is None


def test_forgery_and_foreign_root(world, device):
    code = world.new_class()
    device("A", FP_A)
    lic = act.issue_for(world.conn, world.keys, code, request_for_current())
    p, pb, sig = v5.decode_license(lic)
    p["exp"] += 365 * DAY                                       # «продлить» руками
    forged = v5.LICENSE_PREFIX + v5.b64e(v5.canon(p)) + "." + v5.b64e(sig)
    ok, msg = license_v5.install_license(forged)
    assert not ok and "подпис" in msg

    # сервер с сертификатом от ЧУЖОГО корня
    other_root, _ = v5.ed_keypair()
    spriv, spub = v5.ed_keypair()
    now = int(time.time())
    bad_cert = v5.make_cert(other_root, spub, [PID], now - DAY, now + DAY)
    req = v5.parse_request(request_for_current())
    lic2 = v5.issue_license(spriv, bad_cert, world.ck, req, variant_id=0, client_id=1,
                            license_id="x", seat=1, exp=now + DAY)
    assert not license_v5.install_license(lic2)[0]


def test_clock_rollback_and_expiry(world, device, monkeypatch):
    code = world.new_class(days=30)
    device("A", FP_A)
    assert license_v5.install_license(
        act.issue_for(world.conn, world.keys, code, request_for_current()))[0]
    real = time.time
    t0 = real()

    # поработали 20 дней
    monkeypatch.setattr(time, "time", lambda: t0 + 20 * DAY)
    assert license_v5.status()["valid"]
    # перевели часы назад на 3 дня — прощается, но эффективное время не уходит назад
    monkeypatch.setattr(time, "time", lambda: t0 + 17 * DAY)
    st = license_v5.status()
    assert st["valid"] and st["days_left"] <= 10
    # назад больше чем на 7 дней — блок «неверная дата»
    monkeypatch.setattr(time, "time", lambda: t0 + 5 * DAY)
    st = license_v5.status()
    assert not st["valid"] and st["code"] == "clock"
    # дата раньше выдачи лицензии — тоже «неверная дата»
    monkeypatch.setattr(time, "time", lambda: t0 - 30 * DAY)
    assert license_v5.status()["code"] == "clock"
    # срок вышел
    monkeypatch.setattr(time, "time", lambda: t0 + 31 * DAY)
    st = license_v5.status()
    assert not st["valid"] and st["code"] == "expired"
    # откат часов после истечения не оживляет
    monkeypatch.setattr(time, "time", lambda: t0 + 25 * DAY)
    assert not license_v5.status()["valid"]


def test_frozen_clock_still_advances_by_runtime(world, device, monkeypatch):
    code = world.new_class(days=30)
    device("A", FP_A)
    assert license_v5.install_license(
        act.issue_for(world.conn, world.keys, code, request_for_current()))[0]
    t0 = time.time()
    mono = [1000.0]
    monkeypatch.setattr(time, "time", lambda: t0)              # часы ПК «заморожены»
    monkeypatch.setattr(time, "monotonic", lambda: mono[0])
    license_v5.touch()
    mono[0] += 3 * DAY                                        # 3 дня работы при «стоящих» часах
    license_v5.touch()
    assert license_v5.status()["valid"]                       # небольшой разрыв прощается
    mono[0] += 31 * DAY                                       # …но время лицензии всё равно идёт
    license_v5.touch()
    st = license_v5.status()
    assert not st["valid"] and st["code"] in ("expired", "clock")


def test_bundle_offline_flow(world, device, tmp_path):
    code = world.new_class(seats=3)
    reqs = []
    for name, fp in (("A", FP_A), ("B", FP_B)):
        device(name, fp)
        p = license_v5.write_request(os.path.join(str(tmp_path), "flash", "requests"))
        with open(p) as f:
            reqs.append(json.load(f))
    bundle, errors = act.issue_bundle(world.conn, world.keys, code, reqs)
    assert not errors and len(bundle["licenses"]) == 2
    flash = os.path.join(str(tmp_path), "flash")
    with open(os.path.join(flash, "class.itlic"), "w") as f:
        json.dump(bundle, f)

    for name, fp in (("A", FP_A), ("B", FP_B)):
        device(name, fp)
        res = license_v5.auto_activate(extra_dirs=[flash], online=False)
        assert res["ok"] and res["how"] == "bundle", res
    device("C", FP_C)                                          # ПК без запроса
    res = license_v5.auto_activate(extra_dirs=[flash], online=False)
    assert not res["ok"]


def test_cli_bundle(world, device, tmp_path, capsys):
    code = world.new_class(seats=1)
    reqdir = os.path.join(str(tmp_path), "requests")
    device("A", FP_A)
    license_v5.write_request(reqdir)
    out = os.path.join(str(tmp_path), "class.itlic")
    act.main(["--db", world.db_path, "bundle", code, reqdir, "-o", out, "--keys", world.keys_path])
    with open(out) as f:
        assert license_v5.install_from_bundle(f.read())[0]


@pytest.fixture
def http_server(world):
    handler = act.make_handler(lambda: act.db_open(world.db_path), world.keys, False)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


def test_online_activation_via_licensing_dispatch(world, device, http_server):
    code = world.new_class(seats=1)
    device("A", FP_A, server=http_server)
    licensing.configure_verify(world.root_pub, PID, app_name="it-lab", server_url=http_server)
    ok, msg = licensing.activate_any(code)
    assert ok, msg
    assert licensing.is_activated() and licensing.get_content_key() == world.ck
    assert license_v5.saved_class_code() == code
    # второй ПК — места кончились, понятное сообщение
    device("B", FP_B, server=http_server)
    ok, msg, err = license_v5.activate_online(code)
    assert not ok and err == "no_seats"
    # неверный и несуществующий код
    assert license_v5.activate_online("AAAA")[2] == "bad_code"
    assert license_v5.activate_online(v5.new_class_code())[2] == "not_found"


def test_online_offline_message(world, device):
    device("A", FP_A, server="http://127.0.0.1:9")      # никто не слушает
    ok, msg, err = license_v5.activate_online(v5.new_class_code(), timeout=2)
    assert not ok and err == "offline"


def test_expired_and_revoked_codes(world, device):
    code = world.new_class()
    world.conn.execute("UPDATE classes SET revoked=1 WHERE code=?", (code,))
    device("A", FP_A)
    with pytest.raises(act.ActivationError) as e:
        act.issue_for(world.conn, world.keys, code, request_for_current())
    assert e.value.code == "revoked"
    code2 = world.new_class(product=5)
    with pytest.raises(act.ActivationError) as e:
        act.issue_for(world.conn, world.keys, code2, request_for_current())
    assert e.value.code == "wrong_product"


def test_weak_fingerprint_refused(world, device):
    code = world.new_class()
    device("A", {"mguid": ["a4" * 8]})
    with pytest.raises(act.ActivationError) as e:
        act.issue_for(world.conn, world.keys, code, request_for_current())
    assert e.value.code == "weak_fingerprint"


def test_appdata_storage(monkeypatch, tmp_path):
    monkeypatch.setenv("OIORDA_STORE_DIR", str(tmp_path))
    store.reset_cache()
    assert appdata.get("it-lab", "progress") is None
    assert appdata.set("it-lab", "progress", json.dumps({"lesson": 3}))
    assert json.loads(appdata.get("it-lab", "progress"))["lesson"] == 3
    assert appdata.keys("it-lab") == ["progress"]
    with pytest.raises(ValueError):
        appdata.set("it-lab", "../evil", "x")
    assert appdata.remove("it-lab", "progress") and appdata.keys("it-lab") == []


# ─── совместимость v4 и сервер контента webview2 ───

def test_legacy_v4_license_still_works(world, device, monkeypatch, tmp_path):
    device("A", FP_A)                                   # v5 настроен, но v5-лицензии нет
    monkeypatch.setattr(licensing, "_user_data_dir", lambda: str(tmp_path))
    from product_core.device_id import get_device_id
    payload = proto.pack_payload(PID, 0, 5, 12)
    sig = proto.sign_license(world.root_priv, payload, world.ck, get_device_id())
    lic = proto.encode_license(payload, world.ck, sig)
    licensing.configure_verify(world.root_pub, PID, app_name="it-lab")
    ok, msg = licensing.activate_any(lic)
    assert ok, msg
    st = licensing.get_license_status()
    assert st["valid"] and st["version"] == 4
    assert licensing.get_content_key() == world.ck


def test_webview2_content_server_decrypts_olenc2(monkeypatch, tmp_path):
    import types
    import urllib.request
    monkeypatch.setitem(sys.modules, "webview", types.ModuleType("webview"))
    from product_core.shell import app_webview2 as wv
    content = tmp_path / "content"
    content.mkdir()
    key = os.urandom(32)
    (content / "index.html").write_bytes(proto.encrypt_content(b"<h1>secret</h1>", key))
    (content / "plain.js").write_bytes(b"1+1")
    unlocked = [False]
    srv = wv.ContentServer(str(content), lambda: key, lambda: unlocked[0],
                           slug="test-" + os.urandom(3).hex(), isolate=True)
    url = srv.url("index.html")

    def get(u):
        try:
            with urllib.request.urlopen(u, timeout=5) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, b"", e.headers
    assert get(url)[0] == 403                           # без активации — отказ
    unlocked[0] = True
    code, body, headers = get(url)
    assert code == 200 and body == b"<h1>secret</h1>"   # OLENC2 расшифрован (раньше уходил шифртекст)
    assert headers["Cross-Origin-Embedder-Policy"] == "require-corp"
    assert get(url.replace(srv.token, "wrongtoken"))[0] == 403
    assert get(srv.url("../../etc/passwd"))[0] in (403, 404)
    # постоянный порт: второй сервер того же продукта берёт соседний, а не случайный
    srv2 = wv.ContentServer(str(content), lambda: key, lambda: True, slug="stable-slug")
    srv3 = wv.ContentServer(str(content), lambda: key, lambda: True, slug="stable-slug")
    assert srv3.port == srv2.port + 1
    for s in (srv, srv2, srv3):
        s.httpd.shutdown()
