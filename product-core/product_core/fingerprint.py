# -*- coding: utf-8 -*-
"""
Отпечаток устройства v2 — многокомпонентный, без wmic.

Зачем: старый device_id.py брал один SMBIOS UUID через `wmic`. wmic выключен по
умолчанию в новых Windows 11, а у дешёвых плат одной партии UUID бывает одинаковым
или «пустым» — тогда один ключ подходил бы ко всем ПК класса.

Компоненты (каждый хэшируется отдельно, наружу уходят только хэши):
    uuid      SMBIOS System UUID            (GetSystemFirmwareTable 'RSMB', тип 1)
    sysserial SMBIOS System Serial Number   (тип 1)
    board     SMBIOS Baseboard Serial       (тип 2)
    disk      серийный номер системного диска (IOCTL_STORAGE_QUERY_PROPERTY)
    mac       MAC физических PCI-сетевых карт (список; совпадение = пересечение)
    mguid     MachineGuid Windows (HKLM\\SOFTWARE\\Microsoft\\Cryptography)

«Пустые» значения прошивки ("To be filled by O.E.M.", 0000…, FFFF…, известный
фиктивный UUID и т.п.) отбрасываются — они не отличают одну машину от другой.

Сопоставление НЕЧЁТКОЕ: устройство «то же», если совпало строгое большинство
компонентов, сохранённых в лицензии (замена сетевой карты или диска лицензию не
отбирает; перенос на другой ПК — отбирает). См. match().
"""

import hashlib
import os
import re
import struct
import sys

FP_VERSION = 2
_SALT = b"oi-orda-fp-v2|"
COMPONENTS = ("uuid", "sysserial", "board", "disk", "mac", "mguid")

_JUNK_STRINGS = {
    "", "0", "00000000", "000000000000", "none", "null", "n/a", "na", "default string",
    "to be filled by o.e.m.", "to be filled by oem", "system serial number",
    "base board serial number", "chassis serial number", "not specified",
    "not applicable", "invalid", "oem", "o.e.m.", "123456789", "1234567890",
    "0123456789", "serial", "unknown", "empty", "xxxxxxxxxxxx", "none.",
}
_JUNK_UUIDS = {
    "00000000000000000000000000000000",
    "ffffffffffffffffffffffffffffffff",
    "03000200040005000006000700080009",   # известный фиктивный UUID дешёвых плат
    "0123456789abcdef0123456789abcdef",
}


def _h(name: str, value: str) -> str:
    return hashlib.sha256(_SALT + name.encode() + b"|" + value.encode("utf-8", "ignore")) \
        .hexdigest()[:16]


def _clean(s) -> str:
    if s is None:
        return ""
    if isinstance(s, bytes):
        s = s.decode("ascii", "ignore")
    s = "".join(ch for ch in s if ch.isprintable()).strip()
    return s


def is_junk(value: str) -> bool:
    v = _clean(value).lower()
    if v in _JUNK_STRINGS:
        return True
    compact = re.sub(r"[^0-9a-z]", "", v)
    if not compact or len(set(compact)) <= 1:     # 0000…, FFFF…, xxxx…
        return True
    if compact in _JUNK_UUIDS:
        return True
    return False


# ═══════════════════════════ Windows ═══════════════════════════

def _smbios_windows() -> dict:
    """{'uuid','sysserial','board'} из сырой таблицы SMBIOS (без WMI/wmic)."""
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.GetSystemFirmwareTable.argtypes = [wintypes.DWORD, wintypes.DWORD,
                                           ctypes.c_void_p, wintypes.DWORD]
    k32.GetSystemFirmwareTable.restype = wintypes.UINT
    RSMB = 0x52534D42
    size = k32.GetSystemFirmwareTable(RSMB, 0, None, 0)
    if not size:
        return {}
    buf = ctypes.create_string_buffer(size)
    if k32.GetSystemFirmwareTable(RSMB, 0, buf, size) != size:
        return {}
    return parse_smbios(buf.raw)


def parse_smbios(raw: bytes) -> dict:
    """Разбор RawSMBIOSData (заголовок 8 байт + таблица). Вынесено для тестов."""
    out = {}
    if len(raw) < 8:
        return out
    length = struct.unpack_from("<I", raw, 4)[0]
    table = raw[8:8 + length]
    i = 0
    while i + 4 <= len(table):
        stype, slen = table[i], table[i + 1]
        if slen < 4 or i + slen > len(table):
            break
        formatted = table[i:i + slen]
        # строки: после форматированной части, завершаются двойным нулём
        j = i + slen
        strings = []
        while j < len(table):
            end = table.find(b"\x00", j)
            if end < 0:
                end = len(table)
            if end == j:          # пустая строка = конец набора
                j += 1
                break
            strings.append(table[j:end])
            j = end + 1
        if not strings:           # набор без строк завершается двумя нулями
            j = max(j, i + slen + 2)

        def sref(off):
            if off < len(formatted):
                idx = formatted[off]
                if 1 <= idx <= len(strings):
                    return _clean(strings[idx - 1])
            return ""

        if stype == 1:
            ser = sref(0x07)
            if ser:
                out["sysserial"] = ser
            if slen >= 0x19:
                # порядок байт полей (LE с SMBIOS 2.6) для хэша неважен: берём как есть
                out["uuid"] = formatted[0x08:0x18].hex()
        elif stype == 2:
            ser = sref(0x07)
            if ser:
                out["board"] = ser
        elif stype == 127:
            break
        i = j
    return out


