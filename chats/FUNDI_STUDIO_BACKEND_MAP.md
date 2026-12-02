# FUNDI STUDIO — BACKEND ARCHITECTURE MAP

> Cross-reference: [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md)

## 1. Entry Points & Runtime

- **Active Backend Entry Point**: `src/Backend/main.py` (`FastAPI(title="Fundi API", version="2.0.0")`), run via `uvicorn main:app` on `FUNDI_HOST` (default `127.0.0.1`) and `FUNDI_PORT` (default `8001`).
- **Legacy Root Stub**: `main.py` at repository root is an unrelated 27-line Flask stub (`@app.route('/calculate')`) — **LEGACY / UNUSED**.
- **CORS & Auth**: `CORSMiddleware` allows `allow_origins=["*"]`, `allow_credentials=False`. **No authentication or authorization middleware exists** (`src/Backend/main.py:20-28, 558`).
- **Static File Serving**:
  - `/uploads/{filename}` and `/static_uploads` -> `src/Backend/calculations/Atomationmodels/arch_pro/uploads`
  - `/generated/{filename}` and `/static_generated` -> `src/Backend/calculations/Atomationmodels/arch_pro/generated`
  - `public/cad` and `public/ifc` managed by `src/Backend/cad_ifc/store.py` (served via `/api/cad-ifc/file/{model_id}.{ext}` and CRA static `public/`).
  - `/tmp/fundi_drawings` (`FUNDI_UPLOAD_DIR`) used by `drawing_intelligence/router.py:27`.

## 2. Mounted Routers Inventory (`src/Backend/main.py`)

| Prefix | Router Module | Purpose | Frontend Caller | Status |
|---|---|---|---|---|
| `/` `/health` `/db-status` | `main.py:117-162` | Health & DB pool check | `RightSidebar.jsx:21, 143` | `VERIFIED` |
| `/api/projects` | `Databases/project_router.py` | Project, revision, takeoff CRUD | `StructuralWorkspace.jsx`, `StructuralWelcomeScreen.jsx`, `persistence-layer/projects.js` | `VERIFIED` |
| `/api/cad-ifc` | `cad_ifc/router.py` (try/except guarded) | Units, generators, `/draw`, `/render`, `/generate`, `/model`, `/links`, `/entities`, `/reconcile`, `/export-structural-dxf`, `/analysis`, `/analysis/orchestrate`, `/analysis/capabilities`, `/analysis/engine`, `/file/*` | `InteropWorkbench`, `TemplateLibrary`, `StructuralWorkspace`, `useAnalysisEngine`, `toolRegistry.js` | `VERIFIED` (with `OpenSeesAdapter` bug) |
| `/api/drawing` | `drawing_intelligence/router.py` | Upload, ingest, spatial, review, structural-proposals, qs-measurements | `DrawingImportScreen.jsx` | `VERIFIED` |
| `/api/electrical` | `electrical_intelligence/router.py` | Deterministic device placement & circuits | `DrawingImportScreen.jsx` (`ElectricalApp`) | `VERIFIED` |
| `/api/templates` | `FundiStudio-template-library/.../api/templates.py` | External template library API (sys.path injection) | `public/template-library.html` iframe | `PARTIALLY VERIFIED` |
| `/drawings` | `calculations/drawings/drawing_api.py` | Legacy Konva AutoCAD Clone backend (835 lines) | None active (`cad_drawing.jsx` retired from routes) | `LEGACY` |
| `/api/export-dxf`, `/api/export-wall-dxf`, `/api/export-foundation-dxf` | `main.py:386-434` | Direct DXF export endpoints | RC Beam, Wall, Foundation modules | `PARTIALLY VERIFIED` |
| `/api/framed`, `/api/framed_full`, `/api/automated_design` | `calculations/tall_framed/{New_frame,tall_framed_backend,full_building_analysis,automated_design}.py` | Framed & Tall building analysis/design | `eurocode_structural_app.jsx` (Note: `useAnalysisEngine.js:83` calls `/framed_tall/analyze` which does NOT exist!) | `PARTIALLY VERIFIED` |
| `/eurocode_beam`, `/beam_analysis`, `/column_interaction`, `/foundation_bakend`, `/slab_backend`, `/BS_walls`, `/eurocode_walls`, `/retaining_*`, `/stair_*` | `calculations/{Beams,Columns,Foundations,Slabs,Walls,Retaining,Stairs}/*` | Individual RC member design | `ReinforcedConcrete/*` | `PARTIALLY VERIFIED` |
| `/steel_backend`, `/connections_backend`, `steel_structure_analysis`, `steel_structure_design`, `steel_design_backend_v2` | `calculations/steel_design/*` | Steel member/frame/connection design | `SteelDesign/*` | `PARTIALLY VERIFIED` |
| `/timber_router`, `/masonry_router` | `calculations/{timber_design,masonry}/*` | Timber & Masonry design | `TimberUI`, `MasonryUI` | `PARTIALLY VERIFIED` |
| `/qs_router` + 13 takeoff routers | `calculations/takeoff/*` | Quantity takeoff calculators | `takeoff2/*` (`/qs_router` has no caller & typo bug at `Qs.py:142-168`; 6 frontend callers have broken `"${API_BASE}"` quotes) | `PARTIALLY VERIFIED` / `DISCONNECTED` |
| `/surveying_router`, `/earthworks`, `/monitoring_router`, `soil_router`, `geoid_api`, `rail_router`, `utilities` | `calculations/surveying/*`, `SoilMechanics/*` | Surveying & Geotech | `Surveying/*`, `Soil_mechanics/*` | `PARTIALLY VERIFIED` |
| **Commented Out**: `/qwen_model`, `/arch_pro`, `/electrical_plumbing_takeoff`, `/yolo`, `/opencv`, `/phi_model` | `calculations/Atomationmodels/*` | AI/CV/LLM endpoints | Still called by `engineering_appp.jsx:152` (`/qwen_model/generate_stream`) and 6 `takeoff2` files (`/arch_pro/*`) | `DISCONNECTED` (404) |

