# -*- coding: utf-8 -*-
"""Связь Python-кода ученика с окном IT Lab.

В приложении (Pyodide в Web Worker) воркер регистрирует JS-модуль `_itlab_js`
с функциями send / wait_event / sleep / keys / check_interrupt.
Вне приложения (проверка курса на CPython) — тихие заглушки.
"""
import json

try:
    import _itlab_js as _js          # есть только внутри приложения
    IN_APP = True
except ImportError:                   # CPython: валидатор курса, тесты
    _js = None
    IN_APP = False

_sent = []          # заглушка: что «отправили бы» (для тестов)
CHECK_MODE = False  # идёт автопроверка: игры/приложения не крутят цикл, а выходят сразу
ASYNC = None        # "game" | "ui": программа продолжает жить, кадры/события присылает окно


def send(kind, payload):
    if CHECK_MODE:          # во время автопроверки в окно ничего не рисуем
        return
    if _js is not None:
        _js.send(kind, json.dumps(payload, ensure_ascii=False))
    else:
        _sent.append((kind, payload))


def wait_event(timeout_ms=50):
    """Ждать событие из окна (клик кнопки и т.п.). Строка JSON или None."""
    if _js is None:
        return None
    r = _js.wait_event(int(timeout_ms))
    return None if r is None else str(r)


def sleep(ms):
    if _js is not None:
        _js.sleep(int(ms))


def keys():
    """Множество нажатых клавиш и состояние мыши."""
    if _js is None:
        return {"keys": [], "mx": 0, "my": 0, "click": 0}
    return json.loads(str(_js.keys()))


def check_interrupt():
    if _js is not None:
        _js.check_interrupt()


def read_line(prompt=""):
    """input() в приложении: подсказка в терминал, ожидание строки от ученика."""
    import sys
    if prompt:
        sys.stdout.write(str(prompt))
        sys.stdout.flush()
    if _js is None:
        raise EOFError("EOF when reading a line")
    r = _js.read_line(str(prompt))
    if r is None:
        raise EOFError("EOF when reading a line")
    r = str(r)
    if r == "\x04":                       # «Стоп» во время ожидания ввода
        raise KeyboardInterrupt()
    sys.stdout.write(r + "\n")
    sys.stdout.flush()
    return r


def install_input():
    import builtins
    builtins.input = read_line


def has_sab():
    """Есть ли общая память с окном (ввод, «Стоп», игровой цикл внутри Python)."""
    if _js is None:
        return False
    try:
        return bool(_js.has_sab())
    except Exception:
        return False
