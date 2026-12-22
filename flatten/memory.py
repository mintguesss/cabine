"""這台電腦還剩多少記憶體可以要"""
import os


def commit_free():
    """Windows 還能要多少記憶體（RAM＋分頁檔）；用光的話整台電腦的程式都會出錯。其他系統回傳 None"""
    if os.name != "nt":
        return None
    import ctypes

    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (n, ctypes.c_ulonglong) for n in ("total_phys", "avail_phys", "total_page", "avail_page", "total_virt", "avail_virt", "avail_ext")]
    s = Status()
    s.length = ctypes.sizeof(s)
    return s.avail_page if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)) else None