## 3. Structural Solvers & Subprocess Isolation

- **Multi-Solver Orchestrator (`src/Backend/cad_ifc/solver_orchestrator.py`)**:
  - Supports `anaStruct` (`1.7.1`, 2D frames/trusses), `PyNiteFEA` (`3.2.1`, 2D/3D elastic + P-Delta + plates), and `OpenSeesPy` (subprocess).
  - **Defect**: `OpenSeesAdapter.solve` (`solver_orchestrator.py:787-797`) references non-existent `analysis3d.NodalLoad3D` and passes `loads=` to `AnalysisInput3D` instead of `cases=[LoadCase3D(...)]`.
  - **Defect**: Output schema is `fundi.orchestrated.analysis/1` without `sign_convention`, which causes `unwrapAnalysisResults` in `src/analysis/viewModel3D.mjs:612` to throw.
- **OpenSeesPy Subprocess (`src/Backend/cad_ifc/analysis.py` & `analysis3d.py`)**:
  - Runs in isolated Python 3.12 environment (`.venv-opensees`) via `run_opensees.py` for BSD-2/commercial licensing isolation (`solver_adapter.py:6-12`).
  - Returns `fundi.analysis.results/1` with explicit `units` and `sign_convention`.

## 4. Database & Persistence

- **Primary ORM (`src/Backend/Databases/config.py`)**:
  - Defaults to `sqlite:///./fundi_studio.db` when `DATABASE_URL` is unset (Docker sets `postgresql://postgres:postgres@db:5432/services_db`).
  - `init_db()` (`config.py:83-92`) registers `Databases.project_models` (`fundi_projects`, `fundi_model_revisions`, `fundi_qs_takeoffs`, `fundi_design_records`). Legacy `Databases.models` (PostgreSQL `UUID`/`JSONB` tables for surveying) is skipped on SQLite!
- **Alembic (`src/Backend/alembic.ini`)**: Points to `sqlite:///./fundi_studio.db`.
- **Separate SQLite DBs**:
  1. `src/Backend/cad_ifc/data/fundi_cad_ifc.sqlite` (`cad_ifc/mapping.py`): Stores `fundi_models`, `fundi_drawings`, `fundi_artifacts`, `fundi_element_links`, `fundi_entity_links`.
  2. `soil_mechanics.db`: Geotechnical database.
