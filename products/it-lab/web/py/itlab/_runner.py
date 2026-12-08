# -*- coding: utf-8 -*-
"""Исполнение кода ученика: запуск, автопроверка, пошаговая трассировка, понятные ошибки.

Один и тот же модуль работает в приложении (Pyodide) и в валидаторе курса (CPython).
Все публичные функции принимают/возвращают JSON-строки — так проще передавать в JS.
"""
import ast
import builtins
import copy
import difflib
import io
import json
import re
import sys
import time
import traceback

from itlab import _host

FILENAME = "<main>"
MAX_OUTPUT = 200_000
TRACE_LIMIT = 4000


class TimeLimit(BaseException):
    """Программа работает слишком долго (BaseException — не ловится `except Exception`)."""


class OutputLimit(BaseException):
    pass


class _Out(io.StringIO):
    def write(self, s):
        if self.tell() + len(s) > MAX_OUTPUT:
            raise OutputLimit()
        return super().write(s)


# ═══════════════════════════ Понятные ошибки ═══════════════════════════

_ERR = [
    # (тип, regex по тексту, ru, kz)  {0},{1}… — группы regex
    ("NameError", r"name '(\w+)' is not defined",
     "Имя «{0}» не найдено. Переменная или функция с таким именем ещё не создана — проверь написание и порядок строк.{hint}",
     "«{0}» атауы табылмады. Мұндай айнымалы не функция әлі жасалмаған — жазылуын және жолдар ретін тексер.{hint}"),
    ("SyntaxError", r"unterminated string literal|EOL while scanning string literal",
     "Строка не закрыта: не хватает кавычки в конце текста.",
     "Жол жабылмаған: мәтіннің соңында тырнақша жетіспейді."),
    ("SyntaxError", r"expected ':'",
     "После if, elif, else, for, while или def нужно поставить двоеточие «:».",
     "if, elif, else, for, while немесе def-тен кейін қос нүкте «:» қою керек."),
    ("SyntaxError", r"'\(' was never closed|unexpected EOF|was never closed",
     "Скобка открыта, но не закрыта. Посчитай открывающие и закрывающие скобки.",
     "Жақша ашылған, бірақ жабылмаған. Ашылатын және жабылатын жақшаларды сана."),
    ("SyntaxError", r"unmatched '(.)'",
     "Лишняя закрывающая скобка «{0}».",
     "Артық жабатын жақша «{0}»."),
    ("SyntaxError", r"invalid syntax\. Perhaps you forgot a comma",
     "Похоже, пропущена запятая между значениями.",
     "Мәндердің арасында үтір жетіспейтін сияқты."),
    ("SyntaxError", r"cannot assign to|invalid syntax\. Maybe you meant '==' or ':='",
     "Здесь нельзя использовать «=». Для сравнения нужно «==», а присваивать можно только переменной.",
     "Мұнда «=» қолдануға болмайды. Салыстыру үшін «==» керек, ал мәнді тек айнымалыға беруге болады."),
    ("SyntaxError", r"invalid character '(.)'",
     "Недопустимый символ «{0}». Возможно, текст набран в русской раскладке или вставлены «умные» кавычки.",
     "Жарамсыз таңба «{0}». Мүмкін, мәтін басқа пернетақта тілінде терілген немесе «әдемі» тырнақша қойылған."),
    ("SyntaxError", r"",
     "Ошибка в записи программы (синтаксис). Проверь строку: скобки, кавычки, двоеточия.",
     "Бағдарлама жазылуында қате (синтаксис). Жолды тексер: жақшалар, тырнақшалар, қос нүкте."),
    ("IndentationError", r"expected an indented block",
     "После строки с двоеточием нужен отступ (4 пробела или Tab) в следующей строке.",
     "Қос нүктесі бар жолдан кейін келесі жолда шегініс (4 бос орын немесе Tab) керек."),
    ("IndentationError", r"unexpected indent",
     "Лишний отступ в начале строки. Убери пробелы слева.",
     "Жол басында артық шегініс. Сол жақтағы бос орындарды алып таста."),
    ("IndentationError", r"unindent does not match",
     "Отступы не совпадают: строки одного блока должны начинаться ровно на одном уровне.",
     "Шегіністер сәйкес емес: бір блоктың жолдары бір деңгейден басталуы керек."),
    ("TabError", r"",
     "В отступах смешаны пробелы и Tab. Используй что-то одно.",
     "Шегіністерде бос орын мен Tab араласқан. Біреуін ғана қолдан."),
    ("TypeError", r"can only concatenate str \(not \"(\w+)\"\) to str|unsupported operand type\(s\) for \+: 'int' and 'str'|unsupported operand type\(s\) for \+: 'float' and 'str'",
     "Нельзя складывать текст и число. Преврати число в текст через str(…) или текст в число через int(…).",
     "Мәтін мен санды қосуға болмайды. Санды str(…) арқылы мәтінге немесе мәтінді int(…) арқылы санға айналдыр."),
    ("TypeError", r"'(\w+)' object is not callable",
     "Объект типа {0} нельзя вызывать скобками (). Возможно, имя функции занято переменной.",
     "{0} түріндегі нысанды () жақшамен шақыруға болмайды. Мүмкін, функция атын айнымалы алып қойған."),
    ("TypeError", r"missing (\d+) required positional argument",
     "Функции передано меньше значений, чем нужно (не хватает {0}).",
     "Функцияға қажеттен аз мән берілді ({0} жетіспейді)."),
    ("TypeError", r"takes (\d+) positional arguments? but (\d+) (?:were|was) given",
     "Функция ждёт {0} значений, а передано {1}.",
     "Функция {0} мән күтеді, ал {1} берілді."),
    ("TypeError", r"'(\w+)' object is not subscriptable",
     "У значения типа {0} нельзя брать элемент по индексу [ ].",
     "{0} түріндегі мәннен [ ] индексі арқылы элемент алуға болмайды."),
    ("TypeError", r"'(\w+)' object is not iterable",
     "Значение типа {0} нельзя перебирать в цикле for.",
     "{0} түріндегі мәнді for циклінде өтуге болмайды."),
    ("TypeError", r"'<' not supported|'>' not supported",
     "Нельзя сравнивать значения разных типов (например, текст и число).",
     "Әртүрлі типтегі мәндерді салыстыруға болмайды (мысалы, мәтін мен сан)."),
    ("TypeError", r"",
     "Операция применена к значению неподходящего типа.",
     "Операция жарамсыз типтегі мәнге қолданылды."),
    ("ValueError", r"invalid literal for int\(\) with base 10: '(.*)'",
     "Не получилось превратить «{0}» в целое число. int() понимает только цифры.",
     "«{0}» бүтін санға айналмады. int() тек цифрларды түсінеді."),
    ("ValueError", r"could not convert string to float: '(.*)'",
     "Не получилось превратить «{0}» в число. Дробную часть пишут через точку: 3.5",
     "«{0}» санға айналмады. Бөлшек бөлігін нүкте арқылы жазады: 3.5"),
    ("ValueError", r"",
     "Неподходящее значение.",
     "Жарамсыз мән."),
    ("ZeroDivisionError", r"",
     "Деление на ноль. Проверь делитель перед делением.",
     "Нөлге бөлу. Бөлер алдында бөлгішті тексер."),
    ("IndexError", r"",
     "Индекс за пределами списка или строки. Помни: нумерация с 0, последний индекс — len(…) - 1.",
     "Индекс тізім немесе жол шегінен тыс. Есте сақта: нөмірлеу 0-ден басталады, соңғы индекс — len(…) - 1."),
    ("KeyError", r"(.*)",
     "В словаре нет ключа {0}.",
     "Сөздікте {0} кілті жоқ."),
    ("AttributeError", r"'(\w+)' object has no attribute '(\w+)'",
     "У значения типа {0} нет «{1}». Проверь написание.{hint}",
     "{0} түріндегі мәнде «{1}» жоқ. Жазылуын тексер.{hint}"),
    ("AttributeError", r"module '(\w+)' has no attribute '(\w+)'",
     "В модуле {0} нет «{1}». Проверь написание.{hint}",
     "{0} модулінде «{1}» жоқ. Жазылуын тексер.{hint}"),
    ("ModuleNotFoundError", r"No module named '(\w+)'",
     "Модуль «{0}» недоступен в IT Lab. Доступны: math, random, turtle, time, itlab и другие стандартные.",
     "«{0}» модулі IT Lab-та жоқ. Қолжетімді: math, random, turtle, time, itlab және басқа стандарттылар."),
    ("RecursionError", r"",
     "Функция вызывает сама себя бесконечно. Нужен случай, когда она останавливается.",
     "Функция өзін-өзі шексіз шақырады. Тоқтайтын жағдай керек."),
    ("UnboundLocalError", r"local variable '(\w+)'|cannot access local variable '(\w+)'",
     "Переменная «{0}» используется в функции до присваивания. Если она общая — добавь global {0}.",
     "«{0}» айнымалысы функцияда мән берілмей тұрып қолданылды. Ортақ болса — global {0} қос."),
    ("EOFError", r"",
     "Программа ждёт ввод, но данных больше нет. Проверь, сколько раз вызывается input().",
     "Бағдарлама енгізуді күтеді, бірақ дерек қалмады. input() қанша рет шақырылатынын тексер."),
    ("TimeLimit", r"",
     "Программа работает слишком долго. Возможно, цикл никогда не заканчивается.",
     "Бағдарлама тым ұзақ жұмыс істейді. Мүмкін, цикл ешқашан аяқталмайды."),
    ("OutputLimit", r"",
     "Программа выводит слишком много текста. Возможно, бесконечный цикл с print.",
     "Бағдарлама тым көп мәтін шығарады. Мүмкін, print бар шексіз цикл."),
    ("KeyboardInterrupt", r"",
     "Программа остановлена.",
     "Бағдарлама тоқтатылды."),
]

