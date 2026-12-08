# -*- coding: utf-8 -*-
"""Черепашка IT Lab — совместима со стандартным `turtle` по основным командам.

Холст 600×600, центр (0, 0), ось Y вверх, 0° — вправо, углы против часовой.
Рисунок записывается как список команд и анимируется в окне «Холст».
"""
import math

from itlab import _host

_W, _H = 600, 600
_COLORS = {"": None}
_commands = []          # ещё не отправленные команды
_segments = []          # все отрезки текущего запуска (для автопроверки)
_dots = []
_turtles = []
_bg = "white"
_FLUSH = 400


def _fmt(v):
    return round(float(v), 2)


def _color(args):
    if not args:
        return None
    if len(args) == 1:
        c = args[0]
        if isinstance(c, (tuple, list)) and len(c) == 3:
            r, g, b = c
            if all(isinstance(x, float) and x <= 1.0 for x in (r, g, b)):
                r, g, b = int(r * 255), int(g * 255), int(b * 255)
            return "#%02x%02x%02x" % (int(r), int(g), int(b))
        return str(c)
    if len(args) == 3:
        return _color((tuple(args),))
    return str(args[0])


def _emit(cmd):
    _commands.append(cmd)
    if len(_commands) >= _FLUSH:
        flush()


def flush():
    """Отправить накопленные команды в окно."""
    global _commands
    if _commands:
        batch, _commands = _commands, []
        _host.send("turtle", batch)


def _reset_all():
    """Сброс перед новым запуском (вызывает среда)."""
    global _commands, _bg, _default
    _commands = []
    _segments.clear()
    _dots.clear()
    _turtles.clear()
    _bg = "white"
    _default = None


def drawing():
    """Отрезки и точки текущего рисунка (для проверки)."""
    return {"segments": list(_segments), "dots": list(_dots)}


