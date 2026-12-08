// Хранилище: core.storage оболочки (файлы ProgramData, переживает перезапуск и
// общее для всех учёток ПК), иначе — localStorage (разработка в браузере).
const mem = {};
let coreReady = null;

function waitCore() {
  if (coreReady) return coreReady;
  coreReady = new Promise((resolve) => {
    if (window.core && window.core.storage) return resolve(window.core);
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(window.core && window.core.storage ? window.core : null); } };
    window.addEventListener("coreready", finish, { once: true });
    // в браузере (без оболочки) моста нет — через 600 мс работаем на localStorage
    setTimeout(finish, 600);
  });
  return coreReady;
}

export async function backend() {
  const c = await waitCore();
  return c ? "core" : "local";
}

export async function get(key, fallback = null) {
  const c = await waitCore();
  let raw = null;
  try {
    raw = c ? await c.storage.get(key) : localStorage.getItem("itlab." + key);
  } catch (_) { raw = mem[key] ?? null; }
  if (raw == null) return fallback;
  try { return JSON.parse(raw); } catch (_) { return fallback; }
}

const timers = {};
export function set(key, value, delay = 250) {
  // запись с задержкой: при наборе кода не пишем файл на каждую букву
  clearTimeout(timers[key]);
  const raw = JSON.stringify(value);
  mem[key] = raw;
  timers[key] = setTimeout(async () => {
    const c = await waitCore();
    try {
      if (c) await c.storage.set(key, raw);
      else localStorage.setItem("itlab." + key, raw);
    } catch (e) { console.warn("storage", e); }
  }, delay);
}

export async function remove(key) {
  const c = await waitCore();
  try { if (c) await c.storage.remove(key); else localStorage.removeItem("itlab." + key); } catch (_) { /* нет — и ладно */ }
}

export async function flushAll() {
  for (const k of Object.keys(timers)) {
    clearTimeout(timers[k]);
    const c = await waitCore();
    try { if (c) await c.storage.set(k, mem[k]); else localStorage.setItem("itlab." + k, mem[k]); } catch (_) { /* */ }
  }
}

export async function license() {
  const c = await waitCore();
  if (!c || !c.getStatus) return null;
  return new Promise((res) => c.getStatus((s) => { try { res(JSON.parse(s)); } catch (_) { res(null); } }));
}
