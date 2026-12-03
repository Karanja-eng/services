"""DWG-to-DXF adapter using LibreDWG (``dwgread`` / ``dwg2dxf``) or ODAFileConverter."""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path


class LibreDWGNotAvailableError(RuntimeError):
    """Raised when DWG conversion is requested without LibreDWG installed."""


def find_dwg_converter() -> str | None:
    """Locate an installed DWG converter executable, if any."""
    explicit = os.environ.get("FUNDI_DWG_CONVERTER", "").strip()
    if explicit and Path(explicit).exists():
        return explicit
    return (
        shutil.which("dwgread")
        or shutil.which("dwg2dxf")
        or shutil.which("ODAFileConverter")
    )


def is_libredwg_available() -> bool:
    """Return True if LibreDWG (or a configured DWG converter) is available."""
    return find_dwg_converter() is not None


def convert_dwg_to_dxf(dwg_path: str | Path, out_dir: str | Path | None = None) -> Path:
    """Convert a DWG file to DXF, raising LibreDWGNotAvailableError if unavailable."""
    converter = find_dwg_converter()
    if not converter:
        raise LibreDWGNotAvailableError("DWG support requires LibreDWG installation")

    src = Path(dwg_path).resolve()
    if not src.exists():
        raise FileNotFoundError(f"DWG file not found: {src}")

    target_dir = Path(out_dir) if out_dir else Path(tempfile.mkdtemp(prefix="fundi_dwg_"))
    target_dir.mkdir(parents=True, exist_ok=True)
    out_dxf = target_dir / f"{src.stem}.dxf"

    exe_name = Path(converter).name.lower()
    if "dwgread" in exe_name:
        cmd = [converter, "-O", "DXF", "-o", str(out_dxf), str(src)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    elif "odafileconverter" in exe_name:
        with tempfile.TemporaryDirectory(prefix="oda_in_") as in_dir, \
             tempfile.TemporaryDirectory(prefix="oda_out_") as oda_out:
            shutil.copy2(src, Path(in_dir) / src.name)
            cmd = [converter, in_dir, oda_out, "ACAD2018", "DXF", "0", "1"]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            candidates = list(Path(oda_out).glob("*.dxf"))
            if proc.returncode == 0 and candidates:
                shutil.copy2(candidates[0], out_dxf)
    else:
        cmd = [converter, str(src), "-o", str(out_dxf)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)

    if proc.returncode != 0 or not out_dxf.exists() or out_dxf.stat().st_size == 0:
        raise RuntimeError(f"DWG conversion failed: {(proc.stderr or proc.stdout)[:400]}")
    return out_dxf
