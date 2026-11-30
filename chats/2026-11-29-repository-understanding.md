# Fundi Studio — Repository Understanding Summary

**Date:** 2026-11-29  
**Scope:** Read-only documentation review (`ARCHITECTURE_AUDIT.md`, `chats/`, `docs/`, `README.md`).

---

## 1. Markdown Files Discovered in the Repository

**Files found (top 82, excluding `node_modules`, `.git`, `build`, `.venv`, `venv`, `android`, `__pycache__`):**
- **Root:** `3D_VISUALIZATION_CODE_REFERENCE.md`, `3D_VISUALIZATION_INTEGRATION_COMPLETE.md`, `ARCHITECTURE_AUDIT.md`, `README.md`, `README_DOCKER.md`
- **`chats/`:** `2026-10-18-agent-first-home.md`, `2026-10-23-unified-bim-workbench.md`, `2026-10-25-fix-cad-bim-webpack-build.md`, `2026-11-25-system-integration.md`, `2026-11-26-structure-builder-and-drawing-intelligence.md`, `2026-11-26-system-integration-and-android-fix.md`, `2026-11-27-implementation-report.md`, `2026-11-27-mobile-ui-and-viewport-implementation.md`, `2026-11-27-structural-authoring-and-connectivity.md`, `2026-11-28-implementation-report.md`, `2026-11-28-structure-builder-repair.md`, `claude-handoffs/01-structure-builder-workspace-ui.md`, `execution_journal.md`, `fix-hdr-environment-asset.md`
- **`docs/`:** `CAD_BIM_IFC_INTEGRATION.md`, `FUNDI_STUDIO_UI_ARCHITECTURE_AUDIT.md`, `FUNDI_STUDIO_UI_CLEANUP_PLAN.md`, `UI_REFACTOR_CHANGELOG.md`, `UI_REFACTOR_DECISIONS.md`, `UI_REFACTOR_PROGRESS.md`, `UI_REFACTOR_RISKS.md`, and `docs/integration/{analysis_visualization,cad_bim_audit,canonical_engineering_model,coordinate_and_identity_mapping,final_report,ifc_that_open,mlightcad_editor,opencascade_solid_modeling,opensees_analysis}.md`
- **Subdirectories:** `src/Backend/Cad_Generator/**`, `src/Backend/Databases/{README,QUICK_REFERENCE}.md`, `src/FundiStudio-template-library/**`, `src/components/Cad_Dwg/Paper_Layout/INTEGRATION_NOTES.md`, `src/components/Drawing_Components/{Roads/Readme.md,roof-structure/README.md,slabs/README (1).md}`

**Largest files by line count:**
`ARCHITECTURE_AUDIT.md` (1,551), `docs/FUNDI_STUDIO_UI_CLEANUP_PLAN.md` (856), `docs/CAD_BIM_IFC_INTEGRATION.md` (817), `chats/2026-10-23-unified-bim-workbench.md` (793), `docs/FUNDI_STUDIO_UI_ARCHITECTURE_AUDIT.md` (520), `docs/integration/final_report.md` (421), `src/Backend/Databases/README.md` (417), `3D_VISUALIZATION_CODE_REFERENCE.md` (390), `3D_VISUALIZATION_INTEGRATION_COMPLETE.md` (363), `docs/integration/cad_bim_audit.md` (363), `docs/integration/ifc_that_open.md` (362).

---

## 2. Structured Summary

### A. What has been reported as implemented

