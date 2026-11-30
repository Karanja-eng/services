"""Overlay the generated DXF (wing G-M) on the rectified reference photo and report coverage."""
import sys, numpy as np, cv2, ezdxf, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from ezdxf.addons.drawing import RenderContext, Frontend
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
from ezdxf.addons.drawing.config import Configuration, ColorPolicy, BackgroundPolicy
dxf = sys.argv[1] if len(sys.argv) > 1 else "floor_slab_reinforcement_typical.dxf"
out = sys.argv[2] if len(sys.argv) > 2 else "overlay_GM.png"
wing = sys.argv[3] if len(sys.argv) > 3 else "S"
photo = cv2.imread("reference_rectified_GM.png" if wing == "S" else "reference_rectified_AF.png"); H, W = photo.shape[:2]
GAP = 6000
S, O = 0.09, 1500
doc = ezdxf.readfile(dxf)
fig = plt.figure(figsize=(W / 100, H / 100), dpi=100); ax = fig.add_axes([0, 0, 1, 1]); ax.set_axis_off()
cfg = Configuration(color_policy=ColorPolicy.BLACK, background_policy=BackgroundPolicy.WHITE, lineweight_scaling=0.0, min_lineweight=0.8)
Frontend(RenderContext(doc), MatplotlibBackend(ax), config=cfg).draw_layout(doc.modelspace(), finalize=False)
ax.set_xlim(-O, W / S - O)
if wing == "S": ax.set_ylim(-(H / S - O), O)
else: ax.set_ylim(GAP + (H / S - O), GAP - O)     # u grows downwards in the rectified frame
ax.set_aspect("auto")
fig.canvas.draw(); img = np.asarray(fig.canvas.buffer_rgba())[:, :, :3].copy(); plt.close(fig)
img = cv2.resize(img, (W, H))
dxf_ink = (cv2.cvtColor(img, cv2.COLOR_RGB2GRAY) < 128)
ph = cv2.cvtColor(photo, cv2.COLOR_BGR2GRAY)
ph_ink = cv2.adaptiveThreshold(cv2.GaussianBlur(ph, (3, 3), 0), 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 41, 14) > 0
# region = wing S plan only
y0, y1, x0, x1 = int(O * S), int((O + 9350) * S), int((O - 200) * S), int((O + 21900) * S)
m = np.zeros_like(dxf_ink); m[y0:y1, x0:x1] = True
k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
ph_d = cv2.dilate(ph_ink.astype(np.uint8), k) > 0; dx_d = cv2.dilate(dxf_ink.astype(np.uint8), k) > 0
prec = (dxf_ink & ph_d & m).sum() / max(1, (dxf_ink & m).sum())
rec = (ph_ink & dx_d & m).sum() / max(1, (ph_ink & m).sum())
print(f"within 50 mm: {prec*100:.0f}% of DXF ink lies on photo ink; {rec*100:.0f}% of photo ink is covered by DXF")
vis = cv2.cvtColor(ph, cv2.COLOR_GRAY2BGR); vis = (vis * 0.55 + 90).astype(np.uint8)
vis[dxf_ink & m] = (0, 0, 255)
vis[ph_ink & ~dx_d & m] = (200, 90, 0)          # photo ink with no DXF nearby = missed (blue)
cv2.imwrite(out, vis)