_NAMES = set(dir(builtins)) | {"print", "input", "range", "len", "int", "str", "float", "list",
                                "dict", "def", "return", "import", "while", "for", "if", "else",
                                "elif", "True", "False", "None"}


def _did_you_mean(name, ns):
    cands = set(_NAMES) | {k for k in (ns or {}) if not k.startswith("_")}
    m = difflib.get_close_matches(name, cands, n=1, cutoff=0.75)
    return m[0] if m else None


def friendly(exc, ns=None):
    """{type, line, raw, ru, kz} — объяснение ошибки для ученика."""
    etype = type(exc).__name__
    raw = str(exc)
    line = None
    if isinstance(exc, SyntaxError) and exc.filename == FILENAME:
        line = exc.lineno
        raw = exc.msg
    else:
        for fr in traceback.extract_tb(exc.__traceback__):
            if fr.filename == FILENAME:
                line = fr.lineno
    hint_ru = hint_kz = ""
    for t, rx, ru, kz in _ERR:
        if t != etype:
            continue
        m = re.search(rx, raw)
        if not m:
            continue
        groups = [g for g in m.groups() if g is not None] if m.groups() else []
        if etype in ("NameError", "AttributeError") and groups:
            alt = _did_you_mean(groups[-1], ns if etype == "NameError" else
                                {k: 1 for k in dir(type(exc).__name__)})
            if etype == "NameError" and alt and alt != groups[-1]:
                hint_ru = f" Может быть, ты имел(а) в виду «{alt}»?"
                hint_kz = f" Мүмкін, «{alt}» деп жазғың келді ме?"
        try:
            return {"type": etype, "line": line, "raw": raw,
                    "ru": ru.format(*groups, hint=hint_ru), "kz": kz.format(*groups, hint=hint_kz)}
        except (IndexError, KeyError):
            return {"type": etype, "line": line, "raw": raw,
                    "ru": ru.replace("{hint}", ""), "kz": kz.replace("{hint}", "")}
    return {"type": etype, "line": line, "raw": raw,
            "ru": f"Ошибка {etype}: {raw}", "kz": f"{etype} қатесі: {raw}"}


