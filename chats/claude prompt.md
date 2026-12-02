# CLAUDE MASTER PROMPT — FUNDI STUDIO COMPLETE SYSTEM ARCHITECTURE & REVAMP DOSSIER

> **Purpose of this document:** This is a single, self-contained, source-grounded technical dossier and prompt for **Claude** to understand **Fundi Studio** in full detail—its exact codebase structure, Git state, frontend/backend architecture, data models, engineering workflows, verified defects, and proposed target architecture—so you can plan and execute a safe, staged project cleanup and architectural revamp.
>
> **Strict Audit Basis:** Every file path, symbol name, line number, route, schema, and defect in this document was directly verified from the repository source and test outputs on **2026-12-01 / 2026-12-02**. Do not assume any unverified component works.

---

## 1. YOUR ROLE & MISSION

Act as a **principal software architect, engineering systems architect, and BIM/CAD integration architect**.

Your job in the next stage is to **plan and execute a carefully staged cleanup and architectural revamp of Fundi Studio** based on this dossier.

### Non-Negotiable Product & Engineering Rules
1. **Product Separation:** Fundi Studio is separate from Fundi Pulse and Fundi Technologies. Do not merge or audit those products.
2. **Structure Builder Scope:** Structure Builder (`StructuralWorkspace` / `Framed & Tall`) is ONE part of Fundi Studio, not the entire application.
3. **Engine Roles:**
   - **ThatOpen (`@thatopen/components` 3.3.3)** is the primary 3D BIM viewing and coordination workspace.
   - **`web-ifc` (0.0.78)** is IFC processing infrastructure (and an independent parse check), NOT a competing standalone user-facing canvas.
   - **MLightCAD (`@mlightcad/cad-simple-viewer` 1.7.5)** is the shared 2D CAD editor and default 2D drawing environment.
   - **CAD Generator (`src/Backend/Cad_Generator/engineering_system/`)** is an engineering drawing-generation service (`TemplateAPI`) that feeds MLightCAD; it must NOT become a competing editor.
   - **OpenSeesPy, PyNiteFEA, and anaStruct** are backend analysis engines, NOT separate user-facing workspaces. Keep OpenSeesPy subprocess-isolated (`run_opensees.py` / `.venv-opensees`) due to BSD-2 commercial licensing requirements (`src/Backend/cad_ifc/solver_adapter.py:6-12`).
4. **Distinct Representations:** Do not collapse architectural/BIM, structural physical, analytical, 2D CAD, and quantity representations into one simplistic struct. Keep their distinct responsibilities connected via stable IDs (`internal_id`, `ifc_guid`, `dxf_handle`) and project revisions.
5. **Deterministic Engineering Honesty:** Engineering calculations and code checks must remain deterministic and traceable. Never invent Young's modulus (`E`), loads, or safety pass/fail, and always mark analysis/CAD/QS outputs as **stale** when the underlying model fingerprint changes.

---

## 2. REPOSITORY, GIT STATE & RUNTIME ENVIRONMENT

- **Workspace Root:** `c:\Users\HP\Documents\programming\Java script\ReactApps\Services`
- **Git Branch:** `feature/cad-bim-ifc-integration` tracking `origin/feature/cad-bim-ifc-integration`
- **HEAD Commit:** `65a62a8c4d25cd7ed4fd12227c0d4a72ce07f7e` (`65a62a8 some updaytes`)
- **Recent Commits:**
  - `65a62a8` some updaytes
  - `369c144` bim cad intelligence templates updates
  - `ac23a8b` backend fix column
  - `b2f3b4f` studio complete update
  - `f582689` m-light cad fixes
- **Working Tree Status (Pre-existing):**
  - Modified: `chats/2026-11-30-fix-android-webpack-node-module.md`
  - Untracked: `build/asset-manifest.json`, `build/index.html`, `build/static/`
