# Fundi Studio — Implementation Report (2026-11-27)

**Branch:** `feature/cad-bim-ifc-integration`  
**Starting HEAD:** `f582689b88ffafce0676c81ad375840703f884dd` (`m-light cad fixes`)  
**Git Safety:** `.git/index` backed up to `.git/index.bak-20261126`; no destructive Git commands or commits executed.  
**Related Journal:** `chats/2026-11-26-structure-builder-and-drawing-intelligence.md`

---

## 1. Executive Summary

This session completed the deterministic **Drawing Intelligence**, **Electrical Intelligence**, **QS Measurement**, **Solver Adapter**, **Alembic Database Migration**, and **Frontend Drawing Import Integration** across Fundi Studio:

- **No AI/ML/LLM** is used in drawing interpretation — all pipelines use deterministic DXF/PDF/raster parsing, geometry processing, and rule-based classification.
- **NFE Electrical Toolkit** concepts (`units.py`, flood-fill room detection, placement rules) were integrated under **Apache-2.0** attribution (`src/Backend/drawing_intelligence/NOTICE`), excluding Claude/MCP and GPL-3.0 LibreDWG dependencies.
- **OpenSeesPy** remains subprocess-isolated behind `solver_adapter.py` with commercial licensing boundaries documented and a PyNite (MIT) fallback path.
- **No hardcoded `localhost:8000`** — all frontend API calls use `API_BASE` from `src/config/runtime.js` (supporting desktop and Capacitor Android).

---

## 2. Backend Implementations

### 2.1 Deterministic Drawing Intelligence (`src/Backend/drawing_intelligence/`)
- **`__init__.py` & `NOTICE`**: Package initialization and Apache-2.0 attribution for NFE Electrical Toolkit, plus explicit exclusion of GPL-3.0 LibreDWG.
- **`units.py`**: Multi-signal unit detection (`detect_units()`, `UnitsReport`) voting across `$INSUNITS`, plot scale, symbol sizes, label heights, and plan extents, with `needs_calibration` flagging on conflicting signals.
- **`ingestion.py`**: `ingest_drawing()` supporting `.dxf` (`ezdxf`), vector `.pdf` (`fitz` / PyMuPDF), and raster images (`.png`, `.jpg`, `.tif` via `cv2` Canny + HoughLinesP), computing SHA-256 `source_hash` and extracting `RawSheet` / `RawEntity` + `UnitsReport`.
- **`spatial.py`**: `interpret_spatial()` producing `SpatialDocument` with:
  - Double-line wall pairing and thickness-based structural classification (`> 0.15 m`).
  - Raster flood-fill room detection (`PIL` + `scipy.ndimage` + `ConvexHull`) with nearest-text room labelling.
  - Structural grid clustering (`StructuralGrid`) and column detection (`Column`).
- **`classifier.py`**: `classify_entity()` & `classify_sheet()` using layer keywords, block names, and geometric signatures (e.g., `S-COL` / `CIRCLE` → `column`, `grid` → `grid-line`, `door`/`window` blocks) with confidence scores and human-readable evidence.
- **`structural_proposals.py`**: `generate_proposals()` producing `StructuralProposalDocument` (`ProposedColumn`, `ProposedBeam`, `ProposedSlab`, `ProposedSupport`, plus explicit engineering `assumptions` and `warnings`).
- **`qs_measurements.py`**: `measure_from_spatial()` producing `QSMeasurementDocument` following NRM2 rules (gross/net floor area, perimeter, wall lengths, structural vs partition split, gross wall face area).
- **`router.py`**: FastAPI router mounted at `/api/drawing` in `src/Backend/main.py`:
  - `POST /api/drawing/upload`
  - `POST /api/drawing/ingest/{file_id}`
  - `POST /api/drawing/spatial/{file_id}`
  - `GET /api/drawing/review/{file_id}`
  - `POST /api/drawing/structural-proposals/{file_id}`
  - `POST /api/drawing/qs-measurements/{file_id}`