# ═══════════════════════════ Песочница запуска ═══════════════════════════

def _reset_modules():
    for name in ("turtle",):
        m = sys.modules.get(name)
        if m is not None and hasattr(m, "_reset_all"):
            m._reset_all()
    m = sys.modules.get("itlab.ui")
    if m is not None:
        m._reset()
    m = sys.modules.get("itlab.game")
    if m is not None:
        m._buf.clear()
        m.frame = 0


def _new_ns():
    return {"__name__": "__main__", "__builtins__": builtins}


def _compile(code):
    return compile(code, FILENAME, "exec")


def _deadline_tracer(seconds):
    end = time.monotonic() + seconds
    cnt = [0]

    def tr(frame, event, arg):
        cnt[0] += 1
        if cnt[0] & 1023 == 0 and time.monotonic() > end:
            raise TimeLimit()
        return tr
    return tr


class _Stdin:
    def __init__(self, text):
        self.lines = io.StringIO(text or "")

    def __call__(self, prompt=""):
        line = self.lines.readline()
        if not line:
            raise EOFError("EOF when reading a line")
        return line.rstrip("\n").rstrip("\r")


def _exec_isolated(code, stdin_text="", seconds=3.0, after=None):
    """Выполнить код в чистом окружении с заданным вводом. → (stdout, error|None, ns)."""
    _reset_modules()
    ns = _new_ns()
    out = _Out()
    old_out, old_input = sys.stdout, builtins.input
    old_check = _host.CHECK_MODE
    sys.stdout = out
    builtins.input = _Stdin(stdin_text)
    _host.CHECK_MODE = True
    err = None
    try:
        sys.settrace(_deadline_tracer(seconds))
        try:
            exec(_compile(code), ns)
            if after:
                after(ns)
        finally:
            sys.settrace(None)
    except BaseException as e:      # noqa: B902 — ловим всё, включая лимиты
        err = friendly(e, ns)
    finally:
        sys.stdout, builtins.input = old_out, old_input
        _host.CHECK_MODE = old_check
    return out.getvalue(), err, ns