- **Tech Stack:**
  - **Frontend:** React `19.0.0`, Create React App (`react-scripts` `5.0.1`), `react-router-dom` `7.5.0`, TailwindCSS `3.4.17`, `@react-three/fiber` `9.4.0`, `@react-three/drei` `10.7.6`, `three` `0.172.0`, `@thatopen/components` `3.3.3`, `@thatopen/fragments` `3.3.3`, `web-ifc` `0.0.78`, `@mlightcad/cad-simple-viewer` `1.7.5`, `zustand` `5.0.12`, `axios` `1.7.9`.
  - **Build Wrapper:** `npm run build` executes `scripts/build.js` (runs `scripts/verify/check-no-node-builtins.mjs`, sets `--max-old-space-size=4096` to avoid Terser OOM, disables source maps by default). `postinstall` runs `scripts/fix-three-exports.js && scripts/copy-cad-bim-assets.js`.
  - **Backend:** FastAPI `2.0.0` in `src/Backend/main.py` (default `127.0.0.1:8001`, configurable via `FUNDI_HOST` / `FUNDI_PORT`). **Note:** Root `main.py` is an obsolete 27-line Flask stub—ignore/retire it.
  - **Docker (`docker-compose.yml`):** `db` (`postgres:15`, `services_db`), `backend` (`8001`), `frontend` (`80`).
  - **Android (`capacitor.config.json`, `android/`):** Capacitor `8.6.2`, `appId: com.fundistudio.app`, `webDir: build`, `androidScheme: http`, `cleartext: true`, `allowMixedContent: true`.
- **Verification & Test Results Observed:**
  - `npm run verify:thatopen-three`: **PASS** (`three 172`, `@thatopen/components 3.3.3`, `@thatopen/fragments 3.3.3`, `symbol-compatible=true behaviour-ok=true`).
  - `npm run verify:browser-env`: **PASS** (zero Node builtin imports in browser graph).
  - `pytest src/Backend/tests -q`: **11 passed, 1 error** (`test_structure_builder_dxf.py:201` `test_deterministic_cad_extractor_fixture` missing `fixture_path` fixture).
  - `npx jest`: Failed on ESM `import` syntax because CRA's `react-scripts test` Babel transform is required.

---

## 3. FRONTEND ARCHITECTURE

### 3.1 Entry & Shell Hierarchy
```text
src/index.js (ReactDOM.createRoot)
 └─ src/App.js
     └─ src/components/engineering_appp.jsx (EngineeringApp)
         └─ BrowserRouter
             └─ NavigationProvider (src/navigation/NavigationContext.jsx)
                 └─ AppLayout (Header, Sidebar, RightSidebar, AgentWorkspaceShell, MobileBottomNav)
                     └─ TakeoffBridgeProvider (src/state/TakeoffBridgeContext.jsx)
                         └─ <Routes> (49 routes + * -> /)
```

### 3.2 State & Context Providers
1. **`NavigationProvider` (`src/navigation/NavigationContext.jsx:19-172`):** Manages `historyStack`, `registerOverlay`, `registerImmersiveExit`, `registerArtifactExit`, `registerUnsavedGuard`, and Capacitor Android hardware `backButton`.
2. **`TakeoffBridgeProvider` (`src/state/TakeoffBridgeContext.jsx`):** Wraps `<Routes>` in `AppLayout` (`engineering_appp.jsx:499, 955`) with `takeoffData` state.
3. **`EngineeringModelProvider` (`src/state/engineeringModel/EngineeringModelContext.jsx`):** **Scoped ONLY to `InteropWorkbench`** (`InteropWorkbench.jsx:82-85`), NOT global.
4. **`BIMViewerProvider` (`src/components/structural-workspace/BIMViewerContext.jsx`):** **Scoped ONLY to `StructuralWorkspace`** (`StructuralWorkspace.jsx:401`).
5. **`useElectricalStore` (`src/components/electrical/stores/electricalStore.js`):** Standalone Zustand store.
6. **`localStorage`:** `fundi_agent_artifacts_v1` (`src/agent/artifactRegistry.js:9`), `fundi_api_base_override` (`src/config/runtime.js:41`), recent tools (`src/state/recentTools.js`), template cache (`src/components/Templates/libraryStorage.js`).

### 3.3 Complete Route & Workspace Map (`src/components/engineering_appp.jsx` & `src/navigation/toolRegistry.js`)