### 2.2 Electrical Intelligence (`src/Backend/electrical_intelligence/`)
- **`__init__.py` & `router.py`**: FastAPI router mounted at `/api/electrical` in `src/Backend/main.py`:
  - `POST /api/electrical/place-devices`: Deterministic BS 7671 / IEC 60364 luminaire, switch, socket outlet, and circuit generation from either an uploaded `file_id` or explicit room polygons, with wet-zone socket omission warnings.

### 2.3 Solver Adapter (`src/Backend/cad_ifc/solver_adapter.py`)
- Unified `AnalysisModel` / `AnalysisResultDocument` interface wrapping:
  - **PyNite** (MIT licence, preferred for commercial builds when installed)
  - **OpenSeesPy** via subprocess-isolated `run_opensees.py` (with commercial redistribution licence notice documented)

### 2.4 Alembic Database Migrations (`src/Backend/`)
- Installed `alembic` in the backend Python environment.
- Created `src/Backend/alembic.ini`, `src/Backend/alembic/env.py`, `src/Backend/alembic/script.py.mako`, and `src/Backend/alembic/versions/0001_initial_project_tables.py` covering `fundi_projects`, `fundi_model_revisions`, `fundi_qs_takeoffs`, and `fundi_design_records`.

---

## 3. Frontend & Mobile Integrations

- **`src/components/interop/DrawingImportScreen.jsx`**: Shared modal workflow for uploading DXF/PDF/image plans, inspecting `UnitsReport` and entity classification summary, and generating `structural`, `electrical`, or `qs` results via `API_BASE`.
- **`src/components/structural-workspace/TopAppBar.jsx` & `StructuralWorkspace.jsx`**: Added `Import Plan` action in the workspace header and mapped imported `columns`, `beams`, and `slabs` directly into `useWorkspaceState` elements (rendered by `ViewportHost` via `Structure3DView`, `StructuralCanvas`, and `CadDxfViewer`).
- **`src/components/electrical/ElectricalApp.jsx`**: Added `Import Plan (NFE)` toolbar button and wired `/api/electrical/place-devices` results into `useElectricalStore` (`elements` and `circuits`).
- **`chats/claude-handoffs/01-structure-builder-workspace-ui.md`**: Architecture handoff specification documented for reference.

---

## 4. Verification Results

| Check | Command | Result |
|---|---|---|
| Drawing & Electrical Intelligence Tests | `python src/Backend/drawing_intelligence/tests/test_drawing_intelligence.py -v` | **3/3 passed** (`test_detect_units_mm`, `test_detect_units_metres`, `test_full_pipeline_dxf`) |
| Project DB Persistence Tests | `python src/Backend/tests/test_projects_db.py` | **6/6 assertions passed** |
| FastAPI Router Mount Check | `python -c "import sys; sys.path.insert(0, 'src/Backend'); import main; ..."` | **393 routes loaded**, `/api/drawing` and `/api/electrical` mounted |
| OpenSeesPy 3D Analysis Baseline | `python test_analysis3d.py` | **14/14 passed** |
| Alembic Migration | `python -m alembic upgrade head && python -m alembic current` | **`0001_initial_project_tables (head)`** |
| Frontend Jest Suite | `$env:CI='true'; .\node_modules\.bin\react-scripts.cmd test --watchAll=false --runInBand --roots src` | **12/12 suites, 148/148 tests passed** |
| ESLint (Modified/Added JSX) | `.\node_modules\.bin\eslint.cmd ...` | **0 errors** (1 pre-existing unused-var warning in `StructuralWorkspace.jsx`) |
| Android Production Build | `$env:CI='false'; npm run build:android` | **Exit 0** |
| Capacitor Android Sync | `npx cap sync android` | **Sync finished in 16.509s** |

---

## 5. Pending / Next Actions
- Perform live end-to-end interaction testing in desktop browser and Android emulator against `start_backend_lan.bat` (uploading DXF/PDF plans into `/structural/workspace` and `/electrical`).
