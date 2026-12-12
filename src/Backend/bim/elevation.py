"""Orthographic elevation generator (pure Python, no web or DB imports).

Model space: +X east, +Y north, +Z up, millimetres.

direction_deg is the compass bearing the viewer LOOKS TOWARD, so 0 ("NORTH")
shows south-facing faces, as the Fundi spec requires. The usual drafting
convention is the opposite (North Elevation = north-facing facade). To switch,
set VIEW_BEARING_OFFSET_DEG = 180.

Hidden-line removal is a point-sampled depth test on vector geometry: every
edge is split at every crossing, then the nearest face is looked up on each side
of each piece. Output lines are exact, not rasterised. Cost grows roughly with
edges squared.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

VIEW_BEARING_OFFSET_DEG = 0.0

LW_SILHOUETTE = 35  # DXF lineweight unit is 1/100 mm
LW_INNER = 18
LW_HATCH = 13

_SIDE = 0.5        # mm offset used to sample either side of an edge
_DEPTH_TOL = 0.25  # mm
_CARDINALS = {0.0: "NORTH", 90.0: "EAST", 180.0: "SOUTH", 270.0: "WEST"}
_PRIORITY = {"wall": 0, "slab": 1, "roof": 2, "window": 3, "door": 3}
# finish -> (angle in degrees, spacing in mm)
_HATCHES = {"brick": (0, 225), "stone": (0, 300), "iron_sheet": (90, 200),
            "tile": (0, 250), "timber": (90, 150), "render": (45, 400)}


def direction_name(deg: float) -> str:
    d = deg % 360
    return _CARDINALS.get(d, f"{d:g}".replace(".", "_"))


def layer_name(deg: float) -> str:
    return f"ELEVATION_{direction_name(deg)}"


@dataclass
class _Face:
    pts: list          # [(u, h)]
    plane: tuple       # depth = a*u + b*h + c  (smaller is nearer)
    key: tuple         # faces sharing a key merge without a seam line
    priority: int
    entity_id: str
    finish: str | None

    def __post_init__(self):
        us, hs = [p[0] for p in self.pts], [p[1] for p in self.pts]
        self.bbox = (min(us), min(hs), max(us), max(hs))

    def depth(self, u, h):
        a, b, c = self.plane
        return a * u + b * h + c

    def contains(self, u, h):
        x0, y0, x1, y1 = self.bbox
        if not (x0 <= u <= x1 and y0 <= h <= y1):
            return False
        inside = False
        for (ax, ay), (bx, by) in _edges(self.pts):
            if (ay > h) != (by > h) and u < ax + (h - ay) * (bx - ax) / (by - ay):
                inside = not inside
        return inside


def _edges(pts):
    return zip(pts, pts[1:] + pts[:1])


def _nearest(faces, u, h):
    best, best_d = None, math.inf
    for f in faces:
        if not f.contains(u, h):
            continue
        d = f.depth(u, h)
        if d < best_d - _DEPTH_TOL or (abs(d - best_d) <= _DEPTH_TOL and f.priority > best.priority):
            best, best_d = f, d
    return best


class _Projector:
    def __init__(self, direction_deg):
        t = math.radians((direction_deg + VIEW_BEARING_OFFSET_DEG) % 360)
        self.view = (math.sin(t), math.cos(t))
        self.right = (math.cos(t), -math.sin(t))

    def __call__(self, p):
        x, y, z = p
        return (x * self.right[0] + y * self.right[1], z,
                x * self.view[0] + y * self.view[1])

    def face(self, pts3, key, priority, entity_id, finish=None, nudge=0.0):
        """Return a _Face, or None if the polygon is seen edge-on."""
        q = [self(p) for p in pts3]
        u0, h0, d0 = q[0]
        for i in range(1, len(q) - 1):
            u1, h1, d1 = (q[i][k] - q[0][k] for k in range(3))
            u2, h2, d2 = (q[i + 1][k] - q[0][k] for k in range(3))
            det = u1 * h2 - u2 * h1
            if abs(det) > 1.0:
                a = (d1 * h2 - d2 * h1) / det
                b = (u1 * d2 - u2 * d1) / det
                c = d0 - a * u0 - b * h0 - nudge
                full_key = key + (round(a, 4), round(b, 4), round(c))
                return _Face([(p[0], p[1]) for p in q], (a, b, c), full_key,
                             priority, entity_id, finish)
        return None


def _wall_frame(w, levels):
    (x0, y0), (x1, y1) = w["start"], w["end"]
    length = math.hypot(x1 - x0, y1 - y0)
    if length <= 0:
        raise ValueError(f"wall {w['id']} has zero length")
    along = ((x1 - x0) / length, (y1 - y0) / length)
    normal = (-along[1], along[0])
    base = levels[w["level_id"]] + w.get("base_offset_mm", 0)
    return (x0, y0), along, normal, length, base


def _build_faces(entities, proj):
    levels = {e["id"]: e["elevation_mm"] for e in entities if e["type"] == "level"}
    walls = {e["id"]: e for e in entities if e["type"] == "wall"}
    faces, openings = [], []

    def add(face):
        if face:
            faces.append(face)

    def prism(ring, z0, z1, key, priority, eid, finish):
        for a, b in _edges(ring):
            add(proj.face([(*a, z0), (*b, z0), (*b, z1), (*a, z1)], key, priority, eid, finish))
        add(proj.face([(*p, z1) for p in ring], key, priority, eid, finish))

    for e in entities:
        kind, eid = e["type"], e["id"]
        if kind == "wall":
            o, a, n, length, base = _wall_frame(e, levels)
            t = e["thickness_mm"] / 2
            ring = [(o[0] + a[0] * s + n[0] * k, o[1] + a[1] * s + n[1] * k)
                    for s, k in ((0, -t), (length, -t), (length, t), (0, t))]
            prism(ring, base, base + e["height_mm"], ("wall", e.get("finish")),
                  _PRIORITY[kind], eid, e.get("finish"))
        elif kind == "slab":
            top = levels[e["level_id"]]
            prism([tuple(p) for p in e["boundary"]], top - e["thickness_mm"], top,
                  ("slab",), _PRIORITY[kind], eid, None)
        elif kind == "roof":
            for poly in e["faces"]:  # planar [x, y, z] polygons, absolute z
                add(proj.face([tuple(p) for p in poly], ("roof", e.get("finish")),
                              _PRIORITY[kind], eid, e.get("finish")))
        elif kind in ("door", "window"):
            host = walls[e["host_wall_id"]]
            o, a, n, length, base = _wall_frame(host, levels)
            s0, width, height = e["offset_mm"], e["width_mm"], e["height_mm"]
            sill = e.get("sill_mm", 0)
            if s0 < 0 or width <= 0 or height <= 0 or s0 + width > length:
                raise ValueError(f"{kind} {eid} does not fit in wall {host['id']}")
            facing = n[0] * proj.view[0] + n[1] * proj.view[1]
            if abs(facing) < 1e-6:
                continue  # host wall is edge-on
            k = host["thickness_mm"] / 2 * (-1 if facing > 0 else 1)
            p, q = [(o[0] + a[0] * s + n[0] * k, o[1] + a[1] * s + n[1] * k)
                    for s in (s0, s0 + width)]
            z0, z1 = base + sill, base + sill + height
            face = proj.face([(*p, z0), (*q, z0), (*q, z1), (*p, z1)], (kind, eid),
                             _PRIORITY[kind], eid, nudge=1.0)
            if face:
                faces.append(face)
                openings.append((face, {
                    "id": eid, "kind": kind, "width_mm": width, "height_mm": height,
                    "sill_mm": sill, "head_mm": sill + height}))
    return faces, openings


def _cut(seg, others):
    """Split seg where other segments cross it or end on it."""
    (ax, ay), (bx, by) = seg
    rx, ry = bx - ax, by - ay
    length = math.hypot(rx, ry)
    if length < 1:
        return []
    ts = {0.0, 1.0}
    for (cx, cy), (dx, dy) in others:
        if (max(cx, dx) < min(ax, bx) - 1 or min(cx, dx) > max(ax, bx) + 1 or
                max(cy, dy) < min(ay, by) - 1 or min(cy, dy) > max(ay, by) + 1):
            continue
        sx, sy = dx - cx, dy - cy
        den = rx * sy - ry * sx
        if abs(den) > 1e-6:
            t = ((cx - ax) * sy - (cy - ay) * sx) / den
            s = ((cx - ax) * ry - (cy - ay) * rx) / den
            if -1e-9 <= s <= 1 + 1e-9:
                ts.add(t)
        elif abs((cx - ax) * ry - (cy - ay) * rx) / length < 0.5:  # collinear
            for px, py in ((cx, cy), (dx, dy)):
                ts.add(((px - ax) * rx + (py - ay) * ry) / length ** 2)
    ordered = sorted(t for t in ts if 0 <= t <= 1)
    return [((ax + rx * t0, ay + ry * t0), (ax + rx * t1, ay + ry * t1))
            for t0, t1 in zip(ordered, ordered[1:]) if (t1 - t0) * length >= 1]


def _side_points(seg):
    (ax, ay), (bx, by) = seg
    length = math.hypot(bx - ax, by - ay)
    nx, ny = -(by - ay) / length * _SIDE, (bx - ax) / length * _SIDE
    mx, my = (ax + bx) / 2, (ay + by) / 2
    return (mx + nx, my + ny), (mx - nx, my - ny)


def _merge(segments):
    """Join collinear touching pieces of the same lineweight."""
    groups = {}
    for (a, b), lw in segments:
        a, b = sorted([a, b])
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        offset = a[1] * math.cos(ang) - a[0] * math.sin(ang)
        groups.setdefault((lw, round(ang, 4), round(offset)), []).append((a, b))
    out = []
    for (lw, _, _), segs in groups.items():
        segs.sort()
        start, end = segs[0]
        for a, b in segs[1:]:
            # same line and sorted, so a gap exists only if a is past end
            if a > end and math.dist(a, end) > 1:
                out.append(((start, end), lw))
                start, end = a, b
            else:
                end = max(end, b)
        out.append(((start, end), lw))
    return out


def _outlines(faces, edges):
    found = {}
    for edge in edges:
        for piece in _cut(edge, edges):
            key = tuple(sorted((round(x), round(y)) for x, y in piece))
            if key in found:
                continue
            left, right = (_nearest(faces, *p) for p in _side_points(piece))
            if left is None and right is None:
                continue
            if left is None or right is None:
                found[key] = (piece, LW_SILHOUETTE)
            elif left.key != right.key:
                found[key] = (piece, LW_INNER)
    return _merge(list(found.values()))


def _hatch(faces, edges):
    out = []
    for face in faces:
        if face.finish not in _HATCHES:
            continue
        angle, spacing = _HATCHES[face.finish]
        t = math.radians(angle)
        d, n = (math.cos(t), math.sin(t)), (-math.sin(t), math.cos(t))
        offsets = [u * n[0] + h * n[1] for u, h in face.pts]
        for i in range(math.floor(min(offsets) / spacing) + 1, math.ceil(max(offsets) / spacing)):
            c = i * spacing
            hits = []
            for (a, b) in _edges(face.pts):
                da, db = a[0] * n[0] + a[1] * n[1] - c, b[0] * n[0] + b[1] * n[1] - c
                if (da > 0) != (db > 0):
                    s = da / (da - db)
                    hits.append((a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s))
            hits.sort(key=lambda p: p[0] * d[0] + p[1] * d[1])
            for line in zip(hits[::2], hits[1::2]):
                for piece in _cut(line, edges):
                    mid = ((piece[0][0] + piece[1][0]) / 2, (piece[0][1] + piece[1][1]) / 2)
                    if _nearest(faces, *mid) is face:
                        out.append((piece, LW_HATCH))
    # coplanar overlapping faces can emit the same stroke twice
    return _merge(out) if out else []


def _visible(face, faces, samples=7):
    x0, y0, x1, y1 = face.bbox
    for i in range(samples):
        for j in range(samples):
            u = x0 + (x1 - x0) * (i + 0.5) / samples
            h = y0 + (y1 - y0) * (j + 0.5) / samples
            if face.contains(u, h) and _nearest(faces, u, h) is face:
                return True
    return False


def format_level(mm: float) -> str:
    return "±0.000" if mm == 0 else f"{mm / 1000:+.3f}"


def _line(layer, a, b, lw, role, linetype="CONTINUOUS"):
    return {"type": "LINE", "layer": layer, "start": [a[0], a[1], 0.0],
            "end": [b[0], b[1], 0.0], "lineweight": lw, "linetype": linetype, "role": role}


def generate_elevation(entities: list[dict], direction_deg: float) -> dict:
    if not math.isfinite(direction_deg):
        raise ValueError("direction_deg must be finite")
    proj = _Projector(direction_deg)
    try:
        faces, openings = _build_faces(entities, proj)
    except KeyError as exc:
        raise ValueError(f"model entity is missing or references unknown {exc}") from exc

    layer = layer_name(direction_deg)
    edges = [e for f in faces for e in _edges(f.pts)]
    min_u = min((f.bbox[0] for f in faces), default=0.0)
    width = max((f.bbox[2] for f in faces), default=0.0) - min_u

    def shift(p):  # drawing starts at x = 0; y stays equal to model z
        return (round(p[0] - min_u, 2), round(p[1], 2))

    out = []
    for segments, role in ((_outlines(faces, edges), "outline"), (_hatch(faces, edges), "hatch")):
        for (a, b), lw in segments:
            out.append(_line(layer, shift(a), shift(b), lw,
                             "silhouette" if lw == LW_SILHOUETTE else
                             "hatch" if role == "hatch" else "inner"))

    levels = sorted((e for e in entities if e["type"] == "level"), key=lambda e: e["elevation_mm"])
    storeys = [{"y_mm": e["elevation_mm"],
                "label": f"{e['name'].upper()} FFL {format_level(e['elevation_mm'])}"
                if e.get("is_floor", True) else
                f"{e['name'].upper()} {format_level(e['elevation_mm'])}"}
               for e in levels]
    ridge = max((p[2] for e in entities if e["type"] == "roof" for f in e["faces"] for p in f),
                default=None)
    if ridge is not None:
        storeys.append({"y_mm": ridge, "label": f"ROOF RIDGE {format_level(ridge)}"})
    storeys.sort(key=lambda s: s["y_mm"])

    for s in storeys:
        y = s["y_mm"]
        out.append(_line(layer, (-1000.0, y), (round(width, 2) + 500, y), LW_INNER, "storey", "DASHED"))
        out.append({"type": "TEXT", "layer": layer, "insert": [round(width, 2) + 600, y, 0.0],
                    "height": 200, "text": s["label"], "role": "storey"})

    opening_data = []
    for face, info in openings:
        if _visible(face, faces):
            x0, y0, x1, y1 = face.bbox
            opening_data.append({**info, "x0_mm": round(x0 - min_u, 2), "x1_mm": round(x1 - min_u, 2),
                                 "y0_mm": y0, "y1_mm": y1})

    return {"elevation_entities": out, "storey_lines": storeys, "openings": opening_data}
