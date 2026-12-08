// Окно вывода программ: черепашка (анимация), игры itlab.game, приложения itlab.ui.
import { esc } from "./md.js";

const SPEED_PX = [Infinity, 3, 5, 8, 12, 18, 26, 36, 52, 75, 110];

export class TurtleView {
  constructor(host) {
    this.host = host;
    this.size = 600;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "turtle-canvas";
    this.paper = document.createElement("canvas");
    host.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this.pctx = this.paper.getContext("2d");
    this.queue = [];
    this.turtles = {};
    this.bg = "#ffffff";
    this.cur = null;
    this.prog = 0;
    this._resize();
    new ResizeObserver(() => this._resize()).observe(host);
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _resize() {
    const r = window.devicePixelRatio || 1;
    const side = this.size * r;
    if (this.canvas.width !== side) {
      const old = this.paper.width ? this.pctx.getImageData(0, 0, this.paper.width, this.paper.height) : null;
      this.canvas.width = this.canvas.height = side;
      this.paper.width = this.paper.height = side;
      this.pctx.setTransform(r, 0, 0, r, 0, 0);
      if (old) this.pctx.putImageData(old, 0, 0);
    }
    this.dirty = true;
  }

  reset() {
    this.queue = [];
    this.cur = null;
    this.turtles = {};
    this.bg = "#ffffff";
    this.pctx.save();
    this.pctx.setTransform(1, 0, 0, 1, 0, 0);
    this.pctx.clearRect(0, 0, this.paper.width, this.paper.height);
    this.pctx.restore();
    this.dirty = true;
  }

  push(cmds) { for (const c of cmds) this.queue.push(c); }
  get animating() { return !!(this.cur || this.queue.length); }
  finishNow() { while (this.queue.length || this.cur) this._step(Infinity); this.dirty = true; }

  _X(x) { return this.size / 2 + x; }
  _Y(y) { return this.size / 2 - y; }
  _t(id) { return this.turtles[id] || (this.turtles[id] = { x: 0, y: 0, h: 0, v: true, c: "#000" }); }

  _apply(c, frac = 1) {
    const p = this.pctx;
    switch (c.t) {
      case "line": {
        const x2 = c.x1 + (c.x2 - c.x1) * frac, y2 = c.y1 + (c.y2 - c.y1) * frac;
        p.strokeStyle = c.c; p.lineWidth = c.w; p.lineCap = "round"; p.lineJoin = "round";
        p.beginPath(); p.moveTo(this._X(c.x1), this._Y(c.y1)); p.lineTo(this._X(x2), this._Y(y2)); p.stroke();
        const tt = this._t(c.id); tt.x = x2; tt.y = y2;
        break;
      }
      case "move": { const tt = this._t(c.id); tt.x = c.x; tt.y = c.y; break; }
      case "turn": this._t(c.id).h = c.h; break;
      case "turtle": Object.assign(this._t(c.id), { x: c.x, y: c.y, h: c.h, v: c.v, c: c.c }); break;
      case "dot": p.fillStyle = c.c; p.beginPath(); p.arc(this._X(c.x), this._Y(c.y), c.r, 0, Math.PI * 2); p.fill(); break;
      case "fill":
        p.fillStyle = c.c; p.beginPath();
        c.pts.forEach(([x, y], i) => (i ? p.lineTo(this._X(x), this._Y(y)) : p.moveTo(this._X(x), this._Y(y))));
        p.closePath(); p.fill(); break;
      case "text":
        p.fillStyle = c.c; p.font = `${c.size || 14}px "Segoe UI", system-ui, sans-serif`;
        p.textAlign = c.align || "left"; p.textBaseline = "alphabetic";
        p.fillText(c.text, this._X(c.x), this._Y(c.y)); break;
      case "bg": this.bg = c.c; break;
      case "clear":
        p.save(); p.setTransform(1, 0, 0, 1, 0, 0); p.clearRect(0, 0, this.paper.width, this.paper.height); p.restore(); break;
    }
  }

  _step(budget) {
    let left = budget;
    while (left > 0) {
      if (!this.cur) {
        if (!this.queue.length) return;
        this.cur = this.queue.shift();
        this.prog = 0;
      }
      const c = this.cur;
      const speedBudget = SPEED_PX[c.s ?? 6] ?? 26;
      if (c.t === "line" || c.t === "move") {
        const len = c.t === "line" ? Math.hypot(c.x2 - c.x1, c.y2 - c.y1)
          : Math.hypot(c.x - this._t(c.id).x, c.y - this._t(c.id).y);
        if (!isFinite(left) || !isFinite(speedBudget) || len < 0.5) { this._apply(c, 1); this.cur = null; left -= 0.5; continue; }
        const need = len * (1 - this.prog);
        const take = Math.min(need, left, speedBudget);
        this.prog += take / len;
        left -= take;
        if (this.prog >= 0.999) { this._apply(c, 1); this.cur = null; }
        else if (c.t === "line") { this._partial = { c, frac: this.prog }; return; }
        else { const tt = this._t(c.id); tt.x += (c.x - tt.x) * (take / need); tt.y += (c.y - tt.y) * (take / need); return; }
      } else {
        this._apply(c, 1);
        this.cur = null;
        if (c.t === "dot" || c.t === "fill" || c.t === "text") left -= isFinite(speedBudget) ? speedBudget / 2 : 0.1;
      }
    }
  }

  _loop() {
    if (this.queue.length || this.cur) {
      const s = this.cur ? this.cur.s : this.queue[0].s;
      this._partial = null;
      this._step(s === 0 ? Infinity : SPEED_PX[s ?? 6] * 1.0);
      this.dirty = true;
    }
    if (this.dirty) this._draw();
    requestAnimationFrame(this._loop);
  }

  _draw() {
    this.dirty = false;
    const r = window.devicePixelRatio || 1;
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = this.bg; c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.paper, 0, 0);
    c.setTransform(r, 0, 0, r, 0, 0);
    if (this._partial) {
      const { c: cmd, frac } = this._partial;
      c.strokeStyle = cmd.c; c.lineWidth = cmd.w; c.lineCap = "round";
      const x2 = cmd.x1 + (cmd.x2 - cmd.x1) * frac, y2 = cmd.y1 + (cmd.y2 - cmd.y1) * frac;
      c.beginPath(); c.moveTo(this._X(cmd.x1), this._Y(cmd.y1)); c.lineTo(this._X(x2), this._Y(y2)); c.stroke();
      const tt = this._t(cmd.id); tt.x = x2; tt.y = y2;
    }
    for (const tt of Object.values(this.turtles)) {
      if (!tt.v) continue;
      c.save();
      c.translate(this._X(tt.x), this._Y(tt.y));
      c.rotate(-tt.h * Math.PI / 180);
      c.fillStyle = "#1ba6c9"; c.strokeStyle = "#0b4f63"; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(11, 0); c.lineTo(-7, 7); c.lineTo(-3, 0); c.lineTo(-7, -7); c.closePath();
      c.fill(); c.stroke();
      c.restore();
    }
  }
}