class Turtle:
    def __init__(self, shape="classic", visible=True):
        self._x = 0.0
        self._y = 0.0
        self._h = 0.0
        self._pen = True
        self._pencolor = "black"
        self._fillcolor = "black"
        self._width = 1
        self._speed = 6
        self._visible = visible
        self._fill = None
        self._id = len(_turtles)
        _turtles.append(self)
        self._state()

    # ── служебное ──
    def _state(self):
        _emit({"t": "turtle", "id": self._id, "x": _fmt(self._x), "y": _fmt(self._y),
               "h": _fmt(self._h), "v": self._visible, "c": self._pencolor, "s": self._speed})

    def _move(self, x, y):
        x0, y0 = self._x, self._y
        self._x, self._y = float(x), float(y)
        if self._pen:
            _segments.append((_fmt(x0), _fmt(y0), _fmt(x), _fmt(y)))
            _emit({"t": "line", "id": self._id, "x1": _fmt(x0), "y1": _fmt(y0), "x2": _fmt(x),
                   "y2": _fmt(y), "c": self._pencolor, "w": self._width, "s": self._speed})
        else:
            _emit({"t": "move", "id": self._id, "x": _fmt(x), "y": _fmt(y), "s": self._speed})
        if self._fill is not None:
            self._fill.append((_fmt(x), _fmt(y)))

    # ── движение ──
    def forward(self, distance):
        r = math.radians(self._h)
        self._move(self._x + distance * math.cos(r), self._y + distance * math.sin(r))
    fd = forward

    def backward(self, distance):
        self.forward(-distance)
    back = bk = backward

    def left(self, angle):
        self._h = (self._h + angle) % 360
        _emit({"t": "turn", "id": self._id, "h": _fmt(self._h), "s": self._speed})
    lt = left

    def right(self, angle):
        self.left(-angle)
    rt = right

    def goto(self, x, y=None):
        if y is None:
            x, y = x
        self._move(x, y)
    setpos = setposition = goto

    def setx(self, x):
        self._move(x, self._y)

    def sety(self, y):
        self._move(self._x, y)

    def setheading(self, angle):
        self._h = angle % 360
        _emit({"t": "turn", "id": self._id, "h": _fmt(self._h), "s": self._speed})
    seth = setheading

    def home(self):
        self.goto(0, 0)
        self.setheading(0)

    def circle(self, radius, extent=None, steps=None):
        if extent is None:
            extent = 360
        frac = abs(extent) / 360
        if steps is None:
            steps = 1 + int(min(11 + abs(radius) / 6.0, 59.0) * frac)
        w = 1.0 * extent / steps
        w2 = 0.5 * w
        length = 2.0 * radius * math.sin(math.radians(w2))
        if radius < 0:
            length, w, w2 = -length, -w, -w2
        self._h = (self._h + w2) % 360
        for _ in range(steps):
            self.forward(length)
            self._h = (self._h + w) % 360
        self._h = (self._h - w2) % 360
        _emit({"t": "turn", "id": self._id, "h": _fmt(self._h), "s": self._speed})

    def dot(self, size=None, *color):
        size = size or max(self._width + 4, self._width * 2)
        c = _color(color) or self._pencolor
        _dots.append((_fmt(self._x), _fmt(self._y), _fmt(size)))
        _emit({"t": "dot", "x": _fmt(self._x), "y": _fmt(self._y), "r": _fmt(size / 2), "c": c,
               "s": self._speed})

    def stamp(self):
        self.dot(8)

    # ── перо ──
    def penup(self):
        self._pen = False
    pu = up = penup

    def pendown(self):
        self._pen = True
    pd = down = pendown

    def isdown(self):
        return self._pen

    def pensize(self, width=None):
        if width is None:
            return self._width
        self._width = max(1, width)
    width = pensize

    def pencolor(self, *args):
        if not args:
            return self._pencolor
        self._pencolor = _color(args)
        self._state()

    def fillcolor(self, *args):
        if not args:
            return self._fillcolor
        self._fillcolor = _color(args)

    def color(self, *args):
        if not args:
            return self._pencolor, self._fillcolor
        if len(args) == 2 and not all(isinstance(a, (int, float)) for a in args):
            self._pencolor, self._fillcolor = _color(args[:1]), _color(args[1:])
        else:
            self._pencolor = self._fillcolor = _color(args)
        self._state()

    def begin_fill(self):
        self._fill = [(_fmt(self._x), _fmt(self._y))]

    def end_fill(self):
        if self._fill and len(self._fill) > 2:
            _emit({"t": "fill", "pts": self._fill, "c": self._fillcolor, "s": self._speed})
        self._fill = None

    def filling(self):
        return self._fill is not None

    # ── прочее ──
    def speed(self, s=None):
        names = {"fastest": 0, "fast": 10, "normal": 6, "slow": 3, "slowest": 1}
        if s is None:
            return self._speed
        s = names.get(s, s)
        self._speed = int(s) if 0 <= int(s) <= 10 else 0

    def hideturtle(self):
        self._visible = False
        self._state()
    ht = hideturtle

    def showturtle(self):
        self._visible = True
        self._state()
    st = showturtle

    def isvisible(self):
        return self._visible

    def write(self, arg, move=False, align="left", font=("Arial", 14, "normal")):
        size = font[1] if isinstance(font, (tuple, list)) and len(font) > 1 else 14
        _emit({"t": "text", "x": _fmt(self._x), "y": _fmt(self._y), "text": str(arg),
               "c": self._pencolor, "size": size, "align": align, "s": self._speed})

    def position(self):
        return (round(self._x, 6), round(self._y, 6))
    pos = position

    def xcor(self):
        return round(self._x, 6)

    def ycor(self):
        return round(self._y, 6)

    def heading(self):
        return round(self._h, 6)

    def distance(self, x, y=None):
        if y is None:
            x, y = x
        return math.hypot(x - self._x, y - self._y)

    def towards(self, x, y=None):
        if y is None:
            x, y = x
        return math.degrees(math.atan2(y - self._y, x - self._x)) % 360

    def shape(self, name=None):
        return "classic"

    def shapesize(self, *a, **k):
        pass

    def clear(self):
        _emit({"t": "clear"})

    def reset(self):
        self.clear()
        self.__init__()

    def getscreen(self):
        return Screen()


class _Screen:
    def bgcolor(self, *args):
        global _bg
        if not args:
            return _bg
        _bg = _color(args)
        _emit({"t": "bg", "c": _bg})

    def setup(self, width=None, height=None, *a, **k):
        pass

    def title(self, *a):
        pass

    def tracer(self, *a, **k):
        pass

    def update(self):
        flush()

    def delay(self, *a):
        pass

    def mainloop(self):
        flush()
    done = exitonclick = mainloop

    def bye(self):
        flush()

    def window_width(self):
        return _W

    def window_height(self):
        return _H

    def clear(self):
        _emit({"t": "clear"})
    clearscreen = clear

    def listen(self, *a):
        pass

    def onkey(self, *a, **k):
        pass
    onkeypress = onclick = onscreenclick = ontimer = onkey


