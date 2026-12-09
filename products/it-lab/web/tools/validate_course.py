# -*- coding: utf-8 -*-
"""Проверка курса IT Lab: формат, двуязычность, эталонные решения, заготовки.

    python3 tools/validate_course.py            # все модули
    python3 tools/validate_course.py m03 m04    # выбранные
Код выхода 0 — всё чисто.
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(WEB, "py"))

from itlab import _runner  # noqa: E402

KINDS = {"io", "func", "turtle", "ui", "run"}
RULE_RE = re.compile(r"^(For|While|Loop|If|FunctionDef(:\w+)?|Return|List|Dict|ListComp|"
                     r"Call:\w+|Import:[\w.]+|Op:\w+|[A-Z]\w+)$")


def bil(obj, path, errs, min_len=1):
    if not isinstance(obj, dict) or not isinstance(obj.get("ru"), str) or \
            not isinstance(obj.get("kz"), str):
        errs.append(f"{path}: нужен {{ru, kz}}")
        return
    for k in ("ru", "kz"):
        if len(obj[k].strip()) < min_len:
            errs.append(f"{path}.{k}: пусто/слишком коротко")
    if obj["ru"].strip() and obj["ru"].strip() == obj["kz"].strip() and len(obj["ru"]) > 20:
        errs.append(f"{path}: kz совпадает с ru (нет перевода)")


def validate_module(path, ids):
    errs, warns = [], []
    with open(path, encoding="utf-8") as f:
        try:
            m = json.load(f)
        except json.JSONDecodeError as e:
            return [f"{path}: JSON: {e}"], [], 0, 0
    mid = m.get("id")
    if not mid or os.path.basename(path) != f"{mid}.json":
        errs.append(f"{path}: id модуля должен совпадать с именем файла")
    bil(m.get("title"), f"{mid}.title", errs)
    bil(m.get("summary"), f"{mid}.summary", errs, 10)
    n_tasks = 0
    lessons = m.get("lessons") or []
    if not lessons:
        errs.append(f"{mid}: нет уроков")
    for li, les in enumerate(lessons):
        lid = les.get("id", f"{mid}-?{li}")
        if lid in ids:
            errs.append(f"{lid}: повтор id")
        ids.add(lid)
        bil(les.get("title"), f"{lid}.title", errs)
        bil(les.get("theory"), f"{lid}.theory", errs, 80)
        if les.get("mode") not in ("python", "blocks"):
            errs.append(f"{lid}: mode = python|blocks")
        ex = les.get("example", "")
        if ex:
            try:
                compile(ex, "<example>", "exec")
            except SyntaxError as e:
                errs.append(f"{lid}.example: синтаксис: {e}")
            else:
                if "input(" not in ex:
                    r = json.loads(_runner.check({"check": "run"}, ex))
                    if not r["passed"]:
                        errs.append(f"{lid}.example падает: {r['tests'][0]['error']}")
        tasks = les.get("tasks") or []
        if not tasks:
            warns.append(f"{lid}: нет задач")
        for t in tasks:
            n_tasks += 1
            tid = t.get("id", "?")
            if tid in ids:
                errs.append(f"{tid}: повтор id")
            ids.add(tid)
            if not tid.startswith(lid + "-"):
                errs.append(f"{tid}: id задачи должен начинаться с {lid}-")
            bil(t.get("title"), f"{tid}.title", errs)
            bil(t.get("text"), f"{tid}.text", errs, 20)
            kind = t.get("check")
            if kind not in KINDS:
                errs.append(f"{tid}: check ∈ {sorted(KINDS)}")
                continue
            hints = t.get("hints") or []
            if len(hints) != 3:
                errs.append(f"{tid}: нужно ровно 3 подсказки")
            for hi, h in enumerate(hints):
                bil(h, f"{tid}.hints[{hi}]", errs, 5)
            for r in t.get("rules") or []:
                key = r.get("require") or r.get("forbid")
                if not key or not RULE_RE.match(key):
                    errs.append(f"{tid}: странное правило {r}")
            if kind == "io":
                tests = t.get("tests") or []
                no_input = tests and all(x.get("in", "") == "" for x in tests)
                if len(tests) < (1 if no_input else 2):
                    errs.append(f"{tid}: io — минимум 2 теста (без ввода — 1)")
                if no_input and len(tests) > 1 and len({x.get("out") for x in tests}) == 1:
                    errs.append(f"{tid}: одинаковые тесты без ввода — оставь один")
                for x in tests:
                    if not isinstance(x.get("in", ""), str) or not isinstance(x.get("out"), str):
                        errs.append(f"{tid}: тест должен иметь строки in/out")
            if kind in ("func", "ui") and len(t.get("cases") or []) < 1:
                errs.append(f"{tid}: нужны cases")
            if kind == "func" and not t.get("func"):
                errs.append(f"{tid}: нужен func")
            sol = t.get("solution")
            if not isinstance(sol, str) or not sol.strip():
                errs.append(f"{tid}: нет solution")
                continue
            res = json.loads(_runner.check(t, sol))
            if not res["passed"]:
                bad = [x for x in res["tests"] if not x["ok"]][:2]
                rb = [x for x in res["rules"] if not x["ok"]]
                detail = "; ".join(
                    f"тест {x['n']}: ждали {x['expected']!r}, получили {x['got']!r}"
                    + (f", ошибка {x['error']['raw']}" if x.get("error") else "") for x in bad)
                if res.get("error"):
                    detail += f" синтаксис: {res['error']['raw']}"
                if rb:
                    detail += f" правила: {[x['ru'] for x in rb]}"
                errs.append(f"{tid}: ЭТАЛОН НЕ ПРОХОДИТ — {detail}")
            starter = t.get("starter", "")
            if kind != "run" and starter.strip():
                rs = json.loads(_runner.check(t, starter))
                if rs["passed"]:
                    errs.append(f"{tid}: заготовка уже проходит проверку")
    return errs, warns, len(lessons), n_tasks


def validate_reference(path):
    """Справочник: темы → карточки {title, text, code}; каждый пример должен выполняться."""
    errs = []
    with open(path, encoding="utf-8") as f:
        try:
            ref = json.load(f)
        except json.JSONDecodeError as e:
            return [f"{path}: JSON: {e}"], 0
    topics = ref.get("topics") or []
    if not topics:
        errs.append("reference: нет тем")
    seen, n = set(), 0
    for ti, tp in enumerate(topics):
        tid = tp.get("id", f"?{ti}")
        if tid in seen:
            errs.append(f"{tid}: повтор id")
        seen.add(tid)
        bil(tp.get("title"), f"{tid}.title", errs)
        if not tp.get("icon"):
            errs.append(f"{tid}: нет icon")
        for ci, card in enumerate(tp.get("cards") or []):
            n += 1
            cid = f"{tid}[{ci}]"
            bil(card.get("title"), f"{cid}.title", errs)
            bil(card.get("text"), f"{cid}.text", errs, 20)
            code = card.get("code", "")
            if code:
                try:
                    compile(code, "<ref>", "exec")
                except SyntaxError as e:
                    errs.append(f"{cid}.code: синтаксис: {e}")
                    continue
                if "input(" not in code:
                    r = json.loads(_runner.check({"check": "run"}, code))
                    if not r["passed"]:
                        errs.append(f"{cid}.code падает: {r['tests'][0]['error']}")
    return errs, n


def main(argv):
    cdir = os.path.join(WEB, "course")
    files = sorted(f for f in os.listdir(cdir) if re.match(r"(m\d\d|challenges)\.json$", f))
    if argv:
        files = [f for f in files if f[:-5] in argv]
    ids = set()
    total_e = total_l = total_t = 0
    for f in files:
        errs, warns, nl, nt = validate_module(os.path.join(cdir, f), ids)
        total_l += nl
        total_t += nt
        status = "OK " if not errs else "ERR"
        print(f"[{status}] {f}: уроков {nl}, задач {nt}")
        for e in errs:
            print("   ✗", e)
        for w in warns:
            print("   !", w)
        total_e += len(errs)
    ref = os.path.join(cdir, "reference.json")
    if os.path.exists(ref) and (not argv or "reference" in argv):
        errs, n = validate_reference(ref)
        print(f"[{'OK ' if not errs else 'ERR'}] reference.json: карточек {n}")
        for e in errs:
            print("   ✗", e)
        total_e += len(errs)
    print(f"\nИтого: файлов {len(files)}, уроков {total_l}, задач {total_t}, ошибок {total_e}")
    return 1 if total_e else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
