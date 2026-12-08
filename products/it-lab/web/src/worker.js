// Python-воркер IT Lab: Pyodide (CPython 3.13 → WebAssembly) в отдельном потоке.
// Окно не зависает от бесконечных циклов; «Стоп» — через буфер прерывания.
// Протокол: main → {cmd, id, ...}; worker → {type, ...}.

/* global loadPyodide, importScripts */
let py = null;
let runner = null;
let sab = null;            // общие буферы (если окно cross-origin isolated)
let fallbackStdin = [];    // без SharedArrayBuffer: ввод заранее
let outBuf = "";
let outTimer = 0;

const dec = new TextDecoder();
const post = (m) => self.postMessage(m);

function flushOut() {
  if (outBuf) { post({ type: "stdout", text: outBuf }); outBuf = ""; }
  outTimer = 0;
}
function writeOut(text) {
  outBuf += text;
  const now = performance.now();
  if (outBuf.length > 4096 || now - outTimer > 40) { flushOut(); outTimer = now; }
}

function interrupted() { return sab && Atomics.load(sab.intr, 0) === 2; }

// ── Функции, доступные Python как модуль _itlab_js ──
const host = {
  send(kind, payload) {
    flushOut();
    post({ type: "event", kind, payload: JSON.parse(payload) });
  },
  read_line(prompt) {
    flushOut();
    if (!sab) {
      const v = fallbackStdin.shift();
      return v === undefined ? null : v;
    }
    Atomics.store(sab.ctrl, 0, 0);
    post({ type: "input_request", prompt });
    for (;;) {
      if (interrupted()) return String.fromCharCode(4);   // «Стоп» во время input()
      Atomics.wait(sab.ctrl, 0, 0, 100);
      if (Atomics.load(sab.ctrl, 0) === 1) {
        const n = Atomics.load(sab.ctrl, 1);
        const s = dec.decode(sab.data.slice(0, n));
        Atomics.store(sab.ctrl, 0, 0);
        post({ type: "input_done" });
        return s;
      }
    }
  },
  wait_event(timeoutMs) {
    if (!sab) return null;
    flushOut();
    if (Atomics.load(sab.ctrl, 0) !== 1) Atomics.wait(sab.ctrl, 0, 0, timeoutMs);
    if (Atomics.load(sab.ctrl, 0) === 1) {
      const n = Atomics.load(sab.ctrl, 1);
      const s = dec.decode(sab.data.slice(0, n));
      Atomics.store(sab.ctrl, 0, 0);
      return s;
    }
    return null;
  },
  sleep(ms) {
    flushOut();
    if (sab) Atomics.wait(sab.sleep, 0, 0, Math.max(0, ms));
  },
  keys() {
    if (!sab) return '{"keys":[],"mx":0,"my":0,"click":0}';
    const n = Atomics.load(sab.keysCtrl, 0);
    return n ? dec.decode(sab.keysData.slice(0, n)) : '{"keys":[],"mx":0,"my":0,"click":0}';
  },
  has_sab() { return !!sab; },
  check_interrupt() {
    // интерпретатор сам проверяет буфер прерывания между инструкциями Python
  },
};

// ── Стандартная библиотека: JSON {путь: исходник} → zip (без сжатия) в памяти ──
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function makeZip(files) {
  const te = new TextEncoder();
  const ents = Object.entries(files).map(([name, text]) => { const n = te.encode(name), d = te.encode(text); return { n, d, crc: crc32(d) }; });
  let size = 22;
  for (const e of ents) size += 30 + e.n.length + e.d.length + 46 + e.n.length;
  const buf = new Uint8Array(size), dv = new DataView(buf.buffer);
  let p = 0;
  const offs = [];
  for (const e of ents) {
    offs.push(p);
    dv.setUint32(p, 0x04034b50, true); dv.setUint16(p + 4, 20, true); dv.setUint16(p + 6, 0x0800, true);
    dv.setUint32(p + 14, e.crc, true); dv.setUint32(p + 18, e.d.length, true); dv.setUint32(p + 22, e.d.length, true);
    dv.setUint16(p + 26, e.n.length, true); buf.set(e.n, p + 30); buf.set(e.d, p + 30 + e.n.length);
    p += 30 + e.n.length + e.d.length;
  }
  const cd = p;
  ents.forEach((e, i) => {
    dv.setUint32(p, 0x02014b50, true); dv.setUint16(p + 4, 20, true); dv.setUint16(p + 6, 20, true); dv.setUint16(p + 8, 0x0800, true);
    dv.setUint32(p + 16, e.crc, true); dv.setUint32(p + 20, e.d.length, true); dv.setUint32(p + 24, e.d.length, true);
    dv.setUint16(p + 28, e.n.length, true); dv.setUint32(p + 42, offs[i], true); buf.set(e.n, p + 46);
    p += 46 + e.n.length;
  });
  dv.setUint32(p, 0x06054b50, true); dv.setUint16(p + 8, ents.length, true); dv.setUint16(p + 10, ents.length, true);
  dv.setUint32(p + 12, p - cd, true); dv.setUint32(p + 16, cd, true);
  return buf;
}