const KEYMAP = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", " ": "space", Enter: "enter", Escape: "escape", Shift: "shift" };

export class GameView {
  constructor(host, py) {
    this.host = host;
    this.py = py;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "game-canvas";
    this.canvas.tabIndex = 0;
    host.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this.w = 640; this.h = 480;
    this.keys = new Set();
    this.mx = 0; this.my = 0; this.click = 0;
    this.frame = null;
    const push = () => this.py.setKeys(this.state());
    this.canvas.addEventListener("keydown", (e) => {
      const k = KEYMAP[e.key] || (e.key.length === 1 ? e.key.toLowerCase() : null);
      if (k) { this.keys.add(k); push(); e.preventDefault(); }
    });
    this.canvas.addEventListener("keyup", (e) => {
      const k = KEYMAP[e.key] || (e.key.length === 1 ? e.key.toLowerCase() : null);
      if (k) { this.keys.delete(k); push(); e.preventDefault(); }
    });
    this.canvas.addEventListener("blur", () => { this.keys.clear(); push(); });
    this.canvas.addEventListener("mousemove", (e) => {
      const r = this.canvas.getBoundingClientRect();
      this.mx = Math.round((e.clientX - r.left) * this.w / r.width);
      this.my = Math.round((e.clientY - r.top) * this.h / r.height);
      push();
    });
    this.canvas.addEventListener("mousedown", () => { this.click++; push(); this.canvas.focus(); });
    this._raf = this._raf.bind(this);
    requestAnimationFrame(this._raf);
  }