| Module / Feature | Reported location | Reported in which .md file | Notes |
|---|---|---|---|
| Canonical Engineering Model (Python) | `src/Backend/cad_ifc/canonical.py`, `rc_model.py`, `septic_model.py`, `identity.py`, `units.py` | `docs/integration/canonical_engineering_model.md`, `final_report.md` | Schema `fundi.canonical` v1.0.0; Z-up metres; UUIDv5 GlobalIds |
| Canonical Engineering Model (Frontend) | `src/state/engineeringModel/core.js`, `EngineeringModelContext.jsx`, `index.js` | `chats/2026-10-23-unified-bim-workbench.md` §3, §5 | Schema `fundi.engineering.model/1`, transactional `applyEdit()`, `editElementGeometry()`, `analysisStatus()` |
| CAD/BIM/IFC Backend Pipeline & Store | `src/Backend/cad_ifc/{pipeline.py, dxf_export.py, generator_cad.py, generator_registry.py, ifc_export.py, mapping.py, store.py, router.py, standalone.py}` | `docs/integration/final_report.md` §4, `chats/2026-11-28-structure-builder-repair.md` | 8 RC generators -> DXF + IFC4 + SQLite mapping; later added `POST /export-structural-dxf` |
| OpenSeesPy 2D & 3D Analysis + Solver Adapter | `src/Backend/cad_ifc/{analysis.py, analysis3d.py, solver_adapter.py}`, `scripts/analysis/run_opensees.py`, `src/analysis/viewModel3D.mjs` | `docs/integration/final_report.md` §11a, `chats/2026-10-23-unified-bim-workbench.md`, `chats/2026-11-27-implementation-report.md` | Subprocess Python 3.12 OpenSeesPy + PyNite fallback; `fundi.analysis.results/1` |
| MLightCAD 2D Editor & LibreDWG | `src/components/interop/{CadDxfViewer.jsx, compat/cadSimpleViewer.js, compat/dwgConverter.js}` | `chats/2026-10-23-unified-bim-workbench.md`, `2026-10-25-fix-cad-bim-webpack-build.md`, `2026-11-28-implementation-report.md` | `@mlightcad/cad-simple-viewer` 1.7.5 + `@mlightcad/libredwg-converter` 3.15.5 |
| That Open & web-ifc BIM Viewers | `src/components/interop/{ThatOpenBimViewer.jsx, IfcBimViewer.jsx, compat/thatOpen*.js, compat/webIfc.js}` | `chats/2026-10-23-unified-bim-workbench.md`, `2026-11-27-mobile-ui-and-viewport-implementation.md` | `@thatopen/components` 3.3.3, `web-ifc` 0.0.78, `ResizeObserver` aspect fix |
| Structure 3D View & Geometry Adapter | `src/components/interop/{Structure3DView.jsx, modelGeometry.js}`, `src/components/ReinforcedConcrete/FramedandTall/builderModelAdapter.js` | `chats/2026-10-23-unified-bim-workbench.md`, `2026-11-28-structure-builder-repair.md` | R3F viewport with extruded steel profiles, PBR materials, ErrorBoundary, `isDark` theme |
| Unified Interop & RC/QS Bridge | `src/components/interop/{InteropWorkbench.jsx, UnifiedCadBimPanel.jsx}`, `src/components/components/RcCadBimModal.jsx` | `chats/2026-11-25-system-integration.md`, `2026-11-26-system-integration-and-android-fix.md` | Connects `/drawing`, `/visualise`, `/interop/cad-bim`, RC helpers, and `septik_tank.jsx` |
| Deterministic Drawing & Electrical Intelligence | `src/Backend/drawing_intelligence/{units.py, ingestion.py, spatial.py, classifier.py, structural_proposals.py, qs_measurements.py, dwg_converter.py, router.py}`, `src/Backend/electrical_intelligence/router.py`, `src/components/interop/DrawingImportScreen.jsx` | `chats/2026-11-26-structure-builder-and-drawing-intelligence.md`, `2026-11-27-implementation-report.md`, `2026-11-27-structural-authoring-and-connectivity.md` | Multi-signal unit detection, DXF/PDF/raster ingestion, double-line walls, flood-fill rooms, BS 7671 placement |
| Structure Builder Workspace (RC + Steel) | `src/components/structural-workspace/{StructuralWorkspace.jsx, StructuralWelcomeScreen.jsx, useWorkspaceState.js, ViewportHost.jsx, ViewportHeader.jsx, steelAdapter.js, structuralDxfGenerator.js, ContextualPropertiesPanel.jsx, ...}` | `chats/2026-11-27-structural-authoring-and-connectivity.md`, `2026-11-28-implementation-report.md`, `2026-11-28-structure-builder-repair.md` | 3-path welcome, blank/template authoring, Steel BIM adapter, DXF generation, Konva `VIEW_2D` removed |
| Engineering Resource Library (`/templates`) | `src/components/Templates/{TemplateLibrary.jsx, libraryCatalogue.js, libraryStorage.js, ResourcePreviewSvg.jsx, ParametricTemplatesPanel.jsx}` | `chats/2026-11-28-implementation-report.md` §4 | 8 disciplines, 5 resource types, offline `localStorage` caching, workspace handoff |
| Project Persistence DB & Alembic | `src/Backend/Databases/{types.py, config.py, project_models.py, project_router.py}`, `src/Backend/alembic/versions/0001_initial_project_tables.py` | `chats/2026-11-25-system-integration.md`, `2026-11-26-structure-builder-and-drawing-intelligence.md` | SQLite/PostgreSQL `/api/projects`; tables `fundi_projects`, `fundi_model_revisions`, `fundi_qs_takeoffs`, `fundi_design_records` |
| Agent-First Home & Mobile Shell | `src/components/components/{ChatPage.jsx, MobileBottomNav.jsx, Sidebar.jsx, RightSidebar.jsx}`, `src/hooks/useSwipeSidebar.js`, `src/components/engineering_appp.jsx` | `chats/2026-10-18-agent-first-home.md`, `2026-11-27-mobile-ui-and-viewport-implementation.md` | 51 routes, mock AI fallback removed, Fundi Blue tokens, swipe sidebar, bottom nav |
| Android / Termux Runtime Connectivity | `src/config/runtime.js`, `capacitor.config.json`, `android/app/src/main/res/xml/network_security_config.xml`, `start_backend_lan.bat` | `chats/2026-11-26-system-integration-and-android-fix.md`, `2026-11-27-structural-authoring-and-connectivity.md` | Capacitor HTTP cleartext, `10.0.2.2:8001` / `localStorage` override, RightSidebar live test |
| Shared UI Design System & Takeoff Bridge | `src/components/shared/ui/{tokens,Fields,PageLayout,Status,Feedback,TableRegion,ViewerModal,ResponsiveViewport}.jsx`, `src/state/{takeoffBridge.js, recentTools.js}` | `docs/UI_REFACTOR_PROGRESS.md`, `chats/2026-11-27-mobile-ui-and-viewport-implementation.md` | Tailwind tokens, `--fundi-*` CSS vars, TakeoffBridgeContext, recentTools |

