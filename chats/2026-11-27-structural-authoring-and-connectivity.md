# Fundi Studio — Structural Authoring, CAD/BIM, Drawing Intelligence & Android Connectivity Journal

**Date:** 2026-11-27  
**Branch:** `feature/cad-bim-ifc-integration`  
**Git Safety:** `.git/index` backed up at `.git/index.bak-20261126`. No destructive git commands, no branch switches, no commits.

---

## Work Log
- [x] **1. Android Connectivity & Diagnostics**
  - Updated `src/components/components/RightSidebar.jsx` with 6-second timeout health diagnostics (`Active URL`, `Status`, `Last Health Check`, `Auth Mode`, `Last Error`, and manual `Test` / `Save & Apply` controls) and Fundi Blue theme tokens.
  - Replaced remaining hardcoded `http://${window.location.hostname}:8001` / `http://localhost:8000` URLs with `API_BASE` (`src/config/runtime.js`) in `src/components/Surveying/surveying_app.jsx`, `src/components/Surveying/Setting_&_construction/useSurveyingAPI.js`, and `src/components/takeoff2/Superstructure/Superstructure_takeoff.jsx`.
  - Verified `/health` and `allow_origins=["*"]` in `src/Backend/main.py`.
- [x] **2. Structure Builder 3-Path Welcome Screen, Blank/Template Authoring & Persistence**
  - Created `src/components/structural-workspace/StructuralWelcomeScreen.jsx` with three real starting workflows feeding the same canonical model: (A) Import architectural/structural plan, (B) Start from configurable structural template (`generateCanonicalFrameElements` for RC 2-storey, RC 4-storey, Steel Portal Warehouse), and (C) Start from blank (project name & storeys).
  - Added Saved Projects browser + `Save` action in `TopAppBar.jsx` & `StructuralWorkspace.jsx` wired to `GET/POST /api/projects` and `POST /api/projects/{id}/revisions`.
  - Wired `ModelStagePanel.jsx` `tool` / `onToolChange` / `onGenerateTemplate` (replacing previous `() => {}` no-ops) and updated buttons to Fundi Blue.
  - Added `SteelDesignApp` to `DESIGNER_MAP` in `StructuralWorkspace.jsx` for steel members.
  - Fixed container overflow in `StructuralWorkspace.jsx` (`min-w-0 overflow-hidden` on root and center flex column).
- [x] **3. Drawing Intelligence Review & DWG Converter Adapter**
  - Updated `src/components/interop/DrawingImportScreen.jsx` with per-element Accept/Reject checkboxes for proposed columns, beams, and slabs prior to creating the structural model.
  - Created `src/Backend/drawing_intelligence/dwg_converter.py` (configurable subprocess adapter for external `FUNDI_DWG_CONVERTER` / `dwg2dxf` without bundling GPL binaries) and wired `.dwg` into `ingestion.py` and `router.py`.
- [x] **4. Local-First Templates & Editable BOQ Company Details**
  - Updated `src/components/Templates/ParametricTemplatesPanel.jsx` with `LOCAL_FALLBACK_TEMPLATES` + `localStorage` (`fundi_template_catalogue_v1`) stale-while-revalidate caching so Templates render immediately without waiting for the backend.
  - Updated `src/components/Templates/TemplateLibrary.jsx` header icon to Fundi Blue.
  - Updated `src/components/takeoff2/ExternalWorks/EnglishMethodTakeoffSheet.jsx` so BOQ Company/Project Details (`projectName`, `location`, `drawingNo`, `date`, `scale`, `takenBy`, `checkedBy`) are editable via controlled inputs and persisted in `localStorage` (`fundi_boq_company_info_v1`).
- [x] **5. Mobile Moment Distribution**
  - Updated `src/components/ReinforcedConcrete/Beams/distribution.jsx` (`InteractiveFrameSchematic` & `UnifiedDiagrams`) with `ResizeObserver` + `overflow-x-auto` so Konva `<Stage>` fits phone screens cleanly.

---

## Verified Checks
- `python src/Backend/drawing_intelligence/tests/test_drawing_intelligence.py -v`: **3/3 passed**.
- `python src/Backend/tests/test_projects_db.py`: **6/6 assertions passed**.
- `python test_analysis3d.py`: **14/14 passed**.
- ESLint on modified/created JSX files (`RightSidebar.jsx`, `StructuralWelcomeScreen.jsx`, `StructuralWorkspace.jsx`, `ModelStagePanel.jsx`, `TopAppBar.jsx`, `DrawingImportScreen.jsx`, `ParametricTemplatesPanel.jsx`, `TemplateLibrary.jsx`): **0 errors** (5 pre-existing unused-var warnings).
- Jest (`react-scripts test --watchAll=false --runInBand --roots src`): **12/12 suites, 148/148 tests passed**.
- Production Android Build (`npm run build:android` with `CI=false`): **exit 0**.
- Capacitor Android Sync (`npx cap sync android`): **Sync finished in 11.142s**.

---

## Genuine Remaining Blockers / Notes
- **DWG external converter**: `dwg_converter.py` requires an external converter (`FUNDI_DWG_CONVERTER` or `dwg2dxf` on PATH); GPL-3.0 LibreDWG is intentionally not bundled.
- **Physical Android device / emulator live QA**: `npx cap sync android` succeeded; live APK installation (`gradlew.bat assembleDebug`) and physical-device LAN testing against `start_backend_lan.bat` remain to be executed on the target device.
- **Remaining legacy `Cad_Dwg` / `cad_drawing.jsx` files**: A few legacy sub-apps (`src/components/Cad_Dwg/*`, `src/components/Drawings/cad_drawing.jsx`) still reference `localhost:8000` and were left untouched outside the core Structure Builder / Surveying / QS / Android paths.
