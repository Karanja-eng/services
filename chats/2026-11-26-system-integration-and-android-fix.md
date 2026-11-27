# Fundi Studio — System Integration & Android Backend Communication Report

**Date:** 2026-11-26  
**Branch:** `feature/cad-bim-ifc-integration`  
**Starting HEAD:** `f582689b88ffafce0676c81ad375840703f884dd` (`m-light cad fixes`)  
**Note on Git Index:** `.git/index` reported `error: bad signature 0x00000000 / fatal: index file corrupt` before edits and was left untouched to preserve all working-tree changes; no commits were created.

---

## 1. Unified CAD / BIM / Canonical Model Bridge

- **Created `src/components/interop/UnifiedCadBimPanel.jsx`:**
  - Reusable React panel wrapping **MLightCAD** (`CadDxfViewer.jsx`), **Open** (`ThatOpenBimViewer.jsx`), and **Structure3DView** (`Structure3DView.jsx`).
  - Feeds all three viewers from the canonical model (`fundi.canonical/1` / `fundi.engineering.model/1`) and `/api/cad-ifc/generate` + `/api/cad-ifc/model/{id}`.
  - Provides loading, error/retry states, and DXF/IFC download links.

---

## 2. Templates Integration (`/templates`)

- **Created `src/components/Templates/ParametricTemplatesPanel.jsx`** and **updated `src/components/Templates/TemplateLibrary.jsx`:**
  - Connects to `/api/cad-ifc/generators` and `/api/cad-ifc/generate`.
  - Allows parameter editing with validation and generates real editable 2D (MLightCAD) and 3D (Open / `Structure3DView`) engineering geometry for beams, columns, slabs, pad footings, walls, retaining walls, and stairs.
  - Persists saved template instances in `localStorage` (`fundi_template_instances_v1`), while preserving the **Archive Bundle** (`template-library.html`) tab.

---

## 3. Structural Workspace & Default 2D/3D Routes

- **Updated `src/components/structural-workspace/ViewportHost.jsx`:**
  - Replaced legacy Konva `CadDrawingApp` in `VIEW_MODES.CAD` with **MLightCAD** (`CadDxfViewer`).
  - Replaced legacy `StructuralVisualizationComponent` in `VIEW_MODES.VIEW_3D` with `Structure3DView` fed by `builderToCanonicalModel({ elements })`.
- **Updated `src/components/interop/InteropWorkbench.jsx` & `src/components/engineering_appp.jsx`:**
  - Added `initialView` prop to `InteropWorkbench`.
  - Routed `/drawing` to `<InteropWorkbench isDark={isDark} initialView="cad" />` (MLightCAD default 2D canvas).
  - Routed `/visualise` to `<InteropWorkbench isDark={isDark} initialView="bim" />` (Open default 3D/BIM viewer).

---

## 4. RC Design Modules Integration

- **Created `src/components/components/RcCadBimModal.jsx`** and **updated:**
  - `src/components/components/beam_3d_helper.jsx`
  - `src/components/components/column_3d_helper.jsx`
  - `src/components/components/foundation_3d_helper.jsx`
  - `src/components/components/slab_3d_helper.jsx`
  - `src/components/components/wall_3d_helper.jsx`
  - `src/components/components/retaining_wall_3d_helper.jsx`
  - Routes RC component design parameters through `UnifiedCadBimPanel` (MLightCAD + Open BIM) while preserving the **Parametric Rebar 3D** tab.

---

## 5. Quantity Surveying & API Contract Fixes

- **Fixed literal `"${API_BASE}/..."` double-quote template-string bugs** (replaced with backticks):
  - `src/components/ReinforcedConcrete/Columns/Columnmain.jsx:55`
  - `src/components/takeoff2/septik/septik_tank.jsx:88`
  - `src/components/takeoff2/swimming/swimming_pool.jsx:127`
  - `src/components/takeoff2/underground_tank.jsx:88`
- **Migrated hardcoded `localhost:8000` URLs to `API_BASE` (`src/config/runtime.js`):**
  - `src/components/takeoff2/IndividualMembers.jsx`
  - `src/components/Soil_mechanics/soil_mechanics.jsx`
  - `src/components/Surveying/Contouring/Contouring_terrain.jsx`
  - `src/components/Surveying/Deformation_&_Monitoring/monitoring_deformation.jsx`
  - `src/components/Surveying/Earthworks/erathworks.jsx`
