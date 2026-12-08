# -*- coding: utf-8 -*-
"""
Действия оболочки, НЕ зависящие от движка (WebView2 / Qt): настройка лицензий,
экран активации (код класса, флешка, файл-запрос), core.storage, отметка времени,
режим установщика --setup-activate.

Движки только «переводят» эти действия в свой JS-мост и показывают диалоги.
"""

import json
import logging
import os
import sys
import threading

from .. import appdata
from .. import config as config_mod
from .. import license_v5
from .. import licensing
from .. import store
from ..device_id import get_device_id
from . import common

TOUCH_INTERVAL_SEC = 300
_clock_started = False


def configure_licensing(base: str, cfg: config_mod.ProductConfig):
    """Читает _secret.py и настраивает лицензии (v3/v4/v5). Возвращает info или None."""
    info = common.load_embedded_secret(base)
    if info is None:
        if not cfg.skip_activation:
            raise RuntimeError(
                "Не найден _secret.py. Сгенерируйте: "
                f"python -m product_core.keygen embed {cfg.product_id} > _secret.py")
    elif info["mode"] == "v4":
        licensing.configure_verify(
            info["public_key"], info["product_id"], app_name=cfg.slug,
            server_url=cfg.activation_server if cfg.class_activation else "",
            app_version=cfg.version)
    else:
        licensing.configure(info["secret"], info["product_id"], app_name=cfg.slug)
    return info


class Actions:
    """Общая логика моста. Все методы возвращают JSON-совместимые значения."""

    def __init__(self, cfg: config_mod.ProductConfig):
        self.cfg = cfg

    # ── информация / статус ──
    def info(self) -> dict:
        v5_on = license_v5.configured() and self.cfg.class_activation
        d = {"name": self.cfg.name, "version": self.cfg.version, "slug": self.cfg.slug,
             "class_activation": v5_on, "online": bool(v5_on and license_v5.server_url()),
             "device_id": get_device_id(), "device_code": "", "class_code": ""}
        if v5_on:
            try:
                d["device_code"] = license_v5.device_code()
                d["class_code"] = license_v5.saved_class_code()
            except Exception:
                logging.exception("info")
        return d

    def status(self) -> dict:
        try:
            return licensing.get_license_status()
        except Exception as e:
            logging.exception("status")
            return {"valid": False, "reason": str(e), "code": "error"}

    # ── активация ──
    def activate(self, text: str) -> dict:
        try:
            ok, msg = licensing.activate_any(text)
        except Exception as e:
            logging.exception("activate")
            ok, msg = False, f"Ошибка: {e}"
        return {"ok": bool(ok), "msg": msg}

    def auto_activate(self) -> dict:
        if not (license_v5.configured() and self.cfg.class_activation):
            st = self.status()
            return {"ok": bool(st.get("valid")), "msg": st.get("reason", ""), "how": "none",
                    "code": st.get("code")}
        try:
            return license_v5.auto_activate()
        except Exception as e:
            logging.exception("auto_activate")
            return {"ok": False, "msg": str(e), "how": "none", "code": "error"}

    def save_request(self, directory: str) -> dict:
        try:
            path = license_v5.write_request(directory)
            return {"ok": True, "msg": f"Файл-запрос сохранён: {path}", "path": path}
        except Exception as e:
            logging.exception("save_request")
            return {"ok": False, "msg": f"Не удалось сохранить файл-запрос: {e}"}

    def import_license_file(self, path: str) -> dict:
        try:
            with open(path, "rb") as f:
                data = f.read()
        except Exception as e:
            return {"ok": False, "msg": f"Не удалось прочитать файл: {e}"}
        text = data.decode("utf-8-sig", "ignore")
        if license_v5.configured() and ("OL5-" in text or text.lstrip().startswith("{")):
            ok, msg = license_v5.install_from_bundle(text)
        else:
            ok, msg = licensing.activate_any(text)
        return {"ok": bool(ok), "msg": msg}

    # ── core.storage ──
    def storage(self, op: str, key: str = "", value=None) -> dict:
        slug = self.cfg.slug
        try:
            if op == "get":
                return {"ok": True, "value": appdata.get(slug, key)}
            if op == "set":
                return {"ok": appdata.set(slug, key, value)}
            if op == "remove":
                return {"ok": appdata.remove(slug, key)}
            if op == "keys":
                return {"ok": True, "value": appdata.keys(slug, key or "")}
        except Exception as e:
            return {"ok": False, "error": str(e)}
        return {"ok": False, "error": "bad op"}


