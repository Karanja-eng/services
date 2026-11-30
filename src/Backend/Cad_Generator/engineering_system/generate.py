"""
Master Generator Entry Point and CLI for the Unified Engineering Detailing System.
Generates representative CAD drawings and models for:
- Slabs (MS1)
- Beams (MB1)
- Columns (EC2 Figs 6.24–6.27)
- Beam-Column Intersections (Fig 4.4)
- Corbels (MCB1)
- Half-Joints (MHJ)
- Nibs (MN1)
- BS 8666 Bar Shape Catalogue & Bending Schedules
- Walls (MW1) and Cantilever Retaining Walls (MRW1)  [files(10)]
- Pad Footings (MF1)                                  [files(10)]
- Stairs MST1 (end-supported) & MST2 (cantilever)    [files(10)]
"""

import os
import sys
import argparse
from typing import Optional, Dict, Any

from .drawing.dxf import DXFDocument
from .drawing.standards import SHEET_DIMENSIONS_MM
from .drawing.annotations import AnnotationRenderer
from .drawing.schedules import BarSchedule, BarScheduleEntry
from .core.model import DrawingPanel, DrawingSheet, Member
from .core.reinforcement import BS8666Catalogue, TableB1, BarAreaCalculator

from .members.slab import SlabParams, SlabEngineeringModel, SlabDrawingRenderer
from .members.beam import BeamParams, BeamEngineeringModel, BeamDrawingRenderer
from .members.column import ColumnParams, ColumnEngineeringModel, ColumnDrawingRenderer
from .details.beam_column_intersection import BeamColumnIntersectionParams, BeamColumnIntersectionGenerator
from .details.corbel import CorbelGeometry, CorbelDetailGenerator
from .details.half_joint import HalfJointGeometry, HalfJointDetailGenerator
from .details.nib import NibGeometry, NibDetailGenerator

# files(10): Walls, Foundations, Stairs
from .members.wall import WallParams, WallEngineeringModel, WallDrawingRenderer, CantileverRetainingWallParams, RetainingWallDrawingRenderer
from .members.foundation import PadFootingParams, PadFootingEngineeringModel, PadFootingDrawingRenderer
from .members.stair import StairParams, StairEngineeringModel, StairDrawingRenderer
# Phase 3d: Strip Footing (new member from footing_sections_v2 reference)
from .members.strip_footing import StripFootingParams, StripFootingModel, StripFootingDrawingRenderer
# Roof Templates (integrated from files (18))
from .roofs import generate_roof_dxf, RoofParams

# ---------------------------------------------------------------------------
# Standalone engine imports — wrapped for canonical TemplateAPI integration.
# Each wrapper isolates the engine's sys.path requirements and returns a path.
# ---------------------------------------------------------------------------
import importlib.util as _iutil
import sys as _sys
import pathlib as _pathlib

_REPO_ROOT = _pathlib.Path(__file__).resolve().parent.parent


def generate_slab_dxf(
    output_path: str = "outputs/slab_detail.dxf",
    params: Optional[SlabParams] = None,
    model: Optional[Member] = None,
) -> str:
    """Generate representative DXF for solid slab (MS1)."""
    dxf = DXFDocument()
    if model is None:
        if params is None:
            params = SlabParams()
        model = SlabEngineeringModel.create_model(params)
    SlabDrawingRenderer.render_elevation(model, dxf, origin=(50.0, 100.0))

    # Add Title Panel
    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="SLAB-01",
        revision="A",
        drawing_title="Solid Slab Detailing (Model Detail MS1)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)

    dxf.save(output_path)
    return output_path


