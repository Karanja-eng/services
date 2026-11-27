# Fundi Studio — Structure Builder Replacement & Drawing Intelligence Journal

**Date:** 2026-11-26  
**Branch:** `feature/cad-bim-ifc-integration`  
**Starting HEAD:** `f582689b88ffafce0676c81ad375840703f884dd` (`m-light cad fixes`)  
**Git Index Safety:** Backed up `.git/index` to `.git/index.bak-20261126` without running any destructive git commands or modifying `.git/index`.

---

## 1. Phase 0 Baseline Inspection
- **NFE Electrical Toolkit (`https://github.com/Nearly-Free-Energy/nfe-electrical-toolkit`):**
  - Cloned into scratch workspace (`scratch/nfe-electrical-toolkit`).
  - Licence: **Apache-2.0** (`LICENSE` verified).
  - Key deterministic modules inspected: `units.py` (multi-signal unit detection), `rooms.py` (raster flood-fill room finder for unclosed plans), `sheets.py` (viewport reconstruction), `placement.py` / `rules.py` (rule-driven device placement), `overlay.py` (reversible overlay).
  - Claude/MCP dependency (`mcp_server.py`) is **excluded** per product requirements; deterministic geometry & rule engine only.
- **Python Environment:** `ezdxf`, `shapely`, `numpy`, `scipy`, `cv2`, `PIL`, `contourpy`, `fitz` (PyMuPDF), `pypdf` all verified `OK` in system Python. `openseespy` and `ifcopenshell` run via `.venv-ifc` / `scripts/analysis/run_opensees.py` (`test_analysis3d.py` 14/14 passing).
- **Existing Structural / Electrical Modules:**
  - `src/Backend/calculations/Atomationmodels/arch_pro/deterministic_cad_extractor.py` (1001 lines, DXF double-line wall & half-edge room extractor).
  - `src/Backend/calculations/tall_framed/automated_design.py` & `full_building_analysis.py` (BS 8110 / EC2 beam, column, slab, wall, foundation design).
  - `src/Backend/cad_ifc/analysis3d.py` (OpenSeesPy 3D linear elastic frame solver).
  - `src/components/structural-workspace/` (modular 100-line-capped workspace components).
  - `src/components/electrical/` (`ElectricalApp.jsx`, `stores/electricalStore.js` — currently loads mock data).

---

## 2. Work Log
- [x] Phase 0 baseline established and `.git/index` backed up.
- [x] Phase 2 Drawing Intelligence Engine completed:
  - `src/Backend/drawing_intelligence/units.py` (NFE Apache-2.0 multi-signal unit detection)
  - `src/Backend/drawing_intelligence/ingestion.py` (DXF via `ezdxf`, vector PDF via `fitz`, raster image via `cv2`)
  - `src/Backend/drawing_intelligence/spatial.py` (double-line walls, raster flood-fill rooms, columns, structural grid)
  - `src/Backend/drawing_intelligence/classifier.py` (deterministic rule-based semantic classification)
  - `src/Backend/drawing_intelligence/structural_proposals.py` (columns, beams, slabs, fixed supports + explicit assumptions)
  - `src/Backend/drawing_intelligence/qs_measurements.py` (NRM2 room GFA/net area, perimeter, wall lengths & face area)
  - `src/Backend/drawing_intelligence/router.py` (mounted at `/api/drawing/*` in `src/Backend/main.py`)
- [x] Phase 4 Solver Adapter completed:
  - `src/Backend/cad_ifc/solver_adapter.py` (unified interface over PyNite MIT and subprocess-isolated OpenSeesPy with commercial licensing notice)
- [x] Phase 5 Electrical Intelligence completed:
  - `src/Backend/electrical_intelligence/router.py` (mounted at `/api/electrical/place-devices` in `src/Backend/main.py`, deterministic BS 7671/IEC 60364 placement)
- [x] Phase 7 Alembic Migrations completed:
  - Installed `alembic` in Python environment
  - Created `src/Backend/alembic.ini`, `src/Backend/alembic/env.py`, `src/Backend/alembic/script.py.mako`, `src/Backend/alembic/versions/0001_initial_project_tables.py`
  - Verified `python -m alembic upgrade head` → `0001_initial_project_tables (head)`
- [x] Phase 1 & 5 Frontend Integration completed:
  - Created `src/components/interop/DrawingImportScreen.jsx` (shared DXF/PDF/image upload, unit verification, entity classification review, and deterministic scheme generation for structural, electrical, and QS modes)
  - Wired `DrawingImportScreen` into `src/components/structural-workspace/StructuralWorkspace.jsx` and `src/components/structural-workspace/TopAppBar.jsx` (`Import Plan` action populates workspace columns, beams, and slabs)
  - Wired `DrawingImportScreen` into `src/components/electrical/ElectricalApp.jsx` (`Import Plan (NFE)` action populates `useElectricalStore` elements and circuits from `/api/electrical/place-devices`)

---

## 3. Verified Checks
- `python src/Backend/drawing_intelligence/tests/test_drawing_intelligence.py -v`: **3/3 passed** (`test_detect_units_mm`, `test_detect_units_metres`, `test_full_pipeline_dxf` covering ingestion, classification, spatial, structural proposals, QS measurements, and electrical placement)
- `python src/Backend/tests/test_projects_db.py`: **6/6 assertions passed**
- `python -c "import sys; sys.path.insert(0, 'src/Backend'); import main; ..."`: **393 routes loaded**, `/api/drawing` and `/api/electrical` mounted
- `python test_analysis3d.py`: **14/14 passed**
- `python -m alembic upgrade head && python -m alembic current`: **0001_initial_project_tables (head)**
- Jest (`react-scripts test --watchAll=false --runInBand --roots src`): **12/12 suites, 148/148 tests passed**
- ESLint on modified/added JSX files: **0 errors**
- `npm run build:android`: **exit 0**
- `npx cap sync android`: **Sync finished in 16.509s**

---

## 4. Remaining Work
- Real browser / Android emulator end-to-end interaction testing against a running FastAPI instance (`start_backend_lan.bat`).