---

### B. Git history context

1. **2026-06-26** (`ARCHITECTURE_AUDIT.md`): Branch `main`, HEAD `483132d` ("front end updates"), 37 commits, 906 tracked files, clean working tree.
2. **2026-10-18** (`chats/2026-10-18-agent-first-home.md`): Branch `feature/cad-bim-ifc-integration`, baseline commit `497ea33`.
3. **2026-10-21 to 2026-10-25** (`docs/UI_REFACTOR_PROGRESS.md`, `chats/2026-10-23-unified-bim-workbench.md`, `2026-10-25-fix-cad-bim-webpack-build.md`): Branch `feature/cad-bim-ifc-integration`.
4. **2026-11-25 to 2026-11-27** (`chats/2026-11-25-system-integration.md`, `2026-11-26-*`, `2026-11-27-implementation-report.md`): Branch `feature/cad-bim-ifc-integration`, starting HEAD `f582689b88ffafce0676c81ad375840703f884dd` ("m-light cad fixes"). Note: `.git/index` reported `bad signature 0x00000000 / fatal: index file corrupt`, backed up to `.git/index.bak-20261126`.
5. **2026-11-28** (`chats/2026-11-28-structure-builder-repair.md`): Branch `feature/cad-bim-ifc-integration`, commit `369c1446a42d6e4251394c2e324c336d076b1c06`.

---

### C. The seven representation layers — current state

