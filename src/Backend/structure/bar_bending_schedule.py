"""Bar Bending Schedule (BBS) generator per BS8666:2020 & BS4449 (Kenya practice)."""

from __future__ import annotations

import csv
import io
from datetime import date
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field


class BarShape(StrEnum):
    CODE_00 = "00"  # straight
    CODE_11 = "11"  # L-bar (90 deg bend one end)
    CODE_12 = "12"  # L-bar (90 deg bend both ends, unequal)
    CODE_13 = "13"  # U-bar
    CODE_14 = "14"  # Z-bar
    CODE_21 = "21"  # U-bar closed (links)
    CODE_25 = "25"  # closed links — standard stirrup
    CODE_32 = "32"  # S-bar (cranked)
    CODE_33 = "33"  # crank (45 deg)
    CODE_34 = "34"  # bob
    CODE_36 = "36"  # T-bar
    CODE_37 = "37"  # closed links with return
    CODE_38 = "38"  # U-bar with return
    CODE_41 = "41"  # bent-up bar
    CODE_51 = "51"  # lap splice straight
    CODE_99 = "99"  # non-standard


class BarEntry(BaseModel):
    mark: str
    bar_ref: str  # e.g. "Y16" or "R8"
    diameter_mm: int
    shape_code: BarShape
    no_of_bars: int = Field(ge=1)
    length_mm: float = Field(gt=0)
    dimensions: dict[str, float] = Field(default_factory=dict)
    total_length_mm: float = Field(ge=0)
    mass_kg: float = Field(ge=0)
    member_mark: str


class BarBendingSchedule(BaseModel):
    project_ref: str = "FUNDI-STRUCT"
    member_ref: str
    prepared_by: str = "Fundi Studio"
    date: str = Field(default_factory=lambda: date.today().isoformat())
    bars: list[BarEntry] = Field(default_factory=list)
    total_steel_kg: float = 0.0
    summary: dict[int, float] = Field(default_factory=dict)


class BeamDesignOutput(BaseModel):
    member_ref: str = "B1"
    span_mm: float = 5000.0
    width_mm: float = 300.0
    depth_mm: float = 550.0
    cover_mm: float = 25.0
    bottom_bar_dia_mm: int = 16
    bottom_bar_count: int = 3
    top_bar_dia_mm: int = 12
    top_bar_count: int = 2
    link_dia_mm: int = 8
    link_spacing_mm: float = 200.0
    high_yield: bool = True


class ColumnDesignOutput(BaseModel):
    member_ref: str = "C1"
    storey_height_mm: float = 3000.0
    width_mm: float = 300.0
    depth_mm: float = 300.0
    cover_mm: float = 30.0
    main_bar_dia_mm: int = 16
    main_bar_count: int = 4
    link_dia_mm: int = 8
    link_spacing_mm: float = 200.0
    include_starters: bool = True
    high_yield: bool = True


class SlabDesignOutput(BaseModel):
    member_ref: str = "S1"
    span_x_mm: float = 4000.0
    span_y_mm: float = 5000.0
    thickness_mm: float = 150.0
    cover_mm: float = 20.0
    main_bar_dia_mm: int = 12
    main_spacing_mm: float = 200.0
    dist_bar_dia_mm: int = 10
    dist_spacing_mm: float = 250.0
    high_yield: bool = True


class FoundationDesignOutput(BaseModel):
    member_ref: str = "F1"
    foundation_type: str = "pad"  # "pad" | "strip" | "raft"
    length_mm: float = 1500.0
    width_mm: float = 1500.0
    depth_mm: float = 450.0
    cover_mm: float = 50.0
    bar_dia_mm: int = 16
    bar_spacing_mm: float = 175.0
    starter_dia_mm: int = 16
    starter_count: int = 4
    high_yield: bool = True