def start_clock_thread() -> None:
    """Периодически продвигает «высшую отметку» времени, пока программа открыта."""
    global _clock_started
    if _clock_started:
        return
    _clock_started = True

    def loop():
        ev = threading.Event()
        while not ev.wait(TOUCH_INTERVAL_SEC):
            try:
                license_v5.touch()
            except Exception:
                logging.exception("touch")
    try:
        license_v5.touch()
    except Exception:
        pass
    threading.Thread(target=loop, daemon=True, name="license-clock").start()


# ─── Режим установщика: <exe> --setup-activate --src "<папка Setup>" [--class-key CODE] ───

def _arg(argv, name):
    if name in argv:
        i = argv.index(name)
        if i + 1 < len(argv):
            return argv[i + 1]
    return None


def setup_activate(base: str, cfg: config_mod.ProductConfig, argv) -> int:
    """Вызывается установщиком после копирования файлов (без окна).

    1) сохраняет код класса (из /CLASSKEY= или class.key рядом с Setup.exe);
    2) ставит лицензию из class.itlic рядом с Setup.exe (класс без интернета);
    3) пробует онлайн-активацию кодом класса;
    4) если не вышло — кладёт файл-запрос в <папка Setup>\\requests\\ (для пакетной
       активации через флешку).
    Всегда возвращает 0 — установку не роняем.
    """
    src = (_arg(argv, "--src") or "").strip().strip('"')
    if src.endswith("."):
        src = src[:-1]
    code = (_arg(argv, "--class-key") or "").strip()
    log_lines = []

    def log(m):
        log_lines.append(m)
        logging.info("[setup-activate] %s", m)

    try:
        configure_licensing(base, cfg)
        if not (license_v5.configured() and cfg.class_activation):
            log("активация кодом класса выключена в product.json")
            return 0
        license_v5.device_private_key()           # создаём ключ устройства (под DPAPI)
        if code and license_v5.save_class_code(code):
            log("код класса сохранён из параметра установщика")
        extra = [src] if src and os.path.isdir(src) else []
        res = license_v5.auto_activate(extra_dirs=extra, online=True)
        log(f"результат: {res.get('how')} ok={res.get('ok')} {res.get('msg')}")
        if not res.get("ok") and extra:
            try:
                p = license_v5.write_request(os.path.join(src, "requests"))
                log(f"файл-запрос: {p}")
            except Exception as e:
                log(f"файл-запрос не записан: {e}")
            try:   # копия запроса в хранилище — её можно забрать позже
                license_v5.write_request(os.path.join(store.store_dir(cfg.slug), "requests"))
            except Exception:
                pass
    except Exception as e:
        logging.exception("setup-activate")
        log(f"ошибка: {e}")
    finally:
        try:
            with open(os.path.join(store.store_dir(cfg.slug), "setup-activate.log"), "a",
                      encoding="utf-8") as f:
                f.write("\n".join(log_lines) + "\n")
        except Exception:
            pass
    return 0


def handle_cli(base: str, cfg: config_mod.ProductConfig, argv=None):
    """Если запущены в служебном режиме — выполняет его и возвращает код выхода, иначе None."""
    argv = list(sys.argv if argv is None else argv)
    if "--setup-activate" in argv:
        return setup_activate(base, cfg, argv)
    if "--device-info" in argv:          # для поддержки: что видит программа
        configure_licensing(base, cfg)
        from .. import fingerprint
        print(json.dumps({"device_id": get_device_id(), "device_code": fingerprint.short_code(),
                          "components": sorted(fingerprint.collect().keys()),
                          "status": licensing.get_license_status()},
                         ensure_ascii=False, indent=1))
        return 0
    return None
