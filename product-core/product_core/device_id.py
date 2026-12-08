# -*- coding: utf-8 -*-
"""
Кросс-платформенный отпечаток устройства (device fingerprint).

Возвращает стабильный 16-символьный hex-ID, привязанный к железу.
Используется для привязки лицензии: ключ валиден ТОЛЬКО на устройстве,
для которого был сгенерирован.

Соответствует Android-реализации (Licensing.kt → getDeviceId):
    SHA256(raw)[:16].upper()

⚠ Это ЛЕГАСИ-ID для лицензий v4 (OL1-…) под одно устройство. Новые продукты с
активацией «кодом класса» (v5) используют многокомпонентный отпечаток
product_core.fingerprint — он не зависит от wmic и устойчив к «пустым» UUID.

Windows: `wmic` выключен по умолчанию в новых Windows 11 (24H2+). Раньше в этом
случае ID тихо переходил на «имя ПК + архитектура» — и ПЕРЕСТАВАЛ совпадать с ID,
под который выдана лицензия. Теперь тот же SMBIOS UUID читается через PowerShell/CIM
(та же строка, что печатал wmic), поэтому ID на уже активированных ПК не меняется.
"""

import hashlib
import platform
import subprocess
import sys

_CREATE_NO_WINDOW = 0x08000000
_cached: str | None = None


def _win_uuid() -> str:
    """SMBIOS UUID строкой, как печатал `wmic csproduct get uuid`."""
    kw = {"stderr": subprocess.DEVNULL, "timeout": 15}
    if sys.platform == "win32":
        kw["creationflags"] = _CREATE_NO_WINDOW
    try:
        out = subprocess.check_output("wmic csproduct get uuid", shell=True, **kw) \
            .decode(errors="ignore").strip()
        lines = [l.strip() for l in out.splitlines() if l.strip()]
        if len(lines) >= 2:
            return lines[1]
    except Exception:
        pass
    try:  # wmic отсутствует (Windows 11 24H2+) → тот же UUID через CIM
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command",
             "(Get-CimInstance -ClassName Win32_ComputerSystemProduct).UUID"], **kw) \
            .decode(errors="ignore").strip()
        lines = [l.strip() for l in out.splitlines() if l.strip()]
        if lines:
            return lines[-1]
    except Exception:
        pass
    return ""


def get_device_id() -> str:
    """Уникальный стабильный ID устройства (16 hex-символов, в верхнем регистре)."""
    global _cached
    if _cached:
        return _cached
    system = platform.system()
    raw = ""

    try:
        if system == "Windows":
            raw = _win_uuid()
        elif system == "Darwin":
            output = subprocess.check_output(
                "ioreg -d2 -c IOPlatformExpertDevice | awk -F\\\" "
                "'/IOPlatformUUID/{print $(NF-1)}'",
                shell=True, stderr=subprocess.DEVNULL
            ).decode(errors="ignore").strip()
            raw = output
        elif system == "Linux":
            # Android тоже Linux — пробуем getprop (на десктопе его нет)
            try:
                raw = subprocess.check_output(
                    "getprop ro.serialno", shell=True, stderr=subprocess.DEVNULL
                ).decode(errors="ignore").strip()
            except Exception:
                pass
            if not raw:
                for path in ("/var/lib/dbus/machine-id", "/etc/machine-id"):
                    try:
                        with open(path) as f:
                            raw = f.read().strip()
                        if raw:
                            break
                    except Exception:
                        continue
    except Exception:
        pass

    if not raw:
        raw = f"fallback-{platform.node()}-{platform.machine()}"

    _cached = hashlib.sha256(raw.encode()).hexdigest()[:16].upper()
    return _cached
