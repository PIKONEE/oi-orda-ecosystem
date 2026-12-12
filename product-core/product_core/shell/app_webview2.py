# -*- coding: utf-8 -*-
"""
Лёгкая Windows-оболочка на СИСТЕМНОМ движке (Edge WebView2 через pywebview).

Не бандлит Chromium → размер продукта в разы меньше (как APK на Android, где
используется системный WebView). Защита та же, что в Qt-оболочке:
  - лицензия проверяется публичным ключом Ed25519 (логика в licensing.py — без изменений);
  - контент отдаётся локальным сервером 127.0.0.1 (случайный порт + секретный токен),
    расшифровывается В ПАМЯТИ; на диск plaintext не пишется; без активной лицензии — отказ;
  - DevTools/контекстное меню выключены (pywebview debug=False).

Точка входа — та же: product_core.shell.run(__file__) (диспетчер в __init__.py).
"""

import logging
import os
import secrets
import socket
import threading
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s - %(levelname)s - %(message)s")

import webview

from .. import config as config_mod
from .. import licensing
from .. import _protocol as proto
from ..device_id import get_device_id
from . import actions as actions_mod
from . import common

# Шим: даёт контенту привычный window.core поверх моста pywebview.
# Ставится после загрузки страницы; если страница уже определила core — не трогаем.
_SHIM_JS = """
(function(){
  if(window.__coreShim) return; window.__coreShim=1;
  function api(){ return (window.pywebview && window.pywebview.api) || null; }
  function call(name, args, cb, asJson){
    var a=api(); if(!a||!a[name]){ if(cb)cb(null); return Promise.resolve(null); }
    return a[name].apply(a, args||[]).then(function(v){
      if(cb) cb(asJson ? JSON.stringify(v) : v); return v; });
  }
  if(!window.core){
    window.core = {
      getDeviceId:function(cb){return call('get_device_id',[],cb);},
      getStatus:function(cb){return call('get_status',[],cb,true);},
      getInfo:function(cb){return call('get_info',[],cb,true);},
      activateKey:function(k){var a=api();if(a)a.activate(k).then(function(r){
        if(r&&r.ok){if(window.onActivationSuccess)onActivationSuccess(r.msg);}
        else{if(window.onActivationError)onActivationError((r&&r.msg)||'Ошибка');}});},
      autoActivate:function(cb){return call('auto_activate',[],cb,true);},
      saveRequest:function(cb){return call('save_request',[],cb,true);},
      openLicenseFile:function(cb){return call('open_license_file',[],cb,true);},
      // Сохранить текстовый файл через системный диалог: await core.saveFile('журнал.csv', text)
      saveFile:function(name,text,cb){return call('save_file',[String(name),String(text)]).then(function(r){if(cb)cb(r);return r;});},
      log:function(m){var a=api();if(a){try{a.log(String(m));}catch(e){}}},
      // Постоянное хранилище (переживает перезапуск; общее для всех учёток ПК).
      // Promise-API: await core.storage.get('progress') → строка | null
      storage:{
        get:function(k,cb){return call('storage',['get',k,null]).then(function(r){var v=r&&r.ok?r.value:null;if(cb)cb(v);return v;});},
        set:function(k,v,cb){return call('storage',['set',k,v]).then(function(r){var ok=!!(r&&r.ok);if(cb)cb(ok);return ok;});},
        remove:function(k,cb){return call('storage',['remove',k,null]).then(function(r){var ok=!!(r&&r.ok);if(cb)cb(ok);return ok;});},
        keys:function(p,cb){return call('storage',['keys',p||'',null]).then(function(r){var v=r&&r.ok?r.value:[];if(cb)cb(v);return v;});}
      }
    };
    try{ window.dispatchEvent(new Event('coreready')); }catch(e){}
  }
})();
"""


