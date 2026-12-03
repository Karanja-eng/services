"""Routes to add to src/Backend/drawing_intelligence/router.py.

Paste the imports next to the existing ones and the two route functions below
the existing routes (``router`` is the module's existing APIRouter).

ADAPT the three ``load_*`` imports: they stand for however router.py already
fetches the sheet and the completed spatial interpretation for a source
document.  Contract assumed:

* ``load_raw_sheet(db, source_doc_id)``       -> RawSheet | None
* ``load_spatial_result(db, source_doc_id)``  -> object with ``.room_boundaries``
  and ``.wall_pairs``, or None while spatial interpretation is not complete
"""

from dataclasses import asdict

from fastapi import Depends, HTTPException

from .opening_detector import detect_openings
from .room_classifier import classify_rooms
# from .<existing persistence module> import get_db, load_raw_sheet, load_spatial_result


def _require_interpretation(db, source_doc_id: str):
    sheet = load_raw_sheet(db, source_doc_id)
    if sheet is None:
        raise HTTPException(status_code=404, detail=f"No drawing found for {source_doc_id}")
    spatial = load_spatial_result(db, source_doc_id)
    if spatial is None:
        raise HTTPException(
            status_code=409,
            detail="Spatial interpretation is not complete for this drawing")
    return sheet, spatial


@router.post("/api/drawing/{source_doc_id}/classify-rooms")
def classify_rooms_endpoint(source_doc_id: str, db=Depends(get_db)):
    sheet, spatial = _require_interpretation(db, source_doc_id)
    rooms = classify_rooms(spatial.room_boundaries, sheet)
    return [asdict(room) for room in rooms]


@router.post("/api/drawing/{source_doc_id}/detect-openings")
def detect_openings_endpoint(source_doc_id: str, db=Depends(get_db)):
    sheet, spatial = _require_interpretation(db, source_doc_id)
    rooms = classify_rooms(spatial.room_boundaries, sheet)
    openings = detect_openings(sheet, spatial.wall_pairs, rooms)
    return [asdict(opening) for opening in openings]
