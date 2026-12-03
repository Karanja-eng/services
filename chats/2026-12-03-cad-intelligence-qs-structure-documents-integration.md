# 2026-12-03 — CAD Intelligence, QS Auto-Takeoff, Structure Builder & BIM Document Compiler Integration

## Overview
Integrated the Fundi Pulse `cad_intelligence` engine, QS connectivity & Android normalization layer, DXF-to-CSMM auto-takeoff pipeline, Structure Builder (BS8110/EC2 + BS8666 BBS + CAD bridge), and BIM Document Compiler (FastAPI + ReportLab + React/TypeScript) into the Fundi Studio backend (`src/Backend/main.py`) and frontend (`src/features/documentCompiler/`).

---

## 1. Fundi Pulse `cad_intelligence` Package & API
Assembled from `src/Backend/Cad_Inteligence/` into `src/Backend/cad_intelligence/`:

### Added Modules
- `cad_intelligence/__init__.py`
- `cad_intelligence/contracts/drawing_contract.py` — Shared Pydantic v2 models (`SourceDocument`, `RawSheet`, `RawEntity`, `IngestResult`, `StructuralModel`, `FundiPulseResult`).
- `cad_intelligence/ingestion/dxf_reader.py` — DXF ingestion (`ingest_file`).
- `cad_intelligence/ingestion/dwg_adapter.py` — LibreDWG / ODAFileConverter adapter (`is_libredwg_available`, `convert_dwg_to_dxf`, `LibreDWGNotAvailableError`).
- `cad_intelligence/classifiers/` — `sheet_classifier.py`, `storey_detector.py`, `mep_classifier.py`.
- `cad_intelligence/spatial/` — `units.py`, `spatial.py`, `room_classifier.py`, `aperture_detector.py`.
- `cad_intelligence/boq/boq_generator.py` — NRM2 + KES BOQ generator (`Unit` updated to include `"kg"`).
- `cad_intelligence/structural/structural_feed.py` — Analytical model builder (`build_analytical_model`).
- `cad_intelligence/linker/multi_sheet_linker.py` — Cross-sheet element linker (`link_across_sheets`).
- `cad_intelligence/orchestrator.py` — 10-step synchronous pipeline (`run_cad_pipeline`) with `RawEntity` adapter (`_flatten_sheet`) and progress callbacks.

### API Layer (`cad_intelligence/api/`)
- `cad_intelligence/api/__init__.py`
- `cad_intelligence/api/job_store.py` — Thread-safe `JobStore` (`threading.Lock`) and `JobState`.
- `cad_intelligence/api/background_runner.py` — Async `run_pipeline` using `asyncio.to_thread()` and persisting `/tmp/fundi_pulse/{job_id}/result.json`.
- `cad_intelligence/api/router.py` — Mounted at `/api/cad-intelligence`:
  - `POST /upload` (50 MB/file, 200 MB/job, 415 on DWG without LibreDWG)
  - `GET /status/{job_id}`
  - `GET /result/{job_id}` (404 / 425 / 500)
  - `GET /sheets/{job_id}`
  - `GET /rooms/{job_id}`
  - `GET /boq/{job_id}`
  - `GET /structural/{job_id}`
  - `POST /auto-takeoff/{job_id}`
  - `DELETE /job/{job_id}`

---

## 2. QS Connectivity, Android Normalization & DXF Auto-Takeoff (`src/Backend/qs/`)
### Added Modules
- `qs/__init__.py`
- `qs/health_checker.py` — `QSHealthChecker`, `HealthReport`, `EndpointResult`, and Android JSON/CORS compatibility checks.
- `qs/response_normalizer.py` — `QSResponseNormalizerMiddleware` (`snake_to_camel` preserving acronyms, `None` list hints → `[]`, numeric string coercion for `_amount/_cost/_rate/_quantity/_area/_volume/_length`, `X-Fundi-QS-Version: 2.0`) on `/api/takeoff/` and `/api/boq/`.
- `qs/auto_takeoff_bridge.py` — `AutoTakeoffBridge` transforming `FundiPulseResult` into payloads for superstructure, internal finishes, doors/windows, and RC superstructure.
- `qs/measurement_engine.py` — `MeasurementEngine` (net external/internal wall areas, floor areas by `RoomType`, pitched roof area, excavation, substructure concrete volumes).
- `qs/csmm_code_mapper.py` — `CSMMMapper` mapping NRM2 codes to CSMM trades `A`–`P`.
- `qs/dxf_takeoff_orchestrator.py` — `DXFTakeoffOrchestrator` producing `TakeoffResult` with KES prelims, contingency, and overhead/profit.
- `qs/dxf_takeoff_router.py` — Mounted at `/api/qs`:
  - `POST /auto-takeoff`
  - `GET /auto-takeoff/{job_id}`
  - `GET /auto-takeoff/{job_id}/pdf` (ReportLab PDF download)
  - `GET /auto-takeoff/{job_id}/csv`
  - `GET /rates`, `POST /rates/update` (persists to `src/Backend/rates.json`)

