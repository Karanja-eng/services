"""CAD ingestion adapters (DXF and DWG)."""

from .dwg_adapter import (
    LibreDWGNotAvailableError,
    convert_dwg_to_dxf,
    is_libredwg_available,
)
from .dxf_reader import ingest_file

__all__ = [
    "LibreDWGNotAvailableError",
    "convert_dwg_to_dxf",
    "ingest_file",
    "is_libredwg_available",
]
