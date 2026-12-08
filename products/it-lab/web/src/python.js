// Управление Python-воркером из окна: запуск, проверка, трассировка, ввод, «Стоп».
const enc = new TextEncoder();

export class PythonHost extends EventTarget {
  constructor() {
    super();
    this.ready = false;
    this.busy = false;
    this.version = "";
    this.sabOk = typeof SharedArrayBuffer !== "undefined" && self.crossOriginIsolated;
    this._id = 0;
    this._pending = new Map();
    this._queue = [];          // события для Python (клики UI), если канал занят
    this._waitingInput = false;
    this._start();
  }

  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  _start() {
    this.ready = false;
    this.worker = new Worker(new URL("worker.js", import.meta.url));
    if (this.sabOk) {
      const S = (n) => new SharedArrayBuffer(n);
      this.sab = { intr: S(4), ctrl: S(16), data: S(65536), sleep: S(4), keysCtrl: S(8), keysData: S(2048) };
      this.v = {
        intr: new Int32Array(this.sab.intr), ctrl: new Int32Array(this.sab.ctrl),
        data: new Uint8Array(this.sab.data), sleep: new Int32Array(this.sab.sleep),
        keysCtrl: new Int32Array(this.sab.keysCtrl), keysData: new Uint8Array(this.sab.keysData),
      };
    }
    this.worker.onmessage = (e) => this._onMessage(e.data);
    this.worker.onerror = (e) => this._emit("fatal", { error: e.message || "worker error" });
    this.worker.postMessage({ cmd: "init", sab: this.sab || null });
    this._emit("status", { state: "loading" });
  }

  _onMessage(m) {
    switch (m.type) {
      case "ready":
        this.ready = true; this.version = m.version;
        this._emit("status", { state: "ready", version: m.version, sab: m.sab });
        break;
      case "loading": this._emit("status", { state: "loading", stage: m.stage }); break;
      case "fatal": this._emit("fatal", m); break;
      case "stdout": this._emit("stdout", m.text); break;
      case "event": this._emit("pyevent", m); break;
      case "input_request": this._waitingInput = true; this._emit("input", { prompt: m.prompt }); break;
      case "input_done": this._waitingInput = false; this._emit("input_done", {}); break;
      case "rpc": {
        const p = this._pending.get(m.id);
        this._pending.delete(m.id);
        if (p) p.resolve(m.result ? JSON.parse(m.result) : null);
        break;
      }
      case "done": {
        const p = this._pending.get(m.id);
        this._pending.delete(m.id);
        this.busy = [...this._pending.values()].some((x) => !x.rpc);
        this._waitingInput = false;
        if (this.v) Atomics.store(this.v.ctrl, 0, 0);
        this._queue = [];
        this._emit("busy", { busy: this.busy });
        if (p) p.resolve(m.result ? JSON.parse(m.result) : null);
        break;
      }
    }
  }

  _call(cmd, extra) {
    if (!this.ready) return Promise.resolve({ ok: false, error: { type: "Loading", ru: "Python ещё загружается…", kz: "Python әлі жүктелуде…" } });
    const id = ++this._id;
    this.busy = true;
    this._emit("busy", { busy: true, cmd });
    return new Promise((resolve) => {
      this._pending.set(id, { resolve });
      this.worker.postMessage({ cmd, id, ...extra });
    });
  }

  _rpc(cmd, extra) {
    if (!this.ready) return Promise.resolve({ ok: false });
    const id = ++this._id;
    return new Promise((resolve) => {
      this._pending.set(id, { resolve, rpc: true });
      this.worker.postMessage({ cmd, id, ...extra });
    });
  }
  tick(state) { return this._rpc("tick", { state: JSON.stringify(state) }); }
  uiEvent(obj) { return this._rpc("uievent", { ev: JSON.stringify(obj) }); }
  asyncStop() { return this._rpc("astop", {}); }

  run(code, stdin) { return this._call("run", { code, stdin: stdin || "" }); }
  check(task, code) { return this._call("check", { task: JSON.stringify(task), code }); }
  trace(code, stdin) { return this._call("trace", { code, stdin: this.sabOk ? null : (stdin || "") }); }

  // строка ввода от ученика (ответ на input())
  sendInput(text) {
    if (!this.v) return;
    this._write(String(text), 1);
  }

  // событие для приложения itlab.ui (клик кнопки и т.п.)
  sendEvent(obj) {
    if (!this.v) return;
    this._queue.push(JSON.stringify(obj));
    this._drain();
  }

  _drain() {
    if (!this._queue.length || !this.busy) return;
    if (Atomics.load(this.v.ctrl, 0) === 1) { setTimeout(() => this._drain(), 15); return; }
    this._write(this._queue.shift(), 2);
    if (this._queue.length) setTimeout(() => this._drain(), 15);
  }

  _write(s, kind) {
    const b = enc.encode(s).slice(0, 65536);
    this.v.data.set(b);
    Atomics.store(this.v.ctrl, 1, b.length);
    Atomics.store(this.v.ctrl, 2, kind);
    Atomics.store(this.v.ctrl, 0, 1);
    Atomics.notify(this.v.ctrl, 0);
  }

  setKeys(state) {
    if (!this.v) return;
    const b = enc.encode(JSON.stringify(state)).slice(0, 2048);
    this.v.keysData.set(b);
    Atomics.store(this.v.keysCtrl, 0, b.length);
  }

  // «Стоп»: прерывание (KeyboardInterrupt); если Python не реагирует — перезапуск воркера
  stop() {
    if (!this.busy) return;
    if (this.v) {
      Atomics.store(this.v.intr, 0, 2);
      Atomics.notify(this.v.sleep, 0);
      Atomics.notify(this.v.ctrl, 0);
      const before = this._id;
      setTimeout(() => { if (this.busy && this._id === before) this.restart(); }, 1500);
    } else {
      this.restart();
    }
  }

  restart() {
    try { this.worker.terminate(); } catch (_) { /* уже остановлен */ }
    for (const p of this._pending.values())
      p.resolve({ ok: false, passed: false, tests: [], rules: [], error: { type: "KeyboardInterrupt", ru: "Программа остановлена.", kz: "Бағдарлама тоқтатылды." } });
    this._pending.clear();
    this.busy = false;
    this._emit("busy", { busy: false });
    this._start();
  }

  get waitingInput() { return this._waitingInput; }
}