---

## 3. Structure Builder Pipeline (`src/Backend/structure/`)
### Added Modules
- `structure/__init__.py`
- `structure/bar_bending_schedule.py` — `BarBendingScheduleGenerator` (BS8666:2020 `BarShape`, BS4449 `MASS_PER_METRE`, Kenya `Y`/`R` designations, beam/column/slab/foundation BBS, CSV export).
- `structure/cad_bridge.py` — `CadBridge` generating member DXF drawings via `Cad_Generator` and scaling `TEXT`/`MTEXT` heights (`fix_text_scale`).
- `structure/member_pipeline.py` — `MemberPipeline` (`run_beam`, `run_column`, `run_slab`, `run_foundation`, `run_full_structure`).
- `structure/router.py` — Mounted at `/api/structure`:
  - `POST /design/beam`, `/design/column`, `/design/slab`, `/design/foundation`, `/design/full-structure`
  - `GET /bbs/{member_ref}`, `/bbs/{member_ref}/csv`, `/bbs/project/{project_id}`
  - `GET /cad/{member_ref}`
  - `POST /assemble-drawings`

---

## 4. BIM Document Compiler (Backend + Frontend)
### Backend (`src/Backend/documents/`)
- `documents/__init__.py`
- `documents/models.py` — `BlockType`, `ContentBlock`, `TitleBlockContent`, `DrawingPanelContent`, `BOQTableContent`, `BBSTableContent`, `Document`, `DrawingRef`.
- `documents/compiler.py` — `DocumentCompiler` (ReportLab PDF compiler supporting Kenya NCA title block format, BOQ/BBS tables, notes, lists, and drawing panels).
- `documents/router.py` — Mounted at `/api/documents` (CRUD for documents/blocks, reorder, drawing sources, async compile + status, JSON export/import).

### Frontend (`src/features/documentCompiler/`)
- `src/features/documentCompiler/types.ts`
- `src/features/documentCompiler/BlockCreator.tsx`
- `src/features/documentCompiler/Canvas.tsx`
- `src/features/documentCompiler/PropertyPanel.tsx`
- `src/features/documentCompiler/CompileButton.tsx`
- `src/features/documentCompiler/TitleBlockEditor.tsx`

---

## 5. `src/Backend/main.py` Changes
- Added `QSResponseNormalizerMiddleware` inside `try/except` after `CORSMiddleware`.
- Added `GET /api/qs/health` endpoint.
- Mounted `/api/cad-intelligence`, `/api/qs`, `/api/structure`, and `/api/documents` inside `try/except` blocks (existing routers untouched; `import main` boots cleanly with 417 routes).

---

## 6. Tests & Verification
Created 5 new test suites in `src/Backend/tests/`:
- `tests/test_cad_intelligence_api.py` (17 tests)
- `tests/test_qs_integration.py` (26 parametrized/unit/integration cases)
- `tests/test_structure_pipeline.py` (15 tests)
- `tests/test_documents.py` (10 tests)
- `tests/test_dxf_takeoff.py` (16 tests)

Command run:
```powershell
cd src\Backend
python -m pytest tests\test_cad_intelligence_api.py tests\test_qs_integration.py tests\test_structure_pipeline.py tests\test_documents.py tests\test_dxf_takeoff.py -v
```
Result: **84 passed in 50.77s**.