def _norm(text):
    lines = [l.rstrip() for l in str(text).replace("\r\n", "\n").split("\n")]
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines)


# ═══════════════════════════ Правила (через ast) ═══════════════════════════

def _features(tree):
    feats = set()
    for node in ast.walk(tree):
        feats.add(type(node).__name__)
        if isinstance(node, ast.Call):
            f = node.func
            if isinstance(f, ast.Name):
                feats.add("Call:" + f.id)
            elif isinstance(f, ast.Attribute):
                feats.add("Call:" + f.attr)
        elif isinstance(node, ast.FunctionDef):
            feats.add("FunctionDef:" + node.name)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            mod = node.module if isinstance(node, ast.ImportFrom) else None
            for a in node.names:
                feats.add("Import:" + (mod or a.name))
        elif isinstance(node, ast.BinOp):
            feats.add("Op:" + type(node.op).__name__)
    if any(isinstance(n, (ast.For, ast.While)) for n in ast.walk(tree)):
        feats.add("Loop")
    return feats


_RULE_TEXT = {
    "For": ("цикл for", "for циклі"), "While": ("цикл while", "while циклі"),
    "Loop": ("цикл (for или while)", "цикл (for немесе while)"),
    "If": ("условие if", "if шарты"), "FunctionDef": ("свою функцию def", "өз функцияң def"),
    "Return": ("return", "return"), "ListComp": ("генератор списка", "тізім генераторы"),
    "Dict": ("словарь { }", "сөздік { }"), "List": ("список [ ]", "тізім [ ]"),
    "Global": ("global", "global"), "Break": ("break", "break"), "Continue": ("continue", "continue"),
    "Slice": ("срез [a:b]", "кесінді [a:b]"), "JoinedStr": ("f-строку", "f-жол"),
    "BoolOp": ("and / or", "and / or"), "Subscript": ("индекс [ ]", "индекс [ ]"),
}


