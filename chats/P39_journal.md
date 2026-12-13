# P39 Journal — Site Map UI + Survey Grid + Site Calibration + Attestation

## Files Changed
- `package.json`: added `maplibre-gl`, `terra-draw`, `terra-draw-maplibre-gl-adapter`.
- `src/bim/engine/bim-contract.ts`: bumped `BIM_CONTRACT_VERSION = '1.4'`; added `SiteAttestation`, `SiteAuditEntry`, `SiteHorizontalCalibration`, `SiteVerticalCalibration`, `SiteCalibration`, `SiteCrs.calibration`, `SitePlot.attestation`, `SiteFootprint.origin` / `modelOrigin`, and `SiteModel.audit`.
- `src/bim/engine/fundi-migrate.ts`: bumped `CURRENT_FORMAT = 4` and added `v3to4`.
- `src/bim/engine/bim-store.ts`: added undoable `Commands.setSiteCalibration`, `Commands.clearSiteCalibration`, and `Commands.upgradeProvenance` (enforces non-empty attestation `{ by, date, ref }` and appends to `site.audit[]`).
- `src/bim/engine/site-calibration.ts` (new): 2D Helmert 4-parameter similarity least squares (`solveHelmert2D`, `applyHelmert2D`, `invertHelmert2D`) with centroid centering and degenerate/colinear guards; vertical shift/plane calibration (`solveVerticalCalibration`, `applyVerticalCalibration`, `invertVerticalCalibration`).
- `src/bim/engine/survey-grid.ts` (new): `generateSurveyGrid`, `promoteStationsKind`, `importMeasuredRls`.
- `src/bim/engine/site-export.ts` (new): `exportCoordinateScheduleCsv`, `exportTotalStationCsv`, `exportGeoJsonWgs84`, `exportLevellingSheetPdf` (`jsPDF`), `exportGridAndBoundaryDxf` (ASCII DXF round-tripping `parseDxf`).
- `src/bim/engine/site-transform.ts` (new): `modelToSite`, `siteToModel`, `modelPolygonToSite`, `sitePolygonToModel`, `footprintFromModel`, `footprintSitePolygon`.
- `src/bim/engine/site-math.ts` & `src/bim/engine/site-rules.ts`: updated `siteCoveragePercent` and `validateFootprint` to use `footprintSitePolygon`.
- `src/bim/siteLayers.ts`: updated `createSiteFootprintsLayer` to render footprints at transformed site positions.
- `src/bim/map/imageryProviders.ts` (new): imagery provider registry (`osm-standard` default only, no Google/proprietary defaults), custom XYZ URL/key registration, local georeferenced image overlay (`registerLocalImageOverlay`), and `MAP_PRELIMINARY_BANNER`.
- `src/bim/ViewportHost.ts`: added exclusive WebGL `suspend()`, `resume()`, and `isSuspended()`.
- `scripts/check-3d-singletons.mjs`: added one explicit allowlist entry for `src/components/Surveying/Site/SiteMapSurface.jsx`.
- `src/components/Surveying/Site/SiteMapSurface.jsx` (new): MapLibre GL + Terra Draw surface with pluggable coordinate geocoder, basemap switch, custom XYZ, draw/measure/edit tools, editable vertex table (marks `'imported'`), attestation modal, Android `pixelRatio` cap / no 3D pitch, and `ViewportHost.suspend()`/`resume()`.
- `src/components/Surveying/Site/SiteWorkspace.jsx` (new): lazy-loaded `map | terrain | grid | calibration` workspace reusing `TerrainModeler` and `SiteMapSurface`.
- `src/components/engineering_appp.jsx` & `src/navigation/toolRegistry.js`: added `/surveying/site` route.
- `src/bim/engine/fundi.test.ts`, `src/bim/__tests__/siteModel.test.ts`, `src/bim/__tests__/siteCalibrationAndGrid.test.ts` (new), `src/Backend/tests/test_surveying_routers.py`: updated migration expectations and added P39 unit/integration tests + `control_survey.py` Helmert cross-check.

## Test Results
- `.\node_modules\.bin\vitest.cmd run src/bim/__tests__/siteCalibrationAndGrid.test.ts src/bim/__tests__/siteModel.test.ts src/bim/engine/fundi.test.ts`: **3 files passed, 21/21 tests passed** (`siteCalibrationAndGrid.test.ts` 8/8, `siteModel.test.ts` 6/6, `fundi.test.ts` 7/7).
- `Set-Location src/Backend; python -m pytest tests bim bim_collab -q`: **370 passed, 2 skipped** (includes `test_helmert_reference_matches_control_survey`).
- `node scripts/check-3d-singletons.mjs --strict`: **exit 0 (`check-3d-singletons OK (strict=true, pending_migration=0)`)**.

## Leftovers / Unverified
- `SiteMapSurface.jsx` interactive MapLibre/Terra Draw rendering in a live browser DOM (with real WebGL context) was not executed in a browser/E2E test; `TerraDrawMapLibreGLAdapter` API compatibility should be smoke-tested in `npm start`.
- `SiteMapSurface.jsx` currently displays plot, stations, and boreholes in its GeoJSON overlay; rendering `site-contours`, `site-setbacks`, and `site-footprints` as additional MapLibre GeoJSON sublayers and interactive footprint drag/rotate on the map are straightforward follow-ups in `SiteMapSurface.jsx`.
- `SiteWorkspace.jsx` Calibration tab exposes 2D Helmert input; vertical benchmark calibration UI and `importMeasuredRls` file-picker button in the Grid tab can be added to `SiteWorkspace.jsx`.
