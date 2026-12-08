# Oi-Orda — монорепозиторий образовательных продуктов

Начни с **[HANDOFF.md](HANDOFF.md)** — где остановилась работа, решения заказчика, что осталось.

Главные документы:
- `product-core/ECOSYSTEM.md` — архитектура, лицензии v4/v5 (код класса), реестр продуктов. Правило: один хребет `product-core`.
- `products/it-lab/CLAUDE.md` — IT Lab: устройство, сборка, тесты. `products/it-lab/PLAN.md` — план и статус.
- `products/it-lab/web/course/SCHEMA.md` — формат уроков и задач курса.
- `activation-server/README.md` — сервер активации кодом класса.

Правила:
- Общение с заказчиком — по-русски. Продукты двуязычные (RU/KZ).
- Секреты (`ecosystem.keys`, `server.keys`, `_secret.py`, `keys.db`, `activation.db`) — никогда в git.
- После правок курса: `python3 products/it-lab/web/tools/validate_course.py` должен быть чист.
- После правок ядра: `cd product-core && python -m pytest -q tests`.