| Route | Component | Group | Backend Calls | Status |
|---|---|---|---|---|
| `/` | `ChatPage` + `AgentComposer` | `home` | `/qwen_model/generate_stream` (404) or `DevelopmentModelProvider` | `PARTIALLY VERIFIED` |
| `/structural/workspace` | `StructuralWorkspace` | `structural` | `/api/projects`, `/api/cad-ifc/analysis/orchestrate`, `/api/cad-ifc/export-structural-dxf`, `/api/drawing/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/eurocode_structural_app` | `FramedStructureComponent` | `structural` | `/api/framed/*`, `/api/framed_full/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/beam` | `StructuralEngineeeringSuite` | `structural` | `/eurocode_beam/*`, `/beam_analysis/*`, `/api/export-dxf` | `PARTIALLY VERIFIED` |
| `/structural/manual/column` | `Columnmain` | `structural` | `/column_interaction/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/slabs` | `MainSlabApp` | `structural` | `/slab_backend/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/foundation` | `FoundationMainApp` | `structural` | `/foundation_bakend/*`, `/api/export-foundation-dxf` | `PARTIALLY VERIFIED` |
| `/structural/manual/wall` | `WallDesignCalculator` | `structural` | `/BS_walls/*`, `/eurocode_walls/*`, `/api/export-wall-dxf` | `PARTIALLY VERIFIED` |
| `/structural/manual/retaining` | `MainRetainingApp` | `structural` | `/retaining_eurocode/*`, `/retaining_backend/*`, `/retaining_bs/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/stairs` | `StairDesignerApp` | `structural` | `/stair_backend/*`, `/stair_euro_backend/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/steel` | `SteelDesignApp` | `structural` | `/steel_backend/*`, `/steel_structure_*` | `PARTIALLY VERIFIED` |
| `/structural/automatic/{bolt,weld}_connections` | `BoltedConnectionsModule`, `WeldedConnectionsModule` | `structural` | `/connections_backend/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/{Timber,Masonry}_design` | `TimberUI`, `MasonryUI` | `structural` | `/timber_router/*`, `/masonry_router/*` | `PARTIALLY VERIFIED` |
| `/interop/cad-bim`, `/drawing`, `/visualise` | `InteropWorkbench` (lazy) | `cad` | `/api/cad-ifc/*` | `VERIFIED` |
| `/templates` | `TemplateLibrary` (lazy) | `cad` | `/api/cad-ifc/generators`, `/api/cad-ifc/draw`, `/template-library.html` | `VERIFIED` |
| `/drawing/electrical` | `ElectricalApp` | `cad` | `/api/drawing/*`, `/api/electrical/place-devices` | `PARTIALLY VERIFIED` |
| `/drawing/plumbing` | `PlumbingApp` | `cad` | None (mock state) | `MOCKED` |
| `/drawing/{roads,columns_beams,roof_structure,slabs,dimensions,materials}` | `Drawing_Components/*` | `cad` | Standalone visualizers | `LEGACY` |
| `/quantity/manual/taking-off` | `QuantityTakeoffWrapper` (`EnglishMethodTakeoffSheet`) | `quantity` | None (`takeoffData`) | `VERIFIED` |
| `/quantity/manual/approximate` | `ApproximateQuantitiesWrapper` (`UniversalSheet`) | `quantity` | None (`takeoffData`) | `VERIFIED` |
| `/quantity/manual/boq` | `BOQWrapper` (`UniversalBOQ`) | `quantity` | None (`takeoffData`; `onUpdateItem` omitted) | `PARTIALLY VERIFIED` |
| `/quantity/manual/documents` | `DocumentViewerWrapper` (`DocumentViewer`) | `quantity` | Reads removed `localStorage` keys (`takeoff-rows`, `boq-data`) | `DISCONNECTED` |
| `/quantity/manual/{14 specialized routes}` | `takeoff2/*` | `quantity` | Various routers (6 have broken `"${API_BASE}"` quotes, 6 call 404 `/arch_pro`) | `PARTIALLY VERIFIED` |
| `/surveying/*` (9 routes) | `Surveying/*`, `SoilMechanicsModule` | `survey` | `/surveying_router`, `/earthworks`, `/monitoring_router`, etc. | `PARTIALLY VERIFIED` |

### 3.4 Overlapping Frontend Subsystems
1. **Two Structural/BIM Workbenches:** `InteropWorkbench` (`EngineeringModelProvider`) vs `StructuralWorkspace` (`useWorkspaceState` + `BIMViewerProvider`), plus older `FramedStructureComponent`.
2. **Two MLightCAD Wrappers:** `src/components/interop/CadDxfViewer.jsx` vs `src/components/bim_components/CADViewer.jsx`.
3. **Two ThatOpen Wrappers + One `web-ifc` Viewer:** `src/components/interop/ThatOpenBimViewer.jsx` vs `src/components/bim_components/BIMViewer.jsx`, plus `src/components/interop/IfcBimViewer.jsx`.
4. **Retired Konva CAD Clone:** `src/components/Drawings/cad_drawing.jsx` (2,382 lines) is lazy-imported at `engineering_appp.jsx:121` but has no `<Route>`.
5. **Sidebar Bug:** `src/components/components/Sidebar.jsx:60` checks `item.path === "/structural/manual/beam"`, but `NAV_ITEMS` at line 25 uses `"/structural/workspace"`.

