// IT Lab — лаборатория программирования. Главный модуль окна.
import "./styles.css";
import { icon } from "./icons.js";
import { t, L, setLang, getLang } from "./i18n.js";
import * as store from "./store.js";
import { renderMd, esc } from "./md.js";
import { createEditor, highlightStatic } from "./editor.js";
import { PythonHost } from "./python.js";
import { TurtleView, GameView, UiView } from "./output.js";
import { TEMPLATES } from "./templates.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const APP_VERSION = "1.0.0";

// ═══════════════════════════ Состояние ═══════════════════════════
const S = {
  course: null,
  settings: { lang: "ru", theme: "dark", codeSize: 15, projector: false, sideW: 272, auxW: 380, panelH: 230, panelOpen: true, sideOpen: true, auxOpen: true },
  teacher: { pin: null, hints: true, exam: false, showSol: true },
  teacherUnlocked: false,
  profiles: [],
  profile: null,
  progress: { tasks: {}, xp: 0, last: null },
  files: [],
  view: "course",          // course | sandbox | reference | awards | teacher | settings
  track: "course",         // в разделе course: "course" (модули) | "challenges" (испытания)
  refTopic: null, refQuery: "",
  courseTab: "home",       // home | theory | example | code
  lessonId: null,
  taskId: null,
  fileId: null,
  example: "",
  panel: "terminal",       // terminal | checks | debug
  aux: "task",             // task | output
  outKind: null,           // turtle | game | ui
  lastCheck: null,
  trace: null, traceCode: "", stepIdx: 0,
  pyState: "loading", pyVersion: "",
  asyncRun: null,          // "game" | "ui": программа живёт без общей памяти (кадры/события из окна)
  license: null,
  expandedMods: new Set(),
};
const IDX = { mods: [], lessons: new Map(), tasks: new Map(), order: [], totalTasks: 0, ch: null, chOrder: [], ref: [] };

let editor, blocksPreview, py, turtleView, gameView, uiView;
let blocks = null, blocksFor = null, blocksMod = null;
let suppressSave = false;

