# IT Lab — Лаборатория программирования (product_id = 9)

Прочитай сначала `../../product-core/ECOSYSTEM.md` и `PLAN.md` (план продукта).

## Контракт
- Архетип **A** (WebView), движок **webview2**, только **Windows**.
- `main.py` — две строки ядра, не трогать. Весь продукт — в `content/`.
- `_secret.py` генерирует `keygen embed 9`, **не коммитить**.
- Активация — **код класса (v5)**: `product.json → activation.class_code = true`,
  `activation.server` = `https://ka7q3x.83-141-106-36.sslip.io` (развёрнут 2026-12-12,
  см. `activation-server/README.md` §6). Адрес вшивается в сборку: сменить его можно
  только пересборкой, поэтому без нужды не трогать.
- `web.cross_origin_isolation = true` → `SharedArrayBuffer` для Pyodide
  (`input()` и кнопка «Стоп»). Все ресурсы — только локальные (COEP require-corp).

## API оболочки для контента
```js
// мост появляется после загрузки страницы: событие 'coreready'
core.getStatus(json => …)            // {valid, code, expires_at, days_left, seat, …}
await core.storage.get('progress')   // строка | null — ПОСТОЯННОЕ хранилище (файлы ProgramData)
await core.storage.set('progress', JSON.stringify(obj))
await core.storage.keys('profile.')  // список ключей с префиксом
```
**Прогресс учеников хранить только в `core.storage`**, не в localStorage: хранилище
общее для всех учётных записей Windows на ПК и не зависит от порта.

## Анти-копирование
Включено, но редакторы кода (`contenteditable`, CodeMirror), `input/textarea` и
элементы с `data-allow-copy` выделяются и копируются.

## Устройство
```
web/                 исходники (в установщик не попадают)
├── src/             интерфейс: main.js (окно), editor.js (CodeMirror), blocks.js (Blockly),
│                    python.js + worker.js (Pyodide в Web Worker), output.js (черепашка/игры/приложения),
│                    templates.js (шаблоны «Моих программ»), i18n.js (RU/KZ), styles.css
├── py/              Python-часть: turtle.py, itlab/game.py, itlab/ui.py, itlab/_runner.py
│                    (запуск, автопроверка, пошаговая трассировка, понятные ошибки)
├── course/          курс m00…m11.json, испытания challenges.json, справочник reference.json, SCHEMA.md
└── tools/           validate_course.py, serve.py (dev-сервер с COOP/COEP), e2e.cjs (тест в Chromium)
content/             СОБРАННЫЙ бандл (npm run build) — его шифрует и упаковывает product-core
```

## Работа
```bash
cd web && npm install            # один раз (Pyodide, CodeMirror, Blockly, esbuild)
npm run build                    # → ../content (13–14 МБ, из них Python ~12 МБ)
python3 tools/validate_course.py # все эталоны проходят автопроверку, заготовки — нет
python3 tools/serve.py           # http://127.0.0.1:8765/ — как в оболочке (SharedArrayBuffer)
node tools/e2e.cjs               # сквозной тест (нужен запущенный serve.py)

pip install -e ../../product-core[shell]
python main.py                   # в оболочке (нужен _secret.py)
python main.py --device-info     # отпечаток/статус (поддержка)
cd ../../product-core && python -m build ../products/it-lab --windows
```

**Сборка без активации на Windows (демо / свой ПК):** двойной щелчок по
`products/it-lab/build-windows-noact.bat` — сам поставит Python-библиотеки и Inno Setup и соберёт
`builds/windows/Itlab-Setup-1.0.0-noact.exe` (= `python -m build ../products/it-lab --windows --no-activation`).
Такая сборка не шифрует контент и копируется свободно — не для продажи.

Правка курса/испытаний/справочника: меняй `web/course/*.json` → `validate_course.py` → `npm run build`.
Правка Python-части (`web/py`) — тоже через `npm run build` (упаковывается в `content/assets/pylib.json`).
