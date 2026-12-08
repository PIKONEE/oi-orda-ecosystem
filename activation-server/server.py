# -*- coding: utf-8 -*-
"""
Сервер активации Oi-Orda (лицензии v5, «код класса»).

Без внешних зависимостей, кроме product_core (+cryptography). Хранилище — SQLite.
Ставится за HTTPS-прокси (Caddy/nginx) на любой VPS. Нагрузка мизерная.

    # 1) на машине разработчика (где ecosystem.keys):
    python -m product_core.keygen server-keys 9 --years 1 -o server.keys
    # 2) на сервере:
    python server.py serve --keys server.keys --db activation.db --port 8080
    # 3) выпуск кода класса (на сервере или локально с той же БД):
    python server.py create --product 9 --client 12 --school "СОШ №12" --seats 25 --expires 2027-06-30

Без сервера (пока хостинг не выбран) работает сценарий «флешка»:
    python server.py bundle ABCD-…-WXYZ ./requests -o class.itlic --keys server.keys

API:
    POST /v1/activate  {"code": "...", "req": {itreq}}           → {"ok":true,"license":"OL5-…"}
    POST /v1/bundle    {"code": "...", "requests": [{itreq}, …]} → {"ok":true,"bundle":{itlic},"errors":[…]}
    GET  /v1/health
    GET  /             страница для учителя: код + папка requests → class.itlic
"""

import argparse
import json
import logging
import os
import secrets
import sqlite3
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(_HERE), "product-core"))

from product_core import fingerprint as fpmod   # noqa: E402
from product_core import v5                     # noqa: E402

KZ_TZ = timezone(timedelta(hours=5))   # Казахстан: единый UTC+5 (с 2024)
MAX_BODY = 2 * 1024 * 1024
MAX_BUNDLE = 200

log = logging.getLogger("activation")


# ═══════════════════════════ База ═══════════════════════════

SCHEMA = """
CREATE TABLE IF NOT EXISTS classes (
    code TEXT PRIMARY KEY,
    license_id TEXT UNIQUE NOT NULL,
    product_id INTEGER NOT NULL, variant_id INTEGER NOT NULL DEFAULT 0,
    client_id INTEGER NOT NULL DEFAULT 0, school TEXT DEFAULT '',
    seats INTEGER NOT NULL, expires_at INTEGER NOT NULL,
    transfers_left INTEGER NOT NULL DEFAULT 3,
    revoked INTEGER NOT NULL DEFAULT 0, note TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS activations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL REFERENCES classes(code),
    seat INTEGER NOT NULL, fp TEXT NOT NULL, dpub TEXT NOT NULL, host TEXT DEFAULT '',
    ip TEXT DEFAULT '', via TEXT DEFAULT '', first_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
    issued INTEGER NOT NULL DEFAULT 1, released_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_act_code ON activations(code, released_at);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, code TEXT, kind TEXT,
    detail TEXT, ip TEXT
);
"""


