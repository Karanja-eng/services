# P38 Journal — Terrain (TIN/Contours/Sections) + Topo Import + Site Layers

## Baseline Checks (Pre-P38)
- `src/bim/engine/properties.test.ts`: no git changes from P37 (`git status -s` clean); pre-existing failure unrelated to P37/P38.
- `node scripts/check-3d-singletons.mjs --strict`: `check-3d-singletons OK (strict=true, pending_migration=0)`.
- `npx vitest run --environment jsdom src/bim/__tests__/viewportHost.test.ts src/bim/__tests__/c3Pipeline.test.ts`: 2 files passed, 2 tests passed.
- `Set-Location src/Backend; python -m pytest tests bim bim_collab -q`: 369 passed, 2 skipped (366 baseline + 3 P37 tests).

## Files Changed
- `package.json`: added `delaunator` (`^5.0.1`) and `@types/delaunator`.
- `src/bim/engine/bim-contract.ts`: bumped `BIM_CONTRACT_VERSION = '1.3'`; added `SiteBreakline`, `SiteSurface`, and `SiteTerrain.surfaces?: SiteSurface[]`.
- `src/bim/engine/fundi-migrate.ts`: bumped `CURRENT_FORMAT = 3`; added `v2to3` migration preserving `site.terrain.surfaces` as optional for legacy files.
- `src/bim/engine/bim-store.ts`: added `Commands.setSiteTerrain`.
- `src/bim/engine/site-terrain.ts` (new): pure Delaunay TIN via `delaunator` with local centroid origin offset, `O(N)` spatial-hash duplicate removal, max-edge & plot-boundary triangle rejection, diagonal-flip breakline enforcement, `interpolateRL()`, triangle slope/aspect & slope classes, marching-triangles contours (with index contours & RL labels), polyline cross/long-section `sampleProfile()`, surface area/bounds stats, assumptions & worst-input provenance.
- `src/bim/DerivationScheduler.ts`: added `'terrain'` domain and `getTerrain(surfaceId)` cached by `modelVersion`, invalidated on `siteChanged`.
- `src/bim/engine/site-import.ts` (new): DXF importer (`importSiteFromDxf`), CSV/TXT importer with delimiter detection, column mapping, and CRS transform (`importSiteFromCsv`), pre-commit verification report (`verifySiteImport`: duplicates, robust-z RL outliers, boundary self-intersection, outside-plot points, CRS plausibility), and atomic undoable `commitSiteImport()`.
- `src/bim/engine/site-field-adapters.ts` (new): pure adapters `levellingToStations()` and `traverseToStations()` reading `surveying_backend.py` output shapes; assigns `'field-verified'` only when arithmetic/closure checks pass, else `'imported'` with warnings.
- `src/bim/engine/site-rules.ts` (new): configurable `SetbackRulesConfig` (no hardcoded bylaws; labeled `"verify against county/planning rules"`), `computeSetbackPolygon()`, and `validateFootprint()` reusing `site-math.ts` & `geom-poly.ts`.
- `src/bim/siteLayers.ts` (new): `ViewportLayer` factories (`createSiteBoundaryLayer`, `createSiteTerrainEgLayer`, `createSiteTerrainFgLayer`, `createSiteContoursLayer`, `createSiteBoreholesLayer`, `createSiteFootprintsLayer`, `createSiteSetbacksLayer`, `registerSiteLayers`) rendering in local-origin coords with provenance-colored outlines through `ViewportHost`.
- `src/components/Surveying/Contouring/Contouring_terrain.jsx`: wired to `ProjectContext` (`useSite`, `useSiteDiagnostics`), `site-terrain.ts` TIN, `site-import.ts` DXF/CSV import + pre-commit verification report, `PRELIMINARY` banner, and `TinTerrainMesh`; legacy `/surveying_terrain/generate-terrain` RBF path preserved behind `useLegacyRbf` flag.
- `src/bim/engine/fundi.test.ts` & `src/bim/__tests__/siteModel.test.ts`: updated migration `applied` expectations for `CURRENT_FORMAT = 3`.
- `src/bim/__tests__/siteTerrainAndImport.test.ts` (new): mock-free Vitest suite covering plane RL/slope/section, pyramid contours, breaklines/duplicates/UTM precision, 50k-point TIN perf, DXF/CSV import + verification, field adapters, setback/coverage validation, and `siteLayers` registration.

## Test Results
- `siteTerrainAndImport.test.ts`: **9/9 passed**; 50,000-point TIN measured at **850.0 ms** (99,300 triangles).
- `viewportHost.test.ts` + `c3Pipeline.test.ts` (`--environment jsdom`): **2/2 passed**.
- `pytest tests bim bim_collab`: **369 passed, 2 skipped**.
- `node scripts/check-3d-singletons.mjs --strict`: **exit 0 (`strict=true, pending_migration=0`)**.

## Unresolved
- `Contouring_terrain.jsx` 3D `<TinTerrainMesh>` is mounted inside `<R3FViewport>` (`UnifiedViewportMount`), which was not rendered in a browser/DOM test; runtime visual check in the app is pending.
- `properties.test.ts`, `recog-structure.test.ts`, and `recog-walls.test.ts` have pre-existing failures outside P38 scope.
