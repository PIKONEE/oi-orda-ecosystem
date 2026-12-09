// Сборка IT Lab: src/ + py/ + course/ + pyodide → ../content (статический бандл,
// который оболочка product-core шифрует при сборке установщика).
import * as esbuild from "esbuild";
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";

const WEB = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.resolve(WEB, "../content");
const watch = process.argv.includes("--watch");

function rm(p) { fs.rmSync(p, { recursive: true, force: true }); }
function walk(dir, base = dir, out = []) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) { if (n !== "__pycache__") walk(p, base, out); }
    else out.push(path.relative(base, p));
  }
  return out;
}

// 1. Python-библиотека лаборатории → один JSON (воркер раскладывает в ФС Pyodide)
function packPy() {
  const dir = path.join(WEB, "py");
  const files = {};
  for (const rel of walk(dir)) if (rel.endsWith(".py")) files[rel.split(path.sep).join("/")] = fs.readFileSync(path.join(dir, rel), "utf8");
  fs.writeFileSync(path.join(OUT, "assets", "pylib.json"), JSON.stringify(files));
  return Object.keys(files).length;
}

// 2. Курс → один JSON
function packCourse() {
  const dir = path.join(WEB, "course");
  const mods = fs.readdirSync(dir).filter((f) => /^m\d\d\.json$/.test(f)).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const opt = (f) => fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) : null;
  fs.writeFileSync(path.join(OUT, "assets", "course.json"),
    JSON.stringify({ version: 1, modules: mods, challenges: opt("challenges.json"), reference: opt("reference.json") }));
  return mods.length;
}

// zip → {имя: текст} (форматы store/deflate; в стандартной библиотеке только тексты)
function unzipText(file) {
  const b = fs.readFileSync(file);
  let eocd = b.length - 22;
  while (b.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const n = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20);
    const nlen = b.readUInt16LE(p + 28), elen = b.readUInt16LE(p + 30), clen = b.readUInt16LE(p + 32);
    const loc = b.readUInt32LE(p + 42);
    const name = b.toString("utf8", p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (name.endsWith("/")) continue;
    const ds = loc + 30 + b.readUInt16LE(loc + 26) + b.readUInt16LE(loc + 28);
    const raw = b.subarray(ds, ds + csize);
    out[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8");
  }
  return out;
}

// 3. Pyodide (только нужное ядро, без пакетов)
function copyPyodide() {
  const src = path.join(WEB, "node_modules", "pyodide");
  const dst = path.join(OUT, "pyodide");
  fs.mkdirSync(dst, { recursive: true });
  for (const f of ["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "pyodide-lock.json"])
    fs.copyFileSync(path.join(src, f), path.join(dst, f));
  // Стандартная библиотека Python — это только тексты (.py). Храним её JSON-ом
  // {путь: исходник}; воркер при старте сам собирает из неё zip в памяти для Pyodide.
  // (Не все хостинги отдают архивы; JSON сжимается установщиком так же хорошо.)
  fs.writeFileSync(path.join(dst, "python_stdlib.json"), JSON.stringify(unzipText(path.join(src, "python_stdlib.zip"))));
}

async function build() {
  rm(path.join(OUT, "assets"));
  fs.mkdirSync(path.join(OUT, "assets"), { recursive: true });
  const common = { bundle: true, minify: !watch, sourcemap: false, target: ["chrome110"], legalComments: "none",
                   logLevel: "warning", charset: "utf8" };
  await esbuild.build({ ...common, entryPoints: [path.join(WEB, "src/main.js")], outdir: path.join(OUT, "assets"),
                        format: "esm", splitting: true, chunkNames: "chunk-[name]-[hash]", external: ["*.woff2"],
                        loader: { ".css": "css" } });
  await esbuild.build({ ...common, entryPoints: [path.join(WEB, "src/worker.js")],
                        outfile: path.join(OUT, "assets", "worker.js"), format: "iife", charset: "ascii" });
  fs.copyFileSync(path.join(WEB, "src/index.html"), path.join(OUT, "index.html"));
  // Управляющие символы (U+0000–U+001F, кроме \t \n \r) в собранном JS бывают только внутри
  // строк/регулярных выражений — заменяем на \xNN: смысл тот же, а файл остаётся «чистым текстом».
  for (const f of fs.readdirSync(path.join(OUT, "assets")).filter((x) => x.endsWith(".js"))) {
    const p = path.join(OUT, "assets", f);
    const src = fs.readFileSync(p, "utf8");
    const fixed = src.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, (c) => "\\x" + c.charCodeAt(0).toString(16).padStart(2, "0"));
    if (fixed !== src) fs.writeFileSync(p, fixed);
  }
  if (!fs.existsSync(path.join(OUT, "pyodide", "python_stdlib.json"))) { rm(path.join(OUT, "pyodide")); copyPyodide(); }
  // шрифты — локально (Inter для интерфейса, JetBrains Mono для кода): латиница + кириллица с казахскими буквами
  const fonts = path.join(OUT, "assets", "fonts");
  fs.mkdirSync(fonts, { recursive: true });
  for (const [pkg, base] of [["inter", "inter"], ["jetbrains-mono", "jetbrains-mono"]])
    for (const sub of ["latin", "latin-ext", "cyrillic", "cyrillic-ext"])
      fs.copyFileSync(path.join(WEB, `node_modules/@fontsource-variable/${pkg}/files/${base}-${sub}-wght-normal.woff2`),
                      path.join(fonts, `${base}-${sub}.woff2`));
  // картинки Blockly — локально (по умолчанию он тянет их из интернета)
  const media = path.join(OUT, "assets", "blockly-media");
  fs.mkdirSync(media, { recursive: true });
  for (const f of fs.readdirSync(path.join(WEB, "node_modules/blockly/media")))
    if (!/\.(mp3|cur)$/.test(f)) fs.copyFileSync(path.join(WEB, "node_modules/blockly/media", f), path.join(media, f));
  const npy = packPy(), nmod = packCourse();
  let total = 0; for (const rel of walk(OUT)) total += fs.statSync(path.join(OUT, rel)).size;
  console.log(`[it-lab] content/ собран: py-файлов ${npy}, модулей ${nmod}, всего ${(total / 1048576).toFixed(1)} МБ`);
}

await build();
if (watch) {
  console.log("[it-lab] слежу за изменениями…");
  let t = null;
  for (const d of ["src", "py", "course"]) fs.watch(path.join(WEB, d), { recursive: true }, () => {
    clearTimeout(t); t = setTimeout(() => build().catch((e) => console.error(e.message)), 150);
  });
}
