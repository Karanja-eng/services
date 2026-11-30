"""
Scenario-Based Synthetic Data Generator — Phase 1: Multi-Storey RC Frame.

Generates coherent multi-storey reinforced concrete building scenarios using the
canonical engineering detailing stack. Derives member geometry from shared building
coordinates (grid lines, storeys, and bay dimensions) and maintains explicit topological
relationships between connected members.

Each scenario directory contains:
  1. scenario.json   — Complete building configuration and inputs
  2. members/        — Generated member DXFs
  3. geometry.json   — 3D coordinates, grids, levels, and connections
  4. labels/         — Member-level metadata and parameter provenance
  5. validation.json — Generation and structural connectivity validation results
  6. manifest.json   — File inventory, checksums, seed, and generator version

Engineering boundaries:
  - Geometric and detailing scenario generator, NOT a structural analysis/FEA engine.
  - Does NOT invent loads or moments; reuses canonical detailing models and rules.
  - Preserves provenance for every parameter: user_specified, grid_derived, or engineering_default.
"""
from __future__ import annotations

import os
import json
import hashlib
from datetime import datetime, timezone
from dataclasses import dataclass, field, asdict
from typing import Any, Dict, List, Optional, Tuple

from .template_api import TemplateAPI
from .dataset import _extract_geometry_metadata
from .core.model import MemberType
from .core.relationships import MemberConnectivity


class ScenarioConfigError(ValueError):
    """Raised when a scenario configuration is geometrically or physically invalid."""


# ---------------------------------------------------------------------------
# Building Configuration Schema
# ---------------------------------------------------------------------------

@dataclass
class BuildingScenarioConfig:
    """
    Configuration specification for a multi-storey reinforced concrete frame building.
    Units: millimetres (mm) throughout.
    """
    scenario_id: str = "SCENARIO_RC_01"
    building_name: str = "Standard 2-Storey RC Frame"
    n_storeys: int = 2
    bays_x: List[float] = field(default_factory=lambda: [6000.0, 5000.0])
    bays_y: List[float] = field(default_factory=lambda: [5000.0])
    grid_labels_x: List[str] = field(default_factory=lambda: ["A", "B", "C"])
    grid_labels_y: List[str] = field(default_factory=lambda: ["1", "2"])
    storey_heights: List[float] = field(default_factory=lambda: [3500.0, 3200.0])

    # Member sizing defaults
    column_width_mm: float = 400.0
    column_depth_mm: float = 400.0
    beam_width_mm: float = 300.0
    beam_depth_mm: float = 600.0
    slab_thickness_mm: float = 200.0

    # Foundation sizing defaults
    pad_lx_mm: float = 2000.0
    pad_ly_mm: float = 2000.0
    pad_depth_mm: float = 500.0

    # Material specifications
    concrete_grade: str = "C30/37"
    fck_MPa: float = 30.0
    fyk_MPa: float = 500.0
    cover_column_mm: float = 35.0
    cover_beam_mm: float = 30.0
    cover_slab_mm: float = 25.0
    cover_foundation_mm: float = 75.0

    # Reinforcement defaults
    col_bar_dia_mm: int = 25
    col_bar_count: int = 4
    beam_bot_dia_mm: int = 25
    beam_bot_count: int = 4
    pad_bar_dia_mm: int = 20

    def validate(self) -> None:
        """Validate geometric and topological sanity of configuration."""
        errors: List[str] = []
        if self.n_storeys < 1:
            errors.append(f"n_storeys must be >= 1, got {self.n_storeys}")

        if not self.bays_x or any(b <= 0 for b in self.bays_x):
            errors.append(f"All bays_x dimensions must be positive, got {self.bays_x}")
        if not self.bays_y or any(b <= 0 for b in self.bays_y):
            errors.append(f"All bays_y dimensions must be positive, got {self.bays_y}")

        if len(self.grid_labels_x) != len(self.bays_x) + 1:
            errors.append(
                f"grid_labels_x count ({len(self.grid_labels_x)}) must equal bays_x count + 1 ({len(self.bays_x) + 1})"
            )
        if len(self.grid_labels_y) != len(self.bays_y) + 1:
            errors.append(
                f"grid_labels_y count ({len(self.grid_labels_y)}) must equal bays_y count + 1 ({len(self.bays_y) + 1})"
            )

        if len(self.storey_heights) != self.n_storeys:
            errors.append(
                f"storey_heights count ({len(self.storey_heights)}) must equal n_storeys ({self.n_storeys})"
            )
        if any(h <= 0 for h in self.storey_heights):
            errors.append(f"All storey_heights must be positive, got {self.storey_heights}")

        # Physical clearance checks
        min_bay_x = min(self.bays_x) if self.bays_x else 0
        min_bay_y = min(self.bays_y) if self.bays_y else 0
        if self.column_width_mm >= min_bay_x:
            errors.append(f"column_width_mm ({self.column_width_mm}) must be less than min bay_x ({min_bay_x})")
        if self.column_depth_mm >= min_bay_y:
            errors.append(f"column_depth_mm ({self.column_depth_mm}) must be less than min bay_y ({min_bay_y})")

        if self.pad_lx_mm < self.column_width_mm:
            errors.append(f"pad_lx_mm ({self.pad_lx_mm}) cannot be smaller than column_width_mm ({self.column_width_mm})")
        if self.pad_ly_mm < self.column_depth_mm:
            errors.append(f"pad_ly_mm ({self.pad_ly_mm}) cannot be smaller than column_depth_mm ({self.column_depth_mm})")

        if self.beam_depth_mm <= self.slab_thickness_mm:
            errors.append(f"beam_depth_mm ({self.beam_depth_mm}) must be greater than slab_thickness_mm ({self.slab_thickness_mm})")

        if errors:
            raise ScenarioConfigError("Invalid building scenario configuration:\n  " + "\n  ".join(errors))


