# Fundi Studio — Complete CAD / BIM / Structural / QS System Integration Journal

**Date:** 2026-11-25  
**Lead Systems Architect & Engineer:** Antigravity  
**Branch:** `feature/cad-bim-ifc-integration`  
**Starting HEAD:** `f582689b88ffafce0676c81ad375840703f884dd` ("m-light cad fixes")  

---

## 1. Baseline State & Inspection Findings
- **Git state:** Branch `feature/cad-bim-ifc-integration`, HEAD `f582689`. Note: `.git/index` reported `bad signature 0x00000000 / fatal: index file corrupt` (left untouched to preserve working tree).
- **Prior journals inspected:** `2026-10-18-agent-first-home.md`, `2026-10-23-unified-bim-workbench.md`, `2026-10-25-fix-cad-bim-webpack-build.md`, `execution_journal.md`, `fix-hdr-environment-asset.md`.
- **Baseline tests:** Jest 12/12 suites (147/147 tests); Python `test_analysis3d.py` 14/14 passing.

---

## 2. Work Completed in This Session

### 2.1 Unified CAD/BIM Bridge (`UnifiedCadBimPanel.jsx`)
- Created `src/components/interop/UnifiedCadBimPanel.jsx` wrapping:
  - **MLightCAD** (`CadDxfViewer.jsx`) for 2D CAD
  - **Open** (`ThatOpenBimViewer.jsx`) for 3D BIM/IFC
  - **Structure3DView** (`Structure3DView.jsx`) for canonical 3D + solver results
- Connects directly to `/api/cad-ifc/generate` and `/api/cad-ifc/model/{id}`, with loading, error/retry, and DXF/IFC download links.

### 2.2 Templates Integration (`/templates`)
- Created `src/components/Templates/ParametricTemplatesPanel.jsx` and updated `src/components/Templates/TemplateLibrary.jsx`.
- Connects to `/api/cad-ifc/generators` and `/api/cad-ifc/generate` to render real editable 2D (MLightCAD) and 3D (Open) geometry for beams, columns, slabs, pad footings, walls, retaining walls, and stairs.
- Includes parameter validation, `localStorage` saved instances (`fundi_template_instances_v1`), and preserves the Archive Bundle iframe tab.

### 2.3 Structural Workspace (`/structural/workspace`)
- Updated `src/components/structural-workspace/ViewportHost.jsx`:
  - Replaced legacy Konva `CadDrawingApp` in `VIEW_MODES.CAD` with **MLightCAD** (`CadDxfViewer`).
  - Replaced legacy `StructuralVisualizationComponent` in `VIEW_MODES.VIEW_3D` with `Structure3DView` fed by `builderToCanonicalModel({ elements })`.

### 2.4 RC Design Modules & API Contract Fixes
- Fixed literal string bug in `src/components/ReinforcedConcrete/Columns/Columnmain.jsx:55` (`"${API_BASE}/column_interaction"` -> `` `${API_BASE}/column_interaction` ``).
- Created `src/components/components/RcCadBimModal.jsx` and updated:
  - `src/components/components/beam_3d_helper.jsx`
  - `src/components/components/column_3d_helper.jsx`
  - `src/components/components/foundation_3d_helper.jsx`
  - `src/components/components/slab_3d_helper.jsx`
  - `src/components/components/wall_3d_helper.jsx`
  - `src/components/components/retaining_wall_3d_helper.jsx`
  to open the unified MLightCAD + Open BIM pipeline while preserving the Parametric Rebar 3D tab.

### 2.5 Hardcoded Port 8000 Fixes (Frontend -> `API_BASE` from `src/config/runtime.js`)
- `src/components/takeoff2/IndividualMembers.jsx`
- `src/components/Soil_mechanics/soil_mechanics.jsx`
- `src/components/Surveying/Contouring/Contouring_terrain.jsx`
- `src/components/Surveying/Deformation_&_Monitoring/monitoring_deformation.jsx`
- `src/components/Surveying/Earthworks/erathworks.jsx`

### 2.6 Backend Database Persistence & `/api/projects` Router
- Created `src/Backend/Databases/types.py` (`PortableJSON`, `PortableUUID` for SQLite + PostgreSQL compatibility).
- Updated `src/Backend/Databases/config.py` to support SQLite fallback (`sqlite:///./fundi_studio.db`) when `DATABASE_URL` is unset.
- Created `src/Backend/Databases/project_models.py` (`Project`, `EngineeringModelRevision`, `QsTakeoffRecord`, `DesignCalculationRecord` with foreign keys and cascade relationships).
- Created `src/Backend/Databases/project_router.py` and mounted it at `/api/projects` in `src/Backend/main.py`.
- Added automated test suite `src/Backend/tests/test_projects_db.py` (6/6 assertions passing).

---

## 3. Verification Results
- `python src/Backend/tests/test_projects_db.py`: **6/6 passed**
- `python test_analysis3d.py`: **14/14 passed**
- `node scripts/verify/jsx-parse.mjs` (all modified/added JSX files): **0 failures**
- `$env:CI='true'; .\node_modules\.bin\react-scripts.cmd test --watchAll=false --runInBand --roots src`: **12/12 suites, 148/148 tests passed** (includes Capacitor Android runtime test)
- `npm run build:android; if ($LASTEXITCODE -eq 0) { npx cap sync android }`: **exit 0** (`Sync finished in 11.909s`)

---

## 4. Android & Backend Communication Fix (2026-11-26)
- **Root Cause:** `capacitor.config.json` used `androidScheme: "https"` and `hostname: "app.fundistudio.com"`, causing `resolveApiOrigin()` in `src/config/runtime.js` to resolve `API_BASE` to `https://app.fundistudio.com:8001` (non-existent).
- **Fixes Applied:**
  - Updated `src/config/runtime.js` to detect Capacitor native WebViews (`isCapacitorNative()`), default to `http://10.0.2.2:8001` (emulator), and support a persistent `localStorage` override (`fundi_api_base_override`) via `setRuntimeApiBase()`.
  - Updated `capacitor.config.json` (`androidScheme: "http"`), created `android/app/src/main/res/xml/network_security_config.xml` (`cleartextTrafficPermitted="true"`), and referenced it in `AndroidManifest.xml`.
  - Added a live **Backend Server** configuration & connection test panel in `src/components/components/RightSidebar.jsx`.
  - Added `start_backend_lan.bat` to launch FastAPI bound to `0.0.0.0:8001` for physical Android devices on LAN.
- **Additional Integration Fixes:**
  - Fixed literal `"${API_BASE}/..."` double-quote bugs in `septik_tank.jsx:88`, `swimming_pool.jsx:127`, and `underground_tank.jsx:88`.
  - Routed `/drawing` to `InteropWorkbench` (`initialView="cad"`, MLightCAD) and `/visualise` to `InteropWorkbench` (`initialView="bim"`, Open) in `engineering_appp.jsx`.
  - Migrated `septik_tank.jsx` 3D tab to `UnifiedCadBimPanel`.

---

## 4. Remaining / Next Actions
1. Repair `.git/index` safely (outside destructive reset) before committing if needed.
2. Migrate remaining QS `takeoff2/*` 3D tabs (e.g. `septik_tank.jsx`, `MainExternalWorks.jsx`, `RoofMain.jsx`) from `visualise_component.jsx` to `UnifiedCadBimPanel` / `ThatOpenBimViewer` as needed.
3. Add Alembic migrations for production PostgreSQL schema evolution.
4. Exercise browser-level WebGL/touch interactions for MLightCAD, That Open, and mobile layouts in a live browser.