def generate_beam_dxf(
    output_path: str = "outputs/beam_detail.dxf",
    params: Optional[BeamParams] = None,
    model: Optional[Member] = None,
) -> str:
    """Generate representative DXF for suspended beam (MB1)."""
    dxf = DXFDocument()
    if model is None:
        if params is None:
            params = BeamParams()
        model = BeamEngineeringModel.create_model(params)
    BeamDrawingRenderer.render_elevation(model, dxf, origin=(50.0, 250.0))
    BeamDrawingRenderer.render_section(model, dxf, origin=(1000.0, 250.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="BEAM-01",
        revision="A",
        drawing_title="Suspended Beam Elevation & Section (MB1)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)

    dxf.save(output_path)
    return output_path


def generate_column_dxf(
    output_path: str = "outputs/column_detail.dxf",
    params: Optional[ColumnParams] = None,
    model: Optional[Member] = None,
) -> str:
    """Generate representative DXF for in-situ column."""
    dxf = DXFDocument()
    if model is None:
        if params is None:
            params = ColumnParams()
        model = ColumnEngineeringModel.create_model(params)
    ColumnDrawingRenderer.render_elevation(model, dxf, origin=(150.0, 100.0))
    ColumnDrawingRenderer.render_section(model, dxf, origin=(700.0, 100.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="COL-01",
        revision="A",
        drawing_title="RC Column Detailing & Laps (EC2)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)

    dxf.save(output_path)
    return output_path


def generate_intersection_dxf(
    output_path: str = "outputs/beam_column_intersection.dxf",
    params: Optional[BeamColumnIntersectionParams] = None,
) -> str:
    """Generate representative DXF for beam/column intersection."""
    dxf = DXFDocument()
    if params is None:
        params = BeamColumnIntersectionParams()
    gen = BeamColumnIntersectionGenerator(params)
    gen.render_elevation(dxf, origin=(50.0, 350.0))
    gen.render_plan(dxf, origin=(50.0, 50.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="INT-01",
        revision="A",
        drawing_title="Internal Beam/Column Intersection (Fig 4.4)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)

    dxf.save(output_path)
    return output_path


def generate_corbel_dxf(
    output_path: str = "outputs/corbel_detail.dxf",
    params: Optional[CorbelGeometry] = None,
) -> str:
    """Generate representative DXF for RC corbel (MCB1)."""
    dxf = DXFDocument()
    if params is None:
        params = CorbelGeometry()
    gen = CorbelDetailGenerator(params)
    gen.render_dxf(dxf, origin=(200.0, 150.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="CRB-01",
        revision="A",
        drawing_title="Reinforced Concrete Corbel (Model Detail MCB1)",
        scale="1:10"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)

    dxf.save(output_path)
    return output_path


def generate_bs8666_shapes_dxf(output_path: str = "outputs/bs8666_bar_shapes.dxf", *args, **kwargs) -> str:
    """Generate representative DXF displaying BS 8666 bar shapes and a schedule table."""
    dxf = DXFDocument()

    # Draw Shape 00 (Straight bar)
    dxf.add_text("Shape 00 (Straight bar: L = A)", (50.0, 520.0), height=3.5, layer="ANNOTATIONS")
    dxf.add_line((50.0, 500.0), (250.0, 500.0), layer="REBAR_MAIN")
    dxf.add_text("A = 2000", (130.0, 505.0), height=2.5, layer="DIMENSIONS")

    # Draw Shape 11 (L-bar: 90 deg bend)
    dxf.add_text("Shape 11 (L-bar: L = A + B - 0.5r - d)", (50.0, 440.0), height=3.5, layer="ANNOTATIONS")
    dxf.add_polyline([(50.0, 370.0), (50.0, 410.0), (250.0, 410.0)], layer="REBAR_MAIN")
    dxf.add_text("B = 400", (25.0, 390.0), height=2.5, layer="DIMENSIONS")
    dxf.add_text("A = 2000", (130.0, 415.0), height=2.5, layer="DIMENSIONS")

    # Draw Shape 21 (U-bar)
    dxf.add_text("Shape 21 (U-bar: L = A + B + C - r - 2d)", (350.0, 520.0), height=3.5, layer="ANNOTATIONS")
    dxf.add_polyline([(350.0, 460.0), (350.0, 500.0), (550.0, 500.0), (550.0, 460.0)], layer="REBAR_MAIN")
    dxf.add_text("B = 400", (325.0, 480.0), height=2.5, layer="DIMENSIONS")
    dxf.add_text("A = 2000", (430.0, 505.0), height=2.5, layer="DIMENSIONS")
    dxf.add_text("C = 400", (555.0, 480.0), height=2.5, layer="DIMENSIONS")

    # Draw Shape 51 (Closed Link)
    dxf.add_text("Shape 51 (Closed Link: L = 2A + 2B + 1.25C - 2.5d)", (350.0, 440.0), height=3.5, layer="ANNOTATIONS")
    dxf.add_polyline([(350.0, 370.0), (350.0, 410.0), (500.0, 410.0), (500.0, 370.0), (350.0, 370.0)], layer="REBAR_LINKS")
    dxf.add_text("A = 400", (325.0, 390.0), height=2.5, layer="DIMENSIONS")
    dxf.add_text("B = 1500", (410.0, 415.0), height=2.5, layer="DIMENSIONS")

    # Add Bar Bending Schedule
    schedule = BarSchedule(schedule_ref="SCH-01", drawing_ref="BS8666-01")
    l_11 = BS8666Catalogue.compute_length("11", 16, {"A": 2000, "B": 400})
    l_21 = BS8666Catalogue.compute_length("21", 16, {"A": 2000, "B": 400, "C": 400})
    l_51 = BS8666Catalogue.compute_length("51", 10, {"A": 400, "B": 1500, "C": 100})

    schedule.add_entry(BarScheduleEntry(
        member="BEAM 1", bar_mark="01", type_size="H25", length_each_mm=6000,
        no_of_members=1, no_bars_in_each=4, shape_code="00", A_mm=6000
    ))
    schedule.add_entry(BarScheduleEntry(
        member="BEAM 1", bar_mark="02", type_size="H16", length_each_mm=l_11,
        no_of_members=1, no_bars_in_each=8, shape_code="11", A_mm=2000, B_mm=400
    ))
    schedule.add_entry(BarScheduleEntry(
        member="SLAB 1", bar_mark="03", type_size="H16", length_each_mm=l_21,
        no_of_members=1, no_bars_in_each=20, shape_code="21", A_mm=2000, B_mm=400, C_mm=400
    ))
    schedule.add_entry(BarScheduleEntry(
        member="BEAM 1", bar_mark="04", type_size="H10", length_each_mm=l_51,
        no_of_members=1, no_bars_in_each=30, shape_code="51", A_mm=400, B_mm=1500, C_mm=100
    ))

    schedule.render_table(dxf, top_left=(50.0, 320.0), row_height=7.0, text_height=2.5)

    # Title panel
    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="BS8666-01",
        revision="A",
        drawing_title="BS 8666 Bar Shapes & Schedule Example",
        scale="N.T.S."
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)

    dxf.save(output_path)
    return output_path


def generate_half_joint_dxf(
    output_path: str = "outputs/half_joint_detail.dxf",
    params: Optional[HalfJointGeometry] = None,
) -> str:
    """Generate representative DXF for RC half-joint (MHJ)."""
    dxf = DXFDocument()
    if params is None:
        params = HalfJointGeometry()
    gen = HalfJointDetailGenerator(params)
    gen.render_dxf(dxf, origin=(100.0, 300.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="MHJ-01",
        revision="A",
        drawing_title="Reinforced Concrete Half-Joint (Model Detail MHJ)",
        scale="1:10"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)

    dxf.save(output_path)
    return output_path


def generate_nib_dxf(
    output_path: str = "outputs/nib_detail.dxf",
    params: Optional[NibGeometry] = None,
) -> str:
    """Generate representative DXF for RC continuous nib (MN1)."""
    dxf = DXFDocument()
    if params is None:
        params = NibGeometry()
    gen = NibDetailGenerator(params)
    gen.render_dxf(dxf, origin=(150.0, 200.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="MN-01",
        revision="A",
        drawing_title="Reinforced Concrete Nib (Model Detail MN1)",
        scale="1:10"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)

    dxf.save(output_path)
    return output_path


def generate_wall_dxf(
    output_path: str = "outputs/wall_detail.dxf",
    params: Optional[WallParams] = None,
    model: Optional[Member] = None,
) -> str:
    """Generate representative DXF for RC wall elevation + plan section (MW1/files(10))."""
    dxf = DXFDocument()
    if model is None:
        if params is None:
            params = WallParams(thickness_mm=250.0, length_mm=2400.0, height_mm=3000.0,
                                opening=(900.0, 1000.0, 600.0, 800.0))
        model = WallEngineeringModel.create_model(params)
    WallDrawingRenderer.render_plan_section(model, dxf, origin=(50.0, 50.0))
    WallDrawingRenderer.render_elevation(model, dxf, origin=(50.0, 450.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="WALL-01",
        revision="A",
        drawing_title="RC Wall Elevation & Section (Model Detail MW1)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)
    dxf.save(output_path)
    return output_path


def generate_retaining_wall_dxf(
    output_path: str = "outputs/retaining_wall_detail.dxf",
    params: Optional[CantileverRetainingWallParams] = None,
) -> str:
    """Generate representative DXF for cantilever retaining wall section (MRW1/files(10))."""
    dxf = DXFDocument()
    if params is None:
        params = CantileverRetainingWallParams()
    RetainingWallDrawingRenderer.render_section(params, dxf, origin=(100.0, 100.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="RW-01",
        revision="A",
        drawing_title="Cantilever Retaining Wall Section (Model Detail MRW1)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)
    dxf.save(output_path)
    return output_path


def generate_pad_footing_dxf(
    output_path: str = "outputs/pad_footing_detail.dxf",
    params: Optional[PadFootingParams] = None,
    model: Optional[PadFootingEngineeringModel] = None,
) -> str:
    """Generate representative DXF for RC pad footing plan + section (MF1/files(10))."""
    dxf = DXFDocument()
    if model is None:
        if params is None:
            params = PadFootingParams(lx_mm=2500.0, ly_mm=2500.0, depth_mm=600.0,
                                      cx_mm=400.0, cy_mm=400.0)
        model = PadFootingEngineeringModel.create_model(params)
    PadFootingDrawingRenderer.render_plan(model, dxf, origin=(50.0, 50.0))
    PadFootingDrawingRenderer.render_section(model, dxf, origin=(50.0, 400.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="PAD-01",
        revision="A",
        drawing_title="Pad Footing Plan & Section (Model Detail MF1)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)
    dxf.save(output_path)
    return output_path


def generate_stair_dxf(
    output_path: str = "outputs/stair_detail.dxf",
    params: Optional[StairParams] = None,
    model: Optional[StairEngineeringModel] = None,
) -> str:
    """Generate representative DXF for end-supported stair flight (MST1/files(10))."""
    dxf = DXFDocument()
    if model is None:
        if params is None:
            params = StairParams(stair_type="MST1", going_mm=250.0, rise_mm=175.0, n_steps=12,
                                 waist_mm=200.0, landing_length_mm=1000.0, concrete_grade="30/37")
        model = StairEngineeringModel.create_model(params)
    StairDrawingRenderer.render_mst1_section(model, dxf, origin=(50.0, 100.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="STR-01",
        revision="A",
        drawing_title="RC Stair Flight Longitudinal Section (Model Detail MST1)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)
    dxf.save(output_path)
    return output_path


def generate_stair_mst2_dxf(
    output_path: str = "outputs/stair_mst2_detail.dxf",
    params: Optional[StairParams] = None,
    model: Optional[StairEngineeringModel] = None,
) -> str:
    """Generate representative DXF for cantilever stair section (MST2/files(10))."""
    dxf = DXFDocument()
    if model is None:
        if params is None:
            params = StairParams(stair_type="MST2", going_mm=250.0, rise_mm=175.0, n_steps=10,
                                 waist_mm=200.0, landing_length_mm=0.0, concrete_grade="30/37")
        model = StairEngineeringModel.create_model(params)
    StairDrawingRenderer.render_mst2_section(model, dxf, origin=(300.0, 100.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="STR-02",
        revision="A",
        drawing_title="Cantilever Stair Section A-A (Model Detail MST2)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)
    dxf.save(output_path)
    return output_path


def generate_strip_footing_dxf(
    output_path: str = "outputs/strip_footing_detail.dxf",
    params: Optional[StripFootingParams] = None,
    model: Optional[StripFootingModel] = None,
) -> str:
    """Generate representative DXF for strip footing + masonry wall section."""
    dxf = DXFDocument()
    if model is None:
        if params is None:
            params = StripFootingParams(name="SF-01", foot_w=900.0, foot_d=300.0)
        model = StripFootingModel.create_model(params)
    StripFootingDrawingRenderer.render_section(model, dxf, origin=(200.0, 600.0))

    panel = DrawingPanel(
        project_title="Standard Method of Detailing",
        drawing_number="SF-01",
        revision="A",
        drawing_title="Strip Footing Section (MF3-equivalent)",
        scale="1:20"
    )
    AnnotationRenderer.add_title_panel_a(dxf, panel, 841.0, 594.0)
    dxf.save(output_path)
    return output_path


# ---------------------------------------------------------------------------
# Standalone engine wrappers — connect external packages into TemplateAPI
# ---------------------------------------------------------------------------

def generate_water_tank_dxf(
    output_path: str = "outputs/water_tank.dxf",
    params: Optional[Dict[str, Any]] = None,
) -> str:
    """Generate underground water tank DXF via cadkit engine (tank1 preset by default)."""
    _pkg = str(_REPO_ROOT / "water_tank_template_project")
    if _pkg not in _sys.path:
        _sys.path.insert(0, _pkg)
    from cadkit.tank_model import preset_tank1, TankParams
    from cadkit.tank import generate as _tank_generate

    p = preset_tank1()
    if params:
        from dataclasses import fields as _fields, replace as _replace
        valid = {f.name for f in _fields(TankParams)}
        kw = {k: v for k, v in params.items() if k in valid}
        if kw:
            p = _replace(p, **kw)

    os.makedirs(os.path.dirname(output_path) if os.path.dirname(output_path) else ".", exist_ok=True)
    generate = _tank_generate  # already imported
    generate(p, output_path)
    return output_path


def generate_paving_dxf(
    output_path: str = "outputs/paving_sections",
    params: Optional[Dict[str, Any]] = None,
) -> str:
    """Generate road/paving cross-section DXFs (sections CC, AA, BB, XX)."""
    _pkg = str(_REPO_ROOT / "pavings")
    if _pkg not in _sys.path:
        _sys.path.insert(0, _pkg)

    # paving_sections_dxf uses a directory, not a single file path
    out_dir = output_path if not output_path.endswith(".dxf") else os.path.dirname(output_path)
    os.makedirs(out_dir, exist_ok=True)

    import importlib
    spec = _iutil.spec_from_file_location(
        "paving_sections_dxf",
        str(_REPO_ROOT / "pavings" / "paving_sections_dxf.py"),
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.build_all(out_dir)
    return os.path.join(out_dir, "paving_sections_all.dxf")


def generate_civil_manhole_dxf(
    output_path: str = "outputs/drainage_manhole.dxf",
    params: Optional[Dict[str, Any]] = None,
) -> str:
    """Generate drainage manhole system DXF via civil_works engine."""
    _pkg = str(_REPO_ROOT / "civil_works")
    if _pkg not in _sys.path:
        _sys.path.insert(0, _pkg)

    import importlib
    spec = _iutil.spec_from_file_location(
        "drainage_manhole_system",
        str(_REPO_ROOT / "civil_works" / "drainage_manhole_system.py"),
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    os.makedirs(os.path.dirname(output_path) if os.path.dirname(output_path) else ".", exist_ok=True)
    mod.create_drainage_dxf(output_path)
    return output_path


def generate_sanitation_dxf(
    output_path: str = "outputs/sanitation_inspection_chamber.dxf",
    params: Optional[Dict[str, Any]] = None,
) -> str:
    """Generate sanitation unit DXF via sanitation_cad_source factory.
    Default: inspection_chamber.  Pass params={'kind': 'septic_tank_two_chamber'} etc.
    """
    _pkg = str(_REPO_ROOT / "sanitation_cad_source")
    if _pkg not in _sys.path:
        _sys.path.insert(0, _pkg)

    kind = (params or {}).get("kind", "inspection_chamber")
    unit_params = {k: v for k, v in (params or {}).items() if k != "kind"}

    from factory import make
    unit = make(kind, **unit_params)
    drafter = unit.build()

    os.makedirs(os.path.dirname(output_path) if os.path.dirname(output_path) else ".", exist_ok=True)
    drafter.doc.saveas(output_path)
    return output_path


def generate_slab_plan_dxf(
    output_path: str = "outputs/slab_plan.dxf",
    params: Optional[Dict[str, Any]] = None,
) -> str:
    """Generate reinforced concrete floor slab plan DXF via slab_plan_generator_v3."""
    _pkg = str(_REPO_ROOT / "slab_plan_generator_v3")
    if _pkg not in _sys.path:
        _sys.path.insert(0, _pkg)

    import importlib
    import ezdxf as _ezdxf
    spec = _iutil.spec_from_file_location(
        "slab_plan_dxf",
        str(_REPO_ROOT / "slab_plan_generator_v3" / "slab_plan_dxf.py"),
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    inv_path = (params or {}).get("inventory") or str(_REPO_ROOT / "slab_plan_generator_v3" / "inventory_S.json")
    bars, zones, tags = mod.load_inventory(inv_path)
    doc = _ezdxf.new("R2010", setup=True)
    mod.make_layers(doc)
    msp = doc.modelspace()
    for wing in ("S", "N"):
        mod.draw_slab(msp, wing)
        mod.draw_beams(msp, wing)
        mod.draw_opening_and_stair(msp, wing)
        mod.draw_columns(msp, wing)
    mod.draw_grids(msp)
    mod.draw_dimensions(msp)
    mod.draw_notes_and_title(msp)
    mod.draw_reinforcement(msp, bars, zones, tags)

    os.makedirs(os.path.dirname(output_path) if os.path.dirname(output_path) else ".", exist_ok=True)
    doc.saveas(output_path)
    return output_path


def generate_stair_dxf_detail(
    output_path: str = "outputs/stair_detail_dxf.dxf",
    params: Optional[Dict[str, Any]] = None,
) -> str:
    """Generate detailed staircase DXF via stair_dxf engine (DRG1 or DRG2 preset)."""
    _pkg = str(_REPO_ROOT / "stair_dxf" / "stair_dxf")
    if _pkg not in _sys.path:
        _sys.path.insert(0, _pkg)

    from draw import build_sheet
    from presets import DRG1, DRG2
    from model import Rules

    preset_key = str((params or {}).get("preset", "DRG1")).upper()
    preset = DRG2 if preset_key == "DRG2" else DRG1
    doc, _g, _lay = build_sheet(preset, Rules())
    os.makedirs(os.path.dirname(output_path) if os.path.dirname(output_path) else ".", exist_ok=True)
    doc.saveas(output_path)
    return output_path


def generate_all(out_dir: str = "outputs") -> Dict[str, str]:
    """Generate all representative DXF drawings."""
    os.makedirs(out_dir, exist_ok=True)
    results = {}
    results["slab"] = generate_slab_dxf(os.path.join(out_dir, "slab_detail.dxf"))
    results["beam"] = generate_beam_dxf(os.path.join(out_dir, "beam_detail.dxf"))
    results["column"] = generate_column_dxf(os.path.join(out_dir, "column_detail.dxf"))
    results["intersection"] = generate_intersection_dxf(os.path.join(out_dir, "beam_column_intersection.dxf"))
    results["corbel"] = generate_corbel_dxf(os.path.join(out_dir, "corbel_detail.dxf"))
    results["half_joint"] = generate_half_joint_dxf(os.path.join(out_dir, "half_joint_detail.dxf"))
    results["nib"] = generate_nib_dxf(os.path.join(out_dir, "nib_detail.dxf"))
    results["bs8666"] = generate_bs8666_shapes_dxf(os.path.join(out_dir, "bs8666_bar_shapes.dxf"))
    # files(10): Walls, Foundations, Stairs
    results["wall"] = generate_wall_dxf(os.path.join(out_dir, "wall_detail.dxf"))
    results["retaining_wall"] = generate_retaining_wall_dxf(os.path.join(out_dir, "retaining_wall_detail.dxf"))
    results["pad_footing"] = generate_pad_footing_dxf(os.path.join(out_dir, "pad_footing_detail.dxf"))
    results["stair"] = generate_stair_dxf(os.path.join(out_dir, "stair_detail.dxf"))
    results["stair_mst2"] = generate_stair_mst2_dxf(os.path.join(out_dir, "stair_mst2_detail.dxf"))
    results["strip_footing"] = generate_strip_footing_dxf(os.path.join(out_dir, "strip_footing_detail.dxf"))
    results["roof"] = generate_roof_dxf(os.path.join(out_dir, "roof_detail.dxf"))
    return results


def main():
    parser = argparse.ArgumentParser(description="Modular Engineering Detailing System Generator")
    parser.add_argument(
        "--target",
        choices=["all", "slab", "beam", "column", "intersection", "corbel", "half_joint", "nib", "bs8666",
                 "wall", "retaining_wall", "pad_footing", "stair", "stair_mst2", "strip_footing", "roof"],
        default="all",
        help="Target detail or drawing to generate"
    )
    parser.add_argument("--outdir", default="outputs", help="Output directory for generated DXFs")
    args = parser.parse_args()

    os.makedirs(args.outdir, exist_ok=True)
    if args.target == "all":
        res = generate_all(args.outdir)
        print("Generated all drawings:")
        for k, v in res.items():
            print(f"  {k}: {v}")
    elif args.target == "slab":
        p = generate_slab_dxf(os.path.join(args.outdir, "slab_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "beam":
        p = generate_beam_dxf(os.path.join(args.outdir, "beam_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "column":
        p = generate_column_dxf(os.path.join(args.outdir, "column_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "intersection":
        p = generate_intersection_dxf(os.path.join(args.outdir, "beam_column_intersection.dxf"))
        print(f"Generated: {p}")
    elif args.target == "corbel":
        p = generate_corbel_dxf(os.path.join(args.outdir, "corbel_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "half_joint":
        p = generate_half_joint_dxf(os.path.join(args.outdir, "half_joint_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "nib":
        p = generate_nib_dxf(os.path.join(args.outdir, "nib_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "bs8666":
        p = generate_bs8666_shapes_dxf(os.path.join(args.outdir, "bs8666_bar_shapes.dxf"))
        print(f"Generated: {p}")
    elif args.target == "wall":
        p = generate_wall_dxf(os.path.join(args.outdir, "wall_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "retaining_wall":
        p = generate_retaining_wall_dxf(os.path.join(args.outdir, "retaining_wall_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "pad_footing":
        p = generate_pad_footing_dxf(os.path.join(args.outdir, "pad_footing_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "stair":
        p = generate_stair_dxf(os.path.join(args.outdir, "stair_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "stair_mst2":
        p = generate_stair_mst2_dxf(os.path.join(args.outdir, "stair_mst2_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "strip_footing":
        p = generate_strip_footing_dxf(os.path.join(args.outdir, "strip_footing_detail.dxf"))
        print(f"Generated: {p}")
    elif args.target == "roof":
        p = generate_roof_dxf(os.path.join(args.outdir, "roof_detail.dxf"))
        print(f"Generated: {p}")


if __name__ == "__main__":
    main()
