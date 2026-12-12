# BIM Components Reorganization Report
Date: 2026-12-09
Branch: `feature/cad-bim-ifc-integration`

## Summary
Inspected all scattered files and nested package folders inside `src/components/bim_components/new components/`, verified exact duplicates via SHA-256 hashes, resolved filename collisions, moved every unique file into its appropriate repository root directory (`src/`, `public/`, `src/Backend/`, `scripts/`, `docs/`, `tests/`), and removed the old `src/components/bim_components/new components/` directory.

## Deduplication & Cleanup
- Verified via SHA-256 that files duplicated across the root of `new components/` and nested sub-packages (`backend/`, `fundi-elevations/`, `fundi-detail-views/`, `fundi-layout-sheets/`, `fundi-3d-view/`, `src/`) were byte-for-byte identical.
- Skipped stale `__pycache__/` `.pyc` files and the empty `New Text Document.txt`.
- Removed `src/components/bim_components/new components/` after confirming all unique files were copied.

## Collision Resolutions
1. **`elevationDrawing.ts`**: Both exterior elevations (`fundi-elevations`) and interior elevations (`interior-elevation`) had an `elevationDrawing.ts` targeting `src/components/BIM/Views/`.
   - Kept exterior `src/components/BIM/Views/elevationDrawing.ts`.
   - Renamed interior elevation helper to `src/components/BIM/Views/interiorElevationDrawing.ts`.
   - Updated imports in `src/components/BIM/Views/InteriorElevationView.tsx` and `tests/interior-elevation/logic.test.ts`.
2. **Backend test filenames**:
   - `fundi-detail-views/backend/tests/test_routes.py` -> `src/Backend/tests/test_detail_routes.py`
   - `interior-elevation/interior-elevation/backend/tests/test_route.py` -> `src/Backend/tests/test_interior_elevation_route.py`

## Target Directory Mapping

### Frontend (`src/` & `public/`)
- **Types (`src/types/`):** `bim.ts`
- **Redux Store (`src/store/`):** `bimNavigatorSlice.ts`, `bimAuthorSlice.ts`, `bimAuthorActions.ts`, `bimViewSlice.ts`, `layoutSlice.ts`
- **Hooks (`src/hooks/`):** `useBIMCanvas.ts`, `useBIMAuthor.ts`, `__tests__/useBIMAuthor.test.tsx`
- **Lib (`src/lib/`):** `ThatOpenSingleton.ts`, `bim/{elementInfo.ts, modelLoader.ts, renderModes.ts, renderProfile.ts, storeys.ts}`
- **BIM Components (`src/components/BIM/`):**
  - `Navigator/`: `ProjectNavigator.tsx`, `ProjectNavigator.css`, `interiorElevationNodes.ts`, `__tests__/ProjectNavigator.test.tsx`
  - `Canvas/`: `BIMCanvasController.tsx`, `__tests__/BIMCanvasController.test.tsx`
  - `Author/`: `BIMAuthorToolbar.tsx`, `__tests__/BIMAuthorToolbar.test.tsx`
  - `Views/`: `FloorPlanView.tsx`, `FloorPlanView.test.tsx`, `ElevationView.tsx`, `ElevationView.test.tsx`, `ElevationTitleBlock.tsx`, `elevationDrawing.ts`, `SectionView.tsx`, `section.test.tsx`, `sectionMarker.ts`, `sectionTypes.ts`, `cadHost.ts`, `InteriorElevationView.tsx`, `interiorElevationDrawing.ts`, `interiorElevationTypes.ts`, `faces.ts`, `mlightcadRenderer.ts`, `ThreeDView.tsx`, `LayoutView.tsx`, `DetailView.tsx`, `DetailBubbles.tsx`, `DetailsNavigator.tsx`
  - `Layout/`: `ViewFrame.tsx`, `layoutGeometry.ts`
  - `Details/`: `api.ts`, `detailsStore.ts`, `geometry.ts`, `types.ts`
  - `Tools/`: `AddSectionTool.tsx`, `AddSectionToolConnected.tsx`, `CreateDetailTool.tsx`
  - `Panels/`: `StructuralPanel.tsx`, `LiveBOQPanel.tsx`, `LiveBOQPanel.css`, `LiveBOQPanel.test.tsx`, `qsSyncClient.ts`, `ModelCheckerPanel.tsx`, `modelCheckerApi.ts`, `exportModelCheckReport.ts`, `__tests__/{StructuralPanel.test.tsx, ModelCheckerPanel.test.tsx}`
  - `Dashboard/`: `BOQDashboard.tsx`, `boqMath.ts`, `boqTypes.ts`, `__tests__/boqMath.test.ts`
  - `Collaboration/`: `MarkupLayer.tsx`, `geometry.ts`, `offlineQueue.ts`, `types.ts`, `useMarkupSync.ts`, `__tests__/MarkupLayer.test.tsx`
  - `Mobile/`: `BIMMobileView.tsx`, `__tests__/BIMMobileView.test.tsx`, `__tests__/service-worker.test.ts`
  - `Assistant/`: `BIMAssistant.tsx`, `__tests__/BIMAssistant.test.tsx`