---

## 4. BACKEND ARCHITECTURE (`src/Backend/main.py`)

- **CORS & Auth:** `allow_origins=["*"]`, `allow_credentials=False`. **Zero authentication or authorization middleware** (`main.py:20-28, 558`).
- **Key Mounted Routers:**
  - `/health`, `/db-status`: Health & DB pool checks (`RightSidebar.jsx` calls `/health`).
  - `/api/projects` (`Databases/project_router.py`): `GET/POST /api/projects`, `GET /api/projects/{id}`, `POST /api/projects/{id}/revisions`, `POST /api/projects/{id}/takeoffs`.
  - `/api/cad-ifc` (`cad_ifc/router.py`, try/except guarded): `/units`, `/health`, `/generators`, `/generate`, `/draw`, `/render`, `/model/{id}`, `/models`, `/links/{id}`, `/entities/{id}`, `/reconcile/{id}`, `/export`, `/export-structural-dxf`, `/templates`, `/templates/generate`, `/analysis`, `/analysis/capabilities`, `/analysis/orchestrate`, `/analysis/engine`, `/file/{id}.{ext}`.
  - `/api/drawing` (`drawing_intelligence/router.py`): `/upload`, `/ingest/{id}`, `/spatial/{id}`, `/review/{id}`, `/structural-proposals/{id}`, `/qs-measurements/{id}`. Stores uploads in `/tmp/fundi_drawings` (`FUNDI_UPLOAD_DIR`).
  - `/api/electrical` (`electrical_intelligence/router.py`): `/place-devices`.
  - `/api/templates` (`FundiStudio-template-library/.../api/templates.py`): Loaded via `sys.path` injection (`main.py:524-529`).
  - `/drawings` (`calculations/drawings/drawing_api.py`): Legacy 835-line Konva CAD backend.
  - Discipline routers: `/api/framed`, `/api/framed_full`, `/api/automated_design`, `/eurocode_beam`, `/beam_analysis`, `/column_interaction`, `/foundation_bakend`, `/slab_backend`, `/BS_walls`, `/eurocode_walls`, `/retaining_*`, `/stair_*`, `/steel_backend`, `/connections_backend`, `/timber_router`, `/masonry_router`, `/qs_router` + 13 takeoff routers, `/surveying_router`, `/earthworks`, `/monitoring_router`, `soil_router`, `geoid_api`, `rail_router`, `utilities`.
  - **Commented-Out AI/CV Routers (`main.py:281-294`):** `/qwen_model`, `/arch_pro`, `/electrical_plumbing_takeoff`, `/yolo`, `/opencv`, `/phi_model`.

### Databases & Persistence
1. **`fundi_studio.db` (SQLite default, or PostgreSQL via `DATABASE_URL` in `Databases/config.py:26-29`):**
   - `Databases/project_models.py`: `fundi_projects`, `fundi_model_revisions`, `fundi_qs_takeoffs`, `fundi_design_records`.
   - `Databases/models.py` (PostgreSQL `UUID`/`JSONB` surveying tables) is skipped when running on SQLite (`config.py:89-90`).
   - `alembic.ini` points to `sqlite:///./fundi_studio.db`.
2. **`src/Backend/cad_ifc/data/fundi_cad_ifc.sqlite` (`cad_ifc/mapping.py`):**
   - Stores `fundi_models`, `fundi_drawings`, `fundi_artifacts`, `fundi_element_links` (`internal_id`, `ifc_guid`, `dxf_handle`, `status`), and `fundi_entity_links` (one-to-many handles).
3. **`soil_mechanics.db`:** Geotechnical SQLite database.

---

## 5. PROJECT DATA ARCHITECTURE (CRITICAL)