def _system_disk_serial_windows() -> str:
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
                                wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    k32.CreateFileW.restype = ctypes.c_void_p
    k32.DeviceIoControl.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p,
                                    wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
                                    ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
    k32.DeviceIoControl.restype = wintypes.BOOL
    k32.CloseHandle.argtypes = [ctypes.c_void_p]
    INVALID = ctypes.c_void_p(-1).value
    IOCTL_STORAGE_QUERY_PROPERTY = 0x002D1400

    drive = (os.environ.get("SystemDrive") or "C:").rstrip("\\")
    for path in (rf"\\.\{drive}", r"\\.\PhysicalDrive0"):
        h = k32.CreateFileW(path, 0, 3, None, 3, 0, None)   # без прав чтения — не нужен админ
        if not h or h == INVALID:
            continue
        try:
            query = struct.pack("<II4x", 0, 0)               # StorageDeviceProperty, Standard
            out = ctypes.create_string_buffer(4096)
            got = wintypes.DWORD(0)
            if not k32.DeviceIoControl(h, IOCTL_STORAGE_QUERY_PROPERTY, query, len(query),
                                       out, len(out), ctypes.byref(got), None):
                continue
            data = out.raw[:got.value]
            if len(data) < 28:
                continue
            ser_off = struct.unpack_from("<I", data, 24)[0]
            if 0 < ser_off < len(data):
                end = data.find(b"\x00", ser_off)
                ser = _clean(data[ser_off:end if end > 0 else len(data)])
                if ser:
                    return ser
        finally:
            k32.CloseHandle(h)
    return ""


def _physical_macs_windows() -> list:
    """MAC адаптеров, у которых PnPInstanceId начинается с PCI\\ (без USB/виртуальных)."""
    import ctypes
    import winreg
    from ctypes import wintypes

    class IP_ADDR_STRING(ctypes.Structure):
        pass
    IP_ADDR_STRING._fields_ = [("Next", ctypes.POINTER(IP_ADDR_STRING)),
                               ("IpAddress", ctypes.c_char * 16),
                               ("IpMask", ctypes.c_char * 16),
                               ("Context", wintypes.DWORD)]

    class IP_ADAPTER_INFO(ctypes.Structure):
        pass
    IP_ADAPTER_INFO._fields_ = [
        ("Next", ctypes.POINTER(IP_ADAPTER_INFO)), ("ComboIndex", wintypes.DWORD),
        ("AdapterName", ctypes.c_char * 260), ("Description", ctypes.c_char * 132),
        ("AddressLength", ctypes.c_uint), ("Address", ctypes.c_ubyte * 8),
        ("Index", wintypes.DWORD), ("Type", ctypes.c_uint), ("DhcpEnabled", ctypes.c_uint),
        ("CurrentIpAddress", ctypes.POINTER(IP_ADDR_STRING)),
        ("IpAddressList", IP_ADDR_STRING), ("GatewayList", IP_ADDR_STRING),
        ("DhcpServer", IP_ADDR_STRING), ("HaveWins", wintypes.BOOL),
        ("PrimaryWinsServer", IP_ADDR_STRING), ("SecondaryWinsServer", IP_ADDR_STRING),
        ("LeaseObtained", ctypes.c_int64), ("LeaseExpires", ctypes.c_int64)]

    iphlp = ctypes.WinDLL("iphlpapi")
    iphlp.GetAdaptersInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.ULONG)]
    iphlp.GetAdaptersInfo.restype = wintypes.ULONG
    size = wintypes.ULONG(0)
    iphlp.GetAdaptersInfo(None, ctypes.byref(size))
    if not size.value:
        return []
    buf = ctypes.create_string_buffer(size.value)
    if iphlp.GetAdaptersInfo(buf, ctypes.byref(size)) != 0:
        return []

    net_cls = r"SYSTEM\CurrentControlSet\Control\Network\{4D36E972-E325-11CE-BFC1-08002BE10318}"
    pci, other = [], []
    node = ctypes.cast(buf, ctypes.POINTER(IP_ADAPTER_INFO))
    while node:
        a = node.contents
        n = min(int(a.AddressLength), 8)
        if n == 6:
            mac_b = bytes(a.Address[:6])
            mac_s = mac_b.hex()
            locally_admin = bool(mac_b[0] & 0x02)
            guid = a.AdapterName.decode("ascii", "ignore")
            pnp = ""
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                                    rf"{net_cls}\{guid}\Connection") as k:
                    pnp = str(winreg.QueryValueEx(k, "PnPInstanceId")[0]).upper()
            except Exception:
                pass
            if not is_junk(mac_s) and not locally_admin:
                if pnp.startswith("PCI\\"):
                    pci.append(mac_s)
                elif a.Type in (6, 71) and not pnp.startswith(("ROOT\\", "SWD\\", "USB\\")):
                    other.append(mac_s)
        node = a.Next
    return sorted(set(pci or other))[:4]