def _make_handler(content_dir, key_getter, is_unlocked, token, isolate=False):
    real_dir = os.path.realpath(content_dir)
    prefix = "/" + token + "/"

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _deny(self, code=403):
            try:
                self.send_response(code)
                self.end_headers()
            except Exception:
                pass

        def do_GET(self):
            try:
                path = self.path.split("?", 1)[0].split("#", 1)[0]
                if not path.startswith(prefix):      # без токена — отказ
                    return self._deny(403)
                if not is_unlocked():                # без активной лицензии — отказ
                    return self._deny(403)
                rel = path[len(prefix):] or "index.html"
                full = os.path.realpath(os.path.join(real_dir, rel))
                if not (full == real_dir or full.startswith(real_dir + os.sep)) \
                        or not os.path.isfile(full):
                    return self._deny(404)
                with open(full, "rb") as f:
                    raw = f.read()
                if proto.is_encrypted_content(raw):    # OLENC2 (AES-GCM) и старый OLENC1
                    key = key_getter()
                    if key is None:
                        return self._deny(403)
                    data = proto.decrypt_content(raw, key)
                else:
                    data = raw                       # dev-режим: не зашифровано
                if data is None:
                    return self._deny(500)
                self.send_response(200)
                self.send_header("Content-Type", common.mime_for(full))
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                if isolate:   # SharedArrayBuffer (Pyodide: input(), прерывание «Стоп»)
                    self.send_header("Cross-Origin-Opener-Policy", "same-origin")
                    self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
                    self.send_header("Cross-Origin-Resource-Policy", "same-origin")
                self.end_headers()
                self.wfile.write(data)
            except Exception:
                logging.exception("Ошибка сервера контента")
                self._deny(500)

    return Handler


class _ExclusiveServer(ThreadingHTTPServer):
    """Без SO_REUSEADDR: на Windows он позволяет «занять» уже чужой порт, и два
    процесса делили бы один адрес. Вместо этого — эксклюзивная привязка."""
    allow_reuse_address = False
    daemon_threads = True

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            try:
                self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            except OSError:
                pass
        super().server_bind()


class ContentServer:
    """Локальный сервер контента: 127.0.0.1, случайный порт + токен, расшифровка в памяти."""

    def __init__(self, content_dir, key_getter, is_unlocked, slug="product", isolate=False):
        self.token = secrets.token_urlsafe(18)
        handler = _make_handler(content_dir, key_getter, is_unlocked, self.token, isolate)
        self.httpd = self._bind(handler, slug)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    @staticmethod
    def _bind(handler, slug):
        """Постоянный порт для продукта → постоянный origin → localStorage/IndexedDB
        не теряются между запусками. Если порт занят — соседние, затем случайный."""
        preferred = 20000 + zlib.crc32(slug.encode()) % 20000
        for port in [preferred + i for i in range(8)] + [0]:
            try:
                srv = _ExclusiveServer(("127.0.0.1", port), handler)
                if port and port != preferred:
                    logging.warning("Порт %s занят, контент на %s (origin изменился)", preferred, port)
                elif not port:
                    logging.warning("Постоянные порты заняты — случайный порт (localStorage не сохранится; "
                                    "используйте core.storage)")
                return srv
            except OSError:
                continue
        raise OSError("Не удалось открыть локальный сервер контента")

    def url(self, entry: str) -> str:
        return f"http://127.0.0.1:{self.port}/{self.token}/{entry}"