Fundi Studio currently has **five disconnected project/building representations**:
1. **`fundi_projects` / `EngineeringModelRevision.document_json` (`project_models.py`):** Unvalidated JSON blob. `StructuralWorkspace.jsx:165-176` saves `{ projectName, buildingName, units, stories, grid, elements, slabLoad }`, NOT `fundi.canonical/1`. `QsTakeoffRecord` and `DesignCalculationRecord` have **zero frontend callers**.
2. **`fundi.engineering.model/1` <-> `fundi.canonical/1` (`src/state/engineeringModel/core.js`, `cad_ifc/canonical.py`):** Metres, Z-up right-handed, FNV-1a `fingerprintModel()` for stale detection. Used ONLY by `InteropWorkbench` and never persisted to `/api/projects`.
3. **`StructuralWorkspace` State (`useWorkspaceState.js`):** `elements[]`, `stories[]`, `StructuralGrid`, `slabLoad`. `ViewportHost.jsx:90-97` converts one-way via `builderToCanonicalModel()` for `Structure3DView`; `WorkspaceCanvas` converts via `toPaletteElement`/`fromPaletteElement` (`canonicalBridgeAdapter.js`).
4. **QS Takeoff State (`AppLayout.takeoffData` + `TakeoffBridgeContext`):** Flat array `{ id, billNo, description, unit, quantity, rate, amount, source, sourceRef }`. No `project_id`, `ifc_guid`, or `internal_id`.
5. **AI Artifact Registry (`localStorage` `fundi_agent_artifacts_v1`):** `projectId: 'fundi-default'`, never persisted to `/api/projects`.

---

## 6. DEEP-DIVE ENGINEERING WORKFLOWS

### 6.1 Structure Builder (`/structural/workspace`)
- **6 Tabs (`StructuralWorkspace.jsx:59-92`):**
  1. `Model` (`ModelStagePanel.jsx`): `VERIFIED` — Edits stories, units, grid, elements.
  2. `Loads` (`LoadsManagerPanel.jsx`): `PARTIALLY VERIFIED` — Edits `slabLoad`, but `onToggleSelfWeight={() => {}}` is a no-op and `slabLoad` is **never passed** to `useAnalysisEngine`.
  3. `Analysis` (`AnalysisStagePanel.jsx` + `useAnalysisEngine.js`): `PARTIALLY VERIFIED` — Calls `/api/cad-ifc/analysis/orchestrate` with hardcoded `E=30e9, A=0.09/0.12, w1=-5000` and swapped `(x,z,y)`, or `/framed_tall/analyze` (404). Results are **never written back** to `ws.elements`.
  4. `Design` (`DesignStagePanel.jsx` + `MemberDesignerBridge.jsx`): `DISCONNECTED` — Reads `member.analysisResults?.utilization`, which is always `undefined`.
  5. `Members` (`MembersStagePanel.jsx`): `PARTIALLY VERIFIED` — Filters/selects members; opens `MemberDesignerBridge` with `analysisResults === undefined`.
  6. `Reports` (`StructuralWorkspace.jsx:87-88`): `MOCKED` — Static placeholder string.
- **View Destinations (`ViewportHost.jsx`):**
  - `VIEW_3D` (`Structure3DView.jsx`): Renders geometry, but `unwrapAnalysisResults` (`viewModel3D.mjs:612`) throws on `fundi.orchestrated.analysis/1` because `sign_convention` is missing.
  - `WIREFRAME` (`visualise_component.jsx` -> `FrameScene.jsx`): `ViewportHost` doesn't pass `analysisResults`; `FrameScene` ignores `elements` and renders an empty `<group>` for `results`.
  - `GRID_PLAN` (`WorkspaceCanvas.jsx`): `VERIFIED` 2D plan editor.
  - `CAD` (`CadDxfViewer.jsx`): `VERIFIED` — Calls `/api/cad-ifc/export-structural-dxf` (with local R12 ASCII fallback in `structuralDxfGenerator.js`) and loads into MLightCAD. (Duplicate `CAD_DRAWING` -> `CADViewer.jsx`).
  - `IFC_BIM` (`BIMViewer.jsx`): `PARTIALLY VERIFIED` — Separate wrapper from `ThatOpenBimViewer.jsx`; `onModelLoaded` calls `syncBIMToWorkspace(fragments)` -> `handleCanonicalImport`, overwriting `ws.elements`.

