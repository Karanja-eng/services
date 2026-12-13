# P40 Journal — Geotech in the Site Model + P39 Leftovers

## Files Changed

### BIM Contract, Store & Migration
- `src/bim/engine/bim-contract.ts` — Bumped `BIM_CONTRACT_VERSION` to `'1.5'`; added `BoreholeLayerParams`, `BoreholeLayer`, `SptReading`, `BoreholeSample`, `BoreholeLabTest`, `GroundwaterObs`, `BoreholeLog`, `SoilParamSet`, `SiteGeotech`, and `SiteModel.geotech?: SiteGeotech`.
- `src/bim/engine/fundi-migrate.ts` — Bumped `CURRENT_FORMAT` to `5`; added `v4to5` migration preserving backward compatibility for `.fundi` files without `site.geotech`.
- `src/bim/engine/bim-store.ts` — Added `computeGeotechSourceHash`, `refreshParamSetHashes`, and undoable commands for `BoreholeLog`, `BoreholeLayer`, `SptReading`, `BoreholeSample`, `BoreholeLabTest`, `GroundwaterObs`, and `SoilParamSet` (updates bump source hash so dependent designs detect staleness).
- `src/bim/StructuralBridge.ts` — Added `soilParamSetId`, `soilParamSetVersion`, and `soilSource` to `StructuralDesignResult` and `applyDesignResultsCommand`; extended `isElementDesignStale` to flag designs when the linked `SoilParamSet.version` changes.
- `src/bim/siteLayers.ts` — Updated `createSiteBoreholesLayer` to render per-layer coloured cylinders in local-origin coordinates from `site.geotech.logs`.
- `src/bim/engine/site-export.ts` — Extended `exportGeoJsonWgs84` to emit `footprint` Polygon features.

### New Geotech Engines & Adapters
- `src/bim/engine/site-geotech.ts` — `getBoreholeProfile`, `getDesignSoilParams` (nearest / IDW), `getGwtDepth`, `getTopsoilThickness`, `computeCharacteristicValue`, `computeAllowableBearingViaBackend`, and `buildFenceSection`.
- `src/bim/engine/soil-classify.ts` — `classifyUSCS` (coarse grading `Cu`/`Cc`, dual symbols, fine A-line), `classifyAASHTO` (group + group index), and `classifyBS5930Note` (descriptive-only).
- `src/bim/engine/geotech-correlations.ts` — User-editable SPT correlation tables (`DEFAULT_SPT_CORRELATIONS`: Peck et al. 1974, Stroud 1974, Bowles 1996) + `interpolateSptCorrelation` always labelled `"indicative – engineer to verify"`.
- `src/bim/engine/site-geotech-export.ts` — `exportBoreholeLogPdf` (`jsPDF`), `exportBoreholeScheduleCsv`, `exportLabResultsCsv`.
- `src/bim/engine/site-geotech-import.ts` — Legacy `soil_mechanics.db` read adapter (`importLegacySoilDbRecords`, `fetchAndImportLegacySoilDb`) mapping `Boring` and `SoilSample` into `site.geotech` with provenance `'imported'`.

### UI Components
- `src/components/shared/SiteSoilSelector.jsx` — Reusable "Use site soil" selector prefilling design inputs and tracking `paramSetId` + `version` + `'manual'` override flag.
- `src/components/ReinforcedConcrete/Foundations/foundation_main_app.jsx`, `BsCodes.jsx` — Linked `SiteSoilSelector` and `siteSoil` prefill.
- `src/components/ReinforcedConcrete/Rwall/main_app_component.jsx`, `rc_retaining_app.jsx` — Linked `SiteSoilSelector` and `siteSoil` prefill / `soil_override`.
- `src/components/takeoff2/Basement_Takeoff.jsx` — Added `siteSoilId` / `soilSource` state for site soil linkage.
- `src/components/Soil_mechanics/soil_mechanics.jsx` — Replaced hardcoded `SoilProfile3D` mock with `useSite()`.
- `src/components/Surveying/Site/BoreholeLogEditor.jsx` — Borehole log editor (layers, SPT, samples, lab tests, groundwater observations, USCS/AASHTO auto-suggest).
- `src/components/Surveying/Site/SiteWorkspace.jsx` — Added `Investigation` tab (`BoreholeLogEditor`), vertical benchmark calibration UI, and `importMeasuredRls` CSV picker.
- `src/components/Surveying/Site/SiteMapSurface.jsx` — Added `site-setbacks-line`, `site-footprints-line`, and `site-contours-line` MapLibre GeoJSON sublayers.

### Backend (Python)
- `src/Backend/calculations/Retaining/New_retaining.py` — Added `soil_override: Optional[Dict[str, float]] = None` + `model_post_init` on `DesignInput`.
- `src/Backend/calculations/SoilMechanics/models.py` — Added `get_project_borings`, `get_boring`, `get_project_samples`, `get_boring_samples`.
- `src/Backend/calculations/SoilMechanics/soil_router.py` — Added `/soil/database/project/{project_id}/borings`, `/soil/database/boring/{boring_id}`, `/soil/database/project/{project_id}/samples`, `/soil/database/boring/{boring_id}/samples` (returning `recovery_percent` from `SoilSample` ORM).

### Tests
- `src/bim/__tests__/siteGeotech.test.ts` — Unit tests for geotech commands/undo-redo, hash staleness propagation to `StructuralBridge`, nearest/IDW selectors, USCS/AASHTO classification, SPT correlation mechanics, PDF/CSV exports, legacy DB import, `.fundi` v4→v5 migration, and 3D borehole layer creation.
- `src/Backend/tests/test_geotech_endpoints.py` — Pytest coverage for `soil_router.py` boring/sample read endpoints, `atterberg.py` fine-grained USCS parity, and `New_retaining.DesignInput` `soil_override`.

## Decisions
- Reused `BIMStore` / `ProjectContext` and existing Python calculators (`bearing__setlement.py`, `atterberg.py`, `New_retaining.py`); no parallel stores or duplicate calculation engines added.
- `soil_router.py` sample endpoints expose actual `SoilSample` ORM fields (`recovery_percent`, `uscs_classification`, `visual_description`, `moisture_content`, `spt_n_value`) rather than non-existent `sample_type`.
- `QuantityEngine.ts` and `Erathworks/eartworks_backend.py` left untouched for P41.

## Test Results
- **Vitest** (`.\node_modules\.bin\vitest.cmd run src/bim/__tests__/siteGeotech.test.ts src/bim/__tests__/siteCalibrationAndGrid.test.ts src/bim/__tests__/siteModel.test.ts src/bim/engine/fundi.test.ts`): **4 test files passed, 26/26 tests passed**.
- **Pytest** (`Set-Location src/Backend; python -m pytest tests bim bim_collab -q`): **373 passed, 2 skipped, 49 warnings in 59.64s**.
- **Strict 3D Singleton Check** (`node scripts/check-3d-singletons.mjs --strict`): **exit 0** (`check-3d-singletons OK (strict=true, pending_migration=0)`).

## Leftovers
- **Live browser / E2E UI smoke test** for `SiteMapSurface.jsx` (sublayers, footprint drag/rotate), `BoreholeLogEditor.jsx`, `SiteWorkspace.jsx` (vertical calibration & `importMeasuredRls` picker), `SoilProfile3D`, and `SiteSoilSelector.jsx` — unverified in a live browser runtime.
- **`Basement_Takeoff.jsx`**: `siteSoilId`/`soilSource` state was added, while rendering `SiteSoilSelector` in the JSX and wiring its prefill into basement takeoff inputs remains to be completed/verified in UI.