// ═══════════════════════════ Утилиты ═══════════════════════════
function toast(text, kind = "ok", ic = "checkCircle") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon(ic)}<div>${text}</div>`;
  $("#toasts").appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; el.style.transition = "opacity .3s"; }, 2600);
  setTimeout(() => el.remove(), 3000);
}
function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
function initials(name) { return (name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase(); }
async function sha(text) {
  try {
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("itlab|" + text));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
  } catch (_) {
    let h = 2166136261;
    for (const ch of "itlab|" + text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return "f" + (h >>> 0).toString(16);
  }
}
function fmtDate(ts) { if (!ts) return "—"; const d = new Date(ts); return d.toLocaleDateString(getLang() === "kz" ? "kk-KZ" : "ru-RU", { day: "2-digit", month: "2-digit" }) + " " + d.toTimeString().slice(0, 5); }

// ═══════════════════════════ Курс и прогресс ═══════════════════════════
function indexCourse(course) {
  IDX.mods = course.modules;
  course.modules.forEach((mod, mi) => {
    mod.lessons.forEach((les, li) => {
      IDX.lessons.set(les.id, { les, mod, mi, li });
      les.tasks.forEach((task, ti) => {
        IDX.tasks.set(task.id, { task, les, mod, mi, li, ti });
        IDX.order.push(task.id);
      });
    });
  });
  IDX.totalTasks = IDX.order.length;
  if (course.challenges) {
    const mod = course.challenges;
    IDX.ch = mod;
    mod.lessons.forEach((les, li) => {
      IDX.lessons.set(les.id, { les, mod, mi: -1, li, ch: true });
      les.tasks.forEach((task, ti) => {
        IDX.tasks.set(task.id, { task, les, mod, mi: -1, li, ti, ch: true });
        IDX.chOrder.push(task.id);
      });
    });
  }
  IDX.ref = (course.reference && course.reference.topics) || [];
}
const isCh = (tid) => { const x = IDX.tasks.get(tid); return !!(x && x.ch); };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function dailyId(date = today()) {
  // задача дня: одна на всех в этот день (уровни 1–2), детерминированно по дате
  const pool = IDX.chOrder.filter((id) => !IDX.tasks.get(id).les.id.endsWith("-3"));
  if (!pool.length) return null;
  let h = 0;
  for (const ch of date) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return pool[h % pool.length];
}
const P = (tid) => (S.progress.tasks[tid] ||= {});
const isDone = (tid) => !!(S.progress && S.progress.tasks[tid] && S.progress.tasks[tid].done);
function statsOf(tasks) { const total = tasks.length; const done = tasks.filter((x) => isDone(x.id)).length; return { done, total, pct: total ? Math.round(done * 100 / total) : 0 }; }
const lessonStats = (les) => statsOf(les.tasks);
const modStats = (mod) => statsOf(mod.lessons.flatMap((l) => l.tasks));
function nextTaskId() { return IDX.order.find((id) => !isDone(id)) || IDX.order[IDX.order.length - 1]; }
function curTask() { return S.taskId ? IDX.tasks.get(S.taskId) : null; }
function curLesson() { return S.lessonId ? IDX.lessons.get(S.lessonId) : null; }
const isBlocksLesson = () => { const l = curLesson(); return !!(l && l.les.mode === "blocks"); };

function saveProgress() { if (S.profile) store.set("progress." + S.profile.id, S.progress, 400); }
function saveProfiles() { store.set("profiles", S.profiles, 50); }
function saveFiles() { if (S.profile) store.set("files." + S.profile.id, S.files, 400); }
function saveSettings() { store.set("settings", S.settings, 200); }
function saveTeacher() { store.set("teacher", S.teacher, 50); }

// ═══════════════════════════ Тема, язык, размеры ═══════════════════════════
function applySettings() {
  const st = S.settings;
  setLang(st.lang);
  const root = document.documentElement;
  root.dataset.theme = st.projector ? "light" : st.theme;
  root.dataset.projector = st.projector ? "1" : "0";
  root.style.setProperty("--code-size", (st.projector ? Math.max(st.codeSize, 20) : st.codeSize) + "px");
  const app = $("#app");
  app.style.setProperty("--sidebar-w", st.sideW + "px");
  app.style.setProperty("--aux-w", st.auxW + "px");
  $("#workbench").style.setProperty("--panel-h", st.panelH + "px");
  app.classList.toggle("no-side", !st.sideOpen);
  app.classList.toggle("no-aux", !st.auxOpen);
  $("#workbench").classList.toggle("no-panel", !st.panelOpen);
}

function setupSashes() {
  const drag = (el, onMove) => {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add("drag");
      const move = (ev) => onMove(ev);
      const up = () => { el.classList.remove("drag"); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); saveSettings(); if (blocks) blocks.resize(); };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
    });
  };
  drag($("#sashSide"), (e) => { S.settings.sideW = Math.max(180, Math.min(480, e.clientX - 48)); applySettings(); });
  drag($("#sashAux"), (e) => { S.settings.auxW = Math.max(260, Math.min(760, window.innerWidth - e.clientX)); applySettings(); if (blocks) blocks.resize(); });
  drag($("#sashPanel"), (e) => {
    const r = $("#workbench").getBoundingClientRect();
    S.settings.panelH = Math.max(90, Math.min(r.height - 140, r.bottom - e.clientY));
    applySettings();
    if (blocks) blocks.resize();
  });
}

// ═══════════════════════════ Каркас: активность, заголовок, статус ═══════════════════════════
function renderActivity() {
  const items = [["course", "book", t("course")], ["challenges", "flame", t("challenges")], ["reference", "search", t("reference")],
                 ["sandbox", "files", t("sandbox")], ["awards", "trophy", t("awards")], ["teacher", "teacher", t("teacher")]];
  const on = (v) => (v === "course" || v === "challenges") ? S.view === "course" && S.track === v : S.view === v;
  const dId = dailyId();
  const badge = (v) => v === "challenges" && dId && !isDone(dId) ? `<span class="act-dot"></span>` : "";
  $("#activity").innerHTML = items.map(([v, ic, lbl]) => `<button class="act-btn ${on(v) ? "on" : ""}" data-view="${v}" title="${esc(lbl)}" aria-label="${esc(lbl)}">${icon(ic)}${badge(v)}</button>`).join("")
    + `<div class="act-spacer"></div>`
    + `<button class="act-btn" data-act="user" title="${esc(t("switchUser"))}" aria-label="${esc(t("switchUser"))}"><span class="avatar">${esc(initials(S.profile && S.profile.name))}</span></button>`
    + `<button class="act-btn ${S.view === "settings" ? "on" : ""}" data-view="settings" title="${esc(t("settings"))}" aria-label="${esc(t("settings"))}">${icon("gear")}</button>`;
}

function renderTitle() {
  const parts = [];
  if (S.view === "course") {
    parts.push(`<button data-go="home">${esc(t(S.track === "challenges" ? "challenges" : "course"))}</button>`);
    const l = curLesson();
    if (l && !l.ch) parts.push(icon("chevron"), `<button data-go="mod" data-id="${l.mod.id}">${esc(L(l.mod.title))}</button>`);
    if (l) {
      parts.push(icon("chevron"), `<button data-go="lesson" data-id="${l.les.id}" class="${S.courseTab === "theory" ? "cur" : ""}">${esc(L(l.les.title))}</button>`);
      const tk = curTask();
      if (tk && S.courseTab === "code") parts.push(icon("chevron"), `<button class="cur" data-go="task" data-id="${tk.task.id}">${esc(L(tk.task.title))}</button>`);
    }
  } else {
    parts.push(`<button class="cur">${esc(t(S.view))}</button>`);
  }
  $("#crumbs").innerHTML = parts.join("");
  $("#omnibox").innerHTML = `${icon("search")}<span>${esc(t("palette"))}</span><kbd>Ctrl P</kbd>`;
  const st = S.settings;
  $("#titleActions").innerHTML = `
    <button class="tbtn" data-act="lang" title="${esc(t("language"))}">${icon("globe")}<span>${st.lang === "kz" ? "ҚАЗ" : "РУС"}</span></button>
    <button class="tbtn" data-act="theme" title="${esc(t("theme"))}">${icon(document.documentElement.dataset.theme === "light" ? "moon" : "sun")}</button>
    <button class="tbtn ${st.sideOpen ? "on" : ""}" data-act="toggleSide" title="Ctrl+B">${icon("sidebar")}</button>
    <button class="tbtn ${st.panelOpen ? "on" : ""}" data-act="togglePanel" title="Ctrl+J">${icon("panel")}</button>
    <button class="tbtn ${st.auxOpen ? "on" : ""}" data-act="toggleAux" title="Ctrl+Alt+B">${icon("layout")}</button>`;
}

function renderStatus() {
  const dot = S.pyState === "ready" ? (py && py.busy ? "busy" : "ready") : S.pyState === "error" ? "err" : "busy";
  const pyText = S.pyState === "ready" ? (py && py.busy ? t("pyBusy") : t("pyReady", { v: S.pyVersion })) : S.pyState === "error" ? t("pyError") : t("pyLoading");
  const cur = editor && !$("#paneCode").hidden ? editor.cursor() : null;
  const lic = S.license && S.license.valid && S.license.days_left != null ? `<span class="sb">${icon("key")}${esc(t("daysLeft", { n: S.license.days_left }))}</span>` : "";
  const xp = S.progress ? S.progress.xp || 0 : 0;
  $("#status").innerHTML = `
    <span class="sb ${S.pyState === "ready" ? "py-ready" : ""}"><span class="dot ${dot}"></span>${esc(pyText)}</span>
    <button class="sb" data-act="user">${icon("user")}${esc(S.profile ? S.profile.name + (S.profile.group ? " · " + S.profile.group : "") : "—")}</button>
    ${S.teacher.exam ? `<span class="sb" style="color:var(--warning)">${icon("exam")}${esc(t("exam"))}</span>` : ""}
    <span class="grow"></span>
    ${cur ? `<span class="sb">${esc(getLang() === "kz" ? `Жол ${cur.line}, баған ${cur.col}` : `Стр ${cur.line}, стлб ${cur.col}`)}</span>` : ""}
    <span class="sb">${icon("trophy")}${xp} XP</span>
    ${lic}
    <button class="sb" data-act="lang">${S.settings.lang === "kz" ? "KZ" : "RU"}</button>
    <span class="sb">Python</span>`;
}

// ═══════════════════════════ Боковая панель ═══════════════════════════
function statusIcon(done, part) { return done ? icon("checkCircle", "st-done") : part ? icon("half", "st-part") : icon("circle", "st-none"); }

function renderSidebar() {
  const sb = $("#sidebar");
  if (S.view === "course" && S.track === "challenges") {
    const dId = dailyId();
    const d = dId ? IDX.tasks.get(dId) : null;
    const all = statsOf(IDX.chOrder.map((id) => IDX.tasks.get(id).task));
    const lv = (IDX.ch ? IDX.ch.lessons : []).map((les) => {
      const ls = lessonStats(les);
      const items = les.tasks.map((tk, ti) => `<li><button style="--lvl:1.6" class="${S.taskId === tk.id && S.courseTab === "code" ? "cur" : ""}" data-task="${tk.id}">${statusIcon(isDone(tk.id), false)}<span class="lbl">${ti + 1}. ${esc(L(tk.title))}</span><span class="cnt">${tk.xp || 15}</span></button></li>`).join("");
      return `<li class="mod open"><button data-lesson="${les.id}" style="--lvl:0" class="${S.lessonId === les.id && S.courseTab === "theory" ? "cur" : ""}">${icon("flame", "lvl-" + les.id.slice(-1))}<span class="lbl">${esc(L(les.title))}</span><span class="cnt">${ls.done}/${ls.total}</span></button><ul class="tree">${items}</ul></li>`;
    }).join("");
    sb.innerHTML = `<div class="side-head"><span class="grow">${esc(t("challenges"))}</span></div>
      <div class="side-scroll">
        ${d ? `<button class="daily ${isDone(dId) ? "done" : ""}" data-task="${dId}"><span class="d-k">${icon("flame")}${esc(t("daily"))}</span><span class="d-t">${esc(L(d.task.title))}</span><span class="d-s">${esc(isDone(dId) ? t("dailyDone") : t("dailyBonus"))}</span></button>` : ""}
        <div class="side-summary"><div class="row"><span>${esc(t("solved"))}</span><strong>${all.done} / ${all.total}</strong></div><div class="bar"><i style="width:${all.pct}%"></i></div></div>
        <ul class="tree">${lv}</ul>
      </div>`;
    return;
  }
  if (S.view === "reference") {
    const q = S.refQuery.trim().toLowerCase();
    const topics = IDX.ref.filter((tp) => !q || refMatch(tp, q).length);
    sb.innerHTML = `<div class="side-head"><span class="grow">${esc(t("reference"))}</span></div>
      <div class="side-search">${icon("search")}<input id="refSearch" placeholder="${esc(t("refSearch"))}" value="${esc(S.refQuery)}" spellcheck="false" autocomplete="off" aria-label="${esc(t("refSearch"))}"></div>
      <div class="side-scroll"><ul class="tree">${topics.map((tp) => `<li><button style="--lvl:.6" class="${S.refTopic === tp.id && !q ? "cur" : ""}" data-ref="${tp.id}">${icon(tp.icon)}<span class="lbl">${esc(L(tp.title))}</span><span class="cnt">${q ? refMatch(tp, q).length : (tp.cards || []).length}</span></button></li>`).join("") || `<li class="empty">${icon("info")}<span>${esc(t("noResults"))}</span></li>`}</ul></div>`;
    return;
  }
  if (S.view === "awards") {
    const lv = levelOf(S.progress.xp || 0);
    const earned = awardsEarned();
    sb.innerHTML = `<div class="side-head"><span class="grow">${esc(t("awards"))}</span></div>
      <div class="side-scroll"><div class="side-summary"><div class="row"><span>${esc(L(lv.cur.name))}</span><strong>${S.progress.xp || 0} XP</strong></div><div class="bar"><i style="width:${lv.pct}%"></i></div></div>
      <div class="side-summary"><div class="row"><span>${esc(t("badges"))}</span><strong>${earned.size} / ${AWARDS.length}</strong></div><div class="bar ok"><i style="width:${Math.round(earned.size * 100 / AWARDS.length)}%"></i></div></div></div>`;
    return;
  }
  if (S.view === "course") {
    const all = statsOf(IDX.order.map((id) => IDX.tasks.get(id).task));
    const rows = IDX.mods.map((mod, mi) => {
      const ms = modStats(mod);
      const open = S.expandedMods.has(mod.id);
      const lessons = open ? mod.lessons.map((les, li) => {
        const ls = lessonStats(les);
        const lcur = S.lessonId === les.id;
        const tasks = lcur ? les.tasks.map((tk, ti) => {
          const cur = S.taskId === tk.id && S.courseTab === "code";
          return `<li><button style="--lvl:3" class="${cur ? "cur" : ""}" data-task="${tk.id}">${statusIcon(isDone(tk.id), false)}<span class="lbl">${ti + 1}. ${esc(L(tk.title))}</span></button></li>`;
        }).join("") : "";
        return `<li class="${lcur ? "open" : ""}"><button style="--lvl:1.6" class="${lcur && S.courseTab === "theory" ? "cur" : ""}" data-lesson="${les.id}">${statusIcon(ls.total && ls.done === ls.total, ls.done > 0)}<span class="lbl">${esc(L(les.title))}</span><span class="cnt">${ls.done}/${ls.total}</span></button>${tasks ? `<ul class="tree">${tasks}</ul>` : ""}</li>`;
      }).join("") : "";
      return `<li class="mod ${open ? "open" : ""}"><button data-mod="${mod.id}" style="--lvl:0">${icon("chevron", "chev")}<span class="num">${String(mi).padStart(2, "0")}</span><span class="lbl">${esc(L(mod.title))}</span><span class="cnt">${ms.done}/${ms.total}</span></button>${lessons ? `<ul class="tree">${lessons}</ul>` : ""}</li>`;
    }).join("");
    sb.innerHTML = `<div class="side-head"><span class="grow">${esc(t("explorer"))}</span></div>
      <div class="side-scroll">
        <div class="side-summary"><div class="row"><span>${esc(t("progress"))}</span><strong>${all.done} / ${all.total}</strong></div><div class="bar"><i style="width:${all.pct}%"></i></div></div>
        <ul class="tree">${rows}</ul>
      </div>`;
  } else if (S.view === "sandbox") {
    const files = S.files.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0));
    sb.innerHTML = `<div class="side-head"><span class="grow">${esc(t("myFiles"))}</span><button class="mini" data-act="newFile" title="${esc(t("newFile"))}">${icon("plus")}</button></div>
      <div class="side-scroll">
        <ul class="tree files">${files.length ? files.map((f) => `<li class="file-row"><button class="main ${S.fileId === f.id ? "cur" : ""}" style="--lvl:.6" data-file="${f.id}">${icon("file")}<span class="lbl">${esc(f.name)}.py</span></button><button class="mini" data-act="renameFile" data-id="${f.id}" title="${esc(t("rename"))}">${icon("pencil")}</button><button class="mini" data-act="delFile" data-id="${f.id}" title="${esc(t("del"))}">${icon("trash")}</button></li>`).join("") : `<li class="empty">${icon("info")}<span>${esc(t("emptyFiles"))}</span></li>`}</ul>
        <div class="side-head side-section"><span class="grow">${esc(t("templates"))}</span></div>
        <ul class="tree">${TEMPLATES.map((tp) => `<li><button style="--lvl:.6" data-tpl="${tp.id}">${icon(tp.icon)}<span class="lbl">${esc(L(tp.title))}</span></button></li>`).join("")}</ul>
      </div>`;
  } else if (S.view === "teacher") {
    sb.innerHTML = `<div class="side-head"><span class="grow">${esc(t("teacher"))}</span></div>
      <div class="side-scroll"><ul class="tree">
        <li><button style="--lvl:.6" class="cur">${icon("users")}<span class="lbl">${esc(t("journal"))}</span><span class="cnt">${S.profiles.length}</span></button></li>
      </ul></div>`;
  } else {
    sb.innerHTML = `<div class="side-head"><span class="grow">${esc(t("settings"))}</span></div>
      <div class="side-scroll"><ul class="tree"><li><button style="--lvl:.6" class="cur">${icon("gear")}<span class="lbl">${esc(t("settings"))}</span></button></li></ul></div>`;
  }
}

// ═══════════════════════════ Вкладки, панель инструментов, панели ═══════════════════════════
function renderTabs() {
  const tabs = [];
  if (S.view === "course") {
    tabs.push(["home", S.track === "challenges" ? "flame" : "book", t(S.track === "challenges" ? "challenges" : "course"), "ic-doc"]);
    const l = curLesson();
    if (l) {
      tabs.push(["theory", "doc", L(l.les.title), "ic-doc"]);
      if (S.example && !S.teacher.exam) tabs.push(["example", "code", (getLang() === "kz" ? "мысал" : "пример") + ".py", "ic-py"]);
      if (curTask()) tabs.push(["code", isBlocksLesson() ? "blocks" : "code", isBlocksLesson() ? t("blocks") : "main.py", isBlocksLesson() ? "ic-blk" : "ic-py"]);
    }
    $("#tabs").innerHTML = tabs.map(([id, ic, lbl, cls]) => `<button class="tab ${S.courseTab === id ? "on" : ""}" role="tab" data-tab="${id}">${icon(ic, cls)}<span>${esc(lbl)}</span></button>`).join("");
  } else if (S.view === "sandbox") {
    const f = S.files.find((x) => x.id === S.fileId);
    $("#tabs").innerHTML = f ? `<button class="tab on">${icon("code", "ic-py")}<span>${esc(f.name)}.py</span></button>` : "";
  } else {
    const tb = { teacher: ["users", t("journal")], settings: ["gear", t("settings")], awards: ["trophy", t("awards")],
                 reference: ["search", (IDX.ref.find((x) => x.id === S.refTopic) && !S.refQuery ? L(IDX.ref.find((x) => x.id === S.refTopic).title) : t("reference"))] }[S.view] || ["doc", ""];
    $("#tabs").innerHTML = `<button class="tab on">${icon(tb[0], "ic-doc")}<span>${esc(tb[1])}</span></button>`;
  }
}

function codeVisible() {
  return (S.view === "course" && (S.courseTab === "code" || S.courseTab === "example")) || (S.view === "sandbox" && S.fileId);
}

function renderToolbar() {
  const busy = py && (py.busy || S.asyncRun);
  if (!codeVisible()) { $("#toolbar").hidden = true; return; }
  $("#toolbar").hidden = false;
  const inTask = S.view === "course" && S.courseTab === "code";
  $("#toolbar").innerHTML = `
    <button class="btn run" data-act="run" ${busy ? "disabled" : ""} title="F5">${icon("play")}<span>${esc(t("run"))}</span><kbd>F5</kbd></button>
    <button class="btn step" data-act="step" ${busy ? "disabled" : ""} title="F10">${icon("step")}<span class="lbl-opt">${esc(t("step"))}</span><kbd>F10</kbd></button>
    <button class="btn stop" data-act="stop" ${busy ? "" : "disabled"} title="Shift+F5">${icon("stop")}<span class="lbl-opt">${esc(t("stopBtn"))}</span></button>
    <span class="grow"></span>
    ${inTask ? `<button class="btn ghost" data-act="reset" title="${esc(t("reset"))}">${icon("reset")}<span class="lbl-opt">${esc(t("reset"))}</span></button>
    <button class="btn primary" data-act="check" ${busy ? "disabled" : ""} title="Ctrl+Enter">${icon("check")}<span>${esc(t("check"))}</span><kbd>Ctrl ↵</kbd></button>` : ""}
    ${S.view === "course" && S.courseTab === "example" ? `<button class="btn ghost" data-act="exampleToSandbox">${icon("files")}<span class="lbl-opt">${esc(t("openSandbox"))}</span></button>` : ""}`;
}

function showPane(kind) {
  $("#paneCode").hidden = kind !== "code";
  $("#paneBlocks").hidden = kind !== "blocks";
  $("#paneDoc").hidden = kind !== "doc";
  if (kind === "blocks" && blocks) setTimeout(() => blocks.resize(), 0);
}

function renderPanelTabs() {
  const r = S.lastCheck;
  const pill = r ? `<span class="pill ${r.passed ? "ok" : "bad"}">${r.tests.filter((x) => x.ok).length}/${r.tests.length}</span>` : "";
  const tabs = [["terminal", "terminal", t("terminal"), ""], ["checks", "check", t("checks"), pill], ["debug", "bug", t("debugger"), S.trace ? `<span class="pill ok">${S.trace.steps.length}</span>` : ""]];
  $("#panelTabs").innerHTML = tabs.map(([id, ic, lbl, extra]) => `<button class="ptab ${S.panel === id ? "on" : ""}" data-panel="${id}">${esc(lbl)}${extra}</button>`).join("")
    + `<span class="grow"></span><button class="mini" data-act="clearTerm" title="${esc(t("clear"))}">${icon("trash")}</button><button class="mini" data-act="togglePanel" title="Ctrl+J">${icon("x")}</button>`;
  $("#ppTerminal").hidden = S.panel !== "terminal";
  $("#ppChecks").hidden = S.panel !== "checks";
  $("#ppDebug").hidden = S.panel !== "debug";
}
function showPanel(id) {
  S.panel = id;
  if (!S.settings.panelOpen) { S.settings.panelOpen = true; applySettings(); renderTitle(); }
  renderPanelTabs();
}

function renderAuxTabs() {
  const hasTask = S.view === "course" && curTask();
  if (!hasTask && S.aux === "task") S.aux = "output";
  const outLbl = S.outKind === "game" ? t("game") : S.outKind === "ui" ? t("appOut") : t("canvas");
  const outIc = S.outKind === "game" ? "gamepad" : S.outKind === "ui" ? "window" : "canvas";
  $("#auxTabs").innerHTML = (hasTask ? `<button class="ptab ${S.aux === "task" ? "on" : ""}" data-aux="task">${esc(t("task"))}</button>` : "")
    + `<button class="ptab ${S.aux === "output" ? "on" : ""}" data-aux="output">${esc(outLbl)}</button><span class="grow"></span>`
    + `<button class="mini" title="${esc(outLbl)}" data-aux="output">${icon(outIc)}</button><button class="mini" data-act="toggleAux">${icon("x")}</button>`;
  $("#apTask").hidden = S.aux !== "task";
  $("#apOutput").hidden = S.aux !== "output";
}
function showAux(id) {
  S.aux = id;
  if (!S.settings.auxOpen) { S.settings.auxOpen = true; applySettings(); renderTitle(); }
  renderAuxTabs();
}

// ═══════════════════════════ Документы: главная, теория ═══════════════════════════
function codeBlock(code, opts = {}) {
  return `<div class="code-block"><pre>${highlightStatic(code)}</pre><div class="cb-actions">
    <button class="btn" data-act="copyCode" data-code="${esc(encodeURIComponent(code))}">${icon("copy")}</button>
    ${opts.open !== false ? `<button class="btn" data-act="openCode" data-code="${esc(encodeURIComponent(code))}">${icon("play")}<span>${esc(t("openExample"))}</span></button>` : ""}</div></div>`;
}

function renderChallengesHome() {
  const dId = dailyId();
  const d = dId ? IDX.tasks.get(dId) : null;
  const ch = IDX.ch;
  if (!ch) { $("#paneDoc").innerHTML = `<div class="doc"><h1>${esc(t("challenges"))}</h1></div>`; return; }
  const all = statsOf(IDX.chOrder.map((id) => IDX.tasks.get(id).task));
  $("#paneDoc").innerHTML = `<div class="doc">
    <h1>${esc(L(ch.title))}</h1>
    <p class="lead">${esc(L(ch.summary))}</p>
    ${d ? `<div class="continue daily-card"><div class="c-text"><div class="c-kicker">${icon("flame")} ${esc(t("daily"))} · ${esc(L(d.les.title))} · ${esc(isDone(dId) ? t("dailyDone") : t("dailyBonus"))}</div>
      <div class="c-title">${esc(L(d.task.title))}</div></div>
      <button class="btn primary lg" data-act="openTask" data-id="${dId}">${esc(isDone(dId) ? t("openAgain") : t("accept"))}${icon("arrowRight")}</button></div>` : ""}
    <div class="stats"><div class="stat"><b>${all.done}</b><span>${esc(t("solved"))}</span></div>
      <div class="stat"><b>${all.total - all.done}</b><span>${esc(t("waiting"))}</span></div>
      <div class="stat"><b>${Object.keys(S.progress.daily || {}).length}</b><span>${esc(t("dailySolved"))}</span></div></div>
    <h2>${esc(t("levels"))}</h2>
    <div class="mod-list">${ch.lessons.map((les) => { const st = lessonStats(les); return `<button class="mod-row" data-lesson="${les.id}"><span class="n">${icon("flame", "lvl-" + les.id.slice(-1))}</span><span><span class="t">${esc(L(les.title))}</span><div class="s">${esc(L(les.theory).replace(/[*`#>]/g, "").slice(0, 120))}…</div></span><div class="bar ${st.pct === 100 ? "ok" : ""}"><i style="width:${st.pct}%"></i></div><span class="p">${st.done}/${st.total}</span></button>`; }).join("")}</div>
  </div>`;
}

function renderHome() {
  if (S.track === "challenges") return renderChallengesHome();
  const next = IDX.tasks.get(nextTaskId());
  const all = statsOf(IDX.order.map((id) => IDX.tasks.get(id).task));
  const started = all.done > 0;
  const lessonsDone = [...IDX.lessons.values()].filter(({ les }) => les.tasks.length && les.tasks.every((x) => isDone(x.id))).length;
  $("#paneDoc").innerHTML = `<div class="doc">
    <h1>${esc(t("homeTitle", { name: (S.profile && S.profile.name.split(" ")[0]) || "" }))}</h1>
    <p class="lead">${esc(t("homeSub", { m: IDX.mods.length, t: IDX.totalTasks }))}</p>
    ${next ? `<div class="continue"><div class="c-text"><div class="c-kicker">${esc(started ? t("recent") : t("startCourse"))} · ${esc(L(next.mod.title))}</div>
      <div class="c-title">${esc(L(next.les.title))} — ${esc(L(next.task.title))}</div></div>
      <button class="btn primary lg" data-act="openTask" data-id="${next.task.id}">${esc(started ? t("continueWhere") : t("start"))}${icon("arrowRight")}</button></div>` : ""}
    <div class="stats">
      <div class="stat"><b>${all.done}</b><span>${esc(t("statTasks"))}</span></div>
      <div class="stat"><b>${lessonsDone}</b><span>${esc(t("statLessons"))}</span></div>
      <div class="stat"><b>${S.progress.xp || 0}</b><span>XP</span></div>
    </div>
    <h2>${esc(t("modules"))}</h2>
    <div class="mod-list">${IDX.mods.map((m, i) => { const st = modStats(m); return `<button class="mod-row" data-act="openMod" data-id="${m.id}"><span class="n">${String(i).padStart(2, "0")}</span><span><span class="t">${esc(L(m.title))}</span><div class="s">${esc(L(m.summary))}</div></span><div class="bar ${st.pct === 100 ? "ok" : ""}"><i style="width:${st.pct}%"></i></div><span class="p">${st.done}/${st.total}</span></button>`; }).join("")}</div>
    <p class="shortcuts">${esc(t("shortcuts"))}</p>
  </div>`;
}

function renderTheory() {
  const l = curLesson();
  if (!l) return renderHome();
  const { les, mod, li } = l;
  const st = lessonStats(les);
  const code = (c) => codeBlock(c, { open: !S.teacher.exam });
  $("#paneDoc").innerHTML = `<div class="doc">
    <div class="meta"><span>${esc(L(mod.title))}</span><span>·</span><span>${esc(t("lessonOf", { a: li + 1, b: mod.lessons.length }))}</span><span class="tag ${st.done === st.total && st.total ? "ok" : ""}">${st.done}/${st.total}</span></div>
    <h1>${esc(L(les.title))}</h1>
    <div class="md">${renderMd(L(les.theory), code)}</div>
    ${les.example && !S.teacher.exam ? `<h2>${esc(t("example"))}</h2>${code(les.example)}` : ""}
    <div class="doc-actions">
      ${les.tasks.length ? `<button class="btn primary lg" data-act="openTask" data-id="${(les.tasks.find((x) => !isDone(x.id)) || les.tasks[0]).id}">${esc(t("toTasks"))}${icon("arrowRight")}</button>` : ""}
      ${les.example && !S.teacher.exam ? `<button class="btn lg" data-act="openCode" data-code="${esc(encodeURIComponent(les.example))}">${icon("play")}${esc(t("openExample"))}</button>` : ""}
    </div>
  </div>`;
  $("#paneDoc").scrollTop = 0;
}

// ═══════════════════════════ Справочник ═══════════════════════════
function refMatch(tp, q) {
  return (tp.cards || []).filter((c) => (L(tp.title) + " " + L(c.title) + " " + L(c.text) + " " + (c.code || "")).toLowerCase().includes(q));
}

function renderReference() {
  const q = S.refQuery.trim().toLowerCase();
  const card = (c) => `<section class="ref-card"><h3>${esc(L(c.title))}</h3><div class="md">${renderMd(L(c.text), (x) => codeBlock(x))}</div>${c.code ? codeBlock(c.code) : ""}</section>`;
  let html;
  if (q) {
    const hits = IDX.ref.flatMap((tp) => refMatch(tp, q).map((c) => ({ tp, c })));
    html = `<h1>${esc(t("refResults", { q: S.refQuery.trim() }))}</h1><p class="lead">${hits.length} · ${esc(t("reference"))}</p>
      ${hits.length ? hits.map(({ tp, c }) => `<div class="ref-from">${icon(tp.icon)}${esc(L(tp.title))}</div>${card(c)}`).join("") : `<div class="empty">${icon("search")}<span>${esc(t("noResults"))}</span></div>`}`;
  } else {
    const tp = IDX.ref.find((x) => x.id === S.refTopic) || IDX.ref[0];
    if (!tp) { $("#paneDoc").innerHTML = `<div class="doc"><h1>${esc(t("reference"))}</h1></div>`; return; }
    S.refTopic = tp.id;
    const i = IDX.ref.indexOf(tp);
    const prev = IDX.ref[i - 1], next = IDX.ref[i + 1];
    html = `<div class="meta">${icon(tp.icon)}<span>${esc(t("reference"))}</span><span>·</span><span>${i + 1} / ${IDX.ref.length}</span></div>
      <h1>${esc(L(tp.title))}</h1>${(tp.cards || []).map(card).join("")}
      <div class="doc-actions">${prev ? `<button class="btn" data-ref="${prev.id}">${icon("arrowLeft")}${esc(L(prev.title))}</button>` : ""}<span style="flex:1"></span>${next ? `<button class="btn" data-ref="${next.id}">${esc(L(next.title))}${icon("arrowRight")}</button>` : ""}</div>`;
  }
  $("#paneDoc").innerHTML = `<div class="doc ref">${html}</div>`;
  $("#paneDoc").scrollTop = 0;
}

// ═══════════════════════════ Достижения ═══════════════════════════
const LEVELS = [
  [0, "Новичок", "Жаңадан бастаушы"], [100, "Ученик", "Үйренуші"], [300, "Кодер", "Кодер"],
  [700, "Программист", "Бағдарламашы"], [1200, "Мастер", "Шебер"], [2000, "Гуру", "Гуру"], [3000, "Легенда", "Аңыз"],
].map(([xp, ru, kz]) => ({ xp, name: { ru, kz } }));

function levelOf(xp) {
  let i = 0;
  while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].xp) i++;
  const cur = LEVELS[i], next = LEVELS[i + 1];
  const pct = next ? Math.round((xp - cur.xp) * 100 / (next.xp - cur.xp)) : 100;
  return { i, cur, next, pct };
}

function streakDays(days) {
  const set = new Set(days || []);
  let n = 0;
  const d = new Date();
  for (;;) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!set.has(k)) break;
    n++; d.setDate(d.getDate() - 1);
  }
  return n;
}

function awardCtx() {
  const st = S.progress.stats || {};
  const courseDone = IDX.order.filter(isDone).length;
  const chDone = IDX.chOrder.filter(isDone).length;
  const olymp = IDX.chOrder.filter((id) => isDone(id) && IDX.tasks.get(id).les.id.endsWith("-3")).length;
  const modsDone = IDX.mods.filter((m) => { const x = modStats(m); return x.total && x.done === x.total; }).length;
  const m00 = IDX.mods[0] ? modStats(IDX.mods[0]) : { done: 0, total: 1 };
  return { st, courseDone, chDone, olymp, modsDone, m00full: m00.total && m00.done === m00.total,
           daily: Object.keys(S.progress.daily || {}).length, streak: streakDays(st.days), files: S.files.length };
}

const A = (id, ic, ru, kz, dru, dkz, test) => ({ id, icon: ic, title: { ru, kz }, desc: { ru: dru, kz: dkz }, test });
const AWARDS = [
  A("first_run", "play", "Привет, мир!", "Сәлем, әлем!", "Запусти свою первую программу", "Алғашқы бағдарламаңды іске қос", (c) => (c.st.runs || 0) >= 1),
  A("first_task", "check", "Первый шаг", "Алғашқы қадам", "Реши первое задание курса", "Курстың алғашқы тапсырмасын шеш", (c) => c.courseDone >= 1),
  A("tasks_10", "flame", "Разогрев", "Қыздыру", "Реши 10 заданий курса", "Курстың 10 тапсырмасын шеш", (c) => c.courseDone >= 10),
  A("tasks_50", "trophy", "Упорство", "Табандылық", "Реши 50 заданий курса", "Курстың 50 тапсырмасын шеш", (c) => c.courseDone >= 50),
  A("tasks_100", "trophy", "Сотня", "Жүздік", "Реши 100 заданий курса", "Курстың 100 тапсырмасын шеш", (c) => c.courseDone >= 100),
  A("module_1", "book", "Модуль пройден", "Модуль аяқталды", "Пройди любой модуль целиком", "Кез келген модульді толық өт", (c) => c.modsDone >= 1),
  A("blocks", "blocks", "Мастер блоков", "Блоктар шебері", "Реши все задания модуля с блоками", "Блоктар модулінің барлық тапсырмасын шеш", (c) => c.m00full),
  A("graduate", "teacher", "Выпускник", "Түлек", "Пройди весь курс Python", "Python курсын толық өт", (c) => IDX.totalTasks && c.courseDone >= IDX.totalTasks),
  A("first_try", "key", "Снайпер", "Мерген", "Реши 10 заданий с первой попытки", "10 тапсырманы бірінші әрекеттен шеш", (c) => (c.st.firstTry || 0) >= 10),
  A("no_hints", "bulb", "Сам справлюсь", "Өзім шешемін", "Реши 20 заданий без подсказок", "20 тапсырманы кеңессіз шеш", (c) => (c.st.noHint || 0) >= 20),
  A("artist", "turtle", "Художник", "Суретші", "Нарисуй черепашкой 5 рисунков", "Тасбақамен 5 сурет сал", (c) => (c.st.turtleRuns || 0) >= 5),
  A("gamedev", "gamepad", "Геймдизайнер", "Ойын жасаушы", "Запусти свою игру", "Өз ойыныңды іске қос", (c) => (c.st.gameRuns || 0) >= 1),
  A("appmaker", "window", "Разработчик", "Әзірлеуші", "Запусти приложение с кнопками", "Батырмалы қосымшаны іске қос", (c) => (c.st.uiRuns || 0) >= 1),
  A("debugger", "bug", "Детектив", "Детектив", "Разбери программу по шагам 10 раз", "Бағдарламаны 10 рет қадаммен талда", (c) => (c.st.traces || 0) >= 10),
  A("author", "files", "Автор", "Автор", "Создай 3 своих программы", "3 өз бағдарламаңды жаса", (c) => c.files >= 3),
  A("challenger", "flame", "Испытатель", "Сынақшы", "Реши 5 испытаний", "5 сынақты шеш", (c) => c.chDone >= 5),
  A("olympiad", "trophy", "Олимпиец", "Олимпиадашы", "Реши 3 олимпиадных испытания", "3 олимпиадалық сынақты шеш", (c) => c.olymp >= 3),
  A("daily_3", "exam", "Каждый день", "Күн сайын", "Реши 3 задачи дня", "3 күн есебін шеш", (c) => c.daily >= 3),
  A("streak_3", "flame", "Три дня подряд", "Қатарынан үш күн", "Занимайся 3 дня подряд", "Қатарынан 3 күн оқы", (c) => c.streak >= 3),
  A("streak_7", "flame", "Неделя подряд", "Қатарынан бір апта", "Занимайся 7 дней подряд", "Қатарынан 7 күн оқы", (c) => c.streak >= 7),
];

function awardsEarned() {
  const c = awardCtx();
  return new Set(AWARDS.filter((a) => { try { return a.test(c); } catch (_) { return false; } }).map((a) => a.id));
}

function checkAwards() {
  if (!S.profile) return;
  const got = awardsEarned();
  const known = new Set(S.progress.awards || []);
  const fresh = [...got].filter((id) => !known.has(id));
  if (!fresh.length) return;
  S.progress.awards = [...got];
  saveProgress();
  fresh.forEach((id, i) => {
    const a = AWARDS.find((x) => x.id === id);
    setTimeout(() => toast(`<b>${esc(t("newBadge"))}</b> · ${esc(L(a.title))}`, "ok", a.icon), 900 + i * 700);
  });
  renderActivity();
}

function bumpStat(key, n = 1) {
  if (!S.profile) return;
  const st = (S.progress.stats ||= {});
  st[key] = (st[key] || 0) + n;
  saveProgress();
  checkAwards();
}

function markToday() {
  const st = (S.progress.stats ||= {});
  const d = today();
  st.days = [...new Set([...(st.days || []), d])].slice(-60);
}

function renderAwards() {
  const xp = S.progress.xp || 0;
  const lv = levelOf(xp);
  const earned = awardsEarned();
  const c = awardCtx();
  $("#paneDoc").innerHTML = `<div class="doc">
    <h1>${esc(t("awards"))}</h1>
    <div class="level-card">
      <div class="lv-badge">${lv.i + 1}</div>
      <div class="lv-text"><div class="lv-name">${esc(L(lv.cur.name))}</div>
        <div class="lv-sub">${lv.next ? esc(t("toNext", { n: lv.next.xp - xp, name: L(lv.next.name) })) : esc(t("maxLevel"))}</div>
        <div class="bar"><i style="width:${lv.pct}%"></i></div></div>
      <div class="lv-xp"><b>${xp}</b><span>XP</span></div>
    </div>
    <div class="stats"><div class="stat"><b>${c.courseDone}</b><span>${esc(t("statTasks"))}</span></div>
      <div class="stat"><b>${c.chDone}</b><span>${esc(t("challenges"))}</span></div>
      <div class="stat"><b>${c.streak}</b><span>${esc(t("streak"))}</span></div>
      <div class="stat"><b>${earned.size} / ${AWARDS.length}</b><span>${esc(t("badges"))}</span></div></div>
    <h2>${esc(t("badges"))}</h2>
    <div class="badges">${AWARDS.map((a) => `<div class="badge ${earned.has(a.id) ? "got" : "locked"}"><span class="b-ic">${icon(earned.has(a.id) ? a.icon : "lock")}</span><span><b>${esc(L(a.title))}</b><small>${esc(L(a.desc))}</small></span></div>`).join("")}</div>
    <h2>${esc(t("levels"))}</h2>
    <div class="lv-list">${LEVELS.map((x, i) => `<div class="lv-row ${i <= lv.i ? "got" : ""}"><span class="lv-n">${i + 1}</span><span class="lv-l">${esc(L(x.name))}</span><span class="lv-x">${x.xp} XP</span></div>`).join("")}</div>
  </div>`;
}

// ═══════════════════════════ Панель «Задание» ═══════════════════════════
function renderTaskPanel() {
  const host = $("#apTask");
  const tk = curTask();
  if (!tk) { host.innerHTML = ""; return; }
  const { task, les } = tk;
  const pr = P(task.id);
  const hintsAllowed = S.teacher.hints && !S.teacher.exam;
  const shown = Math.min(pr.hints || 0, (task.hints || []).length);
  const r = S.lastCheck && S.lastCheck.taskId === task.id ? S.lastCheck : null;
  const showSol = S.teacherUnlocked && S.teacher.showSol;
  host.innerHTML = `<div class="task">
    <div class="task-switch">${les.tasks.map((x, i) => `<button class="${x.id === task.id ? "on" : ""} ${isDone(x.id) ? "done" : ""}" data-task="${x.id}" title="${esc(L(x.title))}">${isDone(x.id) ? icon("check") : ""}${i + 1}</button>`).join("")}</div>
    ${S.teacher.exam ? `<div class="exam-banner">${icon("exam")}${esc(t("examOn"))}</div>` : ""}
    <h2>${esc(L(task.title))}</h2>
    <div class="tmeta"><span>${esc(t("taskOf", { a: tk.ti + 1, b: les.tasks.length }))}</span><span class="tag">${icon("trophy")}${task.xp || 10} XP</span>${isDone(task.id) ? `<span class="tag ok">${icon("check")}${esc(t("done"))}</span>` : ""}</div>
    <div class="md">${renderMd(L(task.text), (c) => codeBlock(c, { open: false }))}</div>
    ${r ? `<div class="verdict ${r.passed ? "ok" : "bad"}"><div class="v-row">${icon(r.passed ? "checkCircle" : "xCircle")}<span class="vt">${esc(r.passed ? t("passed") : t("failed"))}</span><span class="vs">${r.tests.filter((x) => x.ok).length} / ${r.tests.length}</span></div>
      ${r.passed && nextAfter(task.id) ? `<button class="btn ok" data-act="nextTask">${esc(t("next"))}${icon("arrowRight")}</button>` : ""}</div>` : ""}
    ${hintsAllowed && (task.hints || []).length ? `<div class="task-block"><h3>${icon("bulb")}${esc(t("hints"))}</h3>
      ${(task.hints || []).slice(0, shown).map((h, i) => `<div class="hint"><b>${esc(t("hintN", { n: i + 1 }))}</b>${renderMd(L(h)).replace(/^<p>|<\/p>$/g, "")}</div>`).join("")}
      ${shown < task.hints.length ? `<button class="btn" data-act="hint">${icon("bulb")}${esc(t("showHint"))} (${shown + 1}/${task.hints.length})</button>` : ""}</div>` : ""}
    ${showSol && task.solution ? `<div class="task-block solution"><h3>${icon("key")}${esc(t("solution"))}</h3><pre>${highlightStatic(task.solution)}</pre></div>` : ""}
  </div>`;
}

function nextAfter(tid) {
  const order = isCh(tid) ? IDX.chOrder : IDX.order;
  const i = order.indexOf(tid);
  return i >= 0 && i < order.length - 1 ? order[i + 1] : null;
}

// ═══════════════════════════ Редактор: что сейчас открыто ═══════════════════════════
function setEditorCode(code) {
  suppressSave = true;
  editor.set(code);
  suppressSave = false;
}

function currentCode() {
  if (S.view === "course" && S.courseTab === "code" && isBlocksLesson() && blocks) return blocks.code();
  return editor.get();
}

function onEditorChange(code) {
  if (suppressSave) return;
  if (S.trace) { S.trace = null; editor.setStepLine(0); renderPanelTabs(); }
  if (S.view === "course" && S.courseTab === "code" && S.taskId) { P(S.taskId).code = code; saveProgress(); }
  else if (S.view === "course" && S.courseTab === "example") S.example = code;
  else if (S.view === "sandbox" && S.fileId) {
    const f = S.files.find((x) => x.id === S.fileId);
    if (f) { f.code = code; f.updated = Date.now(); saveFiles(); }
  }
}

async function ensureBlocks(task) {
  if (!blocksMod) blocksMod = await import("./blocks.js");
  const key = `${task.id}|${getLang()}|${document.documentElement.dataset.theme}`;
  if (blocks && blocksFor === key) return;
  if (blocks) { blocks.dispose(); blocks = null; }
  $("#blocksWs").innerHTML = "";
  const pr = P(task.id);
  blocks = blocksMod.mountBlocks($("#blocksWs"), {
    lang: getLang(), theme: document.documentElement.dataset.theme, state: pr.blocks || null,
    onChange: (code, state) => {
      blocksPreview.set(code);
      const p2 = P(task.id);
      p2.blocks = state; p2.code = code;
      saveProgress();
      if (S.trace) { S.trace = null; renderPanelTabs(); }
    },
  });
  blocksFor = key;
  blocksPreview.set(blocks.code());
  $("#blocksCodeHead").innerHTML = `${icon("code")}${esc(t("blocksCode"))}`;
}

// ═══════════════════════════ Навигация ═══════════════════════════
function setView(v) {
  if (v === "course" || v === "challenges") return openHome(v);
  if (v === S.view) return;
  S.view = v;
  if (v === "reference" && !S.refTopic && IDX.ref[0]) S.refTopic = IDX.ref[0].id;
  renderAll();
}

function openHome(track) {
  if (track && track !== S.track) {
    S.track = track;
    const l = curLesson();
    if (l && !!l.ch !== (track === "challenges")) { S.lessonId = null; S.taskId = null; S.lastCheck = null; S.trace = null; S.example = ""; }
  }
  S.view = "course"; S.courseTab = "home";
  renderAll();
}

function openLesson(lid, tab = "theory") {
  const l = IDX.lessons.get(lid);
  if (!l) return;
  S.view = "course";
  S.track = l.ch ? "challenges" : "course";
  if (S.lessonId !== lid) {
    S.lessonId = lid;
    S.example = "";
    const tid = (l.les.tasks.find((x) => !isDone(x.id)) || l.les.tasks[0] || {}).id || null;
    S.taskId = tid;
    S.lastCheck = null;
    S.trace = null;
  }
  S.expandedMods.add(l.mod.id);
  S.courseTab = tab;
  S.progress.last = { lessonId: lid, taskId: S.taskId };
  saveProgress();
  renderAll();
}

function openTask(tid) {
  const tk = IDX.tasks.get(tid);
  if (!tk) return;
  if (S.lessonId !== tk.les.id) { S.lessonId = tk.les.id; S.example = ""; }
  S.taskId = tid;
  S.view = "course";
  S.track = tk.ch ? "challenges" : "course";
  S.courseTab = "code";
  S.lastCheck = null;
  S.trace = null;
  S.expandedMods.add(tk.mod.id);
  S.progress.last = { lessonId: tk.les.id, taskId: tid };
  saveProgress();
  if (S.settings.auxOpen) S.aux = "task";
  renderAll();
}

function openExample(code) {
  if (S.view !== "course" || !S.lessonId) {
    // теория в главной — откроем в «Моих программах»
    newFile(t("example"), code);
    return;
  }
  S.example = code;
  S.courseTab = "example";
  renderAll();
}

function renderEditorArea() {
  if (S.view === "course") {
    if (S.courseTab === "home" || !S.lessonId) { S.courseTab = "home"; showPane("doc"); renderHome(); }
    else if (S.courseTab === "theory") { showPane("doc"); renderTheory(); }
    else if (S.courseTab === "example") { showPane("code"); editor.setReadOnly(false); setEditorCode(S.example); editor.clearMarks(); }
    else if (S.courseTab === "code") {
      const tk = curTask();
      if (!tk) { S.courseTab = "theory"; return renderEditorArea(); }
      const pr = P(tk.task.id);
      if (isBlocksLesson()) {
        showPane("blocks");
        ensureBlocks(tk.task).then(() => blocks && blocks.resize());
      } else {
        showPane("code");
        editor.setReadOnly(false);
        setEditorCode(pr.code != null ? pr.code : (tk.task.starter || ""));
        editor.clearMarks();
        setTimeout(() => editor.focus(), 0);
      }
    }
  } else if (S.view === "sandbox") {
    const f = S.files.find((x) => x.id === S.fileId);
    if (f) { showPane("code"); editor.setReadOnly(false); setEditorCode(f.code); editor.clearMarks(); }
    else { showPane("doc"); $("#paneDoc").innerHTML = `<div class="doc"><h1>${esc(t("myFiles"))}</h1><p class="lead">${esc(t("emptyFiles"))}</p>
      <div class="doc-actions" style="border:0;padding:0"><button class="btn primary lg" data-act="newFile">${icon("plus")}${esc(t("newFile"))}</button></div>
      <h2>${esc(t("templates"))}</h2><div class="mod-list">${TEMPLATES.map((tp, i) => `<button class="mod-row" data-tpl="${tp.id}"><span class="n">${icon(tp.icon)}</span><span class="t">${esc(L(tp.title))}</span><span></span><span class="p">${icon("arrowRight")}</span></button>`).join("")}</div></div>`; }
  } else if (S.view === "teacher") {
    showPane("doc"); renderTeacher();
  } else if (S.view === "reference") {
    showPane("doc"); renderReference();
  } else if (S.view === "awards") {
    showPane("doc"); renderAwards();
  } else {
    showPane("doc"); renderSettings();
  }
}

function renderAll() {
  const docView = ["teacher", "settings", "reference", "awards"].includes(S.view);
  $("#app").classList.toggle("doc-view", docView);
  renderActivity();
  renderTitle();
  renderSidebar();
  renderTabs();
  renderEditorArea();
  renderToolbar();
  renderPanelTabs();
  renderAuxTabs();
  renderTaskPanel();
  renderStatus();
}

// ═══════════════════════════ Терминал ═══════════════════════════
const term = () => $("#ppTerminal .term");
function termClear(note) {
  $("#ppTerminal").innerHTML = `<div class="term" aria-live="polite"></div>`;
  if (note) termSys(note, "play");
}
function termEnsure() { if (!term()) termClear(); return term(); }
function termEmpty() {
  $("#ppTerminal").innerHTML = `<div class="empty">${icon("terminal")}<span>${esc(t("termEmpty"))}</span></div>`;
}
function termWrite(text) {
  const tm = termEnsure();
  const inp = tm.querySelector(".in-line");
  const node = document.createTextNode(text);
  if (inp) tm.insertBefore(node, inp); else tm.appendChild(node);
  if (tm.childNodes.length > 4000) tm.removeChild(tm.firstChild);
  $("#ppTerminal").scrollTop = 1e9;
}
function termSys(text, ic = "info") {
  const el = document.createElement("div");
  el.className = "sys";
  el.innerHTML = `${icon(ic)}${esc(text)}`;
  termEnsure().appendChild(el);
  $("#ppTerminal").scrollTop = 1e9;
}
function termError(err) {
  if (!err) return;
  if (err.type === "KeyboardInterrupt") { termSys(t("stopped"), "stop"); return; }
  const el = document.createElement("div");
  el.className = "err-card";
  const msg = getLang() === "kz" ? err.kz : err.ru;
  el.innerHTML = `<div class="e-head">${icon("xCircle")}${err.line ? `<button data-act="gotoLine" data-line="${err.line}">${esc(t("errorAt", { n: err.line }))}</button>` : esc(err.type === "KeyboardInterrupt" ? t("stopped") : "Error")}</div>
    <div class="e-msg">${esc(msg || "")}</div>${err.raw && err.type !== "KeyboardInterrupt" ? `<div class="e-raw">${esc(err.type)}: ${esc(err.raw)}</div>` : ""}`;
  termEnsure().appendChild(el);
  $("#ppTerminal").scrollTop = 1e9;
  if (err.line && err.type !== "KeyboardInterrupt" && !(S.view === "course" && isBlocksLesson() && S.courseTab === "code")) editor.setError(err.line, msg || "");
}
function termInput(prompt) {
  showPanel("terminal");
  const tm = termEnsure();
  const wrap = document.createElement("span");
  wrap.className = "in-line";
  wrap.innerHTML = `<input class="in" aria-label="${esc(t("inputPlaceholder"))}" placeholder="${esc(t("inputPlaceholder"))}" spellcheck="false" autocomplete="off">`;
  tm.appendChild(wrap);
  const inp = wrap.querySelector("input");
  inp.focus();
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const v = inp.value;
      wrap.remove();
      py.sendInput(v);
      e.preventDefault();
    }
  });
  $("#ppTerminal").scrollTop = 1e9;
}

// ═══════════════════════════ Вывод (холст / игра / приложение) ═══════════════════════════
function resetOutputs() {
  turtleView.reset();
  uiView.clear();
  S.outKind = null;
  $("#outEmpty").hidden = false;
  $("#outTurtle").hidden = true; $("#outGame").hidden = true; $("#outUi").hidden = true;
  $("#outEmpty").innerHTML = `<div class="empty">${icon("canvas")}<span>${esc(t("canvasEmpty"))}</span></div>`;
  renderAuxTabs();
}
function showOut(kind) {
  if (S.outKind !== kind) {
    S.outKind = kind;
    $("#outEmpty").hidden = true;
    $("#outTurtle").hidden = kind !== "turtle"; $("#outGame").hidden = kind !== "game"; $("#outUi").hidden = kind !== "ui";
  }
  if (S.aux !== "output") showAux("output"); else renderAuxTabs();
}

function onPyEvent({ kind, payload }) {
  if (S._runKinds && !S._runKinds.has(kind)) {
    S._runKinds.add(kind);
    const stat = { turtle: "turtleRuns", game_start: "gameRuns", ui: "uiRuns" }[kind];
    if (stat) bumpStat(stat);
  }
  if (kind === "turtle") { showOut("turtle"); turtleView.push(payload); }
  else if (kind === "game_start") { showOut("game"); gameView.start(payload); if (payload.fps) S._gameFps = payload.fps; }
  else if (kind === "game") { if (S.outKind !== "game") showOut("game"); gameView.pushFrame(payload); }
  else if (kind === "ui") { showOut("ui"); uiView.render(payload); }
  else if (kind === "ui_set") uiView.set(payload);
}

// ═══════════════════════════ Запуск, проверка, по шагам ═══════════════════════════
// Без общей памяти (страница в «песочнице») input() не может ждать — спросим ввод заранее.
function askStdin(code) {
  if (py.sabOk || !/(?<![\w.])input\s*\(/.test(code)) return Promise.resolve("");
  return new Promise((resolve) => {
    dialog(`<div class="dlg-body"><h2>${esc(t("stdinTitle"))}</h2><p class="sub">${esc(t("stdinSub"))}</p>
      <div class="field"><textarea id="stdinBox" rows="6" spellcheck="false" style="font:14px/1.5 var(--font-code);padding:10px;border:1px solid var(--border-strong);border-radius:var(--r);background:var(--input-bg);resize:vertical"></textarea></div></div>
      <div class="dlg-actions"><button class="btn" data-x>${esc(getLang() === "kz" ? "Болдырмау" : "Отмена")}</button><button class="btn primary" data-ok>${icon("play")}${esc(t("run"))}</button></div>`, {
      onMount(el, close) {
        const box = el.querySelector("#stdinBox");
        const last = S._stdin || "";
        box.value = last;
        setTimeout(() => box.focus(), 0);
        el.querySelector("[data-ok]").onclick = () => { S._stdin = box.value; close(); resolve(box.value.replace(/\n?$/, "\n")); };
        el.querySelector("[data-x]").onclick = () => { close(); resolve(null); };
        box.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) el.querySelector("[data-ok]").click(); });
      },
    });
  });
}

async function stopAsync(note = true) {
  if (!S.asyncRun) return;
  S.asyncRun = null;
  await py.asyncStop();
  if (note) termSys(t("stopped"), "stop");
  renderToolbar(); renderStatus();
}

async function gameLoop(fps) {
  const period = 1000 / fps;
  while (S.asyncRun === "game") {
    const t0 = performance.now();
    const r = await py.tick(gameView.state());
    if (S.asyncRun !== "game") break;
    if (!r || !r.ok) { S.asyncRun = null; if (r && r.error) termError(r.error); renderToolbar(); break; }
    if (!r.running) { S.asyncRun = null; termSys(t("finished"), "checkCircle"); renderToolbar(); break; }
    const left = period - (performance.now() - t0);
    await new Promise((res) => setTimeout(res, Math.max(0, left)));
  }
}

async function runCode() {
  if (!codeVisible() || py.busy) return;
  await stopAsync(false);
  const code = currentCode();
  const stdin = await askStdin(code);
  if (stdin === null) return;
  editor.clearMarks();
  S.trace = null;
  showPanel("terminal");
  termClear();
  resetOutputs();
  S._runKinds = new Set();
  bumpStat("runs");
  const r = await py.run(code, stdin);
  if (r && r.error) termError(r.error);
  else if (r && r.async) {
    S.asyncRun = r.async;
    if (r.async === "game") gameLoop(S._gameFps || 30);
  } else termSys(t("finished"), "checkCircle");
  renderToolbar(); renderStatus();
}

async function checkCode() {
  const tk = curTask();
  if (!tk || S.view !== "course" || S.courseTab !== "code" || py.busy) return;
  await stopAsync(false);
  const code = currentCode();
  editor.clearMarks();
  showPanel("checks");
  $("#ppChecks").innerHTML = `<div class="empty">${icon("check")}<span>${esc(t("pyBusy"))}</span></div>`;
  const r = await py.check(tk.task, code);
  if (!r) return;
  r.taskId = tk.task.id;
  S.lastCheck = r;
  const pr = P(tk.task.id);
  pr.tries = (pr.tries || 0) + 1;
  pr.lastAt = Date.now();
  if (r.passed && !pr.done) {
    pr.done = true; pr.doneAt = Date.now();
    const lvBefore = levelOf(S.progress.xp || 0).i;
    let gain = tk.task.xp || 10;
    const st = (S.progress.stats ||= {});
    if (pr.tries === 1) st.firstTry = (st.firstTry || 0) + 1;
    if (!pr.hints) st.noHint = (st.noHint || 0) + 1;
    if (tk.task.id === dailyId() && !(S.progress.daily || {})[today()]) {
      (S.progress.daily ||= {})[today()] = tk.task.id;
      gain += 10;
      setTimeout(() => toast(`<b>${esc(t("daily"))}</b> · ${esc(t("levelUp", { xp: 10 }))}`, "ok", "flame"), 500);
    }
    S.progress.xp = (S.progress.xp || 0) + gain;
    toast(`<b>${esc(t("passed"))}</b> · ${esc(t("levelUp", { xp: tk.task.xp || 10 }))}`, "ok", "trophy");
    const lvAfter = levelOf(S.progress.xp).i;
    if (lvAfter > lvBefore) setTimeout(() => toast(`<b>${esc(t("newLevel"))}</b> · ${esc(L(LEVELS[lvAfter].name))}`, "ok", "trophy"), 1200);
    checkAwards();
    const ms = modStats(tk.mod);
    if (!tk.ch && ms.done === ms.total) setTimeout(() => toast(`<b>${esc(t("allDone"))}</b> · ${esc(L(tk.mod.title))}`, "ok", "trophy"), 700);
  }
  saveProgress();
  const firstErr = r.error || (r.tests.find((x) => x.error && !x.hidden) || {}).error;
  if (firstErr && firstErr.line && !isBlocksLesson()) editor.setError(firstErr.line, getLang() === "kz" ? firstErr.kz : firstErr.ru);
  renderChecks(r);
  renderSidebar(); renderTaskPanel(); renderPanelTabs(); renderStatus(); renderToolbar();
  if (S.settings.auxOpen && S.aux !== "task") showAux("task");
}

// Чем вывод отличается от ожидаемого — одной фразой
function diffHint(expected, got) {
  const e = String(expected).split("\n"), g = String(got).split("\n");
  if (got === "") return t("diffNothing");
  if (g.length > e.length) return t("diffMore", { got: g.length, exp: e.length });
  if (g.length < e.length) return t("diffLess", { got: g.length, exp: e.length });
  for (let i = 0; i < e.length; i++) {
    if (e[i] === g[i]) continue;
    if (e[i].toLowerCase() === g[i].toLowerCase()) return t("diffCase", { n: i + 1 });
    if (e[i].replace(/\s+/g, "") === g[i].replace(/\s+/g, "")) return t("diffSpaces", { n: i + 1 });
    return t("diffLine", { n: i + 1 });
  }
  return "";
}

function renderChecks(r) {
  const host = $("#ppChecks");
  if (!r) { host.innerHTML = `<div class="empty">${icon("check")}<span>${esc(t("checksEmpty"))}</span></div>`; return; }
  const ok = r.tests.filter((x) => x.ok).length;
  const lang = getLang();
  const errHtml = (e) => e ? `<div class="err-card"><div class="e-head">${icon("xCircle")}${e.line ? `<button data-act="gotoLine" data-line="${e.line}">${esc(t("errorAt", { n: e.line }))}</button>` : esc(e.type)}</div><div class="e-msg">${esc(lang === "kz" ? e.kz : e.ru)}</div></div>` : "";
  host.innerHTML = `<div class="res">
    <div class="res-head ${r.passed ? "ok" : "bad"}">${icon(r.passed ? "checkCircle" : "xCircle")}${esc(r.passed ? t("passed") : t("failed"))}<span class="sub">${ok} / ${r.tests.length}</span></div>
    ${r.error ? errHtml(r.error) : ""}
    <div class="tests">${r.tests.map((x) => {
      let body = "";
      if (!x.ok && x.hidden && !S.teacherUnlocked) {
        // скрытый тест: данных не показываем, но объясняем по делу
        const openFailed = r.tests.some((y) => !y.hidden && !y.ok);
        const msg = openFailed ? t("hiddenAfterOpen") : t("hiddenEdge");
        body = `<div class="io"><div class="note">${esc(msg)}</div></div>${x.error ? errHtml(x.error) : ""}`;
      } else if (!x.ok) {
        const why = r.kind === "io" && !x.error ? diffHint(x.expected, x.got) : "";
        body = `${why ? `<div class="why">${icon("info")}<span>${esc(why)}</span></div>` : ""}<div class="io"><div><label>${esc(t("input"))}</label><pre>${esc(x.input !== "" ? x.input : "—")}</pre></div><div><label>${esc(t("expected"))}</label><pre>${esc(x.expected === "" ? t("emptyOut") : x.expected)}</pre></div><div><label>${esc(t("got"))}</label><pre class="diff-bad">${esc(x.got === "" ? t("emptyOut") : x.got)}</pre></div></div>${errHtml(x.error)}`;
      }
      return `<div class="test ${x.ok ? "ok" : "bad"}"><div class="th">${icon(x.ok ? "checkCircle" : "xCircle")}${esc(t("testN", { n: x.n }))}${x.hidden ? ` <span class="hid">· ${esc(t("hiddenTest"))}</span>` : ""}</div>${body}</div>`;
    }).join("")}</div>
    ${r.rules && r.rules.length ? `<div class="rules"><div class="sub-h" style="font-size:11px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);margin-bottom:4px">${esc(t("rulesTitle"))}</div>${r.rules.map((x) => `<div class="rule ${x.ok ? "ok" : "bad"}">${icon(x.ok ? "checkCircle" : "xCircle")}${esc(lang === "kz" ? x.kz : x.ru)}</div>`).join("")}</div>` : ""}
  </div>`;
}

async function stepCode() {
  if (!codeVisible()) return;
  const code = currentCode();
  if (S.trace && S.traceCode === code && S.trace.steps.length) { goStep(Math.min(S.stepIdx + 1, S.trace.steps.length - 1)); return; }
  if (py.busy) return;
  await stopAsync(false);
  const stdinT = await askStdin(code);
  if (stdinT === null) return;
  editor.clearMarks();
  termClear();
  resetOutputs();
  showPanel("debug");
  $("#ppDebug").innerHTML = `<div class="empty">${icon("bug")}<span>${esc(t("pyBusy"))}</span></div>`;
  const r = await py.trace(code, stdinT);
  if (!r) return;
  S.trace = r; S.traceCode = code; S.stepIdx = 0;
  bumpStat("traces");
  if (r.error) termError(r.error);
  if (!r.steps.length) { showPanel("terminal"); renderToolbar(); return; }
  showPanel("debug");
  renderDebug();
  goStep(0);
  renderToolbar();
}

function renderDebug() {
  const r = S.trace;
  if (!r) { $("#ppDebug").innerHTML = `<div class="empty">${icon("bug")}<span>${esc(t("dbgEmpty"))}</span></div>`; return; }
  $("#ppDebug").innerHTML = `<div class="dbg">
    <div class="dbg-left">
      <div class="dbg-ctrl">
        <button class="mini" data-step="first" title="${esc(t("stepFirst"))}">${icon("first")}</button>
        <button class="mini" data-step="prev" title="${esc(t("stepPrev"))} (←)">${icon("arrowLeft")}</button>
        <button class="mini" data-step="next" title="${esc(t("stepNext"))} (→ / F10)">${icon("arrowRight")}</button>
        <button class="mini" data-step="last" title="${esc(t("stepLast"))}">${icon("last")}</button>
        <input type="range" id="stepRange" min="0" max="${r.steps.length - 1}" value="0" aria-label="${esc(t("step"))}">
        <span class="pos" id="stepPos"></span>
      </div>
      <div class="vars" id="vars"></div>
    </div>
    <div class="dbg-right">
      <div class="sub-h">${esc(t("callStack"))}</div><div class="stack" id="stack"></div><div class="ret" id="ret"></div>
      <div class="sub-h">${esc(t("outputAtStep"))}${r.truncated ? ` · ${esc(t("truncated"))}` : ""}</div><pre id="stepOut"></pre>
    </div></div>`;
  $("#stepRange").addEventListener("input", (e) => goStep(+e.target.value));
}

function valCell(v) {
  if (v.items) return `${esc(v.v)}<div class="cells">${v.items.map((x, i) => `<span>${esc(x)}<i>${i}</i></span>`).join("")}</div>`;
  return esc(v.v);
}

function goStep(i) {
  const r = S.trace;
  if (!r || !r.steps.length) return;
  S.stepIdx = Math.max(0, Math.min(i, r.steps.length - 1));
  const st = r.steps[S.stepIdx];
  const prev = S.stepIdx > 0 ? r.steps[S.stepIdx - 1] : null;
  if (!(S.view === "course" && isBlocksLesson() && S.courseTab === "code")) editor.setStepLine(st.line);
  else blocksPreview.setStepLine(st.line);
  const range = $("#stepRange");
  if (!range) return;
  range.value = S.stepIdx;
  $("#stepPos").textContent = t("stepOf", { a: S.stepIdx + 1, b: r.steps.length }) + " · " + t("line", { n: st.line });
  const changed = (scope, k, v) => !prev || !prev[scope] || !prev[scope][k] || prev[scope][k].v !== v.v;
  const rows = (vars, scope) => Object.entries(vars || {}).map(([k, v]) => `<tr class="${changed(scope, k, v) ? "changed" : ""}"><td class="n">${esc(k)}</td><td class="ty">${esc(v.t)}</td><td class="v">${valCell(v)}</td></tr>`).join("");
  const loc = rows(st.locals, "locals");
  const glob = st.globals ? rows(st.globals, "globals") : "";
  $("#vars").innerHTML = loc || glob ? `<table>${st.globals ? `<tr class="grp"><td colspan="3">${esc(st.stack[st.stack.length - 1] || "")}()</td></tr>` : ""}${loc}${glob ? `<tr class="grp"><td colspan="3">${esc(t("globals"))}</td></tr>${glob}` : ""}</table>` : `<div class="empty">${esc(t("noVars"))}</div>`;
  $("#stack").innerHTML = st.stack.map((s) => `<span>${esc(s === "<module>" ? "main" : s + "()")}</span>`).join("");
  $("#ret").textContent = st.ev === "return" && st.stack.length > 1 ? `return ${st.ret}` : "";
  $("#stepOut").textContent = r.out.slice(0, st.out);
}

// ═══════════════════════════ Песочница ═══════════════════════════
function cleanName(n) { return String(n).replace(/\s*:\s*/g, " — ").replace(/[\\/*?"<>|]/g, "").trim().slice(0, 60) || "program"; }

function newFile(name, code) {
  const base = name || (getLang() === "kz" ? "бағдарлама" : "программа");
  let n = base, i = 2;
  while (S.files.some((f) => f.name === n)) n = `${base}_${i++}`;
  const f = { id: uid(), name: cleanName(n), code: code || "print(\"Привет, IT Lab!\")\n", updated: Date.now() };
  S.files.push(f);
  saveFiles();
  setTimeout(checkAwards, 300);
  S.view = "sandbox"; S.fileId = f.id;
  renderAll();
}

function dialog(html, { wide = false, onMount } = {}) {
  const layer = $("#layer");
  layer.className = "layer on";
  layer.innerHTML = `<div class="dialog ${wide ? "wide" : ""}" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { layer.className = "layer"; layer.innerHTML = ""; };
  layer.onclick = (e) => { if (e.target === layer && !layer.dataset.locked) close(); };
  if (onMount) onMount(layer.firstElementChild, close);
  const first = layer.querySelector("input, button.primary, button");
  if (first) first.focus();
  return close;
}

function promptDialog(title, value, onOk) {
  dialog(`<div class="dlg-body"><h2>${esc(title)}</h2><div class="field"><input id="pd" value="${esc(value || "")}" maxlength="40"></div></div>
    <div class="dlg-actions"><button class="btn" data-x>${esc(getLang() === "kz" ? "Болдырмау" : "Отмена")}</button><button class="btn primary" data-ok>OK</button></div>`, {
    onMount(el, close) {
      const inp = el.querySelector("#pd");
      const ok = () => { const v = inp.value.trim(); if (v) { onOk(v); close(); } };
      el.querySelector("[data-ok]").onclick = ok;
      el.querySelector("[data-x]").onclick = close;
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") ok(); if (e.key === "Escape") close(); });
      setTimeout(() => { inp.focus(); inp.select(); }, 0);
    },
  });
}

function confirmDialog(text, onOk, danger = true) {
  dialog(`<div class="dlg-body"><h2>${esc(text)}</h2></div><div class="dlg-actions"><button class="btn" data-x>${esc(getLang() === "kz" ? "Болдырмау" : "Отмена")}</button><button class="btn ${danger ? "danger" : "primary"}" data-ok>OK</button></div>`, {
    onMount(el, close) { el.querySelector("[data-ok]").onclick = () => { onOk(); close(); }; el.querySelector("[data-x]").onclick = close; },
  });
}

// ═══════════════════════════ Ученики ═══════════════════════════
function showWho(force = false) {
  const groups = {};
  for (const p of S.profiles) (groups[p.group || "—"] ||= []).push(p);
  const names = Object.keys(groups).sort((a, b) => a.localeCompare(b, "ru", { numeric: true }));
  const list = names.length ? names.map((g) => `<div class="grp-h">${esc(g)}</div><div class="people">${groups[g].sort((a, b) => a.name.localeCompare(b.name, "ru")).map((p) => `<button class="person" data-pid="${p.id}"><span class="avatar">${esc(initials(p.name))}</span><span class="nm">${esc(p.name)}<small>${esc(fmtDate(p.last))}</small></span></button>`).join("")}</div>`).join("")
    : `<div class="empty" style="padding:0">${icon("users")}<span>${esc(t("noStudents"))}</span></div>`;
  const lastGroup = S.profiles.length ? S.profiles.slice().sort((a, b) => (b.created || 0) - (a.created || 0))[0].group : "";
  const close = dialog(`<div class="who"><div class="who-list"><h2>${esc(t("welcomeTitle"))}</h2><p class="sub">${esc(t("welcomeSub"))}</p>${list}</div>
    <form class="who-new" id="whoForm"><h3>${esc(t("newStudent"))}</h3>
      <div class="field"><label for="wName">${esc(t("name"))}</label><input id="wName" maxlength="60" autocomplete="off" required></div>
      <div class="field"><label for="wGroup">${esc(t("group"))}</label><input id="wGroup" maxlength="20" autocomplete="off" value="${esc(lastGroup || "")}" placeholder="7А"></div>
      <button class="btn primary lg" type="submit" style="width:100%;justify-content:center">${icon("plus")}${esc(t("add"))}</button>
    </form></div>`, {
    wide: true,
    onMount(el, close2) {
      el.querySelectorAll("[data-pid]").forEach((b) => b.addEventListener("click", () => { close2(); selectProfile(b.dataset.pid); }));
      el.querySelector("#whoForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const name = el.querySelector("#wName").value.trim().replace(/\s+/g, " ");
        if (!name) return;
        const p = { id: uid(), name, group: el.querySelector("#wGroup").value.trim().toUpperCase(), created: Date.now(), last: Date.now() };
        S.profiles.push(p);
        saveProfiles();
        close2();
        selectProfile(p.id);
      });
      if (!S.profiles.length) setTimeout(() => el.querySelector("#wName").focus(), 0);
    },
  });
  $("#layer").dataset.locked = S.profile && !force ? "" : "1";
  if (S.profile && !force) delete $("#layer").dataset.locked;
  return close;
}

async function selectProfile(pid) {
  const p = S.profiles.find((x) => x.id === pid);
  if (!p) return;
  await store.flushAll();
  S.profile = p;
  p.last = Date.now();
  saveProfiles();
  store.set("lastProfile", p.id, 50);
  S.progress = await store.get("progress." + p.id, { tasks: {}, xp: 0, last: null });
  S.progress.tasks ||= {};
  markToday();
  saveProgress();
  setTimeout(checkAwards, 1500);
  S.files = await store.get("files." + p.id, []);
  S.fileId = S.files[0] ? S.files[0].id : null;
  S.lessonId = null; S.taskId = null; S.lastCheck = null; S.trace = null; S.example = "";
  if (blocks) { blocks.dispose(); blocks = null; blocksFor = null; }
  S.expandedMods.clear();
  const nxt = IDX.tasks.get(nextTaskId());
  if (nxt) S.expandedMods.add(nxt.mod.id);
  S.view = "course"; S.courseTab = "home";
  delete $("#layer").dataset.locked;
  renderAll();
  termEmpty();
  renderChecks(null);
  renderDebug();
  resetOutputs();
}

// ═══════════════════════════ Учитель ═══════════════════════════
async function renderTeacher() {
  const host = $("#paneDoc");
  if (!S.teacher.pin || !S.teacherUnlocked) {
    const setting = !S.teacher.pin;
    host.innerHTML = `<div class="doc" style="max-width:420px;padding-top:72px">
      <h1>${icon("lock")}</h1><h1>${esc(t("pinTitle"))}</h1><p class="lead">${esc(setting ? t("pinSet") : t("pinEnter"))}</p>
      <form id="pinForm"><div class="field"><input class="pin-input" id="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" aria-label="${esc(t("pin"))}"><span class="err" id="pinErr"></span></div>
      <button class="btn primary lg" style="width:100%;justify-content:center">${icon("unlock")}${esc(t("unlock"))}</button></form></div>`;
    const pin = host.querySelector("#pin");
    setTimeout(() => pin.focus(), 0);
    host.querySelector("#pinForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = pin.value.trim();
      if (!/^\d{4,8}$/.test(v)) { host.querySelector("#pinErr").textContent = "4–8"; return; }
      const h = await sha(v);
      if (setting) { S.teacher.pin = h; saveTeacher(); S.teacherUnlocked = true; }
      else if (h === S.teacher.pin) S.teacherUnlocked = true;
      else { host.querySelector("#pinErr").textContent = t("pinWrong"); pin.select(); return; }
      renderAll();
    });
    return;
  }
  host.innerHTML = `<div class="doc wide"><h1>${esc(t("journal"))}</h1><p class="lead">${S.profiles.length} ${esc(t("students"))} · ${IDX.mods.length} ${esc(t("modules").toLowerCase())}</p><div id="jr">…</div></div>`;
  const rows = [];
  for (const p of S.profiles) {
    const pr = await store.get("progress." + p.id, { tasks: {}, xp: 0 });
    const done = (id) => !!(pr.tasks && pr.tasks[id] && pr.tasks[id].done);
    const mods = IDX.mods.map((m) => { const ids = m.lessons.flatMap((l) => l.tasks.map((x) => x.id)); const d = ids.filter(done).length; return ids.length ? d / ids.length : 0; });
    const total = IDX.order.filter(done).length;
    rows.push({ p, mods, total, xp: pr.xp || 0, ch: IDX.chOrder.filter(done).length });
  }
  rows.sort((a, b) => (a.p.group || "").localeCompare(b.p.group || "", "ru", { numeric: true }) || a.p.name.localeCompare(b.p.name, "ru"));
  S._journal = rows;
  const tb = rows.length ? `<table class="journal"><thead><tr><th>${esc(t("groupShort"))}</th><th>${esc(t("student"))}</th><th>${esc(t("modules"))}</th><th class="num">${esc(t("tasks"))}</th><th class="num">${esc(t("challenges"))}</th><th class="num">XP</th><th>${esc(t("lastSeen"))}</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(r.p.group || "—")}</td><td><b>${esc(r.p.name)}</b></td><td><div class="mods">${r.mods.map((v, i) => `<i class="${v >= 1 ? "full" : ""}" title="${String(i).padStart(2, "0")}: ${Math.round(v * 100)}%"><b style="height:${Math.round(v * 100)}%"></b></i>`).join("")}</div></td><td class="num">${r.total}/${IDX.totalTasks}</td><td class="num">${r.ch}</td><td class="num">${r.xp}</td><td>${esc(fmtDate(r.p.last))}</td>
      <td><div class="act"><button class="mini" title="${esc(t("resetProgress"))}" data-act="resetStudent" data-id="${r.p.id}">${icon("reset")}</button><button class="mini" title="${esc(t("deleteStudent"))}" data-act="delStudent" data-id="${r.p.id}">${icon("trash")}</button></div></td></tr>`).join("")}</tbody></table>`
    : `<div class="empty">${icon("users")}<span>${esc(t("noStudents"))}</span></div>`;
  const sw = (key, label) => `<div class="set-row"><div class="sl"><b>${esc(label)}</b></div><button class="switch ${S.teacher[key] ? "on" : ""}" role="switch" aria-checked="${!!S.teacher[key]}" data-act="tset" data-key="${key}" aria-label="${esc(label)}"></button></div>`;
  $("#jr").innerHTML = `${tb}
    <div class="doc-actions" style="margin-top:18px"><button class="btn" data-act="exportCsv">${icon("download")}${esc(t("exportCsv"))}</button></div>
    <h2>${esc(t("teacherOptions"))}</h2>
    <div class="settings-list">${sw("hints", t("optHints"))}${sw("exam", t("optExam"))}${sw("showSol", t("optSolutions"))}</div>
    <div class="doc-actions"><button class="btn" data-act="changePin">${icon("key")}${esc(t("changePin"))}</button><button class="btn" data-act="lockTeacher">${icon("lock")}${esc(t("lockBtn"))}</button></div>`;
}

async function exportCsv() {
  const rows = S._journal || [];
  const head = [t("group"), t("student"), t("tasks"), t("challenges"), "XP", ...IDX.mods.map((m, i) => `${String(i).padStart(2, "0")} ${L(m.title)}`), t("lastSeen")];
  const lines = [head, ...rows.map((r) => [r.p.group || "", r.p.name, `${r.total}/${IDX.totalTasks}`, r.ch, r.xp, ...r.mods.map((v) => Math.round(v * 100) + "%"), fmtDate(r.p.last)])];
  const csv = "﻿" + lines.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const name = `IT-Lab-journal-${new Date().toISOString().slice(0, 10)}.csv`;
  if (window.core && window.core.saveFile) {
    const r = await new Promise((res) => {
      const p = window.core.saveFile(name, csv, (v) => res(typeof v === "string" ? JSON.parse(v) : v));
      if (p && p.then) p.then(res);
    });
    if (r && r.ok) toast(esc(t("fileSaved")), "ok", "download");
    else if (!(r && r.cancelled)) toast(esc(t("exportFail")), "bad", "warn");
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ═══════════════════════════ Настройки ═══════════════════════════
async function renderSettings() {
  const st = S.settings;
  const seg = (act, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<button class="${cur === v ? "on" : ""}" data-act="${act}" data-v="${v}">${esc(l)}</button>`).join("")}</div>`;
  const backend = await store.backend();
  let info = null;
  if (window.core && window.core.getInfo) info = await new Promise((res) => window.core.getInfo((s) => { try { res(typeof s === "string" ? JSON.parse(s) : s); } catch (_) { res(null); } }));
  const lic = S.license;
  $("#paneDoc").innerHTML = `<div class="doc"><h1>${esc(t("settings"))}</h1><p class="lead">${esc(t("shortcuts"))}</p>
    <div class="settings-list">
      <div class="set-row"><div class="sl"><b>${esc(t("language"))}</b></div>${seg("setLang", [["ru", "Русский"], ["kz", "Қазақша"]], st.lang)}</div>
      <div class="set-row"><div class="sl"><b>${esc(t("theme"))}</b></div>${seg("setTheme", [["dark", t("dark")], ["light", t("light")]], st.theme)}</div>
      <div class="set-row"><div class="sl"><b>${esc(t("fontSize"))}</b><span>${st.codeSize}px</span></div><input type="range" min="12" max="24" value="${st.codeSize}" data-act="codeSize" aria-label="${esc(t("fontSize"))}" style="accent-color:var(--accent)"></div>
      <div class="set-row"><div class="sl"><b>${esc(t("projector"))}</b><span>${esc(t("projectorHint"))}</span></div><button class="switch ${st.projector ? "on" : ""}" role="switch" aria-checked="${st.projector}" data-act="projector" aria-label="${esc(t("projector"))}"></button></div>
    </div>
    <h2>${esc(t("about"))}</h2>
    <dl class="kv">
      <dt>${esc(t("version"))}</dt><dd>IT Lab ${APP_VERSION} · Python ${esc(S.pyVersion || "…")}</dd>
      <dt>${esc(t("license"))}</dt><dd>${lic ? (lic.valid ? esc(t("until", { d: (lic.expires_at || "").slice(0, 10) })) + " · " + esc(t("daysLeft", { n: lic.days_left })) : esc(lic.reason || "—")) : "—"}</dd>
      ${info && info.device_code ? `<dt>${esc(t("device"))}</dt><dd>${esc(info.device_code)}</dd>` : ""}
      <dt>${esc(t("sab"))}</dt><dd>${esc(py && py.sabOk ? t("sabOk") : t("sabNo"))}</dd>
      <dt>${esc(t("storage"))}</dt><dd>${backend === "core" ? "ProgramData" : "localStorage"}</dd>
    </dl></div>`;
}

// ═══════════════════════════ Палитра команд ═══════════════════════════
function paletteItems() {
  const items = [];
  const cmd = (ic, label, fn, hint = "") => items.push({ ic, label, hint, fn });
  cmd("play", t("run"), runCode, "F5");
  cmd("check", t("check"), checkCode, "Ctrl+Enter");
  cmd("step", t("step"), stepCode, "F10");
  cmd("book", t("course"), openHome);
  cmd("flame", t("challenges"), () => setView("challenges"));
  cmd("search", t("reference"), () => setView("reference"));
  cmd("trophy", t("awards"), () => setView("awards"));
  cmd("files", t("sandbox"), () => setView("sandbox"));
  cmd("plus", t("newFile"), () => newFile());
  cmd("teacher", t("teacher"), () => setView("teacher"));
  cmd("gear", t("settings"), () => setView("settings"));
  cmd("user", t("switchUser"), () => showWho());
  cmd("globe", t("language") + ": RU / KZ", toggleLang);
  cmd("sun", t("theme"), toggleTheme);
  cmd("projector", t("projector"), () => { S.settings.projector = !S.settings.projector; saveSettings(); applySettings(); renderAll(); });
  IDX.ref.forEach((tp) => (tp.cards || []).forEach((c) => items.push({ ic: "search", label: L(c.title), hint: t("reference") + " · " + L(tp.title), fn: () => { S.refTopic = tp.id; S.refQuery = ""; setView("reference"); renderAll(); } })));
  if (IDX.ch) IDX.ch.lessons.forEach((les) => les.tasks.forEach((tk) => items.push({ ic: isDone(tk.id) ? "checkCircle" : "flame", label: L(tk.title), hint: t("challenges") + " · " + L(les.title), fn: () => openTask(tk.id) })));
  IDX.mods.forEach((m, mi) => m.lessons.forEach((les) => {
    items.push({ ic: "doc", label: L(les.title), hint: `${String(mi).padStart(2, "0")} · ${L(m.title)}`, fn: () => openLesson(les.id) });
    les.tasks.forEach((tk) => items.push({ ic: isDone(tk.id) ? "checkCircle" : "task", label: L(tk.title), hint: L(les.title), fn: () => openTask(tk.id) }));
  }));
  return items;
}

function openPalette() {
  const items = paletteItems();
  const layer = $("#layer");
  layer.className = "layer on top";
  layer.innerHTML = `<div class="palette" role="dialog" aria-modal="true"><input id="palIn" placeholder="${esc(t("palette"))}" autocomplete="off" spellcheck="false"><div class="pal-list" id="palList" role="listbox"></div></div>`;
  const inp = $("#palIn");
  let sel = 0, shown = [];
  const close = () => { layer.className = "layer"; layer.innerHTML = ""; };
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    shown = (q ? items.filter((x) => (x.label + " " + x.hint).toLowerCase().includes(q)) : items).slice(0, 60);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    $("#palList").innerHTML = shown.length ? shown.map((x, i) => `<button class="pal-item ${i === sel ? "on" : ""}" data-i="${i}" role="option">${icon(x.ic)}<span class="pl">${esc(x.label)}</span><small>${esc(x.hint)}</small></button>`).join("") : `<div class="pal-empty">${esc(t("noResults"))}</div>`;
    const on = $("#palList .on");
    if (on) on.scrollIntoView({ block: "nearest" });
  };
  const run = (i) => { const x = shown[i]; close(); if (x) x.fn(); };
  inp.addEventListener("input", () => { sel = 0; draw(); });
  inp.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { sel = Math.min(sel + 1, shown.length - 1); draw(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = Math.max(sel - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === "Enter") { run(sel); e.preventDefault(); }
    else if (e.key === "Escape") close();
  });
  $("#palList").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) run(+b.dataset.i); });
  layer.onclick = (e) => { if (e.target === layer) close(); };
  draw();
  inp.focus();
}

// ═══════════════════════════ Действия ═══════════════════════════
function refreshEmptyStates() {
  // пустые подсказки панелей — на новом языке
  if ($("#ppTerminal > .empty")) termEmpty();
  if (!S.lastCheck) renderChecks(null);
  if (!S.trace) renderDebug();
  if (!S.outKind) resetOutputs();
}

function toggleLang() {
  S.settings.lang = S.settings.lang === "kz" ? "ru" : "kz";
  saveSettings(); applySettings();
  blocksFor = null;
  renderAll();
  refreshEmptyStates();
  if (S.lastCheck) renderChecks(S.lastCheck);
}
function toggleTheme() {
  if (S.settings.projector) S.settings.projector = false;
  else S.settings.theme = S.settings.theme === "dark" ? "light" : "dark";
  saveSettings(); applySettings();
  blocksFor = null;
  renderAll();
}

const ACTIONS = {
  run: runCode, check: checkCode, step: stepCode,
  stop: () => { if (S.asyncRun) stopAsync(); else py.stop(); },
  reset: () => {
    const tk = curTask();
    if (!tk) return;
    confirmDialog(t("resetConfirm"), () => {
      const pr = P(tk.task.id);
      delete pr.code; delete pr.blocks;
      saveProgress();
      if (isBlocksLesson() && blocks) { blocks.clear(); blocksPreview.set(""); }
      else setEditorCode(tk.task.starter || "");
    });
  },
  hint: () => {
    const tk = curTask();
    if (!tk) return;
    const pr = P(tk.task.id);
    pr.hints = Math.min((pr.hints || 0) + 1, (tk.task.hints || []).length);
    saveProgress();
    renderTaskPanel();
  },
  nextTask: () => { const n = nextAfter(S.taskId); if (n) openTask(n); },
  openTask: (el) => openTask(el.dataset.id),
  openMod: (el) => {
    const m = IDX.mods.find((x) => x.id === el.dataset.id);
    if (!m) return;
    const les = m.lessons.find((l) => l.tasks.some((x) => !isDone(x.id))) || m.lessons[0];
    openLesson(les.id);
  },
  openCode: (el) => openExample(decodeURIComponent(el.dataset.code)),
  copyCode: async (el) => { try { await navigator.clipboard.writeText(decodeURIComponent(el.dataset.code)); toast(esc(t("copied")), "ok", "copy"); } catch (_) { /* */ } },
  exampleToSandbox: () => newFile(t("example"), editor.get()),
  gotoLine: (el) => {
    const n = +el.dataset.line;
    if (S.view === "course" && S.courseTab === "code" && isBlocksLesson()) blocksPreview.gotoLine(n); else editor.gotoLine(n);
  },
  clearTerm: () => { if (S.panel === "terminal") termEmpty(); },
  togglePanel: () => { S.settings.panelOpen = !S.settings.panelOpen; saveSettings(); applySettings(); renderTitle(); if (blocks) setTimeout(() => blocks.resize(), 0); },
  toggleSide: () => { S.settings.sideOpen = !S.settings.sideOpen; saveSettings(); applySettings(); renderTitle(); if (blocks) setTimeout(() => blocks.resize(), 0); },
  toggleAux: () => { S.settings.auxOpen = !S.settings.auxOpen; saveSettings(); applySettings(); renderTitle(); if (blocks) setTimeout(() => blocks.resize(), 0); },
  lang: toggleLang, theme: toggleTheme,
  user: () => showWho(),
  newFile: () => promptDialog(t("fileName"), "", (n) => newFile(n, "")),
  renameFile: (el) => { const f = S.files.find((x) => x.id === el.dataset.id); if (f) promptDialog(t("rename"), f.name, (n) => { f.name = cleanName(n); saveFiles(); renderAll(); }); },
  delFile: (el) => { const f = S.files.find((x) => x.id === el.dataset.id); if (f) confirmDialog(t("confirmDelete", { n: f.name }), () => { S.files = S.files.filter((x) => x !== f); if (S.fileId === f.id) S.fileId = S.files[0] ? S.files[0].id : null; saveFiles(); renderAll(); }); },
  tset: (el) => { const k = el.dataset.key; S.teacher[k] = !S.teacher[k]; saveTeacher(); renderAll(); },
  lockTeacher: () => { S.teacherUnlocked = false; renderAll(); },
  changePin: () => { S.teacher.pin = null; S.teacherUnlocked = false; saveTeacher(); renderAll(); },
  exportCsv,
  resetStudent: (el) => { const p = S.profiles.find((x) => x.id === el.dataset.id); if (p) confirmDialog(t("confirmReset", { n: p.name }), async () => { await store.set("progress." + p.id, { tasks: {}, xp: 0, last: null }, 0); if (S.profile && S.profile.id === p.id) { S.progress = { tasks: {}, xp: 0, last: null }; } setTimeout(renderAll, 50); }); },
  delStudent: (el) => { const p = S.profiles.find((x) => x.id === el.dataset.id); if (p) confirmDialog(t("confirmDeleteStudent", { n: p.name }), async () => { S.profiles = S.profiles.filter((x) => x !== p); saveProfiles(); await store.remove("progress." + p.id); await store.remove("files." + p.id); if (S.profile && S.profile.id === p.id) { S.profile = null; showWho(true); } renderAll(); }); },
  setLang: (el) => { S.settings.lang = el.dataset.v; saveSettings(); applySettings(); blocksFor = null; renderAll(); refreshEmptyStates(); },
  setTheme: (el) => { S.settings.theme = el.dataset.v; S.settings.projector = false; saveSettings(); applySettings(); blocksFor = null; renderAll(); },
  projector: () => { S.settings.projector = !S.settings.projector; saveSettings(); applySettings(); blocksFor = null; renderAll(); },
};

function bindEvents() {
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act],[data-view],[data-mod],[data-lesson],[data-task],[data-tab],[data-panel],[data-aux],[data-file],[data-tpl],[data-go],[data-step],[data-ref]");
    if (!el || el.closest(".palette")) return;
    if (el.closest("#layer") && !el.closest(".dialog [data-act]")) return;
    const d = el.dataset;
    if (d.act && ACTIONS[d.act]) { ACTIONS[d.act](el); return; }
    if (d.view) {
      setView(d.view); return;
    }
    if (d.mod) {
      if (S.expandedMods.has(d.mod)) S.expandedMods.delete(d.mod); else S.expandedMods.add(d.mod);
      renderSidebar(); return;
    }
    if (d.lesson) { openLesson(d.lesson); return; }
    if (d.task) { openTask(d.task); return; }
    if (d.tab) { S.courseTab = d.tab; renderAll(); return; }
    if (d.panel) { showPanel(d.panel); return; }
    if (d.aux) { showAux(d.aux); return; }
    if (d.file) { S.fileId = d.file; S.trace = null; renderAll(); return; }
    if (d.ref) { S.refTopic = d.ref; S.refQuery = ""; S.view = "reference"; renderAll(); return; }
    if (d.tpl) { const tp = TEMPLATES.find((x) => x.id === d.tpl); if (tp) newFile(L(tp.title), tp.code); return; }
    if (d.go) {
      if (d.go === "home") openHome();
      else if (d.go === "lesson") openLesson(d.id);
      else if (d.go === "mod") ACTIONS.openMod(el);
      return;
    }
    if (d.step) {
      const n = S.trace ? S.trace.steps.length - 1 : 0;
      goStep(d.step === "first" ? 0 : d.step === "last" ? n : d.step === "prev" ? S.stepIdx - 1 : S.stepIdx + 1);
    }
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "refSearch") {
      S.refQuery = e.target.value;
      renderReference(); renderTabs();
      clearTimeout(S._refT);
      S._refT = setTimeout(() => { const pos = e.target.selectionStart; renderSidebar(); const inp = $("#refSearch"); if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); } }, 250);
      return;
    }
    if (e.target.dataset.act === "codeSize") { S.settings.codeSize = +e.target.value; saveSettings(); applySettings(); const s = e.target.closest(".set-row").querySelector(".sl span"); if (s) s.textContent = S.settings.codeSize + "px"; }
  });
  $("#omnibox").addEventListener("click", openPalette);
  $("#brand").addEventListener("click", openHome);
  window.addEventListener("keydown", (e) => {
    const k = e.key;
    if ($("#layer").classList.contains("on")) { if (k === "Escape" && !$("#layer").dataset.locked) { $("#layer").className = "layer"; $("#layer").innerHTML = ""; } return; }
    if (k === "F5" && e.shiftKey) { e.preventDefault(); ACTIONS.stop(); return; }
    if (k === "F5") { e.preventDefault(); runCode(); return; }
    if (k === "F10") { e.preventDefault(); stepCode(); return; }
    if (k === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); checkCode(); return; }
    if ((e.ctrlKey || e.metaKey) && (k === "p" || k === "P" || k === "k" || k === "K" || k === "з" || k === "З")) { e.preventDefault(); openPalette(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === "b" || k === "и")) { e.preventDefault(); ACTIONS.toggleSide(); return; }
    if ((e.ctrlKey || e.metaKey) && e.altKey && (k === "b" || k === "и")) { e.preventDefault(); ACTIONS.toggleAux(); return; }
    if ((e.ctrlKey || e.metaKey) && (k === "j" || k === "о")) { e.preventDefault(); ACTIONS.togglePanel(); return; }
    if ((e.ctrlKey || e.metaKey) && (k === "s" || k === "ы")) { e.preventDefault(); store.flushAll(); toast(esc(t("saved")), "ok", "check"); return; }
    if (S.trace && S.panel === "debug" && !e.target.closest(".cm-editor, input, textarea")) {
      if (k === "ArrowRight") { goStep(S.stepIdx + 1); e.preventDefault(); }
      if (k === "ArrowLeft") { goStep(S.stepIdx - 1); e.preventDefault(); }
    }
  });
  window.addEventListener("beforeunload", () => { store.flushAll(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) store.flushAll(); });
}

// ═══════════════════════════ Запуск приложения ═══════════════════════════
async function boot() {
  const [course, settings, teacher, profiles, lastPid] = await Promise.all([
    fetch("assets/course.json").then((r) => r.json()),
    store.get("settings", null), store.get("teacher", null), store.get("profiles", []), store.get("lastProfile", null),
  ]);
  S.course = course;
  indexCourse(course);
  if (settings) Object.assign(S.settings, settings);
  if (teacher) Object.assign(S.teacher, teacher);
  S.profiles = profiles || [];
  applySettings();

  editor = createEditor($("#cm"), { onChange: onEditorChange, onRun: runCode, onStep: stepCode, onCheck: checkCode });
  editor.view.dom.addEventListener("keyup", () => renderStatus());
  editor.view.dom.addEventListener("mouseup", () => renderStatus());
  blocksPreview = createEditor($("#cmBlocks"), { readOnly: true, wrap: true });
  window.__itlab = { editor, state: S, blocks: () => blocks, py: () => py };   // для автотестов
  turtleView = new TurtleView($("#outTurtle"));

  py = new PythonHost();
  gameView = new GameView($("#outGame"), py);
  uiView = new UiView($("#outUi"), py);
  uiView.onEvent = async (ev) => {
    if (S.asyncRun === "ui") {
      const r = await py.uiEvent(ev);
      if (r && !r.ok && r.error) { termError(r.error); S.asyncRun = null; renderToolbar(); }
    } else py.sendEvent(ev);
  };
  py.addEventListener("status", (e) => { S.pyState = e.detail.state; if (e.detail.version) S.pyVersion = e.detail.version; renderStatus(); });
  py.addEventListener("fatal", (e) => { S.pyState = "error"; renderStatus(); termSys(t("pyError") + ": " + e.detail.error, "warn"); });
  py.addEventListener("busy", () => { renderToolbar(); renderStatus(); });
  py.addEventListener("stdout", (e) => termWrite(e.detail));
  py.addEventListener("pyevent", (e) => onPyEvent(e.detail));
  py.addEventListener("input", (e) => termInput(e.detail.prompt));
  py.addEventListener("input_done", () => { const w = $(".term .in-line"); if (w) w.remove(); });

  bindEvents();
  setupSashes();
  termEmpty();
  renderChecks(null);
  renderDebug();
  resetOutputs();
  store.license().then((l) => { S.license = l; renderStatus(); });

  const last = S.profiles.find((p) => p.id === lastPid);
  if (last) await selectProfile(last.id);
  else { renderAll(); showWho(true); }
  $("#app").setAttribute("aria-busy", "false");
  $("#boot").classList.add("gone");
  setTimeout(() => $("#boot").remove(), 300);
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML("beforeend", `<pre style="position:fixed;inset:20px;z-index:200;background:#300;color:#fff;padding:20px;white-space:pre-wrap">${esc(String(e && e.stack || e))}</pre>`);
});