### 6.2 Structural Solvers (`cad_ifc/solver_orchestrator.py`, `analysis.py`, `analysis3d.py`)
- `anaStruct` (`1.7.1`): 2D frames/trusses, linear & 2D nonlinear.
- `PyNiteFEA` (`3.2.1`): 2D/3D elastic, P-Delta, plates, load combos.
- `OpenSeesPy` (subprocess `.venv-opensees` via `run_opensees.py`):
  - Direct `/api/cad-ifc/analysis` works for 2D/3D `fundi.analysis.results/1`.
  - **Orchestrator Bug:** `OpenSeesAdapter.solve` (`solver_orchestrator.py:787-797`) references non-existent `analysis3d.NodalLoad3D` and passes `loads=` instead of `cases=[LoadCase3D(...)]` -> crashes on 3D, raises on 2D.

### 6.3 BIM/IFC, MLightCAD & CAD Generator
- **ThatOpen (`ThatOpenBimViewer.jsx`) + `IfcOpenShell` (`ifc_export.py`):** `VERIFIED` in `InteropWorkbench`. Loads `/thatopen/thatopen-fragments-worker.mjs` and WASM, maps `GlobalId` <-> `internal_id` via `Pset_FundiIdentity`. Read/inspect-only (no IFC editing).
- **MLightCAD (`CadDxfViewer.jsx`):** `VERIFIED`. Opens DXF in `AcEdOpenMode.Write`, registers `/cad-workers/` MTEXT worker, optional LibreDWG converter, maps `objectId` <-> `handle`, exports DXF.
- **CAD Generator (`cad_generator_service.py` -> `TemplateAPI`):** `VERIFIED`. 21 `SUPPORTED_MEMBERS`, attaches `FUNDI_ENGINE` XDATA, optional ISO paper-space sheet, PNG/SVG rasterization.

### 6.4 Quantity Surveying, Electrical, Drawing Intelligence & AI
- **QS (`takeoff2` + `TakeoffBridge`):** Only `RoofMain.jsx` and `septik_tank.jsx` publish to `TakeoffBridgeContext`. 12 other modules are local-only; 6 have broken `"${API_BASE}/..."` quotes; 6 call 404 `/arch_pro`; `DocumentViewer.jsx` reads removed `localStorage` keys; `Qs.py:142-168` has an `item` vs `items` typo and zero callers.
- **Drawing Intelligence (`/api/drawing/*`):** `VERIFIED` deterministic DXF/PDF/raster ingestion, unit voting, spatial extraction, structural proposals, NRM2 QS measurements. Connected to `StructuralWorkspace` and `ElectricalApp` via `DrawingImportScreen.jsx`, but `mode="qs"` has no QS caller.
- **Electrical (`/api/electrical/place-devices` + `ElectricalApp.jsx`):** `Import Plan (NFE)` works via `DrawingImportScreen`, but `"Generate Schedule"` and `"Check Compliance"` buttons have no `onClick` handlers, and `ElectricalApp` loads mock data on mount. `PlumbingApp.jsx` is fully mocked.
- **AI/Agentic (`AgentWorkspaceShell` + `modelAdapter.js` + `toolRegistry.js`):**
  - `AGENT_MODES.DEVELOPMENT` (default) uses regex routing and calls real `/api/cad-ifc/draw` and `/api/cad-ifc/analysis/orchestrate`, while `beam_design`, `takeoff_extract`, and `boq_generate` use client-side JS formulas/hardcoded KES rates.
  - `AGENT_MODES.REAL_MODEL` posts to `/qwen_model/generate_stream` -> **404** (commented out in `main.py`).
  - `ArtifactWorkspaceRenderer` routes `cad` -> `CadGeneratorDxfView` (MLightCAD), `analysis` -> `AnalysisWorkspace`, `form` -> `StructuredFormWorkspace`, `boq` -> `BoqWorkspace` (not synced to `TakeoffBridge`), `takeoff` -> `TakeoffWorkspace` (read-only), `document` -> static template.

### 6.5 Android / Capacitor Runtime
- `src/config/runtime.js` resolves `REACT_APP_API_BASE` / `localStorage` override -> `127.0.0.1:8001` (physical Android/Termux) or `10.0.2.2:8001` (emulator) -> page hostname`:8001`.
- `RightSidebar.jsx` provides LAN IP / Emulator / Termux testing against `/health`.
- **Unknown:** Physical Android WebView runtime behavior (WebGL, ThatOpen WASM, MLightCAD, file pickers) was not tested on hardware.

---

