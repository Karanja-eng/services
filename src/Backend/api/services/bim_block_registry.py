"""Maps BIM block types to Cad_Generator DXF generators.

A generator is `fn(params: dict) -> GeneratedBlock`. Its `label` must be read
from the member the generator actually built, never copied from `params`.
"""
from __future__ import annotations

import importlib
import io
import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from label_guard import verify_label


class BlockParams(BaseModel):
    """Common parameters. Type-specific fields pass through to the generator."""

    model_config = ConfigDict(extra="allow", allow_inf_nan=False)

    label: str = Field(min_length=1)
    drawing_scale: float = Field(default=50, gt=0)


@dataclass(frozen=True)
class GeneratedBlock:
    document: Any  # ezdxf Drawing
    label: str


Generator = Callable[[dict[str, Any]], GeneratedBlock]


class UnknownBlockType(KeyError):
    pass


class GeneratorNotBound(RuntimeError):
    pass


@dataclass
class BlockFamily:
    block_type: str
    ifc_entity_type: str
    layer_prefix: str
    parameter_schema: type[BlockParams] = BlockParams
    generator: Generator | None = None

    def generate_dxf(self, params: Mapping[str, Any]) -> bytes:
        clean = self.parameter_schema.model_validate(dict(params)).model_dump()
        if self.generator is None:
            raise GeneratorNotBound(f"No Cad_Generator function bound for {self.block_type!r}")
        result = self.generator(dict(clean))  # copy: the generator cannot alter the check
        verify_label(result.label, clean)
        stream = io.StringIO()
        result.document.write(stream)
        return result.document.encode(stream.getvalue())


# block_type: (IFC entity, layer prefix). IfcPavement requires IFC4X3.
_FAMILIES = {
    "wall": ("IfcWall", "WALL"),
    "beam": ("IfcBeam", "BEAM"),
    "column": ("IfcColumn", "COL"),
    "slab": ("IfcSlab", "SLAB"),
    "stair": ("IfcStair", "STAIR"),
    "roof": ("IfcRoof", "ROOF"),
    "water_tank": ("IfcTank", "WTANK"),
    "septic_tank": ("IfcTank", "SEPTIC"),
    "inspection_chamber": ("IfcDistributionChamberElement", "IC"),
    "soak_pit": ("IfcDistributionChamberElement", "SOAK"),
    "manhole": ("IfcDistributionChamberElement", "MH"),
    "v_drain": ("IfcPipeSegment", "VDRAIN"),
    "pavement_section": ("IfcPavement", "PAVE"),
    "door": ("IfcDoor", "DOOR"),
    "window": ("IfcWindow", "WIN"),
}


class BIMBlockRegistry:
    def __init__(self) -> None:
        self._entries = {k: BlockFamily(k, *v) for k, v in _FAMILIES.items()}

    @property
    def block_types(self) -> tuple[str, ...]:
        return tuple(self._entries)

    def get(self, block_type: str) -> BlockFamily:
        try:
            return self._entries[block_type]
        except KeyError:
            raise UnknownBlockType(block_type) from None

    def bind(self, block_type: str, generator: Generator) -> None:
        self.get(block_type).generator = generator

    def bind_from_path(self, block_type: str, target: str, cad_root: Path) -> None:
        """Bind "package.module:function", resolved under cad_root."""
        root = str(Path(cad_root).resolve(strict=True))
        if root not in sys.path:
            sys.path.insert(0, root)
        module_name, function_name = target.split(":", 1)
        self.bind(block_type, getattr(importlib.import_module(module_name), function_name))


registry = BIMBlockRegistry()