- **Layer A (Source documents — immutable, hashed files):** `src/Backend/drawing_intelligence/ingestion.py` (`ingest_drawing()`) computes SHA-256 `source_hash` and extracts `RawSheet` / `RawEntity` + `UnitsReport` for `.dxf`, vector `.pdf`, and raster images. Stored on disk (`uploads/` / `public/cad/`) + in-memory session dict.
- **Layer B (Interpreted architectural objects / proposals):** `spatial.py` (`SpatialDocument`: double-line walls, flood-fill rooms, columns, `StructuralGrid`), `classifier.py` (`classify_sheet()`), and `structural_proposals.py` (`StructuralProposalDocument` with `ProposedColumn`, `ProposedBeam`, `ProposedSlab`, `ProposedSupport`, `assumptions`, `warnings`). Served over HTTP and reviewed in `DrawingImportScreen.jsx`.
- **Layer C (Canonical building model — authoritative):** Backend `src/Backend/cad_ifc/canonical.py` (`fundi.canonical` v1.0.0) with `model_hash` and per-element `fingerprint`; Frontend `src/state/engineeringModel/core.js` (`fundi.engineering.model/1`) + `builderModelAdapter.js` (`builderToCanonicalModel()`). Stored in React state, `sessionStorage`, and `fundi_model_revisions` (`document_json`) via `/api/projects/{id}/revisions`.
- **Layer D (Analytical FEM model — derived):** `src/Backend/cad_ifc/analysis.py` (`canonical_to_analysis()`) & `analysis3d.py` + `solver_adapter.py` -> OpenSeesPy / PyNite -> `fundi.analysis.results/1`. Consumed by `src/analysis/viewModel3D.mjs` & `viewModel.mjs`. Ephemeral solver output attached in frontend state (`attachAnalysisDocument`, revision-stamped).
- **Layer E (Engineering design records):** Existing RC/Steel/Timber/Masonry calculation routers + `DesignCalculationRecord` (`fundi_design_records` table in `project_models.py`). Stored in component `useState`; 30 legacy tables in `Databases/models.py` remain uncalled.
- **Layer F (QS measurements):** `src/Backend/drawing_intelligence/qs_measurements.py` (`QSMeasurementDocument`, NRM2 rules), `takeoff2/*`, `TakeoffBridgeContext` (`src/state/takeoffBridge.js`), and `QsTakeoffRecord` (`fundi_qs_takeoffs`).
- **Layer G (BIM / IFC exchange):** `src/Backend/cad_ifc/ifc_export.py` (IfcOpenShell `IFC4`, UUIDv5 GlobalIds) + `mapping.py` (SQLite `fundi_entity_links` / `fundi_drawings`) + `ThatOpenBimViewer.jsx` / `IfcBimViewer.jsx`. Stored on disk (`public/ifc/*.ifc`, `public/cad/*.dxf`) + SQLite mapping DB.

---

### D. What the documentation says is connected

1. **Drawing Intelligence -> Structure Builder & ElectricalApp:** `DrawingImportScreen.jsx` -> `POST /api/drawing/upload` -> `/ingest/{id}` -> `/review/{id}` -> `/structural-proposals/{id}` -> `StructuralWorkspace` (`handleImportProposals`) or `/api/electrical/place-devices` -> `useElectricalStore`.
2. **RC Generators -> Canonical Model -> DXF + IFC4 + MLightCAD + ThatOpen:** `InteropWorkbench.jsx` / `UnifiedCadBimPanel.jsx` / `ParametricTemplatesPanel.jsx` -> `/api/cad-ifc/generate` & `/model/{id}` -> `CadDxfViewer` + `ThatOpenBimViewer` + `Structure3DView`.
3. **Structure Builder -> Canonical Model -> 3D & DXF:** `useWorkspaceState` -> `builderToCanonicalModel` -> `buildCanonicalBoxes` -> `Structure3DView`, and `structuralDxfGenerator.js` -> `POST /api/cad-ifc/export-structural-dxf` -> `CadDxfViewer`.
4. **Canonical Model -> OpenSeesPy Analysis -> 2D/3D Results:** `POST /api/cad-ifc/analysis` -> `fundi.analysis.results/1` -> `viewModel3D.mjs` -> `Structure3DView`.
5. **Structure Builder -> Project Persistence DB:** `TopAppBar` Save / `StructuralWelcomeScreen` Open -> `GET/POST /api/projects` & `/api/projects/{id}/revisions`.
6. **Engineering Library (`/templates`) -> Target Workspaces:** `TemplateLibrary.jsx` -> `libraryStorage.js` (`fundi_library_handoff_v1`) -> `/structural/workspace`, `/drawing`, `/visualise`, `/quantity/manual/boq`.
7. **QS Roof/Septic -> Global Takeoff Sheet:** `TakeoffBridgeContext`.
8. **Android WebView -> Backend:** `src/config/runtime.js` (`isCapacitorNative`, `fundi_api_base_override`) + `network_security_config.xml` + `RightSidebar.jsx` health test.