async function init(msg) {
  try {
    if (msg.sab) {
      sab = {
        intr: new Int32Array(msg.sab.intr),
        ctrl: new Int32Array(msg.sab.ctrl),
        data: new Uint8Array(msg.sab.data),
        sleep: new Int32Array(msg.sab.sleep),
        keysCtrl: new Int32Array(msg.sab.keysCtrl),
        keysData: new Uint8Array(msg.sab.keysData),
      };
    }
    const base = new URL("../pyodide/", self.location.href).href;
    post({ type: "loading", stage: "engine" });
    importScripts(base + "pyodide.js");
    const stdlib = makeZip(await (await fetch(base + "python_stdlib.json")).json());
    const realFetch = self.fetch.bind(self);
    self.fetch = (url, opts) => (String(url).includes("python_stdlib.zip")
      ? Promise.resolve(new Response(stdlib, { headers: { "Content-Type": "application/zip" } }))
      : realFetch(url, opts));
    try {
      py = await loadPyodide({ indexURL: base, stdLibURL: base + "python_stdlib.zip", fullStdLib: false });
    } finally {
      self.fetch = realFetch;
    }
    if (sab) py.setInterruptBuffer(sab.intr);
    py.setStdout({ write: (buf) => { writeOut(dec.decode(buf)); return buf.length; } });
    py.setStderr({ write: (buf) => { writeOut(dec.decode(buf)); return buf.length; } });
    post({ type: "loading", stage: "lib" });
    const lib = await (await fetch(new URL("pylib.json", self.location.href))).json();
    py.FS.mkdirTree("/itlab/py/itlab");
    for (const [rel, src] of Object.entries(lib)) py.FS.writeFile("/itlab/py/" + rel, src);
    py.registerJsModule("_itlab_js", host);
    py.runPython(`
import sys
sys.path.insert(0, "/itlab/py")
sys.setrecursionlimit(900)
import itlab._runner as _r, itlab._host as _h, turtle, itlab.game, itlab.ui, random, math
_h.install_input()
`);
    runner = py.pyimport("itlab._runner");
    post({ type: "ready", version: py.runPython("import sys; sys.version.split()[0]"), engine: py.version, sab: !!sab });
  } catch (e) {
    post({ type: "fatal", error: String(e && e.message || e) });
  }
}

function finish(id, result) {
  flushOut();
  if (sab) Atomics.store(sab.intr, 0, 0);
  post({ type: "done", id, result });
}

const RPC = { tick: (m) => runner.game_tick(m.state), uievent: (m) => runner.ui_event(m.ev), astop: () => runner.async_stop() };

self.onmessage = (e) => {
  const m = e.data;
  if (m.cmd === "init") return init(m);
  if (RPC[m.cmd]) {      // игры/приложения без общей памяти: кадр или событие по запросу окна
    let r;
    try { r = runner ? RPC[m.cmd](m) : '{"ok":false}'; } catch (err) { r = JSON.stringify({ ok: false, error: { type: "Internal", ru: String(err), kz: String(err) } }); }
    flushOut();
    return post({ type: "rpc", id: m.id, result: r });
  }
  if (!runner) return post({ type: "done", id: m.id, result: JSON.stringify({ ok: false, error: { ru: "Python ещё загружается", kz: "Python әлі жүктелуде", type: "Loading" } }) });
  try {
    if (sab) Atomics.store(sab.intr, 0, 0);
    fallbackStdin = (m.stdin || "").split("\n");
    if (fallbackStdin.length && fallbackStdin[fallbackStdin.length - 1] === "") fallbackStdin.pop();
    let r;
    if (m.cmd === "run") r = runner.run(m.code);
    else if (m.cmd === "check") r = runner.check(m.task, m.code);
    else if (m.cmd === "trace") r = runner.trace(m.code, m.stdin == null ? null : m.stdin);
    else if (m.cmd === "complete") r = runner.complete(m.prefix || "");
    finish(m.id, r);
  } catch (err) {
    finish(m.id, JSON.stringify({ ok: false, error: { type: "Internal", ru: "Внутренняя ошибка: " + err, kz: "Ішкі қате: " + err } }));
  }
};
