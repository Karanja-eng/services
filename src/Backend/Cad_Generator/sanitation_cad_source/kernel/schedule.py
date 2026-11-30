"""Bar schedule derived from the same geometry that is drawn.
Lengths are developed centreline lengths (bend deductions NOT applied -
no BS 8666 allowance rules are asserted here)."""
from __future__ import annotations
from dataclasses import dataclass
from typing import List
from .rules import bar_mass_per_m


@dataclass
class Mark:
    no: int
    dia: float
    spacing: float
    shape: str
    loc: str
    count: int
    length: float          # mm, each

    @property
    def label(self):
        sp = f"-{self.spacing:.0f}" if self.spacing else ""
        return f"D{self.dia:.0f}-{self.no:02d}{sp}"

    @property
    def mass(self):
        return self.count * self.length / 1000.0 * bar_mass_per_m(self.dia)


class Schedule:
    def __init__(self):
        self.marks: List[Mark] = []

    def add(self, dia, spacing, shape, loc, count, length) -> str:
        m = Mark(len(self.marks) + 1, dia, spacing, shape, loc, int(count), float(length))
        self.marks.append(m)
        return m.label

    def total_mass(self):
        return sum(m.mass for m in self.marks)

    def rows(self):
        r = [["MARK", "SHAPE", "LOCATION", "NO.", "LENGTH", "MASS kg"]]
        for m in self.marks:
            r.append([m.label, m.shape, m.loc, m.count, f"{m.length:.0f}", f"{m.mass:.1f}"])
        r.append(["TOTAL", "", "", "", "", f"{self.total_mass():.1f}"])
        return r

    def draw(self, d, x, y):
        d.table(x, y, self.rows(), [14 * d.th, 17 * d.th, 24 * d.th, 5 * d.th, 8 * d.th, 8 * d.th])

    def text(self):
        out = [f"{'MARK':14s}{'SHAPE':22s}{'LOCATION':28s}{'NO':>5s}{'LEN mm':>9s}{'kg':>8s}"]
        for m in self.marks:
            out.append(f"{m.label:14s}{m.shape:22s}{m.loc:28s}{m.count:5d}{m.length:9.0f}{m.mass:8.1f}")
        out.append(f"{'TOTAL':14s}{'':22s}{'':28s}{'':5s}{'':9s}{self.total_mass():8.1f}")
        return "\n".join(out)
