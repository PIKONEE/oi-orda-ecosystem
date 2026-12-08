# -*- coding: utf-8 -*-
"""
IT Lab — Лаборатория программирования (product_id=9, архетип A — WebView).

Продукт = content/ + product.json + _secret.py. Оболочку, активацию кодом класса
(v5), защиту и сборку даёт product-core.

    pip install -e ../../product-core[shell]
    python main.py                       # разработка (нужен _secret.py)
    python main.py --device-info         # что видит программа (поддержка)
"""
from product_core.shell import run

if __name__ == "__main__":
    raise SystemExit(run(__file__))
