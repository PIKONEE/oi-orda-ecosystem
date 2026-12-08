// Сборка IT Lab: src/ + py/ + course/ + pyodide → ../content (статический бандл,
// который оболочка product-core шифрует при сборке установщика).
import * as esbuild from "esbuild";
import fs from "node:fs";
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
  fs.writeFileSync(path.join(OUT, "assets", "course.json"), JSON.stringify({ version: 1, modules: mods }));
  return mods.length;
}

// 3. Pyodide (только нужное ядро, без пакетов)
function copyPyodide() {
  const src = path.join(WEB, "node_modules", "pyodide");
  const dst = path.join(OUT, "pyodide");
  fs.mkdirSync(dst, { recursive: true });
  for (const f of ["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"])
    fs.copyFileSync(path.join(src, f), path.join(dst, f));
}

async function build() {
  rm(path.join(OUT, "assets"));
  fs.mkdirSync(path.join(OUT, "assets"), { recursive: true });
  const common = { bundle: true, minify: !watch, sourcemap: false, target: ["chrome110"], legalComments: "none",
                   logLevel: "warning", charset: "utf8" };
  await esbuild.build({ ...common, entryPoints: [path.join(WEB, "src/main.js")], outdir: path.join(OUT, "assets"),
                        format: "esm", splitting: true, chunkNames: "chunk-[name]-[hash]",
                        loader: { ".css": "css" } });
  await esbuild.build({ ...common, entryPoints: [path.join(WEB, "src/worker.js")],
                        outfile: path.join(OUT, "assets", "worker.js"), format: "iife" });
  fs.copyFileSync(path.join(WEB, "src/index.html"), path.join(OUT, "index.html"));
  if (!fs.existsSync(path.join(OUT, "pyodide", "pyodide.asm.wasm"))) copyPyodide();
  // картинки Blockly — локально (по умолчанию он тянет их из интернета)
  const media = path.join(OUT, "assets", "blockly-media");
  fs.mkdirSync(media, { recursive: true });
  for (const f of fs.readdirSync(path.join(WEB, "node_modules/blockly/media")))
    if (!f.endsWith(".mp3")) fs.copyFileSync(path.join(WEB, "node_modules/blockly/media", f), path.join(media, f));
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
