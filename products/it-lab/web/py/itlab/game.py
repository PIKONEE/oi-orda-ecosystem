# -*- coding: utf-8 -*-
"""Игры в IT Lab: окно «Игра», рисование кадров, клавиатура и мышь.

    from itlab import game

    x = 100
    def update():                 # логика: ~30 раз в секунду
        global x
        if game.key("right"):
            x += 5

    def draw():                   # рисование кадра
        game.clear("black")
        game.rect(x, 200, 40, 40, "orange")
        game.text("Счёт: 0", 10, 10)

    game.run(update, draw)

Координаты экранные: (0, 0) — левый верхний угол, Y растёт вниз.
Клавиши: "left" "right" "up" "down" "space" "enter" "a"…"z" "0"…"9".
"""
import time

from itlab import _host

width = 640
height = 480
frame = 0
_buf = []
_running = False
_title = "Игра"
_state = {"keys": [], "mx": 0, "my": 0, "click": 0}
_last_click = 0
_clicked = False


def size(w, h):
    """Размер игрового поля (по умолчанию 640×480)."""
    global width, height
    width, height = int(w), int(h)


def title(text):
    global _title
    _title = str(text)


def clear(color="black"):
    _buf.append(["clear", str(color)])


def rect(x, y, w, h, color="white", outline=False):
    _buf.append(["rect", float(x), float(y), float(w), float(h), str(color), bool(outline)])


def circle(x, y, r, color="white", outline=False):
    _buf.append(["circle", float(x), float(y), float(r), str(color), bool(outline)])


def line(x1, y1, x2, y2, color="white", width=2):
    _buf.append(["line", float(x1), float(y1), float(x2), float(y2), str(color), float(width)])


def text(value, x, y, color="white", size=20):
    _buf.append(["text", str(value), float(x), float(y), str(color), float(size)])


def key(name):
    """Нажата ли (удерживается) клавиша."""
    return str(name).lower() in _state["keys"]


def mouse():
    """Положение мыши (x, y) на игровом поле."""
    return (_state["mx"], _state["my"])


def clicked():
    """Был ли щелчок мышью в этом кадре."""
    return _clicked


def collide(a, b):
    """Пересекаются ли прямоугольники a=(x, y, w, h) и b=(x, y, w, h)."""
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    return ax < bx + bw and bx < ax + aw and ay < by + bh and by < ay + ah


def stop():
    """Остановить игру."""
    global _running
    _running = False


def _send_frame():
    global _buf
    _host.send("game", {"w": width, "h": height, "title": _title, "ops": _buf})
    _buf = []


def run(update=None, draw=None, fps=30):
    """Игровой цикл: update() и draw() каждый кадр, пока не нажата «Стоп» или game.stop()."""
    global _running, frame, _state, _last_click, _clicked
    if not _host.IN_APP or _host.CHECK_MODE:   # проверка: один кадр
        if update:
            update()
        if draw:
            draw()
        return
    _running = True
    period = 1.0 / max(1, min(60, fps))
    if not _host.has_sab():
        # без общей памяти: кадры запрашивает окно (game._tick), Python не блокируется
        global _cb
        _cb = (update, draw)
        _host.ASYNC = "game"
        _host.send("game_start", {"w": width, "h": height, "title": _title,
                                  "async": True, "fps": max(1, min(60, fps))})
        return
    _host.send("game_start", {"w": width, "h": height, "title": _title})
    while _running:
        t0 = time.time()
        _state = _host.keys()
        _clicked = _state.get("click", 0) != _last_click
        _last_click = _state.get("click", 0)
        if update:
            update()
        if draw:
            draw()
        _send_frame()
        frame += 1
        _host.check_interrupt()
        left = period - (time.time() - t0)
        _host.sleep(max(1, int(left * 1000)))
    _host.send("game_stop", {})


_cb = (None, None)


def _tick(state_json):
    """Один кадр по запросу окна (режим без общей памяти). → True, пока игра идёт."""
    global _state, _last_click, _clicked, frame
    import json as _json
    try:
        _state = _json.loads(state_json)
    except ValueError:
        pass
    _clicked = _state.get("click", 0) != _last_click
    _last_click = _state.get("click", 0)
    update, draw = _cb
    if update:
        update()
    if draw:
        draw()
    _send_frame()
    frame += 1
    if not _running:
        _host.ASYNC = None
        _host.send("game_stop", {})
    return _running
