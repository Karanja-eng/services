"""
XDATA Provenance for Fundi Studio DXF Entities.

Registers the ``FUNDI_ENGINE`` application ID in DXF documents and attaches/reads
structured engineering metadata (member type, dimensions, reinforcement, material
grades, code-check summaries, and stable canonical object identifiers).

DXF group code 1000 strings are limited to 255 characters each, so JSON payloads
are chunked into <=200-character 1000-code tags and reassembled on read.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, asdict
from typing import Any, Dict, List, Optional, Tuple
from ezdxf.document import Drawing
from ezdxf.entities import DXFEntity

FUNDI_APP_ID = "FUNDI_ENGINE"
_CHUNK_SIZE = 200


@dataclass
class EngineeringXData:
    """Canonical engineering metadata attached to a DXF entity."""
    object_id: str
    member_type: str
    dimensions: Dict[str, Any]
    reinforcement: Dict[str, Any]
    material_grades: Dict[str, Any]
    code_checks: Dict[str, Any]
    schema_version: str = "1.0.0"

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "EngineeringXData":
        return cls(
            object_id=str(data.get("object_id", "")),
            member_type=str(data.get("member_type", "")),
            dimensions=dict(data.get("dimensions") or {}),
            reinforcement=dict(data.get("reinforcement") or {}),
            material_grades=dict(data.get("material_grades") or {}),
            code_checks=dict(data.get("code_checks") or {}),
            schema_version=str(data.get("schema_version", "1.0.0")),
        )


class FundiXDataWriter:
    """Registers FUNDI_ENGINE AppID and attaches engineering metadata to entities."""

    @staticmethod
    def ensure_app_id(doc: Drawing, app_id: str = FUNDI_APP_ID) -> None:
        """Register the FUNDI_ENGINE application ID if not already present."""
        if app_id not in doc.appids:
            doc.appids.add(app_id)

    @classmethod
    def attach(
        cls,
        doc: Drawing,
        entity: DXFEntity,
        metadata: Dict[str, Any] | EngineeringXData,
        app_id: str = FUNDI_APP_ID,
    ) -> None:
        """Attach engineering metadata as chunked JSON XDATA to a DXF entity."""
        cls.ensure_app_id(doc, app_id=app_id)
        payload = metadata.to_dict() if isinstance(metadata, EngineeringXData) else dict(metadata)
        raw_json = json.dumps(payload, separators=(",", ":"), sort_keys=True)
        chunks = [raw_json[i:i + _CHUNK_SIZE] for i in range(0, len(raw_json), _CHUNK_SIZE)] or ["{}"]
        tags: List[Tuple[int, str]] = [(1000, chunk) for chunk in chunks]
        entity.set_xdata(app_id, tags)

    @classmethod
    def attach_to_entities(
        cls,
        doc: Drawing,
        entities: List[DXFEntity],
        metadata: Dict[str, Any] | EngineeringXData,
        app_id: str = FUNDI_APP_ID,
    ) -> int:
        """Attach metadata to a list of DXF entities; returns count attached."""
        cls.ensure_app_id(doc, app_id=app_id)
        count = 0
        for ent in entities:
            if ent is not None and hasattr(ent, "set_xdata"):
                cls.attach(doc, ent, metadata, app_id=app_id)
                count += 1
        return count


class FundiXDataReader:
    """Reads FUNDI_ENGINE XDATA back from DXF entities and documents."""

    @staticmethod
    def read_entity(entity: DXFEntity, app_id: str = FUNDI_APP_ID) -> Optional[Dict[str, Any]]:
        """Read and decode FUNDI_ENGINE XDATA from a single entity, or None."""
        if not hasattr(entity, "has_xdata") or not entity.has_xdata(app_id):
            return None
        try:
            xdata = entity.get_xdata(app_id)
        except Exception:
            return None
        parts = [str(val) for code, val in xdata if code == 1000]
        if not parts:
            return None
        raw_json = "".join(parts)
        try:
            return json.loads(raw_json)
        except json.JSONDecodeError:
            return {"raw": raw_json}

    @classmethod
    def read_document(cls, doc: Drawing, app_id: str = FUNDI_APP_ID) -> List[Dict[str, Any]]:
        """Scan modelspace and return all entities carrying FUNDI_ENGINE XDATA."""
        results: List[Dict[str, Any]] = []
        msp = doc.modelspace()
        for entity in msp:
            meta = cls.read_entity(entity, app_id=app_id)
            if meta is not None:
                results.append({
                    "handle": getattr(entity.dxf, "handle", None),
                    "dxftype": entity.dxftype(),
                    "layer": getattr(entity.dxf, "layer", None),
                    "metadata": meta,
                })
        return results

    @classmethod
    def find_by_object_id(
        cls,
        doc: Drawing,
        object_id: str,
        app_id: str = FUNDI_APP_ID,
    ) -> List[Dict[str, Any]]:
        """Return all entities whose FUNDI_ENGINE XDATA matches ``object_id``."""
        return [
            item
            for item in cls.read_document(doc, app_id=app_id)
            if item["metadata"].get("object_id") == object_id
        ]