---

### E. What the documentation admits is incomplete or missing

1. **No live browser / WebGL / physical Android device UI verification** across all journals and `final_report.md` §10.
2. **XDATA preservation on MLightCAD `dxfOut` is unverified** (`final_report.md` §7, §10).
3. **No two-way CAD -> Canonical Model mutation:** `/reconcile/{id}` only reports drift.
4. **IFC limitations:** No `IfcReinforcingBar` geometry, no `IfcOpeningElement` Boolean cuts in IFC, no IFC import -> canonical elements, no commercial IFC round-trip certification.
5. **Legacy dead code & unfixed engineering defects (`ARCHITECTURE_AUDIT.md`):** Fabricated geoid formula, rise-and-fall levelling bug, chained EDM bug, unmounted surveying routers, broken legacy DXF generators (`autocad_drawer.py`, `Foundation_autocad_generator.py`), 30 unused SQLAlchemy tables, no auth/multi-user locking.
6. **Corrupt `.git/index`:** Backed up to `.git/index.bak-20261126`, unrepaired.

---

### F. The database schema — as documented

1. **Active Project Persistence Schema (`project_models.py` & `alembic/versions/0001_initial_project_tables.py`):** `fundi_projects`, `fundi_model_revisions`, `fundi_qs_takeoffs`, `fundi_design_records`.
2. **Active CAD/IFC Mapping Schema (`mapping.py`, SQLite):** `fundi_drawings`, `fundi_entity_links`.
3. **Active Geotechnical Schema (`SoilMechanics/models.py`, SQLite `soil_mechanics.db`):** `Project`, `Borehole`, `Sample`, `LaboratoryTest`, `EngineeringAnalysis`.
4. **Legacy Unused PostgreSQL Schema (`Databases/models.py`, 30 tables):** 5 surveying tables, 9 QS tables, 3 steel tables, 8 RC tables (per `ARCHITECTURE_AUDIT.md` §10, uncalled in live routes).

---

### G. The API surface — as documented

- **Core (`main.py`):** `GET /`, `GET /health`, `GET /db-status`, `GET /uploads/{filename}`, `GET /generated/{filename}`
- **Projects (`/api/projects`):** `GET /api/projects`, `POST /api/projects`, `GET /api/projects/{id}`, `POST /api/projects/{id}/revisions`
- **CAD/BIM/IFC (`/api/cad-ifc`):** `GET /units`, `GET /health`, `GET /generators`, `POST /generate`, `GET /models`, `GET /model/{model_id}`, `GET /links/{model_id}`, `GET /entities/{model_id}`, `POST /reconcile/{model_id}`, `POST /export`, `POST /analysis`, `GET /analysis/engine`, `GET /file/{model_id}.{ext}`, `POST /export-structural-dxf`
- **Drawing & Electrical Intelligence:** `POST /api/drawing/upload`, `/ingest/{file_id}`, `/spatial/{file_id}`, `GET /review/{file_id}`, `POST /structural-proposals/{file_id}`, `POST /qs-measurements/{file_id}`, `POST /api/electrical/place-devices`
- **Engineering & QS Routers:** `/surveying_router/api/*`, `/earthworks/*`, `/monitoring_router/*`, `/geoid/*`, `/route-surveying/*`, `/utilities/*`, `/soil/*`, `/arch_pro/*`, `/timber_router/*`, `/masonry_router/*`, `/framed_full/analyze-full`, `/automated_design/run-design`, `/framed_tall/analyze`, `/api/export-dxf`, `/api/export-wall-dxf`, `/api/export-foundation-dxf`, `/retaining_bs/generate-dxf`, `/drawings/*`, plus ~16 `takeoff2` routers.

