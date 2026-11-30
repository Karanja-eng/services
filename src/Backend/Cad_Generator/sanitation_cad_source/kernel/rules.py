"""Engineering rule helpers, issue reporting and provenance tagging.

Every numerical rule carries a provenance tag so that nothing is silently
presented as verified:

  DRG      read directly from a reference drawing
  PROMPT   stated in the user's own draughting prompt
  RECALLED BS rule recalled from memory - VERIFY against the current standard
  DEFAULT  textbook / practice default - UNVERIFIED, confirm against local code
  INPUT    supplied by the user for this member

The project knowledge-base JSON files were not available in this workspace, so
no rule here is traced to them; RECALLED/DEFAULT values are deliberately noisy.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import List

ERROR, WARN, INFO, UNVERIFIED = "ERROR", "WARN", "INFO", "UNVERIFIED"


@dataclass
class Issue:
    level: str
    code: str
    msg: str

    def __str__(self) -> str:
        return f"[{self.level}] {self.code}: {self.msg}"


class ValidationError(Exception):
    def __init__(self, issues: List[Issue]):
        self.issues = issues
        super().__init__("\n".join(str(i) for i in issues if i.level == ERROR))


class Issues(list):
    """Collector with convenience methods."""

    def err(self, code, msg):
        self.append(Issue(ERROR, code, msg))

    def warn(self, code, msg):
        self.append(Issue(WARN, code, msg))

    def info(self, code, msg):
        self.append(Issue(INFO, code, msg))

    def unv(self, code, msg):
        self.append(Issue(UNVERIFIED, code, msg))

    @property
    def errors(self):
        return [i for i in self if i.level == ERROR]

    def raise_if_errors(self):
        if self.errors:
            raise ValidationError(list(self))


# --------------------------------------------------------------------------
# Reinforcement rules
# --------------------------------------------------------------------------
STEEL_DENSITY_KG_PER_MM2_M = 7850e-6  # kg per (mm^2 * m)  (7850 kg/m3)


def bar_mass_per_m(dia: float) -> float:
    """kg/m of a round bar (exact geometry, density 7850 kg/m3)."""
    return math.pi * dia * dia / 4.0 * STEEL_DENSITY_KG_PER_MM2_M


def bar_area(dia: float) -> float:
    return math.pi * dia * dia / 4.0


def area_per_m(dia: float, spacing: float) -> float:
    """mm2 of steel per metre width for bars dia @ spacing."""
    return bar_area(dia) * 1000.0 / spacing


def min_mandrel(dia: float, hy: bool = True) -> float:
    """Minimum bend former (mandrel) diameter.  RECALLED from BS 8666 - verify.
    HY: 4*phi for phi<=16, 7*phi above.  Mild: 2*phi for phi<=16, 3.5*phi above."""
    if hy:
        return (4.0 if dia <= 16 else 7.0) * dia
    return (2.0 if dia <= 16 else 3.5) * dia


def bend_centre_radius(dia: float, hy: bool = True) -> float:
    """Radius of the bar centreline round a minimum former."""
    return min_mandrel(dia, hy) / 2.0 + dia / 2.0


def min_clear_spacing(dia: float, hagg: float = 20.0) -> float:
    """BS 8110-1 3.12.11.1 (RECALLED): clear spacing >= max(bar dia, hagg+5)."""
    return max(dia, hagg + 5.0)


def anchorage_length(dia: float, fcu: float, fy: float = 460.0,
                     bar_type_beta: float = 0.50, compression: bool = False,
                     stress_ratio: float = 1.0) -> float:
    """Design anchorage length from the bond expression
         L = (0.87 fy * phi * stress_ratio) / (4 * fbu),  fbu = beta * sqrt(fcu)
    RECALLED from BS 8110-1 3.12.8 (beta = 0.50 deformed type 2 in tension,
    0.63 in compression).  Verify beta and any 1.4 enhancement factor."""
    beta = 0.63 if compression else bar_type_beta
    fbu = beta * math.sqrt(fcu)
    return 0.87 * fy * dia * stress_ratio / (4.0 * fbu)