def db_open(path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(path, timeout=30, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.executescript(SCHEMA)
    return conn


def event(conn, code, kind, detail="", ip=""):
    conn.execute("INSERT INTO events (at, code, kind, detail, ip) VALUES (?,?,?,?,?)",
                 (int(time.time()), code, kind, detail[:500], ip))


# ═══════════════════════════ Ключи сервера ═══════════════════════════

class Keys:
    def __init__(self, path: str):
        with open(path, "r", encoding="utf-8") as f:
            d = json.load(f)
        self.priv = bytes.fromhex(d["server_priv"])
        self.cert = d["cert"]
        self.content = {int(k): bytes.fromhex(v) for k, v in d["content_keys"].items()}
        if int(time.time()) > self.cert["naf"]:
            log.warning("Сертификат ключа сервера ИСТЁК — выпустите новый: keygen server-keys")


# ═══════════════════════════ Логика выдачи ═══════════════════════════

class ActivationError(Exception):
    def __init__(self, code, msg=""):
        super().__init__(code)
        self.code, self.msg = code, msg


def _class_row(conn, code: str):
    if not v5.is_class_code(code):
        raise ActivationError("bad_code")
    row = conn.execute("SELECT * FROM classes WHERE code=?", (v5.format_code(code),)).fetchone()
    if row is None:
        raise ActivationError("not_found")
    if row["revoked"]:
        raise ActivationError("revoked")
    if row["expires_at"] <= int(time.time()):
        raise ActivationError("expired")
    return row


def issue_for(conn, keys: Keys, code: str, req_raw, ip: str = "", via: str = "online") -> str:
    """Выдаёт лицензию для одного устройства. Повторный запрос с того же ПК — то же место."""
    try:
        req = v5.parse_request(req_raw)
    except ValueError as e:
        raise ActivationError(str(e) if str(e) == "weak_fingerprint" else "bad_request")
    conn.execute("BEGIN IMMEDIATE")
    try:
        cls = _class_row(conn, code)
        if req["pid"] != cls["product_id"]:
            raise ActivationError("wrong_product")
        if cls["product_id"] not in keys.content or cls["product_id"] not in keys.cert["pids"]:
            raise ActivationError("server_error", "нет ключей для продукта")
        now = int(time.time())
        active = conn.execute("SELECT * FROM activations WHERE code=? AND released_at IS NULL",
                              (cls["code"],)).fetchall()
        same = next((a for a in active if fpmod.match(json.loads(a["fp"]), req["fp"])), None)
        if same is not None:
            seat = same["seat"]
            conn.execute("UPDATE activations SET dpub=?, host=?, ip=?, last_at=?, "
                         "issued=issued+1, fp=? WHERE id=?",
                         (req["dpub"], req["host"], ip, now, json.dumps(req["fp"]), same["id"]))
            event(conn, cls["code"], "reissue", f"seat={seat} host={req['host']} via={via}", ip)
        else:
            used = {a["seat"] for a in active}
            if len(used) >= cls["seats"]:
                event(conn, cls["code"], "no_seats", f"host={req['host']} via={via}", ip)
                raise ActivationError("no_seats")
            seat = next(i for i in range(1, cls["seats"] + 1) if i not in used)
            conn.execute("INSERT INTO activations (code, seat, fp, dpub, host, ip, via, first_at, "
                         "last_at) VALUES (?,?,?,?,?,?,?,?,?)",
                         (cls["code"], seat, json.dumps(req["fp"]), req["dpub"], req["host"],
                          ip, via, now, now))
            event(conn, cls["code"], "activate", f"seat={seat} host={req['host']} via={via}", ip)
        lic = v5.issue_license(keys.priv, keys.cert, keys.content[cls["product_id"]], req,
                               variant_id=cls["variant_id"], client_id=cls["client_id"],
                               license_id=cls["license_id"], seat=seat,
                               exp=cls["expires_at"], iat=now)
        conn.execute("COMMIT")
        return lic
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def issue_bundle(conn, keys: Keys, code: str, reqs: list, ip: str = "", via: str = "bundle"):
    """(bundle_dict, errors). Ошибки кода класса — исключение; ошибки отдельных ПК — в errors."""
    cls = _class_row(conn, code)            # проверить код до разбора запросов
    lics, errors = [], []
    for i, r in enumerate(reqs[:MAX_BUNDLE]):
        host = (r.get("host") if isinstance(r, dict) else "") or f"#{i + 1}"
        try:
            lics.append(issue_for(conn, keys, code, r, ip, via))
        except ActivationError as e:
            if e.code in ("bad_code", "not_found", "revoked", "expired"):
                raise
            errors.append({"host": host, "error": e.code})
    note = f"{cls['school']} · до {datetime.fromtimestamp(cls['expires_at'], KZ_TZ):%d.%m.%Y}"
    return v5.make_bundle(cls["product_id"], lics, note), errors


# ═══════════════════════════ HTTP ═══════════════════════════

class RateLimiter:
    def __init__(self, per_min=30, fails_per_hour=20):
        self.per_min, self.fails_per_hour = per_min, fails_per_hour
        self.hits, self.fails = {}, {}
        self.lock = threading.Lock()

    def _prune(self, d, key, window):
        now = time.time()
        d[key] = [t for t in d.get(key, []) if now - t < window]
        return d[key]

    def allow(self, ip) -> bool:
        with self.lock:
            hits = self._prune(self.hits, ip, 60)
            fails = self._prune(self.fails, ip, 3600)
            if len(hits) >= self.per_min or len(fails) >= self.fails_per_hour:
                return False
            hits.append(time.time())
            return True

    def fail(self, ip):
        with self.lock:
            self.fails.setdefault(ip, []).append(time.time())


def make_handler(conn_factory, keys: Keys, behind_proxy: bool):
    limiter = RateLimiter()
    local = threading.local()

    def conn():
        if not hasattr(local, "c"):
            local.c = conn_factory()
        return local.c

    class H(BaseHTTPRequestHandler):
        server_version = "OiOrdaActivation/1"

        def log_message(self, fmt, *a):
            log.info("%s %s", self._ip(), fmt % a)

        def _ip(self):
            if behind_proxy:
                xff = self.headers.get("X-Forwarded-For", "")
                if xff:
                    return xff.split(",")[0].strip()[:64]
            return self.client_address[0]

        def _send(self, code, obj=None, body=None, ctype="application/json; charset=utf-8"):
            data = body if body is not None else json.dumps(obj, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(data)

        def _err(self, code, http=400, msg=""):
            self._send(http, {"ok": False, "error": code, "msg": msg})

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            if path == "/v1/health":
                return self._send(200, {"ok": True, "time": int(time.time())})
            if path in ("/", "/index.html"):
                return self._send(200, body=TEACHER_PAGE.encode(), ctype="text/html; charset=utf-8")
            self._err("not_found", 404)

        def do_POST(self):
            ip = self._ip()
            if not limiter.allow(ip):
                return self._err("rate_limited", 429)
            try:
                n = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                n = 0
            if n <= 0 or n > MAX_BODY:
                return self._err("bad_request", 413 if n > MAX_BODY else 400)
            try:
                body = json.loads(self.rfile.read(n).decode("utf-8"))
                code = str(body.get("code", ""))
            except Exception:
                return self._err("bad_request")
            path = self.path.split("?", 1)[0]
            try:
                if path == "/v1/activate":
                    lic = issue_for(conn(), keys, code, body.get("req"), ip, "online")
                    return self._send(200, {"ok": True, "license": lic})
                if path == "/v1/bundle":
                    reqs = body.get("requests")
                    if not isinstance(reqs, list) or not reqs:
                        return self._err("bad_request")
                    bundle, errors = issue_bundle(conn(), keys, code, reqs, ip, "web-bundle")
                    return self._send(200, {"ok": True, "bundle": bundle, "errors": errors})
                return self._err("not_found", 404)
            except ActivationError as e:
                if e.code in ("bad_code", "not_found"):
                    limiter.fail(ip)
                http = {"no_seats": 409, "expired": 410, "revoked": 410,
                        "server_error": 500}.get(e.code, 400)
                return self._err(e.code, http, e.msg)
            except Exception:
                log.exception("POST %s", path)
                return self._err("server_error", 500)

    return H


TEACHER_PAGE = r"""<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Активация класса — Oi-Orda</title>
<style>body{font-family:system-ui,'Segoe UI',sans-serif;background:#0f172a;color:#e2e8f0;display:flex;
justify-content:center;padding:40px 16px;margin:0}.c{max-width:560px;width:100%;background:#1e293b;border-radius:18px;
padding:32px}h1{font-size:22px;margin:0 0 6px}p{color:#94a3b8;font-size:14px;line-height:1.5}
input{width:100%;box-sizing:border-box;padding:13px;font-size:17px;border-radius:10px;border:1px solid #334155;
background:#0f172a;color:#fff;font-family:Consolas,monospace;letter-spacing:1px;margin:6px 0 14px}
button{width:100%;padding:14px;border:0;border-radius:10px;font-size:15px;font-weight:600;color:#fff;
background:linear-gradient(135deg,#6366f1,#8b5cf6);cursor:pointer}#m{margin-top:14px;font-size:14px;white-space:pre-line}
.ok{color:#22c55e}.err{color:#ef4444}label{font-size:12px;color:#94a3b8;text-transform:uppercase}</style></head>
<body><div class="c"><h1>Активация класса без интернета</h1>
<p>1. При установке программа сохранила на флешку папку <b>requests</b> с файлами <b>*.itreq</b>.<br>
2. Введите код класса и выберите эти файлы (можно все сразу).<br>
3. Скачайте <b>class.itlic</b>, положите в корень флешки и запустите программу на каждом ПК.</p>
<label>Код класса</label><input id="code" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" autocomplete="off">
<label>Файлы-запросы (*.itreq)</label><input id="f" type="file" multiple accept=".itreq">
<button id="b">Получить файл лицензий</button><div id="m"></div></div>
<script>
var E={bad_code:'Код класса введён с ошибкой',not_found:'Код класса не найден',expired:'Срок кода класса истёк',
revoked:'Код класса отозван',no_seats:'Не хватает мест',wrong_product:'Запрос от другой программы',
weak_fingerprint:'Не удалось определить оборудование ПК',bad_request:'Повреждённый файл-запрос',
rate_limited:'Слишком много попыток, подождите',server_error:'Ошибка сервера'};
function msg(t,c){var m=document.getElementById('m');m.textContent=t;m.className=c||'';}
document.getElementById('b').onclick=async function(){
 var code=document.getElementById('code').value.trim(), files=document.getElementById('f').files;
 if(!code) return msg('Введите код класса','err'); if(!files.length) return msg('Выберите файлы *.itreq','err');
 var reqs=[]; for(var i=0;i<files.length;i++){try{reqs.push(JSON.parse(await files[i].text()));}catch(e){}}
 msg('Отправка…');
 try{var r=await fetch('/v1/bundle',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({code:code,requests:reqs})}); var d=await r.json();
  if(!d.ok) return msg(E[d.error]||d.error,'err');
  var blob=new Blob([JSON.stringify(d.bundle)],{type:'application/json'}), a=document.createElement('a');
  a.href=URL.createObjectURL(blob); a.download='class.itlic'; a.click();
  var t='Готово: лицензий '+d.bundle.licenses.length+'.';
  if(d.errors.length) t+='\nНе выданы: '+d.errors.map(function(e){return e.host+' — '+(E[e.error]||e.error);}).join('; ');
  msg(t, d.errors.length?'err':'ok');
 }catch(e){msg('Нет связи с сервером','err');}
};
</script></body></html>"""


# ═══════════════════════════ CLI ═══════════════════════════

def _exp(s: str) -> int:
    d = datetime.strptime(s, "%Y-%m-%d").replace(hour=23, minute=59, second=59, tzinfo=KZ_TZ)
    return int(d.timestamp())


def _fmt(t) -> str:
    return datetime.fromtimestamp(int(t), KZ_TZ).strftime("%d.%m.%Y") if t else "—"


def cmd_create(a, conn):
    code = v5.new_class_code()
    lic_id = secrets.token_hex(4)
    exp = _exp(a.expires)
    if exp <= time.time():
        sys.exit("❌ Дата окончания в прошлом")
    conn.execute("INSERT INTO classes (code, license_id, product_id, variant_id, client_id, school, "
                 "seats, expires_at, transfers_left, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                 (code, lic_id, a.product, a.variant, a.client, a.school, a.seats, exp,
                  a.transfers, a.note, int(time.time())))
    event(conn, code, "create", f"seats={a.seats} exp={a.expires}")
    print(f"\n  Код класса:  {code}")
    print(f"  Школа:       {a.school}   (client_id {a.client})")
    print(f"  Продукт:     {a.product}  вариант {a.variant}")
    print(f"  Мест:        {a.seats}   переносов мест: {a.transfers}")
    print(f"  Действует до {_fmt(exp)} (включительно, время Казахстана)\n")
    if a.write_key:
        with open(a.write_key, "w", encoding="utf-8") as f:
            f.write(code + "\n")
        print(f"  class.key записан: {a.write_key}  (положите рядом с Setup.exe на флешку)\n")


def _get(conn, code):
    row = conn.execute("SELECT * FROM classes WHERE code=?", (v5.format_code(code),)).fetchone()
    if row is None:
        sys.exit("❌ Код не найден")
    return row


def cmd_list(a, conn):
    rows = conn.execute("SELECT c.*, (SELECT COUNT(*) FROM activations x WHERE x.code=c.code AND "
                        "x.released_at IS NULL) AS used FROM classes c ORDER BY created_at DESC").fetchall()
    for r in rows:
        st = "ОТОЗВАН" if r["revoked"] else ("истёк" if r["expires_at"] < time.time() else "активен")
        print(f"  {r['code']}  {r['used']:>3}/{r['seats']:<3} до {_fmt(r['expires_at'])}  "
              f"pid {r['product_id']} cli {r['client_id']}  {st}  {r['school']}")
    print(f"\n  Всего кодов: {len(rows)}")


def cmd_show(a, conn):
    r = _get(conn, a.code)
    print(f"\n  {r['code']}  {r['school']}  pid {r['product_id']} var {r['variant_id']} "
          f"cli {r['client_id']}  до {_fmt(r['expires_at'])}  мест {r['seats']}  "
          f"переносов осталось {r['transfers_left']}{'  ОТОЗВАН' if r['revoked'] else ''}\n")
    for x in conn.execute("SELECT * FROM activations WHERE code=? ORDER BY seat, id", (r["code"],)):
        rel = f"  освобождено {_fmt(x['released_at'])}" if x["released_at"] else ""
        print(f"  место {x['seat']:>3}  {x['host'] or '?':<20} {x['via']:<10} с {_fmt(x['first_at'])}"
              f"  выдач {x['issued']}  код уст-ва {fpmod.short_code(json.loads(x['fp']))}{rel}")


def cmd_release(a, conn):
    r = _get(conn, a.code)
    if r["transfers_left"] <= 0 and not a.force:
        sys.exit("❌ Лимит переносов исчерпан (--force, если уверены)")
    cur = conn.execute("UPDATE activations SET released_at=? WHERE code=? AND seat=? AND "
                       "released_at IS NULL", (int(time.time()), r["code"], a.seat))
    if cur.rowcount == 0:
        sys.exit("❌ Место не занято")
    conn.execute("UPDATE classes SET transfers_left=MAX(transfers_left-1,0) WHERE code=?", (r["code"],))
    event(conn, r["code"], "release", f"seat={a.seat}")
    print("  ✅ Место освобождено. ВНИМАНИЕ: ПК, который его занимал, продолжит работать офлайн "
          "до окончания срока своей лицензии.")


def cmd_set(a, conn):
    r = _get(conn, a.code)
    if a.seats is not None:
        conn.execute("UPDATE classes SET seats=? WHERE code=?", (a.seats, r["code"]))
    if a.expires:
        conn.execute("UPDATE classes SET expires_at=? WHERE code=?", (_exp(a.expires), r["code"]))
    if a.transfers is not None:
        conn.execute("UPDATE classes SET transfers_left=? WHERE code=?", (a.transfers, r["code"]))
    if a.revoke:
        conn.execute("UPDATE classes SET revoked=1 WHERE code=?", (r["code"],))
    if a.unrevoke:
        conn.execute("UPDATE classes SET revoked=0 WHERE code=?", (r["code"],))
    event(conn, r["code"], "set", json.dumps({k: getattr(a, k) for k in
                                              ("seats", "expires", "transfers", "revoke", "unrevoke")}))
    print("  ✅ Обновлено. Для продления срока ПК должны получить новую лицензию: онлайн "
          "(сами при истечении) или новым class.itlic.")


def cmd_bundle(a, conn):
    keys = Keys(a.keys)
    reqs = []
    for root, _dirs, files in os.walk(a.requests):
        for n in files:
            if n.lower().endswith(".itreq"):
                try:
                    with open(os.path.join(root, n), "r", encoding="utf-8-sig") as f:
                        reqs.append(json.load(f))
                except Exception as e:
                    print(f"  ⚠ {n}: {e}")
    if not reqs:
        sys.exit("❌ В папке нет *.itreq")
    try:
        bundle, errors = issue_bundle(conn, keys, a.code, reqs, "", "cli-bundle")
    except ActivationError as e:
        sys.exit(f"❌ {e.code}")
    with open(a.output, "w", encoding="utf-8") as f:
        json.dump(bundle, f, ensure_ascii=False)
    print(f"  ✅ {a.output}: лицензий {len(bundle['licenses'])} из {len(reqs)} запросов")
    for e in errors:
        print(f"  ⚠ {e['host']}: {e['error']}")


def cmd_serve(a, _conn):
    keys = Keys(a.keys)
    handler = make_handler(lambda: db_open(a.db), keys, a.behind_proxy)
    srv = ThreadingHTTPServer((a.host, a.port), handler)
    srv.daemon_threads = True
    log.info("Сервер активации: http://%s:%s  (kid=%s, продукты %s, сертификат до %s)",
             a.host, a.port, keys.cert["kid"], keys.cert["pids"], _fmt(keys.cert["naf"]))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


def main(argv=None):
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description="Сервер активации Oi-Orda (v5, код класса)")
    ap.add_argument("--db", default=os.environ.get("OIORDA_ACT_DB", "activation.db"))
    sub = ap.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("serve", help="запустить HTTP API")
    s.add_argument("--keys", default=os.environ.get("OIORDA_SERVER_KEYS", "server.keys"))
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8080)
    s.add_argument("--behind-proxy", action="store_true", help="доверять X-Forwarded-For")

    c = sub.add_parser("create", help="выпустить код класса")
    c.add_argument("--product", type=int, required=True)
    c.add_argument("--variant", type=int, default=0)
    c.add_argument("--client", type=int, default=0)
    c.add_argument("--school", default="")
    c.add_argument("--seats", type=int, required=True)
    c.add_argument("--expires", required=True, help="ГГГГ-ММ-ДД (последний день действия)")
    c.add_argument("--transfers", type=int, default=3, help="сколько раз можно освобождать места")
    c.add_argument("--note", default="")
    c.add_argument("--write-key", help="записать class.key в файл")

    sub.add_parser("list", help="все коды")
    sh = sub.add_parser("show", help="код и активированные ПК")
    sh.add_argument("code")
    r = sub.add_parser("release", help="освободить место (замена сломанного ПК)")
    r.add_argument("code")
    r.add_argument("seat", type=int)
    r.add_argument("--force", action="store_true")
    st = sub.add_parser("set", help="изменить места/срок/отзыв")
    st.add_argument("code")
    st.add_argument("--seats", type=int)
    st.add_argument("--expires")
    st.add_argument("--transfers", type=int)
    st.add_argument("--revoke", action="store_true")
    st.add_argument("--unrevoke", action="store_true")
    b = sub.add_parser("bundle", help="офлайн: папка *.itreq → class.itlic (без хостинга)")
    b.add_argument("code")
    b.add_argument("requests")
    b.add_argument("-o", "--output", default="class.itlic")
    b.add_argument("--keys", default=os.environ.get("OIORDA_SERVER_KEYS", "server.keys"))

    a = ap.parse_args(argv)
    conn = db_open(a.db)
    {"serve": cmd_serve, "create": cmd_create, "list": cmd_list, "show": cmd_show,
     "release": cmd_release, "set": cmd_set, "bundle": cmd_bundle}[a.cmd](a, conn)


if __name__ == "__main__":
    main()