---

### H. Frontend components — as documented

- **Shell & Navigation:** `engineering_appp.jsx`, `ChatPage.jsx`, `Sidebar.jsx`, `RightSidebar.jsx`, `MobileBottomNav.jsx`, `EngineeringMessageRenderer.jsx`
- **Interop / CAD / BIM:** `InteropWorkbench.jsx`, `UnifiedCadBimPanel.jsx`, `CadDxfViewer.jsx`, `ThatOpenBimViewer.jsx`, `IfcBimViewer.jsx`, `Structure3DView.jsx`, `AnalysisDiagram2D.jsx`, `DrawingImportScreen.jsx`, `RcCadBimModal.jsx`
- **Structure Builder:** `StructuralWorkspace.jsx`, `StructuralWelcomeScreen.jsx`, `TopAppBar.jsx`, `StageNavToolbar.jsx`, `ModelTreeSidebar.jsx`, `ViewportHeader.jsx`, `ViewportHost.jsx`, `WireframeAnalysisToolbar.jsx`, `ModelStagePanel.jsx`, `LoadsManagerPanel.jsx`, `AnalysisStagePanel.jsx`, `DesignStagePanel.jsx`, `MembersStagePanel.jsx`, `ContextualPropertiesPanel.jsx`, `BottomResultsPanel.jsx`, `MemberDesignerBridge.jsx`, `MobileWorkspaceShell.jsx`
- **Templates:** `TemplateLibrary.jsx`, `ParametricTemplatesPanel.jsx`, `ResourcePreviewSvg.jsx`
- **Shared UI:** `tokens.js`, `Fields.jsx`, `PageLayout.jsx`, `Status.jsx`, `Feedback.jsx`, `TableRegion.jsx`, `ViewerModal.jsx`, `ResponsiveViewport.jsx`, `DesignCodeToggle.jsx`, `FrameInputs.jsx`
- **Domain Modules:** `RCBeamDesigner.jsx`, `Columnmain.jsx`, `distribution.jsx`, `Three.jsx`, `steel_design_app.jsx`, `bolted_connections_frontend.jsx`, `ElectricalApp.jsx`, `PlumbingApp.jsx`, `EnglishMethodTakeoffSheet.jsx`, `UniversalSheet` / `UniversalBOQ`, `DocumentViewer.jsx`, `soil_mechanics.jsx`, `surveying_app.jsx`, `visualise_component.jsx`

---

### I. Test results reported in the documentation

- `test_cad_ifc_poc.py`: 22/22 PASS
- `test_cad_ifc_engineering.py`: 40/40 PASS
- `test_cad_ifc_api.py`: 20/20 PASS (24/24 after analysis route)
- `test_cad_ifc_analysis.py`: 11/11 PASS
- `test_analysis3d.py`: 14/14 PASS
- `test/solid-septic.test.mjs`: 13/13 PASS
- `node test/analysis-viewmodel.test.mjs`: 13/13 PASS
- `src/Backend/tests/test_projects_db.py`: 6/6 assertions PASS
- `src/Backend/drawing_intelligence/tests/test_drawing_intelligence.py`: 3/3 PASS
- Frontend Jest suites: 5/47 (`2026-10-21`) -> 11/142 (`2026-10-23`) -> 12/148 (`2026-11-25`–`2026-11-27`) -> additional suites added `2026-11-28` (`dwgConverter.test.js`, `libraryCatalogue.test.js`, `steelAdapter.test.js`, `structureBuilderIntegrity.test.js`).

---

### J. Chronological implementation sequence

