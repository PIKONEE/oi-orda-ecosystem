# -*- coding: utf-8 -*-
"""Приложения с кнопками в IT Lab (калькуляторы, конвертеры, викторины).

    from itlab import ui

    ui.title("Сумматор")
    ui.input("a", "Первое число")
    ui.input("b", "Второе число")
    ui.newline()

    def add():
        s = float(ui.get("a")) + float(ui.get("b"))
        ui.set("result", "Сумма: " + str(s))

    ui.button("Сложить", add)
    ui.newline()
    ui.label("", id="result")
    ui.run()

Если функции-обработчику нужен текст нажатой кнопки — объявите у неё один
параметр: def press(text): …  (удобно для кнопок калькулятора).
"""
import inspect
import json

from itlab import _host

_widgets = []
_handlers = {}
_values = {}
_title = "Приложение"
_running = False
_n = 0


def _id(prefix):
    global _n
    _n += 1
    return f"{prefix}{_n}"


def _render():
    _host.send("ui", {"title": _title, "widgets": _widgets})


def title(text):
    global _title
    _title = str(text)


def label(text="", id=None, size=16):
    wid = id or _id("label")
    _widgets.append({"type": "label", "id": wid, "text": str(text), "size": size})
    _values[wid] = str(text)
    return wid


def input(id, placeholder="", value=""):
    _widgets.append({"type": "input", "id": str(id), "placeholder": str(placeholder),
                     "value": str(value)})
    _values[str(id)] = str(value)
    return str(id)


def button(text, on_click=None, id=None):
    wid = id or _id("btn")
    _widgets.append({"type": "button", "id": wid, "text": str(text)})
    if on_click is not None:
        _handlers[wid] = (on_click, str(text))
    return wid


def newline():
    _widgets.append({"type": "br", "id": _id("br")})


def get(id):
    """Текст поля ввода или надписи."""
    return _values.get(str(id), "")


def set(id, text):
    """Изменить текст надписи или поля."""
    _values[str(id)] = str(text)
    for w in _widgets:
        if w["id"] == str(id):
            w["text" if w["type"] != "input" else "value"] = str(text)
    if _running:
        _host.send("ui_set", {"id": str(id), "text": str(text)})


def _dispatch(ev_json):
    """Событие от окна (режим без общей памяти)."""
    try:
        e = json.loads(ev_json)
    except ValueError:
        return
    for k, v in (e.get("values") or {}).items():
        _values[k] = v
    if e.get("type") == "click":
        h = _handlers.get(e.get("id"))
        if h:
            _call(h[0], h[1])


def stop():
    global _running
    _running = False


def _call(fn, text):
    try:
        n = len(inspect.signature(fn).parameters)
    except (TypeError, ValueError):
        n = 0
    return fn(text) if n >= 1 else fn()


def click(id):
    """Нажать кнопку из кода (удобно для проверки)."""
    h = _handlers.get(str(id))
    if h:
        _call(h[0], h[1])


def run():
    """Показать приложение и обрабатывать нажатия, пока не нажата «Стоп»."""
    global _running
    _render()
    if not _host.IN_APP or _host.CHECK_MODE:
        return
    _running = True
    if not _host.has_sab():
        _host.ASYNC = "ui"           # события присылает окно → ui._dispatch
        return
    while _running:
        ev = _host.wait_event(100)
        _host.check_interrupt()
        if not ev:
            continue
        try:
            e = json.loads(ev)
        except ValueError:
            continue
        for k, v in (e.get("values") or {}).items():
            _values[k] = v
        if e.get("type") == "click":
            h = _handlers.get(e.get("id"))
            if h:
                _call(h[0], h[1])
    _host.send("ui_stop", {})


def _reset():
    global _widgets, _handlers, _values, _title, _running, _n
    _widgets, _handlers, _values = [], {}, {}
    _title, _running, _n = "Приложение", False, 0
