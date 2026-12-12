"""Shim re-exporting constants from `constants and schemas.py` without duplication."""
import importlib.util
from pathlib import Path

_src = Path(__file__).with_name("constants and schemas.py")
_spec = importlib.util.spec_from_file_location("_setting_out_constants_schemas", _src)
_mod = importlib.util.module_from_spec(_spec)
assert _spec and _spec.loader
_spec.loader.exec_module(_mod)

for _name in dir(_mod):
    if not _name.startswith("_"):
        globals()[_name] = getattr(_mod, _name)