1. `2026-06-26`: Baseline `ARCHITECTURE_AUDIT.md` on `main` (`483132d`).
2. `2026-10-18`: Agent-first `ChatPage`, route parity, mock AI removal.
3. `2026-10-21`: Shared UI kit, `TakeoffBridgeContext`, `recentTools`, first Jest tests.
4. `2026-10-23`: Canonical model, real MLightCAD + ThatOpen + web-ifc, `Structure3DView`, OpenSees 3D, HDR fallback.
5. `2026-10-24`: Legacy `InteractiveStructureBuilder` deterministic DXF import.
6. `2026-10-25`: Webpack 5 `package.json` exports fix for MLightCAD.
7. `2026-11-25`: `UnifiedCadBimPanel`, `ParametricTemplatesPanel`, `RcCadBimModal`, `/api/projects` DB persistence, port 8000 fixes.
8. `2026-11-26`: Android HTTP cleartext & `runtime.js` `10.0.2.2`, `drawing_intelligence`, `electrical_intelligence`, `solver_adapter.py`, Alembic `0001_initial_project_tables`, `DrawingImportScreen`.
9. `2026-11-27`: Fundi Blue tokens, `MobileBottomNav`, `useSwipeSidebar`, `ResponsiveViewport`, `StructuralWelcomeScreen`, `RightSidebar` diagnostics, `dwg_converter.py`.
10. `2026-11-28`: LibreDWG WASM, canonical authoring, Engineering Resource Library (`/templates`), Steel integration (`steelAdapter.js`), RC slab/beam Z-up fix, Konva `VIEW_2D` removal, `export-structural-dxf`, `Structure3DView` ErrorBoundary/theme fix.

---

### K. Conflicts and inconsistencies in the documentation

1. **DWG Support Status:** `final_report.md` §7 & `2026-11-27-implementation-report.md` exclude LibreDWG (GPL-3.0), whereas `2026-11-28-implementation-report.md` §1 adds `@mlightcad/libredwg-converter@^3.15.5` and `@mlightcad/libredwg-web@^0.7.17`.
2. **Legacy Konva `VIEW_2D` / `StructuralCanvas`:** `2026-11-28-implementation-report.md` §2 updates `StructuralCanvas.jsx`, while `2026-11-28-structure-builder-repair.md` removes `VIEW_2D` (`StructuralCanvas`) from `ViewportHost.jsx` and `ViewportHeader.jsx`.
3. **3D Visualization Docs vs Reality:** `ARCHITECTURE_AUDIT.md` flags `3D_VISUALIZATION_INTEGRATION_COMPLETE.md` as contradicting actual code.
4. **Component Naming Drift:** `claude-handoffs/01-structure-builder-workspace-ui.md` specifies `EngineeringRibbon`, `ProjectExplorer`, `PropertiesInspector`, `AnalysisResultsBar`, whereas `structural-workspace/` uses `TopAppBar`, `StageNavToolbar`, `ModelTreeSidebar`, `ContextualPropertiesPanel`, `BottomResultsPanel`.

---

### L. Confidence assessment

- **HIGH confidence:** `cad_ifc` canonical model / IFC4 / SQLite mapping / OpenSeesPy 2D & 3D, `drawing_intelligence`, `electrical_intelligence`, `project_router.py`, Alembic migrations, frontend `core.js`, `runtime.js`, `viewModel3D.mjs`, `builderModelAdapter.js`, `modelGeometry.js`, `steelAdapter.js`, `libraryCatalogue.js`, shared UI tokens, and build/asset scripts.
- **LOW confidence:** Live browser & Android WebView rendering of MLightCAD, That Open, LibreDWG WASM, and `Structure3DView`; XDATA survival through MLightCAD `dxfOut`; legacy surveying/DXF defect fixes.
- **Three key things to verify in source code next:**
  1. Which endpoint `useAnalysisEngine.js` calls and whether its output matches `Structure3DView.jsx` (`viewModel3D.mjs`).
  2. Whether `src/Backend/main.py` boots cleanly with all ~45+ routers without import hangs or missing dependencies.
  3. How `StructuralWorkspace.jsx` handles blank-project authoring now that Konva `VIEW_2D` was removed.

---

## 3. Open Question Before Proceeding

With Konva `VIEW_2D` (`StructuralCanvas`) removed from `ViewportHost.jsx` in `2026-11-28-structure-builder-repair.md` and replaced by MLightCAD (`CAD / DXF`), **how should interactive blank-project authoring (placing columns, beams, walls, and slabs at grid intersections) work in Structure Builder going forward — through MLightCAD drawing/selection commands synchronized back to the canonical model, or through interactive 3D placement in `Structure3DView` / numeric Building Setup forms?**
