from fastapi import FastAPI, Depends, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
import uvicorn
import os
from pathlib import Path

# Database imports
from Databases import init_db, check_db_connection, get_db

app = FastAPI(
    title="Fundi API",
    description="Comprehensive engineering calculations with database persistence",
    version="2.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    # No cookie or HTTP-auth credentials are used by any Fundi frontend, and the
    # CORS specification forbids a wildcard origin together with credentials.
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

try:
    from qs.response_normalizer import QSResponseNormalizerMiddleware
    app.add_middleware(QSResponseNormalizerMiddleware)
    print("[OK] QSResponseNormalizerMiddleware mounted")
except Exception as _qs_mw_err:
    print(f"[ERROR] QSResponseNormalizerMiddleware failed: {_qs_mw_err}")

@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    import json
    body = await request.body()
    try:
        body_str = body.decode()
        body_json = json.loads(body_str)
    except:
        body_json = str(body)
    
    print("\n" + "!"*60)
    print("VALIDATION ERROR (422)")
    print(f"Path: {request.url.path}")
    print(f"Errors: {exc.errors()}")
    print(f"Body: {body_json}")
    print("!"*60 + "\n")
    
    return JSONResponse(
        status_code=422,
        content={"detail": exc.errors(), "body": body_json},
    )

# Static files and generated artefacts belong in the writable user data directory
# when running from an installed desktop bundle.
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.getenv("FUNDI_DATA_DIR", BASE_DIR / "data")).expanduser()
DATA_DIR.mkdir(parents=True, exist_ok=True)
ARCH_PRO_DIR = BASE_DIR / "calculations" / "Atomationmodels" / "arch_pro"
UPLOADS_DIR = DATA_DIR / "uploads"
GENERATED_DIR = DATA_DIR / "generated"

# Ensure directories exist
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
GENERATED_DIR.mkdir(parents=True, exist_ok=True)

# Manual serving with logging/CORS
@app.get("/uploads/{filename}", tags=["Static"])
async def serve_upload(filename: str):
    file_path = UPLOADS_DIR / filename
    print(f" Serving upload: {file_path}")
    if not file_path.exists():
        print(f" File not found: {file_path}")
        return {"error": "File not found"}
    return FileResponse(file_path, headers={"Access-Control-Allow-Origin": "*"})

@app.get("/generated/{filename}", tags=["Static"])
async def serve_generated(filename: str):
    file_path = GENERATED_DIR / filename
    print(f" Serving generated: {file_path}")
    if not file_path.exists():
        print(f" File not found: {file_path}")
        return {"error": "File not found"}
    return FileResponse(file_path, headers={"Access-Control-Allow-Origin": "*"})

# Optional: keep StaticFiles as fallback
app.mount("/static_uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads_static")
app.mount("/static_generated", StaticFiles(directory=str(GENERATED_DIR)), name="generated_static")


# Database initialization on startup
@app.on_event("startup")
async def startup_event():
    """Initialize database on application startup"""
    print("\n" + "="*60)
    print("Starting Fundi API")
    print("="*60)
    print(f" UPLOADS DIR: {UPLOADS_DIR}")
    print(f" GENERATED DIR: {GENERATED_DIR}")
    print("="*60)
    
    # Check database connection
    success, message = check_db_connection()
    if success:
        print(f"DB: {message}")
        try:
            init_db()
            print("DB: Database initialized successfully")
        except Exception as e:
            print(f"DB: Database initialization warning: {str(e)}")
    else:
        print(f"DB: {message}")

    try:
        from models.database import engine as template_engine
        from models.template import run_migrations as migrate_template_tables

        migrate_template_tables(template_engine)
        print("[OK] Template library database initialized")
    except Exception as template_db_error:
        print(f"[ERROR] Template library database initialization failed: {template_db_error}")
    
    # Preload AI Models (Optional/Background)
    # print("Preloading AI Models in background...")
    # asyncio.create_task(asyncio.to_thread(preload_model))
    
    print("="*60 + "\n")