def _rule_desc(r):
    key = r.split(":", 1)
    if r in _RULE_TEXT:
        return _RULE_TEXT[r]
    if key[0] == "Call":
        return (f"вызов {key[1]}()", f"{key[1]}() шақыру")
    if key[0] == "FunctionDef":
        return (f"функцию {key[1]}", f"{key[1]} функциясы")
    if key[0] == "Import":
        return (f"import {key[1]}", f"import {key[1]}")
    return (r, r)


def check_rules(code, rules):
    """[{ok, ru, kz}] по правилам задачи: require/forbid узлов ast."""
    res = []
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return res
    feats = _features(tree)
    for r in rules or []:
        if "require" in r:
            ok = r["require"] in feats
            d = _rule_desc(r["require"])
            msg = r.get("msg") or {"ru": f"Используй {d[0]}", "kz": f"{d[1]} қолдан"}
        elif "forbid" in r:
            ok = r["forbid"] not in feats
            d = _rule_desc(r["forbid"])
            msg = r.get("msg") or {"ru": f"Не используй {d[0]}", "kz": f"{d[1]} қолданба"}
        else:
            continue
        res.append({"ok": ok, "ru": msg.get("ru", ""), "kz": msg.get("kz", msg.get("ru", ""))})
    return res


# ═══════════════════════════ Автопроверка ═══════════════════════════

def _short(s, n=400):
    s = str(s)
    return s if len(s) <= n else s[:n] + "…"


