# IT Lab — Лаборатория программирования (product_id = 9)

Прочитай сначала `../../product-core/ECOSYSTEM.md` и `PLAN.md` (план продукта).

## Контракт
- Архетип **A** (WebView), движок **webview2**, только **Windows**.
- `main.py` — две строки ядра, не трогать. Весь продукт — в `content/`.
- `_secret.py` генерирует `keygen embed 9`, **не коммитить**.
- Активация — **код класса (v5)**: `product.json → activation.class_code = true`,
  `activation.server` — URL сервера активации (пока пусто: хостинг не выбран;
  работает сценарий «флешка» через `activation-server/server.py bundle`).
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

## Запуск
```bash
pip install -e ../../product-core[shell]
python main.py                 # разработка
python main.py --device-info   # отпечаток/статус (поддержка)
cd ../../product-core && python -m build ../products/it-lab --windows
```