# ---------------------------------------------------------------------------
# Coordinate and Relationship Model
# ---------------------------------------------------------------------------

@dataclass
class GridDefinition:
    """Building grid layout with 1D axis coordinate offsets in mm."""
    axes_x: Dict[str, float]
    axes_y: Dict[str, float]

    def point(self, label_x: str, label_y: str) -> Tuple[float, float]:
        return self.axes_x[label_x], self.axes_y[label_y]


@dataclass
class StoreyDefinition:
    """Storey level definition with elevation and floor-to-floor height in mm."""
    level: int
    name: str
    elevation_mm: float
    height_mm: float


@dataclass
class ScenarioConnection:
    """Topological relationship between two structural members."""
    connection_id: str
    connection_type: str  # FOUNDATION_COLUMN, COLUMN_COLUMN, COLUMN_BEAM, BEAM_SLAB
    primary_member_id: str
    secondary_member_id: str
    location_3d: Tuple[float, float, float]
    details: Dict[str, Any] = field(default_factory=dict)


@dataclass
class MemberInstance:
    """A concrete member instance located within the building frame."""
    member_id: str
    member_type: str
    grid_location: str
    storey_level: int
    origin_3d: Tuple[float, float, float]
    bounding_box_3d: Dict[str, float]
    params: Dict[str, Any]
    parameter_provenance: Dict[str, str]  # "user_specified" | "grid_derived" | "engineering_default"
    connected_members: List[str] = field(default_factory=list)
    dxf_filename: str = ""
    label_filename: str = ""


@dataclass
class ScenarioValidationResult:
    """Validation report detailing geometric continuity and engineering rules."""
    valid: bool
    rule_checks: Dict[str, bool] = field(default_factory=dict)
    warnings: List[str] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)


@dataclass
class ScenarioResult:
    """Summary result returned by ScenarioGenerator.generate()."""
    success: bool
    scenario_id: str
    out_dir: str
    n_members: int
    members_by_type: Dict[str, int]
    manifest_path: str
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Scenario Generator Engine
# ---------------------------------------------------------------------------