## 7. COMPLETE DEFECT REGISTER (`DEF-01` – `DEF-14`)

| ID | Severity | Evidence | Consequence | Fix Direction |
|---|---|---|---|---|
| **DEF-01** | **Critical** | `solver_orchestrator.py:787-797` vs `analysis3d.py:101, 128` | `OpenSeesAdapter.solve` crashes on 3D (`NodalLoad3D` / `loads=` mismatch) and raises on 2D. | Construct `Load3D` + `LoadCase3D` properly or handle distributed loads. |
| **DEF-02** | **Critical** | `solver_orchestrator.py:837-855` vs `viewModel3D.mjs:612` | `fundi.orchestrated.analysis/1` lacks `sign_convention`; `Structure3DView` throws. | Add `sign_convention` + `units` or normalize to `fundi.analysis.results/1`. |
| **DEF-03** | **Critical** | `useAnalysisEngine.js:90`, `DesignStagePanel.jsx:9`, `MemberDesignerBridge.jsx:19` | Solver results never written to `ws.elements`; Design/Members always show `—` utilization. | Map `member_forces` back onto `ws.elements` by `id` + `analysisStamp`. |
| **DEF-04** | **Critical** | `useAnalysisEngine.js:13-52, 83` | Hardcodes `E, A, Iy, Iz, w1=-5000`, ignores `slabLoad`, swaps `(x,z,y)`, calls 404 `/framed_tall/analyze`. | Use real section/material/load properties, fix coordinates & `/api/framed` route. |
| **DEF-05** | **High** | `ViewportHost.jsx:161-175`, `FrameScene.jsx:5-100` | `WIREFRAME` ignores `elements` and `analysisResults`; renders empty `<group>`. | Wire `WIREFRAME` to `Structure3DView` / `viewModel3D.mjs`. |
| **DEF-06** | **Critical** | `InteropWorkbench.jsx` vs `StructuralWorkspace.jsx` | Two competing structural/BIM workbenches with incompatible schemas. | Unify onto one `EngineeringModelProvider` + `/api/projects`. |
| **DEF-07** | **High** | `ThatOpenBimViewer` vs `BIMViewer`; `CadDxfViewer` vs `CADViewer`; `IfcBimViewer` | Duplicate ThatOpen & MLightCAD wrappers. | Consolidate to `ThatOpenBimViewer` and `CadDxfViewer`. |
| **DEF-08** | **Critical** | `takeoff2/{Basement_Takeoff:104, MainExternalWorks:204, internal_finishes:201, DrainageTakeoffForm:130, RoofMain:69, substructure_works:214}` | Uninterpolated `"${API_BASE}/..."` double-quoted strings fail at runtime. | Replace with template literals `` `${API_BASE}/...` ``. |
| **DEF-09** | **High** | `src/Backend/main.py:281-294` vs `engineering_appp.jsx:152` & 6 `takeoff2` files | Commented-out `/qwen_model`, `/arch_pro`, `/electrical_plumbing_takeoff` return 404. | Restore, replace with `drawing_intelligence`, or remove dead calls. |
| **DEF-10** | **High** | `takeoffBridge.js`, `DocumentViewer.jsx:14-23`, `engineering_appp.jsx:298`, `Qs.py:142-168` | Only 2/14 `takeoff2` modules publish to bridge; `DocumentViewer` reads dead keys; `BOQWrapper` omits `onUpdateItem`; `Qs.py` typo. | Wire all takeoff modules + `DocumentViewer` to `TakeoffBridge` & `/api/projects/{id}/takeoffs`. |
| **DEF-11** | **High** | `main.py:20-28, 558`, `project_models.py`, `artifactRegistry.js:9`, `drawing_intelligence/router.py:27` | Zero auth; unvalidated `document_json`; AI artifacts in `localStorage` only; `/tmp` uploads. | Add schema validation, project-scoped storage, and auth for non-loopback deploys. |
| **DEF-12** | **Medium** | `Sidebar.jsx:60`, `ElectricalApp.jsx:107-112`, `PlumbingApp.jsx:68-73`, `StructuralWorkspace.jsx:87-88` | Stale `Sidebar` active path; Electrical/Plumbing buttons have no `onClick`; `Reports` tab is placeholder text. | Fix `Sidebar`, wire/hide dead buttons, implement deterministic reports. |
| **DEF-13** | **Medium** | `cad_drawing.jsx`, `drawing_api.py`, root `main.py` | Legacy Konva CAD clone and Flask stub remain in repo. | Archive/retire after confirming no active callers. |
| **DEF-14** | **High** | `src/Backend/tests/`, `src/**/__tests__/` | Bare `npx jest` fails on ESM; `test_structure_builder_dxf.py` has 1 fixture error; zero E2E tests. | Run Jest via CRA, fix pytest fixture, add E2E tests. |