def check(task_json, code):
    """Проверить решение. → JSON {passed, tests[], rules[], error}."""
    task = json.loads(task_json) if isinstance(task_json, str) else task_json
    kind = task.get("check", "io")
    limit = float(task.get("time", 3))
    result = {"passed": False, "tests": [], "rules": [], "error": None, "kind": kind}
    try:
        _compile(code)
    except SyntaxError as e:
        result["error"] = friendly(e)
        return json.dumps(result, ensure_ascii=False)

    tests = result["tests"]
    if kind == "io":
        for i, t in enumerate(task.get("tests", [])):
            out, err, _ = _exec_isolated(code, t.get("in", ""), limit)
            exp = _norm(t.get("out", ""))
            got = _norm(out)
            ok = err is None and got == exp
            tests.append({"n": i + 1, "ok": ok, "hidden": bool(t.get("hidden")),
                          "input": _short(t.get("in", "")), "expected": _short(exp),
                          "got": _short(got), "error": err})
    elif kind == "func":
        name = task.get("func")
        for i, c in enumerate(task.get("cases", [])):
            box = {}

            def call(ns, c=c, box=box):
                fn = ns.get(name)
                if not callable(fn):
                    raise NameError(f"name '{name}' is not defined")
                box["ret"] = fn(*copy.deepcopy(c.get("args", [])))
            out, err, _ = _exec_isolated(code, c.get("in", ""), limit, after=call)
            exp = c.get("ret")
            got = box.get("ret", None)
            num = (int, float)
            if (isinstance(exp, float) or isinstance(got, float)) and isinstance(exp, num) \
                    and not isinstance(exp, bool):
                ok = err is None and isinstance(got, num) and not isinstance(got, bool) \
                    and abs(got - exp) < 1e-6
            else:
                ok = err is None and got == exp
                if not ok and err is None and isinstance(exp, list) and isinstance(got, tuple):
                    ok = list(got) == exp
            if err is not None and err["type"] == "NameError" and name in err["raw"]:
                err = {"type": "NameError", "line": None, "raw": err["raw"],
                       "ru": f"Функция {name} не найдена. Объяви её: def {name}(…):",
                       "kz": f"{name} функциясы табылмады. Оны жарияла: def {name}(…):"}
            args = ", ".join(repr(a) for a in c.get("args", []))
            tests.append({"n": i + 1, "ok": ok, "hidden": bool(c.get("hidden")),
                          "input": f"{name}({args})", "expected": _short(repr(exp)),
                          "got": _short(repr(got)) if "ret" in box else "—", "error": err})
    elif kind == "turtle":
        import turtle as _t
        _, serr, _ = _exec_isolated(task.get("solution", ""), "", limit)
        want = _t.drawing()["segments"] if serr is None else []
        out, err, _ = _exec_isolated(code, "", limit)
        got = _t.drawing()["segments"]
        ok = err is None and bool(got) and _t.same_drawing(got, want)
        tests.append({"n": 1, "ok": ok, "hidden": False, "input": "",
                      "expected": f"рисунок из {len(_t._merge(want))} линий",
                      "got": f"рисунок из {len(_t._merge(got))} линий", "error": err,
                      "drawing": True})
    elif kind == "ui":
        from itlab import ui as _ui
        for i, c in enumerate(task.get("cases", [])):
            box = {}

            def act(ns, c=c, box=box):
                for k, v in (c.get("inputs") or {}).items():
                    _ui._values[str(k)] = str(v)
                for b in ([c["click"]] if isinstance(c.get("click"), str) else c.get("click", [])):
                    target = None
                    for w in _ui._widgets:
                        if w["type"] == "button" and (w["id"] == b or w["text"] == b):
                            target = w["id"]
                    if target is None:
                        raise LookupError(f"Кнопка «{b}» не найдена")
                    _ui.click(target)
                box["vals"] = dict(_ui._values)
            out, err, _ = _exec_isolated(code, "", limit, after=act)
            vals = box.get("vals", {})
            ok = err is None
            exp_parts, got_parts = [], []
            for k, v in (c.get("expect") or {}).items():
                exp_parts.append(f"{k} = {v}")
                got_parts.append(f"{k} = {vals.get(k, '—')}")
                ok = ok and str(vals.get(k, "")).strip() == str(v).strip()
            for k, v in (c.get("expect_contains") or {}).items():
                exp_parts.append(f"{k} ∋ {v}")
                got_parts.append(f"{k} = {vals.get(k, '—')}")
                ok = ok and str(v) in str(vals.get(k, ""))
            if err is not None and err["type"] == "LookupError":
                err = {"type": "LookupError", "line": None, "raw": err["raw"],
                       "ru": err["raw"], "kz": err["raw"].replace("Кнопка", "Батырма")
                       .replace("не найдена", "табылмады")}
            inp = ", ".join(f"{k}={v}" for k, v in (c.get("inputs") or {}).items())
            tests.append({"n": i + 1, "ok": ok, "hidden": bool(c.get("hidden")),
                          "input": (inp + " → " if inp else "") + "нажать " + str(c.get("click")),
                          "expected": "; ".join(exp_parts), "got": "; ".join(got_parts),
                          "error": err})
    else:   # "run": программа должна выполниться без ошибок (игры/проекты — один кадр)
        out, err, _ = _exec_isolated(code, task.get("stdin", ""), limit)
        tests.append({"n": 1, "ok": err is None, "hidden": False, "input": "",
                      "expected": "без ошибок", "got": "без ошибок" if err is None else "ошибка",
                      "error": err})

    result["rules"] = check_rules(code, task.get("rules"))
    result["passed"] = bool(tests) and all(t["ok"] for t in tests) and \
        all(r["ok"] for r in result["rules"])
    return json.dumps(result, ensure_ascii=False)


# ═══════════════════════════ Обычный запуск ═══════════════════════════

_last_ns = {}


def run(code):
    """Обычный запуск (вывод идёт прямо в терминал). → JSON {ok, error, async}."""
    global _last_ns
    _host.ASYNC = None
    _reset_modules()
    ns = _new_ns()
    _last_ns = ns
    err = None
    try:
        exec(_compile(code), ns)
    except BaseException as e:      # noqa: B902
        err = friendly(e, ns)
    finally:
        try:
            import turtle as _t
            _t.flush()
        except Exception:
            pass
        try:
            sys.stdout.flush()
        except Exception:
            pass
    if err is not None:
        _host.ASYNC = None
    return json.dumps({"ok": err is None, "error": err, "async": _host.ASYNC or ""},
                      ensure_ascii=False)


# ═══════════════════════════ Пошаговая трассировка ═══════════════════════════

_SKIP_TYPES = ("module", "function", "builtin_function_or_method", "type", "method")