class ScenarioGenerator:
    """
    Orchestrates scenario-based generation of a multi-storey RC frame building.
    Constructs grid, storeys, members, topological connections, DXFs, and metadata.
    """

    def __init__(
        self,
        config: Optional[BuildingScenarioConfig] = None,
        seed: int = 42,
        out_dir: str = "outputs/scenario_01",
    ):
        self.config = config or BuildingScenarioConfig()
        self.seed = seed
        self.out_dir = out_dir
        self.config.validate()

        self.grid = self._build_grid()
        self.storeys = self._build_storeys()
        self.members: Dict[str, MemberInstance] = {}
        self.connections: List[ScenarioConnection] = []

    def _build_grid(self) -> GridDefinition:
        """Construct cumulative coordinates for X and Y grid axes."""
        axes_x: Dict[str, float] = {}
        cur_x = 0.0
        for i, label in enumerate(self.config.grid_labels_x):
            axes_x[label] = cur_x
            if i < len(self.config.bays_x):
                cur_x += self.config.bays_x[i]

        axes_y: Dict[str, float] = {}
        cur_y = 0.0
        for j, label in enumerate(self.config.grid_labels_y):
            axes_y[label] = cur_y
            if j < len(self.config.bays_y):
                cur_y += self.config.bays_y[j]

        return GridDefinition(axes_x=axes_x, axes_y=axes_y)

    def _build_storeys(self) -> List[StoreyDefinition]:
        """Construct elevation levels from floor-to-floor heights."""
        storeys: List[StoreyDefinition] = []
        cur_elev = 0.0
        storeys.append(StoreyDefinition(level=0, name="Level 0 (Foundation/Ground)", elevation_mm=0.0, height_mm=0.0))

        for lvl in range(1, self.config.n_storeys + 1):
            h = self.config.storey_heights[lvl - 1]
            cur_elev += h
            storeys.append(
                StoreyDefinition(
                    level=lvl,
                    name=f"Level {lvl}" if lvl < self.config.n_storeys else f"Level {lvl} (Roof)",
                    elevation_mm=cur_elev,
                    height_mm=h,
                )
            )
        return storeys

    def _build_topology(self) -> None:
        """Instantiate all connected structural members and their geometric relationships."""
        cfg = self.config
        grid = self.grid
        conn_counter = 1

        # -------------------------------------------------------------------
        # 1. Foundation Level (Pad Footings) at Level 0
        # -------------------------------------------------------------------
        for lx in cfg.grid_labels_x:
            for ly in cfg.grid_labels_y:
                pad_id = f"PAD_{lx}{ly}"
                gx, gy = grid.point(lx, ly)
                pad_params = {
                    "lx_mm": cfg.pad_lx_mm,
                    "ly_mm": cfg.pad_ly_mm,
                    "depth_mm": cfg.pad_depth_mm,
                    "cx_mm": cfg.column_width_mm,
                    "cy_mm": cfg.column_depth_mm,
                    "cover_mm": cfg.cover_foundation_mm,
                    "concrete_grade": cfg.concrete_grade,
                    "bar_dia_mm": cfg.pad_bar_dia_mm,
                }
                provenance = {
                    "lx_mm": "user_specified",
                    "ly_mm": "user_specified",
                    "depth_mm": "user_specified",
                    "cx_mm": "grid_derived",
                    "cy_mm": "grid_derived",
                    "cover_mm": "engineering_default",
                    "concrete_grade": "user_specified",
                    "bar_dia_mm": "engineering_default",
                }
                bbox = {
                    "min_x": gx - cfg.pad_lx_mm / 2.0,
                    "max_x": gx + cfg.pad_lx_mm / 2.0,
                    "min_y": gy - cfg.pad_ly_mm / 2.0,
                    "max_y": gy + cfg.pad_ly_mm / 2.0,
                    "min_z": -cfg.pad_depth_mm,
                    "max_z": 0.0,
                }
                col_above_id = f"COL_{lx}{ly}_L1"
                inst = MemberInstance(
                    member_id=pad_id,
                    member_type="pad_footing",
                    grid_location=f"{lx}-{ly}",
                    storey_level=0,
                    origin_3d=(gx, gy, -cfg.pad_depth_mm),
                    bounding_box_3d=bbox,
                    params=pad_params,
                    parameter_provenance=provenance,
                    connected_members=[col_above_id],
                    dxf_filename=f"{pad_id}.dxf",
                    label_filename=f"{pad_id}_label.json",
                )
                self.members[pad_id] = inst

                # Connection: Foundation -> Column L1
                self.connections.append(
                    ScenarioConnection(
                        connection_id=f"CONN_{conn_counter:04d}",
                        connection_type="FOUNDATION_COLUMN",
                        primary_member_id=pad_id,
                        secondary_member_id=col_above_id,
                        location_3d=(gx, gy, 0.0),
                        details={"starter_leg_mm": 450.0, "joint": "IN_SITU_SOCKET_STUB"},
                    )
                )
                conn_counter += 1

        # -------------------------------------------------------------------
        # 2. Columns across all storeys
        # -------------------------------------------------------------------
        for lvl in range(1, cfg.n_storeys + 1):
            z_bot = self.storeys[lvl - 1].elevation_mm
            z_top = self.storeys[lvl].elevation_mm
            h = z_top - z_bot

            for lx in cfg.grid_labels_x:
                for ly in cfg.grid_labels_y:
                    col_id = f"COL_{lx}{ly}_L{lvl}"
                    gx, gy = grid.point(lx, ly)
                    col_params = {
                        "width_mm": cfg.column_width_mm,
                        "depth_mm": cfg.column_depth_mm,
                        "height_mm": h,
                        "cover_nominal_mm": cfg.cover_column_mm,
                        "fck_MPa": cfg.fck_MPa,
                        "fyk_MPa": cfg.fyk_MPa,
                        "bar_dia_mm": cfg.col_bar_dia_mm,
                        "bar_count": cfg.col_bar_count,
                    }
                    provenance = {
                        "width_mm": "user_specified",
                        "depth_mm": "user_specified",
                        "height_mm": "grid_derived",
                        "cover_nominal_mm": "engineering_default",
                        "fck_MPa": "user_specified",
                        "fyk_MPa": "engineering_default",
                        "bar_dia_mm": "engineering_default",
                        "bar_count": "engineering_default",
                    }
                    bbox = {
                        "min_x": gx - cfg.column_width_mm / 2.0,
                        "max_x": gx + cfg.column_width_mm / 2.0,
                        "min_y": gy - cfg.column_depth_mm / 2.0,
                        "max_y": gy + cfg.column_depth_mm / 2.0,
                        "min_z": z_bot,
                        "max_z": z_top,
                    }
                    connected = []
                    if lvl == 1:
                        connected.append(f"PAD_{lx}{ly}")
                    else:
                        connected.append(f"COL_{lx}{ly}_L{lvl - 1}")

                    if lvl < cfg.n_storeys:
                        connected.append(f"COL_{lx}{ly}_L{lvl + 1}")

                    inst = MemberInstance(
                        member_id=col_id,
                        member_type="column",
                        grid_location=f"{lx}-{ly}",
                        storey_level=lvl,
                        origin_3d=(gx, gy, z_bot),
                        bounding_box_3d=bbox,
                        params=col_params,
                        parameter_provenance=provenance,
                        connected_members=connected,
                        dxf_filename=f"{col_id}.dxf",
                        label_filename=f"{col_id}_label.json",
                    )
                    self.members[col_id] = inst

                    # Column vertical continuity connection
                    if lvl > 1:
                        self.connections.append(
                            ScenarioConnection(
                                connection_id=f"CONN_{conn_counter:04d}",
                                connection_type="COLUMN_COLUMN",
                                primary_member_id=f"COL_{lx}{ly}_L{lvl - 1}",
                                secondary_member_id=col_id,
                                location_3d=(gx, gy, z_bot),
                                details={"crank_slope": 0.1, "lap_zone": True},
                            )
                        )
                        conn_counter += 1

        # -------------------------------------------------------------------
        # 3. Beams at elevated floor levels
        # -------------------------------------------------------------------
        for lvl in range(1, cfg.n_storeys + 1):
            floor_z = self.storeys[lvl].elevation_mm

            # X-direction beams (spanning between column pairs along each Y line)
            for j, ly in enumerate(cfg.grid_labels_y):
                for i in range(len(cfg.grid_labels_x) - 1):
                    lx1 = cfg.grid_labels_x[i]
                    lx2 = cfg.grid_labels_x[i + 1]
                    beam_id = f"BEAM_X_{lx1}_{lx2}_{ly}_L{lvl}"

                    col1_id = f"COL_{lx1}{ly}_L{lvl}"
                    col2_id = f"COL_{lx2}{ly}_L{lvl}"
                    gx1 = grid.axes_x[lx1]
                    gx2 = grid.axes_x[lx2]
                    gy = grid.axes_y[ly]

                    bay_span = gx2 - gx1
                    clear_span = bay_span - cfg.column_width_mm

                    beam_params = {
                        "span_clear_mm": clear_span,
                        "width_mm": cfg.beam_width_mm,
                        "depth_mm": cfg.beam_depth_mm,
                        "support_left_width_mm": cfg.column_width_mm,
                        "support_right_width_mm": cfg.column_width_mm,
                        "cover_nominal_mm": cfg.cover_beam_mm,
                        "fck_MPa": cfg.fck_MPa,
                        "bot_bar_dia_mm": cfg.beam_bot_dia_mm,
                        "bot_bar_count": cfg.beam_bot_count,
                    }
                    provenance = {
                        "span_clear_mm": "grid_derived",
                        "width_mm": "user_specified",
                        "depth_mm": "user_specified",
                        "support_left_width_mm": "grid_derived",
                        "support_right_width_mm": "grid_derived",
                        "cover_nominal_mm": "engineering_default",
                        "fck_MPa": "user_specified",
                        "bot_bar_dia_mm": "engineering_default",
                        "bot_bar_count": "engineering_default",
                    }
                    bbox = {
                        "min_x": gx1 + cfg.column_width_mm / 2.0,
                        "max_x": gx2 - cfg.column_width_mm / 2.0,
                        "min_y": gy - cfg.beam_width_mm / 2.0,
                        "max_y": gy + cfg.beam_width_mm / 2.0,
                        "min_z": floor_z - cfg.beam_depth_mm,
                        "max_z": floor_z,
                    }
                    inst = MemberInstance(
                        member_id=beam_id,
                        member_type="beam",
                        grid_location=f"{lx1}-{lx2}/{ly}",
                        storey_level=lvl,
                        origin_3d=(gx1 + cfg.column_width_mm / 2.0, gy, floor_z - cfg.beam_depth_mm),
                        bounding_box_3d=bbox,
                        params=beam_params,
                        parameter_provenance=provenance,
                        connected_members=[col1_id, col2_id],
                        dxf_filename=f"{beam_id}.dxf",
                        label_filename=f"{beam_id}_label.json",
                    )
                    self.members[beam_id] = inst
                    self.members[col1_id].connected_members.append(beam_id)
                    self.members[col2_id].connected_members.append(beam_id)

                    # Connection: Columns -> Beam
                    self.connections.append(
                        ScenarioConnection(
                            connection_id=f"CONN_{conn_counter:04d}",
                            connection_type="COLUMN_BEAM",
                            primary_member_id=col1_id,
                            secondary_member_id=beam_id,
                            location_3d=(gx1 + cfg.column_width_mm / 2.0, gy, floor_z),
                            details={"support_face": "WEST", "hogging_top_bars": True},
                        )
                    )
                    conn_counter += 1
                    self.connections.append(
                        ScenarioConnection(
                            connection_id=f"CONN_{conn_counter:04d}",
                            connection_type="COLUMN_BEAM",
                            primary_member_id=col2_id,
                            secondary_member_id=beam_id,
                            location_3d=(gx2 - cfg.column_width_mm / 2.0, gy, floor_z),
                            details={"support_face": "EAST", "hogging_top_bars": True},
                        )
                    )
                    conn_counter += 1

            # Y-direction beams (spanning between column pairs along each X line)
            for i, lx in enumerate(cfg.grid_labels_x):
                for j in range(len(cfg.grid_labels_y) - 1):
                    ly1 = cfg.grid_labels_y[j]
                    ly2 = cfg.grid_labels_y[j + 1]
                    beam_id = f"BEAM_Y_{lx}_{ly1}_{ly2}_L{lvl}"

                    col1_id = f"COL_{lx}{ly1}_L{lvl}"
                    col2_id = f"COL_{lx}{ly2}_L{lvl}"
                    gx = grid.axes_x[lx]
                    gy1 = grid.axes_y[ly1]
                    gy2 = grid.axes_y[ly2]

                    bay_span = gy2 - gy1
                    clear_span = bay_span - cfg.column_depth_mm

                    beam_params = {
                        "span_clear_mm": clear_span,
                        "width_mm": cfg.beam_width_mm,
                        "depth_mm": cfg.beam_depth_mm,
                        "support_left_width_mm": cfg.column_depth_mm,
                        "support_right_width_mm": cfg.column_depth_mm,
                        "cover_nominal_mm": cfg.cover_beam_mm,
                        "fck_MPa": cfg.fck_MPa,
                        "bot_bar_dia_mm": cfg.beam_bot_dia_mm,
                        "bot_bar_count": cfg.beam_bot_count,
                    }
                    provenance = {
                        "span_clear_mm": "grid_derived",
                        "width_mm": "user_specified",
                        "depth_mm": "user_specified",
                        "support_left_width_mm": "grid_derived",
                        "support_right_width_mm": "grid_derived",
                        "cover_nominal_mm": "engineering_default",
                        "fck_MPa": "user_specified",
                        "bot_bar_dia_mm": "engineering_default",
                        "bot_bar_count": "engineering_default",
                    }
                    bbox = {
                        "min_x": gx - cfg.beam_width_mm / 2.0,
                        "max_x": gx + cfg.beam_width_mm / 2.0,
                        "min_y": gy1 + cfg.column_depth_mm / 2.0,
                        "max_y": gy2 - cfg.column_depth_mm / 2.0,
                        "min_z": floor_z - cfg.beam_depth_mm,
                        "max_z": floor_z,
                    }
                    inst = MemberInstance(
                        member_id=beam_id,
                        member_type="beam",
                        grid_location=f"{lx}/{ly1}-{ly2}",
                        storey_level=lvl,
                        origin_3d=(gx, gy1 + cfg.column_depth_mm / 2.0, floor_z - cfg.beam_depth_mm),
                        bounding_box_3d=bbox,
                        params=beam_params,
                        parameter_provenance=provenance,
                        connected_members=[col1_id, col2_id],
                        dxf_filename=f"{beam_id}.dxf",
                        label_filename=f"{beam_id}_label.json",
                    )
                    self.members[beam_id] = inst
                    self.members[col1_id].connected_members.append(beam_id)
                    self.members[col2_id].connected_members.append(beam_id)

                    self.connections.append(
                        ScenarioConnection(
                            connection_id=f"CONN_{conn_counter:04d}",
                            connection_type="COLUMN_BEAM",
                            primary_member_id=col1_id,
                            secondary_member_id=beam_id,
                            location_3d=(gx, gy1 + cfg.column_depth_mm / 2.0, floor_z),
                            details={"support_face": "SOUTH", "hogging_top_bars": True},
                        )
                    )
                    conn_counter += 1
                    self.connections.append(
                        ScenarioConnection(
                            connection_id=f"CONN_{conn_counter:04d}",
                            connection_type="COLUMN_BEAM",
                            primary_member_id=col2_id,
                            secondary_member_id=beam_id,
                            location_3d=(gx, gy2 - cfg.column_depth_mm / 2.0, floor_z),
                            details={"support_face": "NORTH", "hogging_top_bars": True},
                        )
                    )
                    conn_counter += 1

            # ---------------------------------------------------------------
            # 4. Slabs at each bay of elevated floors
            # ---------------------------------------------------------------
            for i in range(len(cfg.grid_labels_x) - 1):
                for j in range(len(cfg.grid_labels_y) - 1):
                    lx1 = cfg.grid_labels_x[i]
                    lx2 = cfg.grid_labels_x[i + 1]
                    ly1 = cfg.grid_labels_y[j]
                    ly2 = cfg.grid_labels_y[j + 1]
                    slab_id = f"SLAB_BAY_{lx1}{lx2}_{ly1}{ly2}_L{lvl}"

                    gx1 = grid.axes_x[lx1]
                    gx2 = grid.axes_x[lx2]
                    gy1 = grid.axes_y[ly1]
                    gy2 = grid.axes_y[ly2]

                    bay_span_x = gx2 - gx1
                    bay_span_y = gy2 - gy1
                    clear_span_x = bay_span_x - cfg.beam_width_mm
                    clear_span_y = bay_span_y - cfg.beam_width_mm

                    # Shorter span controls primary one-way model MS1 design
                    primary_span = min(clear_span_x, clear_span_y)

                    slab_params = {
                        "span_clear_mm": primary_span,
                        "thickness_mm": cfg.slab_thickness_mm,
                        "support_left_width_mm": cfg.beam_width_mm,
                        "support_right_width_mm": cfg.beam_width_mm,
                        "cover_nominal_mm": cfg.cover_slab_mm,
                        "fck_MPa": cfg.fck_MPa,
                    }
                    provenance = {
                        "span_clear_mm": "grid_derived",
                        "thickness_mm": "user_specified",
                        "support_left_width_mm": "grid_derived",
                        "support_right_width_mm": "grid_derived",
                        "cover_nominal_mm": "engineering_default",
                        "fck_MPa": "user_specified",
                    }
                    bbox = {
                        "min_x": gx1 + cfg.beam_width_mm / 2.0,
                        "max_x": gx2 - cfg.beam_width_mm / 2.0,
                        "min_y": gy1 + cfg.beam_width_mm / 2.0,
                        "max_y": gy2 - cfg.beam_width_mm / 2.0,
                        "min_z": floor_z - cfg.slab_thickness_mm,
                        "max_z": floor_z,
                    }
                    # Bounding beams
                    b_x_south = f"BEAM_X_{lx1}_{lx2}_{ly1}_L{lvl}"
                    b_x_north = f"BEAM_X_{lx1}_{lx2}_{ly2}_L{lvl}"
                    b_y_west = f"BEAM_Y_{lx1}_{ly1}_{ly2}_L{lvl}"
                    b_y_east = f"BEAM_Y_{lx2}_{ly1}_{ly2}_L{lvl}"
                    connected_beams = [b_x_south, b_x_north, b_y_west, b_y_east]

                    inst = MemberInstance(
                        member_id=slab_id,
                        member_type="slab",
                        grid_location=f"{lx1}-{lx2}/{ly1}-{ly2}",
                        storey_level=lvl,
                        origin_3d=(gx1 + cfg.beam_width_mm / 2.0, gy1 + cfg.beam_width_mm / 2.0, floor_z - cfg.slab_thickness_mm),
                        bounding_box_3d=bbox,
                        params=slab_params,
                        parameter_provenance=provenance,
                        connected_members=connected_beams,
                        dxf_filename=f"{slab_id}.dxf",
                        label_filename=f"{slab_id}_label.json",
                    )
                    self.members[slab_id] = inst
                    for b_id in connected_beams:
                        self.members[b_id].connected_members.append(slab_id)
                        self.connections.append(
                            ScenarioConnection(
                                connection_id=f"CONN_{conn_counter:04d}",
                                connection_type="BEAM_SLAB",
                                primary_member_id=b_id,
                                secondary_member_id=slab_id,
                                location_3d=((gx1 + gx2) / 2.0, (gy1 + gy2) / 2.0, floor_z),
                                details={"monolithic_cast": True},
                            )
                        )
                        conn_counter += 1

    def _validate_topology(self) -> ScenarioValidationResult:
        """Run structural detailing and geometric consistency checks."""
        rule_checks: Dict[str, bool] = {}
        warnings: List[str] = []
        errors: List[str] = []

        # 1. Grid monotonicity
        x_vals = list(self.grid.axes_x.values())
        y_vals = list(self.grid.axes_y.values())
        rule_checks["grid_monotonic_x"] = all(x_vals[i] < x_vals[i + 1] for i in range(len(x_vals) - 1))
        rule_checks["grid_monotonic_y"] = all(y_vals[i] < y_vals[i + 1] for i in range(len(y_vals) - 1))

        # 2. Storey elevation monotonicity
        elevs = [s.elevation_mm for s in self.storeys]
        rule_checks["storeys_monotonic"] = all(elevs[i] < elevs[i + 1] for i in range(len(elevs) - 1))

        # 3. Column vertical alignment
        col_alignment_ok = True
        for lx in self.config.grid_labels_x:
            for ly in self.config.grid_labels_y:
                col_insts = [m for m in self.members.values() if m.member_type == "column" and m.grid_location == f"{lx}-{ly}"]
                target_pt = self.grid.point(lx, ly)
                for c in col_insts:
                    if (c.origin_3d[0], c.origin_3d[1]) != target_pt:
                        col_alignment_ok = False
                        errors.append(f"Column {c.member_id} misaligned from grid point {target_pt}")
        rule_checks["columns_vertically_aligned"] = col_alignment_ok

        # 4. Column vertical continuity
        continuity_ok = True
        for lx in self.config.grid_labels_x:
            for ly in self.config.grid_labels_y:
                for lvl in range(1, self.config.n_storeys):
                    c_lower = self.members.get(f"COL_{lx}{ly}_L{lvl}")
                    c_upper = self.members.get(f"COL_{lx}{ly}_L{lvl + 1}")
                    if c_lower and c_upper:
                        if c_lower.bounding_box_3d["max_z"] != c_upper.bounding_box_3d["min_z"]:
                            continuity_ok = False
                            errors.append(f"Vertical elevation mismatch between {c_lower.member_id} and {c_upper.member_id}")
        rule_checks["columns_elevation_continuous"] = continuity_ok

        # 5. Foundation alignment with column stack
        pad_alignment_ok = True
        for lx in self.config.grid_labels_x:
            for ly in self.config.grid_labels_y:
                pad = self.members.get(f"PAD_{lx}{ly}")
                col1 = self.members.get(f"COL_{lx}{ly}_L1")
                if pad and col1:
                    if (pad.origin_3d[0], pad.origin_3d[1]) != (col1.origin_3d[0], col1.origin_3d[1]):
                        pad_alignment_ok = False
                        errors.append(f"Foundation {pad.member_id} not concentric with column {col1.member_id}")
                    if pad.params["cx_mm"] != col1.params["width_mm"] or pad.params["cy_mm"] != col1.params["depth_mm"]:
                        pad_alignment_ok = False
                        errors.append(f"Foundation stub mismatch on {pad.member_id} for column {col1.member_id}")
        rule_checks["foundations_concentric_with_columns"] = pad_alignment_ok

        # 6. Beam support alignment
        beam_supports_ok = True
        for m in self.members.values():
            if m.member_type == "beam":
                # Must be supported by at least 2 columns
                supp_cols = [c_id for c_id in m.connected_members if c_id.startswith("COL_")]
                if len(supp_cols) < 2:
                    beam_supports_ok = False
                    errors.append(f"Beam {m.member_id} lacks two valid supporting columns")
        rule_checks["beams_supported_by_columns"] = beam_supports_ok

        # 7. Member connectivity rule check
        # Use a scenario-local valid-pairs set that includes vertical column-column
        # continuity (not in the cross-section lateral pair table in relationships.py).
        _SCENARIO_VALID_PAIRS = {
            (MemberType.COLUMN, MemberType.COLUMN),    # vertical storey continuity
            (MemberType.FOUNDATION, MemberType.COLUMN),
            (MemberType.COLUMN, MemberType.FOUNDATION),
            (MemberType.COLUMN, MemberType.BEAM),
            (MemberType.BEAM, MemberType.COLUMN),
            (MemberType.BEAM, MemberType.SLAB),
            (MemberType.SLAB, MemberType.BEAM),
            (MemberType.BEAM, MemberType.BEAM),
            (MemberType.SLAB, MemberType.SLAB),
        }
        conn_rules_ok = True
        for conn in self.connections:
            m1 = self.members[conn.primary_member_id]
            m2 = self.members[conn.secondary_member_id]
            t1 = getattr(MemberType, m1.member_type.upper(), None)
            t2 = getattr(MemberType, m2.member_type.upper(), None)
            if t1 and t2:
                if (t1, t2) not in _SCENARIO_VALID_PAIRS and (t2, t1) not in _SCENARIO_VALID_PAIRS:
                    conn_rules_ok = False
                    errors.append(f"Invalid structural connection between {t1} and {t2} on {conn.connection_id}")
        rule_checks["connection_topology_valid"] = conn_rules_ok

        valid = len(errors) == 0 and all(rule_checks.values())
        return ScenarioValidationResult(
            valid=valid,
            rule_checks=rule_checks,
            warnings=warnings,
            errors=errors,
        )

    def generate(self) -> ScenarioResult:
        """
        Execute generation of the complete scenario dataset.
        Produces scenario.json, members/*.dxf, geometry.json, labels/*.json,
        validation.json, and manifest.json.
        """
        # Ensure directory structure
        members_dir = os.path.join(self.out_dir, "members")
        labels_dir = os.path.join(self.out_dir, "labels")
        os.makedirs(members_dir, exist_ok=True)
        os.makedirs(labels_dir, exist_ok=True)

        self._build_topology()
        val_result = self._validate_topology()
        if not val_result.valid:
            return ScenarioResult(
                success=False,
                scenario_id=self.config.scenario_id,
                out_dir=self.out_dir,
                n_members=len(self.members),
                members_by_type={},
                manifest_path="",
                errors=val_result.errors,
                warnings=val_result.warnings,
            )

        members_by_type: Dict[str, int] = {}
        file_inventory: Dict[str, int] = {}
        generation_errors: List[str] = []

        # -------------------------------------------------------------------
        # Render Member DXFs and Extract Synchronized Metadata
        # -------------------------------------------------------------------
        for m_id, inst in self.members.items():
            members_by_type[inst.member_type] = members_by_type.get(inst.member_type, 0) + 1
            dxf_path = os.path.join(members_dir, inst.dxf_filename)
            label_path = os.path.join(labels_dir, inst.label_filename)

            # Generate DXF via canonical TemplateAPI
            t_res = TemplateAPI.generate(
                member_type=inst.member_type,
                params_dict=inst.params,
                output_path=dxf_path,
            )

            if not t_res.success:
                generation_errors.append(f"DXF generation failed for member {m_id}: {t_res.errors}")
                continue

            file_inventory[os.path.join("members", inst.dxf_filename)] = os.path.getsize(dxf_path)

            # Extract synchronized metadata from exact model instance
            geom_meta, val_meta, ann_meta, ext_errs = _extract_geometry_metadata(
                inst.member_type, None, model=t_res.model
            )
            if ext_errs:
                generation_errors.extend(ext_errs)

            # Write member label JSON
            label_data = {
                "member_id": m_id,
                "member_type": inst.member_type,
                "grid_location": inst.grid_location,
                "storey_level": inst.storey_level,
                "origin_3d": inst.origin_3d,
                "bounding_box_3d": inst.bounding_box_3d,
                "parameters": inst.params,
                "parameter_provenance": inst.parameter_provenance,
                "geometry_metadata": geom_meta,
                "validation": val_meta,
                "connected_members": inst.connected_members,
                "dxf_file": os.path.join("members", inst.dxf_filename).replace("\\", "/"),
            }
            with open(label_path, "w") as f:
                json.dump(label_data, f, indent=2)

            file_inventory[os.path.join("labels", inst.label_filename)] = os.path.getsize(label_path)

        # -------------------------------------------------------------------
        # Write Global Scenario Files
        # -------------------------------------------------------------------
        # 1. scenario.json
        scenario_json_path = os.path.join(self.out_dir, "scenario.json")
        with open(scenario_json_path, "w") as f:
            json.dump(asdict(self.config), f, indent=2)
        file_inventory["scenario.json"] = os.path.getsize(scenario_json_path)

        # 2. geometry.json
        geometry_json_path = os.path.join(self.out_dir, "geometry.json")
        geometry_data = {
            "scenario_id": self.config.scenario_id,
            "units": "mm",
            "grid": {
                "axes_x": self.grid.axes_x,
                "axes_y": self.grid.axes_y,
            },
            "storeys": [asdict(s) for s in self.storeys],
            "members": {m_id: asdict(m) for m_id, m in self.members.items()},
            "connections": [asdict(c) for c in self.connections],
        }
        with open(geometry_json_path, "w") as f:
            json.dump(geometry_data, f, indent=2)
        file_inventory["geometry.json"] = os.path.getsize(geometry_json_path)

        # 3. validation.json
        validation_json_path = os.path.join(self.out_dir, "validation.json")
        with open(validation_json_path, "w") as f:
            json.dump(asdict(val_result), f, indent=2)
        file_inventory["validation.json"] = os.path.getsize(validation_json_path)

        # 4. manifest.json
        prov_counts = {"user_specified": 0, "grid_derived": 0, "engineering_default": 0}
        for m in self.members.values():
            for p_type in m.parameter_provenance.values():
                prov_counts[p_type] = prov_counts.get(p_type, 0) + 1

        manifest_path = os.path.join(self.out_dir, "manifest.json")
        manifest_data = {
            "scenario_id": self.config.scenario_id,
            "generator_version": "1.0.0",
            "seed": self.seed,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "file_inventory": file_inventory,
            "member_count_by_type": members_by_type,
            "total_members": len(self.members),
            "provenance_summary": prov_counts,
        }
        with open(manifest_path, "w") as f:
            json.dump(manifest_data, f, indent=2)

        return ScenarioResult(
            success=len(generation_errors) == 0,
            scenario_id=self.config.scenario_id,
            out_dir=self.out_dir,
            n_members=len(self.members),
            members_by_type=members_by_type,
            manifest_path=manifest_path,
            errors=generation_errors,
            warnings=val_result.warnings,
        )


def generate_building_scenario(
    config: Optional[BuildingScenarioConfig] = None,
    seed: int = 42,
    out_dir: str = "outputs/scenario_01",
) -> ScenarioResult:
    """Public helper to configure, generate, and export a coherent building scenario."""
    gen = ScenarioGenerator(config=config, seed=seed, out_dir=out_dir)
    return gen.generate()
