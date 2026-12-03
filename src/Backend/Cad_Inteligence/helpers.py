"""Persistence helpers shared by the drawing-intelligence router and its tests."""
from __future__ import annotations


def derive_entity_handle(original_format: str, sheet_name: str | None, source_ref: str | None, seen: set[str]) -> str:
    """Derive a per-document-unique ``entity_handle`` for ``fundi_raw_entities``.

    * DXF: the DXF handle (``source_ref``) when unique within the document, otherwise ``"<sheet>:<handle>"``.
    * PDF / raster / other: always ``"<sheet>:<source_ref>"`` (refs such as ``p1:d3:0`` or ``frame:0`` are
      only unique within a sheet).
    * A numeric suffix (``#2``, ``#3`` ...) is appended if the result is still taken, so the
      ``UNIQUE(source_doc_id, entity_handle)`` constraint can never be violated.
    ``seen`` is updated with the returned handle.
    """
    ref = source_ref or ""
    sheet = sheet_name or "sheet"
    if original_format == "dxf" and ref and ref not in seen:
        handle = ref
    else:
        handle = f"{sheet}:{ref}" if ref else f"{sheet}:entity"
    base, n = handle, 1
    while handle in seen:
        n += 1
        handle = f"{base}#{n}"
    seen.add(handle)
    return handle