def _machine_guid_windows() -> str:
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography", 0,
                            winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as k:
            return _clean(winreg.QueryValueEx(k, "MachineGuid")[0])
    except Exception:
        return ""


def _raw_windows() -> dict:
    raw = {}
    for fn in (_smbios_windows,):
        try:
            raw.update(fn())
        except Exception:
            pass
    for name, fn in (("disk", _system_disk_serial_windows), ("mguid", _machine_guid_windows)):
        try:
            v = fn()
            if v:
                raw[name] = v
        except Exception:
            pass
    try:
        macs = _physical_macs_windows()
        if macs:
            raw["mac"] = macs
    except Exception:
        pass
    return raw


# ═══════════════════════════ Linux (разработка/тесты) ═══════════════════════════

def _read(path: str) -> str:
    try:
        with open(path, "r", errors="ignore") as f:
            return f.read().strip()
    except Exception:
        return ""


def _raw_linux() -> dict:
    raw = {}
    dmi = "/sys/class/dmi/id/"
    for name, fn in (("uuid", "product_uuid"), ("sysserial", "product_serial"),
                     ("board", "board_serial")):
        v = _read(dmi + fn)
        if v:
            raw[name] = v
    mid = _read("/etc/machine-id") or _read("/var/lib/dbus/machine-id")
    if mid:
        raw["mguid"] = mid
    macs = []
    try:
        for ifc in sorted(os.listdir("/sys/class/net")):
            if ifc == "lo" or not os.path.exists(f"/sys/class/net/{ifc}/device"):
                continue
            m = _read(f"/sys/class/net/{ifc}/address").replace(":", "").lower()
            if m and not is_junk(m) and not (int(m[:2], 16) & 0x02):
                macs.append(m)
    except Exception:
        pass
    if macs:
        raw["mac"] = sorted(set(macs))[:4]
    return raw


# ═══════════════════════════ API ═══════════════════════════

_cache = None


def collect_raw() -> dict:
    """Сырые значения компонентов (НЕ отправлять наружу — только для диагностики)."""
    if sys.platform == "win32":
        return _raw_windows()
    return _raw_linux()


def collect(force: bool = False) -> dict:
    """Отпечаток: {компонент: [хэш16,…]}. Мусорные значения отброшены."""
    global _cache
    if _cache is not None and not force:
        return dict(_cache)
    fp = {}
    for name, val in collect_raw().items():
        vals = val if isinstance(val, list) else [val]
        hs = sorted({_h(name, _clean(v).upper()) for v in vals if not is_junk(v)})
        if hs:
            fp[name] = hs
    _cache = fp
    return dict(fp)


def normalize(fp) -> dict:
    """Проверка/нормализация отпечатка, пришедшего извне (запрос, лицензия)."""
    out = {}
    if not isinstance(fp, dict):
        return out
    for name in COMPONENTS:
        v = fp.get(name)
        if isinstance(v, str):
            v = [v]
        if isinstance(v, list):
            hs = sorted({x.lower() for x in v
                         if isinstance(x, str) and re.fullmatch(r"[0-9a-fA-F]{16}", x)})[:4]
            if hs:
                out[name] = hs
    return out


def required_matches(n_components: int) -> int:
    """Строгое большинство: 1→1, 2→2, 3→2, 4→3, 5→3, 6→4."""
    return n_components // 2 + 1 if n_components > 0 else 1


def match(stored: dict, current: dict) -> bool:
    """Совпадает ли текущий отпечаток с сохранённым (в лицензии/на сервере)."""
    stored, current = normalize(stored), normalize(current)
    if not stored:
        return False
    hits = sum(1 for name, hs in stored.items() if set(hs) & set(current.get(name, [])))
    return hits >= required_matches(len(stored))


def short_code(fp: dict | None = None) -> str:
    """Короткий код устройства для поддержки (не секрет): XXXX-XXXX."""
    fp = normalize(fp if fp is not None else collect())
    s = "|".join(f"{k}={','.join(v)}" for k, v in sorted(fp.items()))
    h = hashlib.sha256(s.encode()).hexdigest()[:8].upper()
    return f"{h[:4]}-{h[4:]}"
