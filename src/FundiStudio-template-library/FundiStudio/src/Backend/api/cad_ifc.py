"""
/api/cad-ifc — CAD/BIM/IFC integration route.
Branch: feature/cad-bim-ifc-integration
Target: IFC4, ezdxf, FUNDI XDATA.
"""
from fastapi import APIRouter

router = APIRouter()


@router.get("/status")
def cad_ifc_status():
    return {"status": "ok", "ifc_version": "IFC4", "xdata_app": "FUNDI"}


def attach_fundi_xdata(msp, xdata: dict) -> None:
    """
    Attach FUNDI XDATA provenance to a modelspace.
    Stamps a zero-length sentinel LINE with provenance strings.
    xdata keys: template_id, drawing_id, tender_id, sha, page,
                built_from_rev, source.
    """
    doc = msp.doc
    if "FUNDI" not in doc.appids:
        doc.appids.new("FUNDI")
    line = msp.add_line((0, 0), (0, 0))
    line.set_xdata(
        "FUNDI",
        [
            (1000, f"template_id:{xdata.get('template_id', '')}"),
            (1000, f"drawing_id:{xdata.get('drawing_id', '')}"),
            (1000, f"tender_id:{xdata.get('tender_id', '')}"),
            (1000, f"sha:{xdata.get('sha', '')}"),
            (1000, f"page:{xdata.get('page', '')}"),
            (1000, f"built_from_rev:{xdata.get('built_from_rev', '')}"),
            (1000, f"source:{xdata.get('source', 'PPIP')}"),
        ],
    )