def _val(v):
    try:
        t = type(v).__name__
        if t in ("function", "method"):
            return {"t": "функция", "v": f"{getattr(v, '__name__', '?')}()"}
        if t == "module":
            return None
        r = repr(v)
        if len(r) > 120:
            r = r[:117] + "…"
        out = {"t": t, "v": r}
        if isinstance(v, (list, tuple)) and len(v) <= 30:
            out["items"] = [repr(x)[:40] for x in v]
        return out
    except Exception:
        return {"t": "?", "v": "?"}


def _vars(d):
    out = {}
    for k, v in list(d.items()):
        if k.startswith("__") or k in ("_itlab_input",):
            continue
        val = _val(v)
        if val is not None:
            out[k] = val
    return out


def trace(code, stdin_text=None):
    """Выполнить с записью шагов. → JSON {steps[], out, error, truncated}.

    Ввод: если stdin_text задан — берётся из него, иначе input() идёт в окно (интерактивно).
    """
    _reset_modules()
    try:
        compiled = _compile(code)
    except SyntaxError as e:
        return json.dumps({"steps": [], "out": "", "error": friendly(e), "truncated": False},
                          ensure_ascii=False)
    ns = _new_ns()
    out = _Out()
    steps = []
    truncated = [False]
    old_out = sys.stdout
    old_input = builtins.input
    if stdin_text is not None:
        builtins.input = _Stdin(stdin_text)
    else:
        real = old_input

        def _inp(prompt=""):
            out.write(str(prompt))
            line = real("")
            out.write(line + "\n")
            return line
        builtins.input = _inp

    def snap(frame, event, arg=None):
        stack = []
        f = frame
        while f is not None:
            if f.f_code.co_filename == FILENAME:
                stack.append(f.f_code.co_name)
            f = f.f_back
        st = {"line": frame.f_lineno, "ev": event, "out": out.tell(),
              "stack": list(reversed(stack)),
              "locals": _vars(frame.f_locals)}
        if frame.f_code.co_name != "<module>":
            st["globals"] = _vars(frame.f_globals)
        if event == "return":
            v = _val(arg)
            st["ret"] = v["v"] if v else "None"
        steps.append(st)
        if len(steps) >= TRACE_LIMIT:
            truncated[0] = True
            raise TimeLimit()

    def tracer(frame, event, arg):
        if frame.f_code.co_filename != FILENAME:
            return None
        if event in ("line", "return"):
            snap(frame, event, arg)
        return tracer

    sys.stdout = out
    err = None
    _host.ASYNC = None
    try:
        sys.settrace(tracer)
        try:
            exec(compiled, ns)
        finally:
            sys.settrace(None)
    except BaseException as e:      # noqa: B902
        if not truncated[0]:
            err = friendly(e, ns)
    finally:
        sys.stdout, builtins.input = old_out, old_input
        try:
            import turtle as _t
            _t.flush()
        except Exception:
            pass
    if _host.ASYNC:                 # игра/приложение по шагам не «живут» дальше
        async_stop()
    return json.dumps({"steps": steps, "out": out.getvalue(), "error": err,
                       "truncated": truncated[0]}, ensure_ascii=False)


def complete(prefix):
    """Подсказки автодополнения по последнему запуску (имена переменных/функций)."""
    names = [k for k in _last_ns if not k.startswith("_") and k.startswith(prefix)]
    return json.dumps(sorted(names)[:50])


def async_mode():
    return _host.ASYNC or ""


def _async_call(fn, *args):
    try:
        r = fn(*args)
        return json.dumps({"ok": True, "running": bool(r) if r is not None else True})
    except BaseException as e:      # noqa: B902
        _host.ASYNC = None
        return json.dumps({"ok": False, "error": friendly(e, _last_ns)}, ensure_ascii=False)
    finally:
        try:
            sys.stdout.flush()
        except Exception:
            pass


def game_tick(state_json):
    from itlab import game
    return _async_call(game._tick, state_json)


def ui_event(ev_json):
    from itlab import ui
    return _async_call(ui._dispatch, ev_json)


def async_stop():
    from itlab import game, ui
    game._running = False
    ui._running = False
    _host.ASYNC = None
    return "{}"