_screen = _Screen()


def Screen():
    return _screen


Pen = RawTurtle = Turtle
_default = None


def _t():
    global _default
    if _default is None:
        _default = Turtle()
    return _default


def _make(name):
    def f(*a, **k):
        return getattr(_t(), name)(*a, **k)
    f.__name__ = name
    return f


for _n in ("forward fd backward back bk left lt right rt goto setpos setposition setx sety "
           "setheading seth home circle dot stamp penup pu up pendown pd down isdown pensize width "
           "pencolor fillcolor color begin_fill end_fill filling speed hideturtle ht showturtle st "
           "isvisible write position pos xcor ycor heading distance towards shape shapesize "
           "reset").split():
    globals()[_n] = _make(_n)


def clear():
    _emit({"t": "clear"})


def bgcolor(*args):
    return _screen.bgcolor(*args)


def done():
    flush()


mainloop = exitonclick = bye = done


def setup(*a, **k):
    pass


def title(*a):
    pass


def tracer(*a, **k):
    pass


def update():
    flush()


def delay(*a):
    pass


def listen(*a):
    pass


def onkey(*a, **k):
    pass


onkeypress = onclick = onscreenclick = ontimer = onkey


# ═══ Сравнение рисунков (автопроверка) ═══

def _canon(segments):
    """Набор отрезков без учёта направления, сдвига, поворота на 90° и зеркала."""
    segs = [s for s in segments if abs(s[0] - s[2]) > 0.05 or abs(s[1] - s[3]) > 0.05]
    if not segs:
        return []
    variants = []
    for sx, sy, swap in ((1, 1, 0), (-1, 1, 0), (1, -1, 0), (-1, -1, 0),
                         (1, 1, 1), (-1, 1, 1), (1, -1, 1), (-1, -1, 1)):
        pts = []
        for x1, y1, x2, y2 in segs:
            a = (sx * x1, sy * y1)
            b = (sx * x2, sy * y2)
            if swap:
                a, b = (a[1], a[0]), (b[1], b[0])
            pts.append((a, b))
        mx = min(min(a[0], b[0]) for a, b in pts)
        my = min(min(a[1], b[1]) for a, b in pts)
        norm = set()
        for a, b in pts:
            a = (round(a[0] - mx), round(a[1] - my))
            b = (round(b[0] - mx), round(b[1] - my))
            norm.add(tuple(sorted((a, b))))
        variants.append(sorted(norm))
    return min(variants)


def _merge(segments):
    """Склеить отрезки, лежащие на одной прямой и касающиеся/перекрывающиеся
    (forward(50) дважды = forward(100); квадрат, начатый с середины стороны)."""
    segs = [s for s in segments if abs(s[0] - s[2]) > 0.05 or abs(s[1] - s[3]) > 0.05]
    groups = {}
    for x1, y1, x2, y2 in segs:
        dx, dy = x2 - x1, y2 - y1
        ang = math.atan2(dy, dx) % math.pi
        if abs(ang - math.pi) < 1e-3:
            ang = 0.0
        ux, uy = math.cos(ang), math.sin(ang)
        off = -uy * x1 + ux * y1                      # расстояние прямой от начала координат
        key = (round(ang, 3), round(off, 1))
        t1, t2 = sorted((ux * x1 + uy * y1, ux * x2 + uy * y2))
        groups.setdefault(key, (ux, uy, off, []))[3].append((t1, t2))
    out = []
    for ux, uy, off, spans in groups.values():
        spans.sort()
        cur = list(spans[0])
        merged = []
        for a, b in spans[1:]:
            if a <= cur[1] + 0.5:
                cur[1] = max(cur[1], b)
            else:
                merged.append(cur)
                cur = [a, b]
        merged.append(cur)
        for a, b in merged:
            px, py = -uy * off, ux * off
            out.append((px + ux * a, py + uy * a, px + ux * b, py + uy * b))
    return out


def same_drawing(a, b):
    """Совпадают ли два рисунка (как множества отрезков, с точностью до ~1 px)."""
    return _canon(_merge(a)) == _canon(_merge(b))
