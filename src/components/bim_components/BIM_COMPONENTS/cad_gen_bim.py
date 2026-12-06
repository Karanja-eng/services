# /api/routers/cad_gen_bim.py
# Thin wrappers around the standalone Cad_Generator engines not yet in TemplateAPI.
# Register in the FastAPI app with:  app.include_router(cad_gen_bim.router)

import os
import re
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'Cad_Generator'))

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

router = APIRouter(prefix="/api/cad-gen", tags=["cad-gen-bim"])

DXF_MEDIA_TYPE = 'application/dxf'
_SAFE_TYPE = re.compile(r'^[A-Za-z0-9_\-]+$')

SANITATION_UNITS = [
    'inspection_chamber', 'box', 'septic_tank_two_chamber', 'anaerobic_baffled_reactor',
    'soak_pit', 'vip_latrine_pit', 'leach_trench', 'biodigester_fixed_dome',
    'biodigester_deenbandhu', 'biodigester_floating_drum', 'biodigester_tubular_bag',
]


def _check_type(value: str, label: str) -> None:
    if not _SAFE_TYPE.match(value):
        raise HTTPException(400, f"Invalid {label}: {value!r}")


def _run_generator(fn, download_name: str, **kwargs) -> FileResponse:
    """Run a generator into a temp .dxf and return it; the temp file is removed after the response is sent."""
    fd, path = tempfile.mkstemp(suffix='.dxf')
    os.close(fd)

    def _cleanup():
        try:
            os.remove(path)
        except OSError:
            pass

    try:
        fn(output_path=path, **kwargs)
        if not os.path.exists(path) or os.path.getsize(path) == 0:
            raise RuntimeError('generator produced no output')
    except HTTPException:
        _cleanup()
        raise
    except TypeError as e:
        _cleanup()
        raise HTTPException(422, f"Invalid parameters: {e}")
    except (ValueError, KeyError) as e:
        _cleanup()
        raise HTTPException(422, f"Invalid parameters: {e}")
    except Exception as e:
        _cleanup()
        raise HTTPException(500, f"DXF generation failed: {e}")

    return FileResponse(path, media_type=DXF_MEDIA_TYPE, filename=download_name,
                        background=BackgroundTask(_cleanup))


# --- Water Tank ---
@router.post("/water_tank")
def gen_water_tank(params: dict):
    from water_tank_template_project.generate import generate_water_tank
    return _run_generator(generate_water_tank, 'water_tank.dxf', **params)


# --- Sanitation units ---
@router.post("/sanitation/{unit_type}")
def gen_sanitation(unit_type: str, params: dict):
    if unit_type not in SANITATION_UNITS:
        raise HTTPException(400, f"Unknown sanitation unit: {unit_type}")
    from sanitation_cad_source.generate import generate_unit
    return _run_generator(generate_unit, f'{unit_type}.dxf', unit_type=unit_type, **params)


# --- Pavements ---
@router.post("/pavement/{pave_type}")
def gen_pavement(pave_type: str, params: dict):
    _check_type(pave_type, 'pavement type')
    from pavings.generate import generate_pavement
    return _run_generator(generate_pavement, f'pavement_{pave_type}.dxf', pave_type=pave_type, **params)


# --- Civil works ---
@router.post("/civil/{civil_type}")
def gen_civil(civil_type: str, params: dict):
    _check_type(civil_type, 'civil type')
    from civil_works.generate import generate
    return _run_generator(generate, f'{civil_type}.dxf', civil_type=civil_type, **params)


# --- Stairs ---
@router.post("/stair")
def gen_stair(params: dict):
    from stair_dxf.generate import generate_stair
    return _run_generator(generate_stair, 'stair.dxf', **params)