- **StructureBuilder (`src/components/StructureBuilder/`):** `StructureBuilderLoader.ts`, `__tests__/StructureBuilderLoader.test.ts`
- **BOQ (`src/components/BOQ/`):** `BOQ.jsx`
- **PWA (`public/`):** `manifest.webmanifest`, `offline.html`, `service-worker.js`
- **Frontend Tests:** `src/__tests__/{threeDView.test.ts, layout.test.tsx}`, `tests/frontend/{detail.test.mjs, harness.tsx}`, `tests/interior-elevation/{logic.test.ts, view.test.mjs}`

### Backend (`src/Backend/`)
- **Alembic (`src/Backend/alembic/versions/`):** `0002_bim_views.py`
- **Routers (`src/Backend/api/routers/`):** `bim_import.py`, `sync_canvas.py`, `place_block.py`, `check_model.py`, `bim_assistant.py`, `bim_structural_sync.py`, `bim_view_svg.py`, `export_layout.py`, `qs_sync.py`
- **Schemas & Services (`src/Backend/api/`):** `schemas/model_check.py`, `services/{bim_block_registry.py, model_repository.py, structural_sync_core.py}`, `services/model_checker/{common.py, compliance.py, geometry.py}`, `services/bim_assistant/{intent_classifier.py, narrative_handler.py, query_handlers.py}`
- **BIM Modules (`src/Backend/bim/` & `src/Backend/bim_collab/`):**
  - `bim/`: `elevation.py`, `elevation_route.py`, `elevation_service.py`, `routes_cut_section.py`, `section_cutter.py`, `interior_elevation.py`, `interior_elevation_route.py`, `svg_renderer.py`, `details/*`, `boq/*` (with `data/rate_table.json`), `qs/*`
  - `bim_collab/`: `__init__.py`, `notify.py`, `routes.py`, `schemas.py`, `store.py`, `ws.py`, `tests/test_markup.py`
- **Cad_Generator & Guards:** `src/Backend/label_guard.py`, `src/Backend/Cad_Generator/engineering_system/core/text_scaling.py`
- **Requirements:** `src/Backend/requirements-boq.txt`, `src/Backend/requirements-model-checker.txt`
- **Backend Tests (`src/Backend/tests/`):** `test_bim_import.py`, `test_sync_canvas.py`, `test_bim_structural_sync.py`, `test_view_svg.py`, `test_bim_assistant.py`, `test_export_layout.py`, `test_check_model.py`, `test_bim_block_registry.py`, `test_qs_sync.py`, `test_full_boq.py`, `test_cut_section_route.py`, `test_section_cutter.py`, `test_interior_elevation.py`, `test_interior_elevation_route.py`, `test_details.py`, `test_detail_routes.py`, `test_elevation.py`

### Scripts & Docs
- `scripts/cleanup_takeoff2_orphans.sh`
- `docs/bim/`: `sample-A1.pdf`, `README_layout_sheets.md`, `README_interior_elevation.md`, `README_full_boq.md`, `README_model_checker.md`, `boq_LIMITATIONS.md`

## Next Steps
- Mount the new FastAPI routers in `src/Backend/main.py` and configure dependency overrides where required.
- Wire the new Redux slices (`bimNavigatorSlice`, `bimAuthorSlice`, `bimViewSlice`, `layoutSlice`) into the root Redux store.
- Run `pytest` (backend) and frontend test suites to verify all module imports after reorganization.