---

## 8. PROPOSED TARGET ARCHITECTURE (`PROPOSED`)

```mermaid
flowchart TB
    subgraph Client["Frontend (React 19 + Capacitor Android)"]
        Shell["AppLayout + NavigationContext\n(Project Context + Contextual Back)"]
        SB["Unified Structural & BIM Workspace\n(Model | Loads | Analysis | Design | Members | Reports)"]
        V3D["Structure3DView (R3F + viewModel3D.mjs)"]
        BIM["ThatOpenBimViewer (ThatOpen 3.3.3 + web-ifc)"]
        CAD["CadDxfViewer (MLightCAD 1.7.5)"]
        QS["QS & BOQ Workspace (TakeoffBridge -> Sheet -> BOQ)"]
        EL["Electrical & Drawing Import (DrawingImportScreen)"]
        AI["AgentWorkspaceShell (ModelAdapter -> ToolRegistry -> ArtifactRegistry)"]
    end

    subgraph State["Shared Canonical State"]
        EM["EngineeringModelProvider\n(fundi.engineering.model/1 + fingerprint)"]
    end

    subgraph API["FastAPI Backend (src/Backend/main.py)"]
        PR["/api/projects (Projects, Revisions, Takeoffs, Designs)"]
        CI["/api/cad-ifc (Canonical, IFC4, TemplateAPI DXF, Mapping)"]
        SO["/api/cad-ifc/analysis/orchestrate (anaStruct | PyNiteFEA | OpenSeesPy)"]
        DI["/api/drawing & /api/electrical"]
        CALC["Discipline Calculators"]
    end

    subgraph Storage["Persistence"]
        DB["PostgreSQL / SQLite (fundi_studio.db + fundi_cad_ifc.sqlite)"]
        FS["Project Artifact Store (DXF, IFC, PNG/SVG, Uploads)"]
    end

    Shell --> SB & QS & EL & AI
    SB --> V3D & BIM & CAD
    SB <--> EM
    AI --> CI & SO & PR
    EM <--> PR
    SB --> CI & SO & CALC
    QS <--> PR
    EL --> DI
    PR & CI --> DB & FS
```

### Recommended Staged Execution Order
1. **Stage 1 — Critical Bug Fixes (Low Risk):** Fix `DEF-01` (`OpenSeesAdapter`), `DEF-02` (`sign_convention`), `DEF-08` (`"${API_BASE}"` quotes in 6 `takeoff2` files), and `DEF-12` (`Sidebar.jsx:60`).
2. **Stage 2 — Close the Structure Builder Loop:** Fix `DEF-04` (`useAnalysisEngine` real properties/loads/coords), `DEF-03` (map results to `ws.elements`), `DEF-05` (`WIREFRAME` -> `viewModel3D.mjs`), and build deterministic `Reports` tab.
3. **Stage 3 — Unify Workspaces & Persistence:** Merge `StructuralWorkspace` + `InteropWorkbench` onto `EngineeringModelProvider` + `/api/projects` (`DEF-06`), and consolidate duplicate `BIMViewer`/`CADViewer` wrappers (`DEF-07`).
4. **Stage 4 — QS, Electrical, AI & Cleanup:** Wire remaining `takeoff2` modules + `DocumentViewer` to `TakeoffBridge` + `/api/projects/{id}/takeoffs` (`DEF-10`), resolve `/arch_pro` & `/qwen_model` (`DEF-09`), and retire legacy Konva `cad_drawing.jsx` + root `main.py` (`DEF-13`).

### Open Questions for Product Owner Before Stage 3–4
1. Which LLM backend should power `AGENT_MODES.REAL_MODEL` (local Ollama `qwen_3_vl_4B.py` vs external API with tool calling)?
2. Should `FundiStudio-template-library` (`/api/templates`) be merged into `cad_ifc` (`TemplateAPI`) or kept separate?
3. What authentication/multi-user model is required beyond local loopback/LAN?