- **Migrated `septik_tank.jsx` 3D tab** to `UnifiedCadBimPanel` (`modelId="septic-system"`, MLightCAD + Open + `Structure3DView`).

---

## 6. Database & Project Persistence

- **Created `src/Backend/Databases/types.py`:** `PortableJSON` and `PortableUUID` for SQLite + PostgreSQL compatibility.
- **Updated `src/Backend/Databases/config.py`:** Added SQLite default fallback (`sqlite:///./fundi_studio.db` with `check_same_thread=False`) when `DATABASE_URL` is unset.
- **Created `src/Backend/Databases/project_models.py`:** `Project`, `EngineeringModelRevision`, `QsTakeoffRecord`, and `DesignCalculationRecord` with foreign keys and cascade relationships.
- **Created `src/Backend/Databases/project_router.py`** and mounted it at `/api/projects` in `src/Backend/main.py`.
- **Created `src/Backend/tests/test_projects_db.py`** covering project creation/listing, versioned canonical model revisions, QS takeoff linkage, and 404 handling.

---

## 7. Android ↔ Backend Communication Fix

- **Root Cause:** `capacitor.config.json` set `"androidScheme": "https"` and `"hostname": "app.fundistudio.com"`, causing `resolveApiOrigin()` in `src/config/runtime.js` to resolve `API_BASE` to `https://app.fundistudio.com:8001` (non-existent).
- **Fixes Applied:**
  - Updated `src/config/runtime.js` with `isCapacitorNative()`, `setRuntimeApiBase()`, and `API_OVERRIDE_STORAGE_KEY` (`fundi_api_base_override`), defaulting Capacitor Android to `http://10.0.2.2:8001` instead of `https://app.fundistudio.com:8001`.
  - Updated `capacitor.config.json` (`"androidScheme": "http"`, `"cleartext": true`).
  - Created `android/app/src/main/res/xml/network_security_config.xml` (`cleartextTrafficPermitted="true"`) and wired `android:networkSecurityConfig="@xml/network_security_config"` in `android/app/src/main/AndroidManifest.xml`.
  - Added a live **Backend Server** URL configuration and `/health` test panel in `src/components/components/RightSidebar.jsx` (with Emulator `10.0.2.2`, USB `127.0.0.1`, and custom LAN IP support).
  - Created `start_backend_lan.bat` to launch FastAPI bound to `0.0.0.0:8001`.
  - Added Capacitor Android unit test coverage in `src/config/__tests__/runtime.test.js`.

---

## 8. Verification Results

| Check | Command | Result |
|---|---|---|
| Jest unit tests | `$env:CI='true'; .\node_modules\.bin\react-scripts.cmd test --watchAll=false --runInBand --roots src` | **12/12 suites, 148/148 tests passed** |
| Backend DB persistence | `python src/Backend/tests/test_projects_db.py` | **6/6 assertions passed** |
| OpenSeesPy 3D analysis | `python test_analysis3d.py` | **14/14 passed** |
| JSX syntax check | `node scripts/verify/jsx-parse.mjs ...` (modified/added files) | **0 failures** |
| ESLint (changed JSX) | `.\node_modules\.bin\eslint.cmd --no-eslintrc --config node_modules\eslint-config-react-app\index.js ... --quiet` | **0 errors** |
| Production build (web) | `$env:BUILD_PATH='.tmp-build'; npm run build` | **Exit 0** (`main.506563cf.js`) |
| Android build & sync | `npm run build:android; if ($LASTEXITCODE -eq 0) { npx cap sync android }` | **Exit 0** (`Sync finished in 11.909s`) |

---

## 9. Remaining / Follow-Up Items
- Repair `.git/index` before committing changes.
- Migrate remaining `takeoff2/*` 3D tabs (`MainExternalWorks.jsx`, `RoofMain.jsx`, etc.) to `UnifiedCadBimPanel` where appropriate.
- Add Alembic migrations for production PostgreSQL schema evolution.
- Run live interactive browser / Android device UI testing (WebGL, touch gestures, and LAN API calls against `start_backend_lan.bat`).