  state() { return { keys: [...this.keys], mx: this.mx, my: this.my, click: this.click }; }
  start(p) { this.size(p.w, p.h); this.keys.clear(); this.canvas.focus(); }
  size(w, h) {
    this.w = w; this.h = h;
    const r = window.devicePixelRatio || 1;
    this.canvas.width = w * r; this.canvas.height = h * r;
    this.canvas.style.aspectRatio = `${w} / ${h}`;
    this.ctx.setTransform(r, 0, 0, r, 0, 0);
  }
  pushFrame(p) { if (p.w !== this.w || p.h !== this.h) this.size(p.w, p.h); this.frame = p.ops; }

  _raf() {
    const ops = this.frame;
    if (ops) {
      this.frame = null;
      const c = this.ctx;
      for (const o of ops) {
        switch (o[0]) {
          case "clear": c.fillStyle = o[1]; c.fillRect(0, 0, this.w, this.h); break;
          case "rect": if (o[6]) { c.strokeStyle = o[5]; c.lineWidth = 2; c.strokeRect(o[1], o[2], o[3], o[4]); } else { c.fillStyle = o[5]; c.fillRect(o[1], o[2], o[3], o[4]); } break;
          case "circle": c.beginPath(); c.arc(o[1], o[2], Math.max(0, o[3]), 0, Math.PI * 2); if (o[5]) { c.strokeStyle = o[4]; c.lineWidth = 2; c.stroke(); } else { c.fillStyle = o[4]; c.fill(); } break;
          case "line": c.strokeStyle = o[5]; c.lineWidth = o[6]; c.lineCap = "round"; c.beginPath(); c.moveTo(o[1], o[2]); c.lineTo(o[3], o[4]); c.stroke(); break;
          case "text": c.fillStyle = o[4]; c.font = `600 ${o[5]}px "Segoe UI", system-ui, sans-serif`; c.textBaseline = "top"; c.fillText(o[1], o[2], o[3]); break;
        }
      }
    }
    requestAnimationFrame(this._raf);
  }
}

export class UiView {
  constructor(host, py) {
    this.host = host;
    this.py = py;
    this.root = document.createElement("div");
    this.root.className = "uiapp";
    host.appendChild(this.root);
    this.root.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-wid]");
      if (!b) return;
      const ev = { type: "click", id: b.dataset.wid, values: this.values() };
      if (this.onEvent) this.onEvent(ev); else this.py.sendEvent(ev);
    });
    this.root.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.matches("input")) {
        const btn = this.root.querySelector("button[data-wid]");
        if (btn) btn.click();
      }
    });
  }
  values() {
    const v = {};
    this.root.querySelectorAll("input[data-wid]").forEach((i) => { v[i.dataset.wid] = i.value; });
    return v;
  }
  render(p) {
    const parts = [`<div class="uiapp-title">${esc(p.title || "")}</div><div class="uiapp-body"><div class="uiapp-row">`];
    for (const w of p.widgets) {
      if (w.type === "br") parts.push(`</div><div class="uiapp-row">`);
      else if (w.type === "label") parts.push(`<span class="uiapp-label" data-lid="${esc(w.id)}" style="font-size:${Number(w.size) || 16}px">${esc(w.text)}</span>`);
      else if (w.type === "input") parts.push(`<input class="uiapp-input" data-wid="${esc(w.id)}" placeholder="${esc(w.placeholder)}" value="${esc(w.value || "")}" spellcheck="false">`);
      else if (w.type === "button") parts.push(`<button class="uiapp-btn" data-wid="${esc(w.id)}">${esc(w.text)}</button>`);
    }
    parts.push("</div></div>");
    this.root.innerHTML = parts.join("");
    const first = this.root.querySelector("input");
    if (first) first.focus();
  }
  set(p) {
    const l = this.root.querySelector(`[data-lid="${CSS.escape(p.id)}"]`);
    if (l) l.textContent = p.text;
    const i = this.root.querySelector(`input[data-wid="${CSS.escape(p.id)}"]`);
    if (i) i.value = p.text;
  }
  clear() { this.root.innerHTML = ""; }
}
