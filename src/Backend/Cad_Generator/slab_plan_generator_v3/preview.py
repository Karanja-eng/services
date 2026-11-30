import ezdxf, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from ezdxf.addons.drawing import RenderContext, Frontend
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
from ezdxf.addons.drawing.config import Configuration
doc = ezdxf.readfile("floor_slab_reinforcement_typical.dxf")
fig = plt.figure(figsize=(24, 27)); ax = fig.add_axes([0.01, 0.01, 0.98, 0.98])
# display-only scaling so 0.18 mm lines are visible on screen; the DXF itself keeps one thin lineweight
Frontend(RenderContext(doc), MatplotlibBackend(ax), config=Configuration(lineweight_scaling=3.0, min_lineweight=1.2)).draw_layout(doc.modelspace())
fig.set_size_inches(24, 27)
fig.savefig("preview.png", dpi=100, facecolor=fig.get_facecolor())
