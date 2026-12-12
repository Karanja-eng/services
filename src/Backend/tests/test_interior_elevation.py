import pytest

from bim.interior_elevation import (ElevationError, FinishSchedule, Opening, Project, Room,
                                    Storey, Wall, build_interior_elevation)

# 4 m (E-W) x 3 m (N-S) bedroom; 200 mm walls centred 100 mm outside the room
BOX = [(0, 0), (4000, 0), (4000, 3000), (0, 3000)]


def wall(i, a, b):
    return Wall(id=i, storey_id="L1", start=a, end=b, thickness_mm=200)


def project(polygon=BOX, openings=(), **room):
    return Project(
        rooms=[Room(id="r1", name="Bedroom 1", storey_id="L1", polygon=polygon, **room)],
        walls=[wall("wn", (-100, 3100), (4100, 3100)), wall("ws", (-100, -100), (4100, -100)),
               wall("we", (4100, -100), (4100, 3100)), wall("ww", (-100, -100), (-100, 3100))],
        openings=list(openings),
        storeys=[Storey(id="L1", height_mm=2700)])


def opening(wall_id, offset, width=900, height=2100, sill=0, kind="door", i="o1"):
    return Opening(id=i, wall_id=wall_id, kind=kind, offset_mm=offset, width_mm=width,
                   height_mm=height, sill_mm=sill)


def build(p, face="N"):
    return build_interior_elevation(p, "r1", face)


def layer(r, name):
    return [e for e in r.entities if e.layer == name]


def test_north_face_width_is_4000():
    r = build(project())
    assert (r.width_mm, r.ceiling_height_mm) == (4000, 2700)
    assert (r.room_name, r.face_label) == ("Bedroom 1", "NORTH FACE")


@pytest.mark.parametrize("face,width", [("N", 4000), ("S", 4000), ("E", 3000), ("W", 3000)])
@pytest.mark.parametrize("polygon", [BOX, BOX[::-1], BOX + BOX[:1]])
def test_widths_ignore_winding_and_closure(face, width, polygon):
    assert build(project(polygon), face).width_mm == width


def test_tiles_use_net_hatch():
    r = build(project(finish_type="tiles"))
    assert [e.pattern for e in layer(r, "A-FNSH")] == ["NET"]
    assert r.finish_annotations[0].hatch_pattern == "NET"


@pytest.mark.parametrize("finish,pattern", [("timber", "GRASS"), ("exposed_concrete", "ANSI31"),
                                            ("plaster_paint", None), ("wallpaper", None)])
def test_other_finishes(finish, pattern):
    r = build(project(finish_schedule=FinishSchedule(finish_type=finish)))
    assert [e.pattern for e in layer(r, "A-FNSH")] == ([pattern] if pattern else [])
    assert r.finish_annotations[0].finish_type == finish


def test_face_override_beats_room_finish():
    p = project(finish_schedule={"finish_type": "timber", "faces": {"N": {"finish_type": "tiles"}}})
    assert build(p).finish_annotations[0].finish_type == "tiles"
    assert build(p, "S").finish_annotations[0].finish_type == "timber"


def test_no_finish_means_no_annotation():
    assert build(project()).finish_annotations == []


def test_skirting_at_100_breaks_at_door_not_window():
    p = project(openings=[opening("wn", 1100), opening("wn", 3100, 1200, 1200, 900, "window", "o2")])
    r = build(p)
    assert [e.points for e in layer(r, "A-SKRT")] == [[(0, 100), (550, 100)], [(1450, 100), (4000, 100)]]
    assert len(layer(r, "A-DOOR")) == 1 and len(layer(r, "A-GLAZ")) == 1


@pytest.mark.parametrize("face,wall_id,offset,u", [
    # opening centre sits 1000 mm from each wall's start (which is 100 mm outside the room)
    ("N", "wn", 1100, 550),    # world x=1000, view u = x
    ("S", "ws", 1100, 2550),   # world x=1000, mirrored
    ("E", "we", 1100, 1550),   # world y=1000, left is north
    ("W", "ww", 1100, 550),    # world y=1000, left is south
])
def test_opening_position_is_mirrored_correctly(face, wall_id, offset, u):
    r = build(project(openings=[opening(wall_id, offset)]), face)
    assert [(o.u_mm, o.width_mm) for o in r.openings] == [(u, 900)]


def test_openings_only_on_their_face():
    p = project(openings=[opening("wn", 1100)])
    assert build(p, "S").openings == []


def test_tall_and_overhanging_openings_are_clipped():
    r = build(project(openings=[opening("wn", 200, 900, 3500)]))
    o = r.openings[0]
    assert (o.u_mm, o.width_mm, o.height_mm) == (0, 550, 2700)


def test_anchor_avoids_openings():
    r = build(project(openings=[opening("wn", 2100, 1200)], finish_type="tiles"))
    u, _ = r.finish_annotations[0].anchor
    o = r.openings[0]
    assert not o.u_mm <= u <= o.u_mm + o.width_mm


def test_l_shaped_room_spans_both_north_edges():
    poly = [(0, 0), (4000, 0), (4000, 2000), (2000, 2000), (2000, 3000), (0, 3000)]
    r = build(project(poly, finish_type="tiles"))
    assert r.width_mm == 4000
    assert len(layer(r, "A-FNSH")) == 2


def test_u_shaped_overlap_is_not_drawn_twice():
    # north-facing edges overlap in u; the nearer one hides the farther one
    poly = [(0, 0), (4000, 0), (4000, 1000), (1000, 1000), (1000, 2000),
            (4000, 2000), (4000, 3000), (0, 3000)]
    r = build(project(poly))
    spans = sorted((e.points[0][0], e.points[1][0]) for e in layer(r, "A-FLOR"))
    assert spans == [(0, 1000), (1000, 4000)]


def test_ceiling_override_and_slab_deduction():
    assert build(project(ceiling_height_mm=2400)).ceiling_height_mm == 2400
    p = project()
    p.storeys[0].slab_thickness_mm = 150
    assert build(p).ceiling_height_mm == 2550


@pytest.mark.parametrize("room_id,polygon,status", [("nope", BOX, 404), ("r1", [(0, 0), (1, 1)], 422)])
def test_errors(room_id, polygon, status):
    with pytest.raises(ElevationError) as e:
        build_interior_elevation(project(polygon), room_id, "N")
    assert e.value.status == status