class Api:
    """JS-мост (pywebview js_api). Имена методов видны как window.pywebview.api.*."""

    def __init__(self, cfg):
        # ВАЖНО: внутренние ссылки — строго с префиксом "_". Иначе pywebview
        # включает публичные атрибуты в JS-мост и пытается сериализовать
        # self.window → window.native (нативная WinForms-форма) → её свойства
        # (AccessibilityObject, DataBindings, browser.webview …), которые
        # ссылаются сами на себя через .NET-перечисления (Empty/Never/A …) →
        # бесконечная рекурсия и подвисание процесса («Python не отвечает»).
        self._cfg = cfg
        self._act = actions_mod.Actions(cfg)
        self._window = None
        self._content_url = None
        self._unlocked = False

    # gate для сервера контента
    def unlocked(self) -> bool:
        return self._unlocked or self._cfg.skip_activation

    def get_device_id(self):
        return get_device_id()

    def get_status(self):
        return self._act.status()

    def get_info(self):
        return self._act.info()

    def log(self, msg):
        logging.info("[web] %s", msg)
        return True

    def activate(self, key):
        r = self._act.activate(key)
        if r["ok"]:
            self._on_activated()
        return r

    def auto_activate(self):
        r = self._act.auto_activate()
        if r.get("ok") and r.get("how") != "already":
            self._on_activated()
        elif r.get("ok"):
            self._on_activated(delay=0.1)
        return r

    def save_request(self):
        d = self._dialog("folder")
        if not d:
            return {"ok": False, "msg": "", "cancelled": True}
        return self._act.save_request(d)

    def open_license_file(self):
        path = self._dialog("open")
        if not path:
            return {"ok": False, "msg": "", "cancelled": True}
        r = self._act.import_license_file(path)
        if r["ok"]:
            self._on_activated()
        return r

    def save_file(self, name, text):
        path = self._dialog("save", name)
        if not path:
            return {"ok": False, "cancelled": True}
        try:
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(text)
            return {"ok": True, "path": path}
        except Exception as e:
            logging.exception("save_file")
            return {"ok": False, "msg": str(e)}

    def storage(self, op, key="", value=None):
        return self._act.storage(op, key, value)

    def _dialog(self, kind, name=""):
        if not self._window:
            return None
        FD = getattr(webview, "FileDialog", None)
        try:
            if kind == "save":
                t = FD.SAVE if FD else webview.SAVE_DIALOG
                res = self._window.create_file_dialog(t, save_filename=name or "file.txt")
            elif kind == "folder":
                t = FD.FOLDER if FD else webview.FOLDER_DIALOG
                res = self._window.create_file_dialog(t)
            else:
                t = FD.OPEN if FD else webview.OPEN_DIALOG
                res = self._window.create_file_dialog(
                    t, allow_multiple=False,
                    file_types=("Лицензии (*.itlic;*.txt;*.lic)", "Все файлы (*.*)"))
        except Exception:
            logging.exception("Диалог выбора файла")
            return None
        if not res:
            return None
        return res[0] if isinstance(res, (list, tuple)) else res

    def _on_activated(self, delay=1.2):
        self._unlocked = True
        actions_mod.start_clock_thread()
        threading.Timer(delay, self._go_content).start()

    def _go_content(self):
        try:
            if self._window:
                self._window.load_url(self._content_url)
        except Exception:
            logging.exception("Ошибка перехода к контенту")


def _allow_camera(window):
    """Камера для QR-кода на экране активации: разрешаем без всплывающего окна WebView2.
    Только камера и только один раз на окно; остальные разрешения — как по умолчанию."""
    if getattr(window, "_oi_cam", False):
        return
    try:
        from System import Action
        form = window.native

        def attach():
            from Microsoft.Web.WebView2.Core import (
                CoreWebView2PermissionKind as Kind, CoreWebView2PermissionState as State)

            def on_perm(_sender, args):
                if args.PermissionKind == Kind.Camera:
                    args.State = State.Allow

            form.browser.webview.CoreWebView2.PermissionRequested += on_perm

        form.Invoke(Action(attach))
        window._oi_cam = True
    except Exception:
        logging.exception("Не удалось разрешить камеру для QR")


def run(entry_file: str) -> int:
    base = common.base_dir(entry_file)
    cfg = config_mod.load(base)

    rc = actions_mod.handle_cli(base, cfg)      # служебные режимы (установщик и т.п.)
    if rc is not None:
        return rc

    actions_mod.configure_licensing(base, cfg)

    api = Api(cfg)
    server = ContentServer(cfg.content_dir, licensing.get_content_key, api.unlocked,
                           slug=cfg.slug, isolate=cfg.cross_origin_isolation)
    api._content_url = server.url(cfg.entry_html)

    if cfg.skip_activation or licensing.is_activated():
        api._unlocked = True
        actions_mod.start_clock_thread()
        initial = api._content_url
    else:
        initial = common.activation_html_path(base) or "data:text/html,activation.html not found"

    window = webview.create_window(
        cfg.window_title, url=initial, js_api=api,
        fullscreen=cfg.fullscreen, width=1280, height=800,
        text_select=not cfg.anti_copy,
    )
    api._window = window

    def on_loaded():
        _allow_camera(window)
        try:
            window.evaluate_js(_SHIM_JS)
            if cfg.anti_copy:
                window.evaluate_js(common.ANTI_COPY_JS)
        except Exception:
            logging.exception("Ошибка инжекта JS")

    window.events.loaded += on_loaded

    # отдельное хранилище (localStorage и т.п. сохраняются между запусками)
    appdata = os.environ.get("APPDATA") or os.path.expanduser("~")
    storage = os.path.join(appdata, cfg.slug, "webview")
    try:
        os.makedirs(storage, exist_ok=True)
    except Exception:
        storage = None

    # debug=False → DevTools и контекстное меню выключены (замена «глушилке» отладки)
    webview.start(debug=False, private_mode=False, storage_path=storage)
    return 0
