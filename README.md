# Oi-Orda — экосистема образовательных продуктов

> Продолжаешь работу? Сначала **[HANDOFF.md](HANDOFF.md)** — где остановились и что дальше.

Монорепозиторий: общее ядро **product-core** + продукты, построенные на нём.

## Структура
```
product-core/        ← хребет: лицензии v4/v5 (Ed25519), оболочки WebView2/Qt/Android, keygen, сборка
activation-server/   ← сервер активации «кодом класса» (v5): N мест на период, онлайн/флешка
products/
├── smart-dictionary/      (id=2) Умный словарь (англ.)
├── interactive-map/       (id=4) Интерактивная карта истории Казахстана
├── music-encyclopedia/    (id=6) Музыкальная энциклопедия (карта/лента/тренажёр слуха)
├── speech-therapy/        (id=7) Кабинет логопеда (карточки/игра звуков/скороговорки, RU+KZ)
└── it-lab/                (id=9) IT Lab — лаборатория программирования (каркас + план)
```

Каждый продукт = `content/` + `product.json` + `_secret.py` (генерируется keygen, **в репозиторий не входит**).
Архитектура и правила — в [`product-core/ECOSYSTEM.md`](product-core/ECOSYSTEM.md); по каждому продукту — его `CLAUDE.md`.

## Важно
Секреты (`ecosystem.keys`, `server.keys`, `_secret.py`, `keys.db`, `activation.db`, `master.key`, `license.dat`) и сборки
(`builds/`, APK/EXE) **исключены** из репозитория (`.gitignore`). Ключи хранятся только у разработчика.

## Запуск продукта (dev)
```bash
pip install -e product-core
cd products/<продукт> && python main.py
# или быстрый просмотр контента:  python -m http.server -d content
```

## Тесты ядра
```bash
cd product-core && python -m pytest -q tests
```

## Сборка
```bash
cd product-core
python -m build ../products/<продукт> --windows     # Windows
python -m build ../products/<продукт> --android      # Android APK (JDK17 + Android SDK)
```
