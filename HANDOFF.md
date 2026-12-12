# Где мы остановились (передача работы) — 2026-12-08

Рабочая ветка: **`claude/exciting-heisenberg-qhnh6s`** (в `main` ещё не влита).
Демо в браузере (приватная ссылка владельца): https://claude.ai/artifact/Q5tG8ACfEohoM6tXxB5MLg

## Что сделано

### 1. Ядро `product-core` — активация «кодом класса» (v5)
Задача заказчика: один код на компьютерный класс, N мест на период, интернет нужен
один раз, потом работа офлайн до конца срока, ключ нельзя перенести/скопировать.
- `product_core/v5.py`, `license_v5.py` — лицензия v5 (Ed25519, сертификат сервера,
  ключ устройства X25519, ключ контента зашифрован под устройство, абсолютный срок,
  защита от перевода часов), `fingerprint.py` — отпечаток железа без `wmic`,
  `store.py` — `%ProgramData%` + DPAPI, `appdata.py` — мост `core.storage`.
- Исправлены баги ядра: OLENC2-контент не расшифровывался в оболочках; `wmic` в
  Windows 11 ломал Device ID; терялся localStorage (случайный порт).
- Экран активации: только две вкладки — «QR-код» (камера ПК, jsQR, офлайн; основной способ) и «Код класса».
  Вкладок «Без интернета» и «Лицензия» нет (решение владельца 2026-12-12). QR для школы делает
  `activation-server/tools/class-qr.html`.
- Установщик сам ставит Microsoft Edge WebView2, если его нет: скачивает онлайн-установщик Microsoft (~2 МБ);
  автономный `MicrosoftEdgeWebView2RuntimeInstaller.exe` рядом с Setup.exe — без интернета.
- Установщик: `/CLASSKEY=…`, `class.key` / `class.itlic` рядом с Setup.exe (запасные пути, в презентации
  для школ не упоминаются). Файлы-запросы на флешку больше не пишутся.
- Подробно: `product-core/ECOSYSTEM.md` §6a. Тесты: `cd product-core && python -m pytest -q tests` (18).

### 2. Сервер активации `activation-server/`
API + страница учителя + CLI продавца (stdlib + SQLite). **Развёрнут 2026-12-12:**
`https://ka7q3x.83-141-106-36.sslip.io` (Docker на 83.141.106.36, `/opt/oiorda-activation`),
адрес вписан в `products/it-lab/product.json`. Как выпускать коды на сервере —
`activation-server/README.md` §6. Офлайн-сценарий тоже работает:
`python server.py bundle КОД ./requests -o class.itlic`.

### 3. Продукт IT Lab (`products/it-lab`, product_id = 9) — v1.0 готова
Лаборатория программирования на Python для кабинетов информатики (только Windows).
- Python 3.13 (Pyodide) в Web Worker, редактор CodeMirror, блоки Blockly, пошаговая
  отладка, автопроверка (io / func / turtle / ui / run + правила по коду), понятные
  ошибки RU/KZ, черепашка, игры `itlab.game`, приложения `itlab.ui`.
- Курс: 12 модулей, 58 уроков, 183 задания RU+KZ (`web/course/m*.json`, формат — `SCHEMA.md`).
- Разделы ученика (левая панель): Курс · **Испытания** (40 задач, 3 уровня, «Задача дня» +10 XP,
  `course/challenges.json`) · **Справочник** (16 тем, 119 карточек, поиск, `course/reference.json`) ·
  Мои программы (13 шаблонов) · **Достижения** (7 уровней по XP, 20 значков) · Учитель.
- Профили учеников, XP, режим учителя (PIN, журнал с испытаниями, CSV, контрольная).
- Интерфейс в стиле VS Code / Cursor; тёмная/светлая тема; режим проектора.
- Работает и с SharedArrayBuffer (оболочка: мгновенный «Стоп», ввод в терминале),
  и без него (браузер/хостинг: игры по кадрам из окна, ввод заранее).
- Как устроено и как собирать: `products/it-lab/CLAUDE.md`. План и статус: `PLAN.md`.

## Решения заказчика (не переспрашивать)
| Вопрос | Ответ |
|---|---|
| Аудитория | обучение Python для начинающих, без привязки к классам |
| Платформа | только Windows |
| Лицензия | «код класса = N мест на период» |
| Сервер активации | хостинг выберет позже |
| Сбор результатов по сети | не нужен: после активации ПК работают без интернета |
| Дизайн | как VS Code / Cursor, по скиллам taste-skill и impeccable |

## Что осталось
1. ~~Разместить сервер активации~~ — сделано 2026-12-12 (см. выше). Осталось: ночной бэкап
   `activation.db` (`/opt/oiorda-activation/backup.sh` лежит, в cron не включён) и продление
   `server.keys` до 12.12.2027.
2. **Собрать установщик на Windows** и проверить на 2–3 школьных ПК: установка,
   WebView2, отпечаток железа (`ITLab.exe --device-info`), скорость Python.
3. **Вычитать казахский текст** курса и интерфейса (носитель языка / методист).
4. По желанию — влить ветку в `main`.

## Настройка на новом компьютере
```bash
git clone https://github.com/pikonee/oi-orda-ecosystem.git
cd oi-orda-ecosystem
git checkout claude/exciting-heisenberg-qhnh6s
```
- **Перенести вручную (в git их нет и не должно быть):** `product-core/ecosystem.keys`
  (корневой ключ!), `server.keys`, `products/*/_secret.py`, `activation.db`. Без
  `ecosystem.keys` нельзя выпускать лицензии и шифровать сборки.
- Собрать установщик можно сразу: собранный бандл `products/it-lab/content/` лежит в git.
- **Быстрая сборка без активации (Windows):** двойной щелчок `products/it-lab/build-windows-noact.bat`
  → `products/it-lab/builds/windows/Itlab-Setup-1.0.0-noact.exe` (демо, не для продажи).
- Менять интерфейс/курс: `cd products/it-lab/web && npm install` (один раз), затем
  `npm run build`, `python3 tools/validate_course.py`, `python3 tools/serve.py`
  (http://127.0.0.1:8765), `node tools/e2e.cjs` (нужен Playwright).

## Проверено
- `product-core/tests` — 18 тестов (места, копирование лицензии, клон диска, часы, подделка, пакет, HTTP).
- `validate_course.py` — 223 эталона (курс + испытания) проходят, заготовки — нет; 119 примеров справочника выполняются.
- Все 223 задания прогнаны и в браузерном Python (Pyodide) — проходят.
- Сквозной тест в Chromium (`web/tools/e2e.cjs`) и проверка в просмотрщике claude.ai.
- **Не проверено:** настоящая сборка и запуск на Windows (WinAPI-отпечаток, DPAPI, Inno Setup).