# Health check endpoints
@app.get("/", tags=["Health"])
async def root():
    """Root endpoint with API information"""
    return {
        "message": "Fundi API",
        "version": "2.0.0",
        "status": "running",
        "features": [
            "Surveying calculations",
            "Quantity surveying",
            "Steel design",
            "RC design (beams, columns, foundations, slabs, walls, stairs, retaining)",
            "Database persistence"
        ]
    }


@app.get("/health", tags=["Health"])
async def health_check():
    """Health check endpoint"""
    db_success, db_message = check_db_connection()
    return {
        "status": "healthy",
        "database": {
            "connected": db_success,
            "message": db_message
        }
    }


@app.get("/db-status", tags=["Health"])
async def database_status(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        return {
            "status": "connected",
            "message": "Database is operational",
            "connection_pool": {
                "size": db.bind.pool.size(),
                "checked_in": db.bind.pool.checkedin(),
                "checked_out": db.bind.pool.checkedout(),
                "overflow": db.bind.pool.overflow()
            }
        }
    except Exception as e:
        return {"status": "error", "message": str(e)}

######## Timber #######
from calculations.timber_design.timber_api import router as timber_router

app.include_router(timber_router, prefix="/timber_router", tags=["timber_router"])

######## Timber #######

######## Masonry ########

from calculations.masonry.masonry_api import router as masonry_router

app.include_router(masonry_router, prefix="/masonry_router", tags=["masonry_router"])

######## Masonry ########   

#######  Surveying #####

from calculations.surveying.surveying_backend import router as surveying_backend_router
from calculations.surveying.Erathworks.eartworks_backend import router as earthworks_router
from calculations.surveying.setting_out_construction.router import router as setting_out_router
from calculations.surveying.Contouring import router as contouring_router
from calculations.surveying.Monitoring_Deformation.monitoring_backend import router as monitoring_router

app.include_router(
    surveying_backend_router, prefix="/surveying_router", tags=["surveying_router"]
)
app.include_router(
    earthworks_router, prefix="/earthworks", tags=["earthworks"]
)
app.include_router(
    setting_out_router, prefix="/surveying_alignment", tags=["Surveying & Setting Out"]
)
app.include_router(
    contouring_router, prefix="/surveying_terrain", tags=["Terrain Modeler"]
)
app.include_router(
    monitoring_router, prefix="/monitoring_router", tags=["Deformation & Monitoring"]
)

from calculations.SoilMechanics.soil_router import router as soil_mechanics_router
app.include_router(soil_mechanics_router)

from calculations.surveying.Geoid_model.geoid_api import router as geoid_router
app.include_router(geoid_router)

from calculations.surveying.Road_railway.rail_router import router as rail_router
app.include_router(rail_router)

from calculations.surveying.Utilities.utilities import router as utilities_router
app.include_router(utilities_router)

####### Quantity Surveying  #############

from calculations.takeoff.Qs import router as QuantitySurvey_backend_router
from calculations.takeoff.ManholesBackend import router as ManholesRouter
from calculations.takeoff.ExternalWorksBackend import router as ExternalWorksRouter
from calculations.takeoff.RoofBackend import router as RoofWorksRouter
from calculations.takeoff.septic_tank import router as septicRouter
from calculations.takeoff.swiming_pool import router as swimming_pool_router
from calculations.takeoff.Basement import router as basement_router
from calculations.takeoff.Door_window import router as Door_window_router
from calculations.takeoff.underground_tank_router import (
    router as underground_tank_router,
)
from calculations.takeoff.enhanced_stairs import router as stairs_router
from calculations.takeoff.internal_finishes import router as internal_finishes_router
from calculations.takeoff.Superstructure_takeoff import router as superstructure_router
from calculations.takeoff.superstructure import router as rc_superstructure_router
from calculations.takeoff.substructure import router as rc_substructure_router
#from calculations.takeoff.main import router as architectural_router



app.include_router(
    QuantitySurvey_backend_router, prefix="/qs_router", tags=["qs_router"]
)
app.include_router(ManholesRouter, prefix="/manholes_router", tags=["manholes_router"])
app.include_router(
    ExternalWorksRouter, prefix="/external_works", tags=["manholes_router"]
)
app.include_router(RoofWorksRouter, prefix="/roof_router", tags=["roof_router"])
app.include_router(septicRouter, prefix="/septicRouter", tags=["septic_Router"])
app.include_router(
    swimming_pool_router, prefix="/swimming_pool_router", tags=["swimming_pool_router"]
)
app.include_router(basement_router, prefix="/basement_router", tags=["basement_router"])
app.include_router(
    Door_window_router, prefix="/Door_window_router", tags=["Door_windowrouter"]
)
app.include_router(
    underground_tank_router,
    prefix="/underground_tank_router",
    tags=["underground_tank_router"],
)

app.include_router(stairs_router, prefix="/stairs_router", tags=["stairs_router"])
app.include_router(
    internal_finishes_router,
    prefix="/internal_finishes_router",
    tags=["internal_finishes_router"],
)
app.include_router(superstructure_router, prefix="/superstructure_router", tags=["superstructure_router"])
app.include_router(rc_superstructure_router, prefix="/rc_superstructure_router", tags=["rc_superstructure_router"])
app.include_router(rc_substructure_router, prefix="/rc_substructure_router", tags=["rc_substructure_router"])
#app.include_router(architectural_router, prefix="/architectural_router", tags=["architectural_router"])

####### CAD / BIM / IFC interoperability #############
# Optional integration: mounted only if the module imports cleanly, so a missing
# IfcOpenShell or ezdxf cannot stop the rest of the backend from starting.
# Endpoints: /api/cad-ifc/{units,health,model,links,export,file}
try:
    from cad_ifc.router import router as cad_ifc_router

    app.include_router(cad_ifc_router, prefix="/api/cad-ifc", tags=["cad_ifc"])
    print("[cad_ifc] router mounted at /api/cad-ifc")
except Exception as _cad_ifc_import_error:  # pragma: no cover - environment specific
    print(f"[cad_ifc] router NOT mounted: {_cad_ifc_import_error}")

## ##############   Ai Models  ##############

##Ai models
# from calculations.Atomationmodels.yolomodel import router as yolo_model_router
#from calculations.Atomationmodels.arch_pro.opencvmodel import router as open_cv_model_router
# from calculations.Atomationmodels.phi_vision import router as phi_model_router
from calculations.Atomationmodels.qwen_3_vl_4B import router as qwen_model_router
#from calculations.Atomationmodels.arch_pro.yolo_cv import router as architectural_automation_router
from calculations.takeoff.electrical_plumbing_takeoff import router as electrical_plumbing_takeoff_router

app.include_router(qwen_model_router, prefix="/qwen_model", tags=["qwen_model_router"])
#app.include_router(architectural_automation_router, prefix="/arch_pro", tags=["architectural_automation"])
app.include_router(electrical_plumbing_takeoff_router, prefix="/electrical_plumbing_takeoff", tags=["electrical_plumbing_takeoff"])

# app.include_router(yolo_model_router, prefix="/yolo", tags=["Yolo_model"])
#app.include_router(open_cv_model_router, prefix="/opencv", tags=["OpenCv_model"])
# app.include_router(phi_model_router, prefix="/phi_model", tags=["phi_model_router"])

################## Steel ###########################

from calculations.steel_design.connections_api import router as connections_router
from calculations.steel_design.steel_design_backend import (
    router as stell_backend_router,
)
from calculations.steel_design.steel_structure_analysis import router as steel_structure_analysis_router
from calculations.steel_design.steel_structure_design import router as steel_structure_design_router
from calculations.steel_design.steel_design_backend_v2 import router as steel_backend_v2_router


app.include_router(
    connections_router, prefix="/connections_backend", tags=["connections_router"]
)

app.include_router(stell_backend_router, prefix="/steel_backend", tags=["steel_router"])

app.include_router(steel_structure_analysis_router, tags=["steel_structure_analysis"])
app.include_router(steel_structure_design_router, tags=["steel_structure_design"])
app.include_router(steel_backend_v2_router, tags=["steel_router_v2"])


#########################################   R . C ###########################

##beams
# from calculations.Beams.BeamDesignApi import router as beam_design_router
from calculations.Beams.main_beam_api import router as beam_analysis_router

# from calculations.Beams.threemain import router as three_mom_analysis_router

# from calculations.Beams.BeamRecordsApi import router as beam_record_router

##columns
# from calculations.Columns.ColumnDesignAPI import router as column_design_router
from calculations.Columns.Interactio import router as column_interaction_router

##foundations
# from calculations.Foundations.FundationsApi import router as foundation_design_router
from calculations.Foundations.New_foundation import (
    router as foundation_backend_router,
)

##slabs
# from calculations.Slabs.SlabApi import router as slab_design_router
from calculations.Slabs.enhanced_slab_backend import router as slab_backend_router


##retaining
from calculations.Retaining.eurocode_backend import router as retaining_eurocode_router
from calculations.Retaining.retaining_backend import router as retaining_backend_router
from calculations.Retaining.New_retaining import router as retaining_bs_router


##stairs
# from calculations.Stairs.StairsApi import router as stairs_design_router
from calculations.Stairs.rc_stair_backend import router as stairs_backend_router
from calculations.Stairs.eurocode_backend import router as stairs_euro_backend_router


##walls
from calculations.Walls.eurocode_wall import router as walls_eurodesign_router
from calculations.Walls.New_wall import router as walls_bsdesign_router


##beam
# app.include_router(beam_design_router, prefix="/beam", tags=["Beam_designs"])
# Expose beam analysis routes exactly as declared in `calculations.Beams.main_beam_api`
# This module's router defines paths like `/three_analysis/...` and
# `/moment_distribution/...`, so include it without adding an extra prefix.
app.include_router(beam_analysis_router)
# Also expose the same routes under /beam_analysis for frontend compatibility
app.include_router(beam_analysis_router, prefix="/beam_analysis")
#     three_mom_analysis_router, prefix="/three_analysis", tags=["three_analysis"]
# )

from calculations.Beams.main_eurocode import router as eurocode_beam_router
app.include_router(eurocode_beam_router, prefix="/eurocode_beam", tags=["Eurocode_Beam"])

# AutoCAD Export Endpoints
from fastapi import Request
from fastapi.responses import Response
from calculations.Beams.autocad_drawer import generate_beam_dxf
from calculations.Walls.autocad_wall_generator import generate_wall_dxf
from calculations.Foundations.Foundation_autocad_generator import (
    generate_pad_foundation_dxf,
    generate_pile_cap_dxf,
    generate_strip_foundation_dxf,
    generate_raft_foundation_dxf
)

@app.post("/api/export-dxf", tags=["Export"])
async def export_dxf(request: Request):
    data = await request.json()
    dxf_content = generate_beam_dxf(data)
    
    filename = f"beam_{data.get('beam_type', 'design')}.dxf"
    
    return Response(
        content=dxf_content, 
        media_type="application/dxf", 
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )

@app.post("/api/export-wall-dxf", tags=["Export"])
async def export_wall_dxf(request: Request):
    data = await request.json()
    dxf_content = generate_wall_dxf(data)
    
    filename = f"wall_{data.get('wall_type', 'design')}.dxf"
    
    return Response(
        content=dxf_content, 
        media_type="application/dxf", 
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )

@app.post("/api/export-foundation-dxf", tags=["Export"])
async def export_foundation_dxf(request: Request):
    data = await request.json()
    foundation_type = data.get("foundation_type", "pad")
    
    if foundation_type == "pad":
        dxf_content = generate_pad_foundation_dxf(data)
    elif foundation_type == "pilecap":
        dxf_content = generate_pile_cap_dxf(data)
    elif foundation_type == "strip":
        dxf_content = generate_strip_foundation_dxf(data)
    elif foundation_type == "raft":
        dxf_content = generate_raft_foundation_dxf(data)
    else:
        dxf_content = generate_pad_foundation_dxf(data)
        
    filename = f"foundation_{foundation_type}.dxf"
    
    return Response(
        content=dxf_content, 
        media_type="application/dxf", 
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )

####Foundation
# app.include_router(beam_record_router, prefix="/beam_records", tags=["Beam_records"])
# app.include_router(
#     foundation_design_router, prefix="/foundation", tags=["Foundation_designs"]
# )
app.include_router(
    foundation_backend_router, prefix="/foundation_bakend", tags=["Foundation_backend"]
)

###walls
app.include_router(walls_bsdesign_router, prefix="/BS_walls", tags=["walls_designs"])
app.include_router(
    walls_eurodesign_router, prefix="/eurocode_walls", tags=["walls_designs"]
)



##retaining
app.include_router(
    retaining_eurocode_router, prefix="/retaining_eurocode", tags=["retaining_designs"]
)
app.include_router(
    retaining_backend_router, prefix="/retaining_backend", tags=["retaining_backend"]
)
app.include_router(
    retaining_bs_router, prefix="/retaining_bs", tags=["retaining_designs_new"]
)

# Framed/Tall Buildings
# Framed/Tall Buildings
from calculations.tall_framed.New_frame import router as tall_framed_router
from calculations.tall_framed.tall_framed_backend import router as legacy_frame_router

app.include_router(tall_framed_router, prefix="/api/framed", tags=["tall_framed_buildings"])
app.include_router(legacy_frame_router, prefix="/api/framed", tags=["legacy_frame_analysis"])

from calculations.tall_framed.full_building_analysis import router as full_analysis_router
app.include_router(full_analysis_router, prefix="/api/framed_full", tags=["full_building_analysis"])

from calculations.tall_framed.automated_design import router as automated_design_router
app.include_router(automated_design_router, prefix="/api/automated_design", tags=["automated_design"])


##stairs
# app.include_router(stairs_design_router, prefix="/stairs", tags=["stairs_designs"])
app.include_router(
    stairs_backend_router, prefix="/stair_backend", tags=["stairs__backend"]
)
app.include_router(
    stairs_euro_backend_router,
    prefix="/stair_euro_backend",
    tags=["stairs_euro_backend"],
)


##column
# app.include_router(column_design_router, prefix="/column", tags=["Column_designs"])
app.include_router(
    column_interaction_router, prefix="/column_interaction", tags=["Column_interaction"]
)
# app.include_router(column_design_router, prefix="/column", tags=["Column_designs"])

##slabs
# app.include_router(slab_design_router, prefix="/slabs", tags=["slabs_designs"])
app.include_router(slab_backend_router, prefix="/slab_backend", tags=["slabs_backend"])

##################################


###################   Drawers ########################

from calculations.drawings.drawing_api import router as cad_drawer

app.include_router(cad_drawer)

###################   Drawers ########################

################### Project & Model Persistence ########################
try:
    from Databases.project_router import router as project_router
    app.include_router(project_router, prefix="/api/projects", tags=["projects"])
    print("[projects] router mounted at /api/projects")
except Exception as _proj_err:
    print(f"[projects] router NOT mounted: {_proj_err}")
################### Project & Model Persistence ########################

################### Template Library ########################
try:
    import sys
    _template_backend = str(BASE_DIR.parent / "FundiStudio-template-library" / "FundiStudio" / "src" / "Backend")
    if _template_backend not in sys.path:
        sys.path.insert(0, _template_backend)
    from api.templates import router as templates_router
    app.include_router(templates_router, prefix="/api/templates", tags=["templates"])
    print("[templates] router mounted at /api/templates")
except Exception as _tmpl_err:
    print(f"[templates] router NOT mounted: {_tmpl_err}")
################### Drawing & Electrical Intelligence ########################
try:
    from drawing_intelligence.router import router as drawing_intel_router
    app.include_router(drawing_intel_router)
    print("[drawing_intelligence] router mounted at /api/drawing")
except Exception as _di_err:
    print(f"[drawing_intelligence] router NOT mounted: {_di_err}")

try:
    from electrical_intelligence.router import router as electrical_intel_router
    app.include_router(electrical_intel_router)
    print("[electrical_intelligence] router mounted at /api/electrical")
except Exception as _ei_err:
    print(f"[electrical_intelligence] router NOT mounted: {_ei_err}")
################### Drawing & Electrical Intelligence ########################

################### CAD Intelligence (Fundi Pulse) ########################
try:
    from cad_intelligence.api.router import router as cad_intelligence_router
    from cad_intelligence.api.job_store import JobStore
    _cad_job_store = JobStore()
    app.state.cad_job_store = _cad_job_store
    app.include_router(cad_intelligence_router, prefix="/api/cad-intelligence", tags=["CAD Intelligence"])
    print("[OK] cad_intelligence router mounted")
except Exception as e:
    print(f"[ERROR] cad_intelligence router failed: {e}")
################### CAD Intelligence (Fundi Pulse) ########################

################### QS Health & Auto-Takeoff ########################
try:
    from qs.health_checker import QSHealthChecker
    from qs.dxf_takeoff_router import router as qs_takeoff_router

    @app.get("/api/qs/health", tags=["QS Health"])
    async def qs_health_check():
        return QSHealthChecker().run_all()

    app.include_router(qs_takeoff_router, prefix="/api/qs", tags=["QS Auto-Takeoff"])
    print("[OK] qs auto-takeoff & health mounted")
except Exception as _qs_err:
    print(f"[ERROR] qs auto-takeoff failed: {_qs_err}")
################### QS Health & Auto-Takeoff ########################

################### Structure Builder Pipeline ########################
try:
    from structure.router import router as structure_router
    app.include_router(structure_router, prefix="/api/structure", tags=["Structure Builder"])
    print("[OK] structure router mounted")
except Exception as _struct_err:
    print(f"[ERROR] structure router failed: {_struct_err}")
################### Structure Builder Pipeline ########################

################### BIM Engine Routers (dxf_import + cad_gen_bim) ###########
import sys as _sys
import api as _api_pkg
if str(BASE_DIR) not in _sys.path or _sys.path[0] != str(BASE_DIR):
    _sys.path.insert(0, str(BASE_DIR))
_backend_api_dir = str(BASE_DIR / "api")
if _backend_api_dir not in _api_pkg.__path__:
    _api_pkg.__path__.insert(0, _backend_api_dir)

try:
    from api.routers.dxf_import import router as dxf_import_router
    from api.routers.cad_gen_bim import router as cad_gen_bim_router
    app.include_router(dxf_import_router)
    app.include_router(cad_gen_bim_router)
    print("[OK] dxf_import & cad_gen_bim routers mounted")
except Exception as _bim_err:
    print(f"[ERROR] BIM routers failed: {_bim_err}")
################### BIM Engine Routers ########################

################### BIM Document Compiler ########################
try:
    from documents.router import router as documents_router
    app.include_router(documents_router, prefix="/api/documents", tags=["BIM Documents"])
    print("[OK] documents router mounted")
except Exception as _doc_err:
    print(f"[ERROR] documents router failed: {_doc_err}")

################### BIM Views & Engineering Routers (fail loud) #############
from api.routers.bim_import import router as bim_import_router
from api.routers.sync_canvas import router as sync_canvas_router
from api.routers.place_block import router as place_block_router
from api.routers.check_model import router as check_model_router
from api.routers.bim_assistant import router as bim_assistant_router
from api.routers.bim_structural_sync import router as bim_structural_sync_router
from api.routers.bim_view_svg import router as bim_view_svg_router
from api.routers.export_layout import router as export_layout_router
from api.routers.qs_sync import router as qs_sync_router
from bim.elevation_route import router as elevation_router
from bim.interior_elevation_route import router as interior_elevation_router
from bim.details.routes import router as details_router
from bim.routes_cut_section import build_router as build_cut_section_router
from bim.boq.router import create_full_boq_router
from bim_collab import install as install_bim_collab

app.include_router(bim_import_router)
app.include_router(sync_canvas_router)
app.include_router(place_block_router)
app.include_router(check_model_router)
app.include_router(bim_assistant_router)

# Wire BIM assistant model source to project persistence (returns empty data if project has no revision yet)
try:
    from api.routers.bim_assistant import configure_model_source as _configure_bim_source
    from Databases.config import SessionLocal as _BimSessionLocal
    from Databases.project_models import EngineeringModelRevision as _EngRev, QsTakeoffRecord as _QsRec

    class _SqlBimModelSource:
        def _latest_doc(self, project_id: str) -> dict:
            db = _BimSessionLocal()
            try:
                rev = (
                    db.query(_EngRev)
                    .filter(_EngRev.project_id == project_id)
                    .order_by(_EngRev.revision_index.desc())
                    .first()
                )
                return dict(rev.document_json or {}) if rev and isinstance(rev.document_json, dict) else {}
            finally:
                db.close()

        async def entities(self, project_id: str) -> list[dict]:
            return list(self._latest_doc(project_id).get("entities", []))

        async def rebar_schedule(self, project_id: str) -> list[dict]:
            return list(self._latest_doc(project_id).get("rebar_schedule", []))

        async def rooms(self, project_id: str) -> list[dict]:
            return list(self._latest_doc(project_id).get("rooms", []))

        async def check_model(self, project_id: str) -> dict:
            return dict(self._latest_doc(project_id).get("check_model", {}))

        async def full_boq(self, project_id: str) -> dict:
            return await self.cached_boq(project_id) or {"sections": []}

        async def cached_boq(self, project_id: str) -> dict | None:
            db = _BimSessionLocal()
            try:
                rec = (
                    db.query(_QsRec)
                    .filter(_QsRec.project_id == project_id)
                    .order_by(_QsRec.created_at.desc())
                    .first()
                )
                if rec and isinstance(rec.boq_json, dict):
                    return rec.boq_json
                return None
            finally:
                db.close()

    _configure_bim_source(lambda _project_id, _req: _SqlBimModelSource())
    print("[OK] BIM assistant model source configured")
except Exception as _bim_src_err:
    print(f"[ERROR] BIM assistant model source config failed: {_bim_src_err}")

# Remote AI Model Discovery, Local RAG Knowledge, and Authenticated Template Ingestion
from api.routers.model_discovery import router as model_discovery_router
from api.routers.rag import router as rag_router
from api.routers.template_ingest import router as template_ingest_router

app.include_router(model_discovery_router)
app.include_router(rag_router)
app.include_router(template_ingest_router)
print("[OK] model_discovery, rag, and template_ingest routers mounted")
app.include_router(bim_structural_sync_router)
app.include_router(bim_view_svg_router)
app.include_router(export_layout_router)
app.include_router(qs_sync_router)
app.include_router(elevation_router)
app.include_router(interior_elevation_router)
app.include_router(details_router)
def _unwired_cut_section_entities(_project_id: str):
    from fastapi import HTTPException
    raise HTTPException(status_code=501, detail="Project entity store is not wired to /api/bim/cut-section yet")


def _unwired_boq_repo():
    from fastapi import HTTPException
    raise HTTPException(status_code=501, detail="Project entity repository is not wired to /api/bim/full-boq yet")


app.include_router(build_cut_section_router(load_entities=_unwired_cut_section_entities))
app.include_router(create_full_boq_router(get_repo=_unwired_boq_repo))
install_bim_collab(app)
print("[OK] All BIM ENG 1-20 routers mounted")
################### BIM Views & Engineering Routers ########################


if __name__ == "__main__":
    # Host and port are environment-configurable so the same code serves:
    #
    #   * desktop development          FUNDI_HOST unset  -> 127.0.0.1 (loopback only)
    #   * a phone/tablet on the LAN    FUNDI_HOST=0.0.0.0 -> reachable from the network
    #   * a non-default port           FUNDI_PORT=8010
    #
    # The default stays loopback on purpose: binding every interface by default
    # exposes an unauthenticated engineering API to the whole network.
    _host = os.environ.get("FUNDI_HOST", "127.0.0.1")
    _port = int(os.environ.get("FUNDI_PORT", "8001"))
    _loopback = _host in {"127.0.0.1", "localhost", "::1"}
    print(f"[fundi] CAD/IFC health: http://{_host}:{_port}/api/cad-ifc/health")
    if not _loopback:
        print(
            f"[fundi] WARNING: binding {_host}:{_port} exposes this API to the network. "
            "Use it only on a trusted LAN and stop the server when finished."
        )
    uvicorn.run("main:app", host=_host, port=_port, reload=True)
