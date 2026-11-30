import sys, os
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt
from ezdxf.addons.drawing import RenderContext, Frontend
from ezdxf.addons.drawing.config import Configuration, BackgroundPolicy, ColorPolicy
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
from ezdxf import bbox
from draw import build_sheet
from presets import DRG1, DRG2
from model import Rules

OUT = sys.argv[1] if len(sys.argv) > 1 else "out"

def render(doc, path, dpi=110, win=None):
    msp = doc.modelspace()
    ext = bbox.extents(msp)
    if win: 
        from ezdxf.math import BoundingBox
        ext = BoundingBox([(win[0],win[1],0),(win[2],win[3],0)])
    w, h = ext.size.x, ext.size.y
    fig = plt.figure(figsize=(22, 22 * h / w))
    ax = fig.add_axes([0, 0, 1, 1]); ax.set_facecolor("white"); fig.patch.set_facecolor("white")
    ctx = RenderContext(doc)
    cfg = Configuration(background_policy=BackgroundPolicy.WHITE, color_policy=ColorPolicy.COLOR)
    Frontend(ctx, MatplotlibBackend(ax), config=cfg).draw_layout(msp, finalize=True)
    ax.set_aspect('auto'); ax.set_xlim(ext.extmin.x, ext.extmax.x); ax.set_ylim(ext.extmin.y, ext.extmax.y)
    fig.set_size_inches(22, 22 * h / w); fig.savefig(path, dpi=dpi); plt.close(fig)

def audit(g, lay):
    L = []
    L.append(f"=== {g.p.drg_no} ({g.p.name}) geometry audit ===")
    L.append("GEOMETRY TABLE (canonical coords, landing-side wall inner face x=0, finished ground y=0)")
    L.append("view | component | X0 | X1 | Y0 | Y1 | W | H | hatch | break edges")
    for r in lay.comp_rows:
        L.append(" | ".join(f"{c:.0f}" if isinstance(c, float) else str(c) for c in r))
    L.append("BREAK LINE TABLE: view | element | edge | orientation | position | span")
    for b in lay.breaks:
        L.append(f"{b['view']} | {b['element']} | {b['edge']} | {b['orient']} | {b['pos']} | {b['span']}")
    L.append("REINFORCEMENT TABLE: view | kind | dia | position | x | radius | label")
    for r in lay.reinf_rows:
        L.append(" | ".join(f"{c:.1f}" if isinstance(c, float) else str(c) for c in r))
    L.append("CHECKS")
    for f in g.findings: L.append(str(f))
    L.append("ASSUMPTIONS"); L += [" - " + a for a in g.p.assumptions]
    L.append("UNRESOLVED"); L += [" - " + a for a in g.p.unresolved]
    return "\n".join(L)

if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for p in (DRG1, DRG2):
        doc, g, lay = build_sheet(p, Rules())
        doc.saveas(f"{OUT}/{p.name}_stair.dxf")
        render(doc, f"{OUT}/{p.name}_preview.png")
        txt = audit(g, lay)
        open(f"{OUT}/{p.name}_audit.txt", "w").write(txt)
        print(f"{p.name}: saved")
