"""Crop view entities to a region and map them to paper millimetres."""
from .models import BoundingBox, Entity, Point

EPS = 1e-9


def clip_segment(a: Point, b: Point, r: BoundingBox) -> tuple[Point, Point] | None:
    """Liang-Barsky."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, a[0] - r.min_x), (dx, r.max_x - a[0]),
                 (-dy, a[1] - r.min_y), (dy, r.max_y - a[1])):
        if p == 0:
            if q < 0:
                return None
            continue
        t = q / p
        if p < 0:
            t0 = max(t0, t)
        else:
            t1 = min(t1, t)
        if t0 > t1:
            return None
    start = (a[0] + t0 * dx, a[1] + t0 * dy)
    end = (a[0] + t1 * dx, a[1] + t1 * dy)
    if abs(start[0] - end[0]) < EPS and abs(start[1] - end[1]) < EPS:
        return None
    return start, end


def clip_open(points: list[Point], r: BoundingBox) -> list[list[Point]]:
    """A path that leaves and re-enters the box becomes several pieces."""
    pieces: list[list[Point]] = []
    for a, b in zip(points, points[1:]):
        seg = clip_segment(a, b, r)
        if not seg:
            continue
        start, end = seg
        if pieces and pieces[-1][-1] == start:
            pieces[-1].append(end)
        else:
            pieces.append([start, end])
    return pieces


def clip_polygon(points: list[Point], r: BoundingBox) -> list[Point]:
    """Sutherland-Hodgman. Concave shapes may gain edges along the crop line."""
    poly = list(points)
    for axis, limit, sign in ((0, r.min_x, 1), (0, r.max_x, -1),
                              (1, r.min_y, 1), (1, r.max_y, -1)):
        out: list[Point] = []
        for i, cur in enumerate(poly):
            prev = poly[i - 1]
            cur_in = sign * (cur[axis] - limit) >= 0
            prev_in = sign * (prev[axis] - limit) >= 0
            if cur_in != prev_in:
                t = (limit - prev[axis]) / (cur[axis] - prev[axis])
                out.append((prev[0] + t * (cur[0] - prev[0]),
                            prev[1] + t * (cur[1] - prev[1])))
            if cur_in:
                out.append(cur)
        poly = out
    area = sum(poly[i - 1][0] * p[1] - p[0] * poly[i - 1][1] for i, p in enumerate(poly))
    return poly if len(poly) >= 3 and abs(area) > EPS else []


def extract(entities: list[Entity], r: BoundingBox) -> list[Entity]:
    """Entities inside or crossing the region, cropped (still model mm)."""
    result: list[Entity] = []
    for e in entities:
        if e.kind == "circle":
            cx, cy = e.points[0]
            dx = cx - max(r.min_x, min(cx, r.max_x))
            dy = cy - max(r.min_y, min(cy, r.max_y))
            if dx * dx + dy * dy <= e.radius ** 2:
                result.append(e)  # kept whole; the view crops it visually
        elif e.closed:
            poly = clip_polygon(e.points, r)
            if poly:
                result.append(e.model_copy(update={"points": poly}))
        else:
            pieces = clip_open(e.points, r)
            for i, piece in enumerate(pieces):
                ident = e.id if len(pieces) == 1 else f"{e.id}#{i + 1}"
                result.append(e.model_copy(update={"id": ident, "points": piece}))
    return result


def to_paper(entities: list[Entity], r: BoundingBox, scale: int) -> list[Entity]:
    return [
        e.model_copy(update={
            "points": [((x - r.min_x) / scale, (y - r.min_y) / scale) for x, y in e.points],
            "radius": None if e.radius is None else e.radius / scale,
        })
        for e in entities
    ]


def extent(entities: list[Entity], r: BoundingBox) -> BoundingBox | None:
    xs: list[float] = []
    ys: list[float] = []
    for e in entities:
        pad = e.radius if e.kind == "circle" else 0
        for x, y in e.points:
            xs += [max(r.min_x, x - pad), min(r.max_x, x + pad)]
            ys += [max(r.min_y, y - pad), min(r.max_y, y + pad)]
    if not xs:
        return None
    # model_construct: a single straight line legitimately has zero width or height
    return BoundingBox.model_construct(min_x=min(xs), min_y=min(ys), max_x=max(xs), max_y=max(ys))