class BarBendingScheduleGenerator:
    """Generates BS8666:2020 bar bending schedules using Kenya Y/R steel designations."""

    MASS_PER_METRE: dict[int, float] = {
        6: 0.222,
        8: 0.395,
        10: 0.616,
        12: 0.888,
        16: 1.579,
        20: 2.466,
        25: 3.854,
        32: 6.313,
        40: 9.865,
    }

    def _bar_ref(self, dia_mm: int, high_yield: bool = True) -> str:
        prefix = "Y" if high_yield else "R"
        return f"{prefix}{dia_mm}"

    def _mass(self, dia_mm: int, total_length_mm: float) -> float:
        mpm = self.MASS_PER_METRE.get(dia_mm, round(0.006165 * dia_mm * dia_mm, 3))
        return round((total_length_mm / 1000.0) * mpm, 2)

    def _make_entry(
        self,
        mark: str,
        dia_mm: int,
        shape: BarShape,
        count: int,
        length_mm: float,
        dims: dict[str, float],
        member_mark: str,
        high_yield: bool = True,
    ) -> BarEntry:
        length_mm = round(length_mm, 1)
        total_len = round(length_mm * count, 1)
        return BarEntry(
            mark=mark,
            bar_ref=self._bar_ref(dia_mm, high_yield),
            diameter_mm=dia_mm,
            shape_code=shape,
            no_of_bars=count,
            length_mm=length_mm,
            dimensions={k: round(v, 1) for k, v in dims.items()},
            total_length_mm=total_len,
            mass_kg=self._mass(dia_mm, total_len),
            member_mark=member_mark,
        )

    def _finalize(self, member_ref: str, bars: list[BarEntry], project_ref: str = "FUNDI-STRUCT") -> BarBendingSchedule:
        summary: dict[int, float] = {}
        for b in bars:
            summary[b.diameter_mm] = round(summary.get(b.diameter_mm, 0.0) + b.mass_kg, 2)
        total_kg = round(sum(b.mass_kg for b in bars), 2)
        return BarBendingSchedule(
            project_ref=project_ref,
            member_ref=member_ref,
            bars=bars,
            total_steel_kg=total_kg,
            summary=summary,
        )

    def beam_bbs(self, design: BeamDesignOutput) -> BarBendingSchedule:
        m = design.member_ref
        # Bottom steel: straight CODE_00, span + 2 * anchorage (max(12d, 200))
        anch_bot = max(12 * design.bottom_bar_dia_mm, 200.0)
        bot_len = design.span_mm + 2.0 * anch_bot
        bars = [
            self._make_entry(
                f"{m}-B1",
                design.bottom_bar_dia_mm,
                BarShape.CODE_00,
                design.bottom_bar_count,
                bot_len,
                {"A": bot_len},
                m,
                design.high_yield,
            )
        ]

        # Top steel: CODE_00 straight
        anch_top = max(12 * design.top_bar_dia_mm, 200.0)
        top_len = design.span_mm + 2.0 * anch_top
        bars.append(
            self._make_entry(
                f"{m}-T1",
                design.top_bar_dia_mm,
                BarShape.CODE_00,
                design.top_bar_count,
                top_len,
                {"A": top_len},
                m,
                design.high_yield,
            )
        )

        # Links / stirrups: CODE_25
        # length = 2(b + d) - 8c + 2*(d_link + 5)
        hook_allow = 2.0 * (design.link_dia_mm + 5.0)
        link_len = 2.0 * (design.width_mm + design.depth_mm) - 8.0 * design.cover_mm + hook_allow
        end_zone = min(50.0, design.span_mm * 0.05)
        n_links = int((design.span_mm - 2.0 * end_zone) // design.link_spacing_mm) + 1
        n_links = max(2, n_links)
        bars.append(
            self._make_entry(
                f"{m}-L1",
                design.link_dia_mm,
                BarShape.CODE_25,
                n_links,
                link_len,
                {
                    "A": design.width_mm - 2 * design.cover_mm,
                    "B": design.depth_mm - 2 * design.cover_mm,
                },
                m,
                high_yield=False,  # links commonly mild R8 in Kenya practice
            )
        )
        return self._finalize(m, bars)

    def column_bbs(self, design: ColumnDesignOutput) -> BarBendingSchedule:
        m = design.member_ref
        lap = 40.0 * design.main_bar_dia_mm
        main_len = design.storey_height_mm + 2.0 * lap
        bars = [
            self._make_entry(
                f"{m}-M1",
                design.main_bar_dia_mm,
                BarShape.CODE_00,
                design.main_bar_count,
                main_len,
                {"A": main_len},
                m,
                design.high_yield,
            )
        ]

        hook_allow = 2.0 * (design.link_dia_mm + 5.0)
        link_len = 2.0 * (design.width_mm + design.depth_mm) - 8.0 * design.cover_mm + hook_allow
        n_links = int(design.storey_height_mm // design.link_spacing_mm) + 1
        bars.append(
            self._make_entry(
                f"{m}-L1",
                design.link_dia_mm,
                BarShape.CODE_25,
                max(2, n_links),
                link_len,
                {
                    "A": design.width_mm - 2 * design.cover_mm,
                    "B": design.depth_mm - 2 * design.cover_mm,
                },
                m,
                high_yield=False,
            )
        )

        if design.include_starters:
            proj = 40.0 * design.main_bar_dia_mm
            base_leg = max(300.0, design.depth_mm - 2 * design.cover_mm)
            starter_len = proj + base_leg
            bars.append(
                self._make_entry(
                    f"{m}-ST1",
                    design.main_bar_dia_mm,
                    BarShape.CODE_11,
                    design.main_bar_count,
                    starter_len,
                    {"A": proj, "B": base_leg},
                    m,
                    design.high_yield,
                )
            )
        return self._finalize(m, bars)

    def slab_bbs(self, design: SlabDesignOutput) -> BarBendingSchedule:
        m = design.member_ref
        anch = max(12 * design.main_bar_dia_mm, 200.0)
        n_main = int(design.span_y_mm // design.main_spacing_mm) + 1
        main_len = design.span_x_mm - 2 * design.cover_mm
        n_dist = int(design.span_x_mm // design.dist_spacing_mm) + 1
        dist_len = design.span_y_mm - 2 * design.cover_mm

        # Top bars at supports: 0.3 * span + anchorage
        top_len = 0.3 * design.span_x_mm + anch
        n_top = max(2, n_main)

        bars = [
            self._make_entry(
                f"{m}-B1",
                design.main_bar_dia_mm,
                BarShape.CODE_00,
                max(2, n_main),
                main_len,
                {"A": main_len},
                m,
                design.high_yield,
            ),
            self._make_entry(
                f"{m}-B2",
                design.dist_bar_dia_mm,
                BarShape.CODE_00,
                max(2, n_dist),
                dist_len,
                {"A": dist_len},
                m,
                design.high_yield,
            ),
            self._make_entry(
                f"{m}-T1",
                design.main_bar_dia_mm,
                BarShape.CODE_11,
                n_top,
                top_len,
                {"A": 0.3 * design.span_x_mm, "B": anch},
                m,
                design.high_yield,
            ),
        ]
        return self._finalize(m, bars)

    def foundation_bbs(self, design: FoundationDesignOutput) -> BarBendingSchedule:
        m = design.member_ref
        n_x = int(design.width_mm // design.bar_spacing_mm) + 1
        len_x = design.length_mm - 2 * design.cover_mm
        n_y = int(design.length_mm // design.bar_spacing_mm) + 1
        len_y = design.width_mm - 2 * design.cover_mm

        bars = [
            self._make_entry(
                f"{m}-B1",
                design.bar_dia_mm,
                BarShape.CODE_00,
                max(2, n_x),
                len_x,
                {"A": len_x},
                m,
                design.high_yield,
            ),
            self._make_entry(
                f"{m}-B2",
                design.bar_dia_mm,
                BarShape.CODE_00,
                max(2, n_y),
                len_y,
                {"A": len_y},
                m,
                design.high_yield,
            ),
        ]

        if design.foundation_type.lower() == "pad":
            proj = 40.0 * design.starter_dia_mm
            leg = 300.0
            bars.append(
                self._make_entry(
                    f"{m}-ST1",
                    design.starter_dia_mm,
                    BarShape.CODE_11,
                    design.starter_count,
                    proj + leg,
                    {"A": proj, "B": leg},
                    m,
                    design.high_yield,
                )
            )
        return self._finalize(m, bars)

    def to_csv(self, bbs: BarBendingSchedule) -> str:
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            "Mark",
            "Bar Ref",
            "Shape Code",
            "No. of Bars",
            "A",
            "B",
            "C",
            "D",
            "E",
            "Length (mm)",
            "Total Length",
            "Mass (kg)",
        ])
        for b in bbs.bars:
            writer.writerow([
                b.mark,
                b.bar_ref,
                b.shape_code.value,
                b.no_of_bars,
                b.dimensions.get("A", ""),
                b.dimensions.get("B", ""),
                b.dimensions.get("C", ""),
                b.dimensions.get("D", ""),
                b.dimensions.get("E", ""),
                f"{b.length_mm:.1f}",
                f"{b.total_length_mm:.1f}",
                f"{b.mass_kg:.2f}",
            ])
        writer.writerow(["TOTAL STEEL (kg)", "", "", "", "", "", "", "", "", "", "", f"{bbs.total_steel_kg:.2f}"])
        return output.getvalue()

    def to_dict(self, bbs: BarBendingSchedule) -> dict[str, Any]:
        return bbs.model_dump()
