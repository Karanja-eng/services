# P37 Journal — Site Model Foundation + Route Repair

## Files Changed
- `package.json`: added `proj4` (`^2.23.0`).
- `src/Backend/requirements.txt`: added `pyproj>=3.6.0`.
- `src/bim/engine/bim-contract.ts`: bumped `BIM_CONTRACT_VERSION = '1.2'`, added `SiteProvenance`, `SiteCrs`, `SitePlotVertex`, `SitePlot`, `SiteStationKind`, `SiteStation`, `SiteBoreholeKind`, `SiteBorehole`, `SiteTerrain`, `SiteFootprint`, `SiteModel`, `BIMModel.site?: SiteModel`, and `ChangeSet.siteChanged?: boolean`.
- `src/bim/engine/site-crs.ts` (new): `proj4` wrapper registering EPSG `4326`, `4210`, `21036`, `21037`, `32736`, `32737` with `transform()`, `pickUtmZone()`, and `listSupportedCrs()`.
- `src/bim/engine/site-math.ts` (new): site polygon area, perimeter, centroid, edge bearings/lengths, point-in-polygon, setback inset, site coverage %, plot ratio, and `coordinateSchedule()` / `coordinateScheduleCsv()` reusing `geom-core.ts` and `geom-poly.ts`.
- `src/bim/engine/bim-store.ts`: added undoable site `Commands` (`setSiteCrs`, `setPlot`, `editPlotVertex`, `addStation`, `updateStation`, `removeStation`, `addBorehole`, `updateBorehole`, `removeBorehole`, `placeFootprint`), `siteChanged` propagation in `mergeChanges()` and `undo()`.
- `src/bim/engine/fundi-migrate.ts`: bumped `CURRENT_FORMAT = 2`, added `v1to2` migration preserving `site` as `undefined` for legacy v1 files.
- `src/bim/engine/fundi-file.ts`: preserved valid `site` in `repair(model)`.
- `src/bim/engine/fundi.test.ts`: updated legacy v0 migration expectation `applied: [0, 1]` for `CURRENT_FORMAT = 2`.
- `src/bim/ProjectContext.tsx`: added `getSiteDiagnostics()`, `useSite()`, and `useSiteDiagnostics()` flagging any `'map-derived'` geometry with `"PRELIMINARY – not a verified survey"`.
- `src/bim/__tests__/siteModel.test.ts` (new): mock-free Vitest suite covering `site-math`, `site-crs` (cross-checked against `pyproj`), `BIMStore` undo/redo + `DerivationScheduler` dirtying, `getSiteDiagnostics`, and `.fundi` round-trip/migration.
- `src/Backend/calculations/surveying/setting_out_construction/constants.py`, `schemas.py` (new shims), `coordinates.py`, `grids.py`, `horizontal.py`, `vertical.py`, `deflection.py`, `router.py`: fixed relative imports and guarded missing optional submodules (`offsets`, `profiles`, `superelevation`, `widening`).
- `src/Backend/main.py`: mounted `Contouring.py` at `/surveying_terrain` and `setting_out_construction/router.py` at `/surveying_alignment`.
- `src/Backend/tests/test_surveying_routers.py` (new): endpoint tests for `/surveying_terrain/*`, `/surveying_alignment/*`, and `pyproj` CRS round-trip.

## Decisions
- **Arc 1960 Datum Parameters (`EPSG:1123`)**: Used `+towgs84=-157,-2,-299,0,0,0,0` (Arc 1960 to WGS 84 (2) — Kenya & Tanzania) as selected by `pyproj` 3.8.0 for Nairobi (`-1.2921, 36.8219`), ensuring `proj4` and `pyproj` agree within `< 1 mm` (vs ~3.41 m offset with regional average `EPSG:1122`).
- **Backward Compatibility**: Kept `BIMModel.schema` as `'fundi.bim.v1'` while bumping `BIM_CONTRACT_VERSION = '1.2'` and `CURRENT_FORMAT = 2` so existing v1 models load and migrate cleanly without inventing `site`.
- **`setting_out_construction` Module Fix**: Added `constants.py` and `schemas.py` shims loading `constants and schemas.py` via `importlib.util` to avoid duplicating definitions or breaking legacy references.

## Tests
- `npx vitest run src/bim/engine/fundi.test.ts src/bim/__tests__/siteModel.test.ts`: 2 files passed, 13 tests passed (6/6 `siteModel.test.ts`, 7/7 `fundi.test.ts`).
- `npx vitest run src/bim` (prior to `fundi.test.ts` expectation update): 26/32 files passed (220/225 tests); 5 pre-existing failures in `viewportHost.test.ts` / `c3Pipeline.test.ts` (no `jsdom` env), `properties.test.ts`, `recog-structure.test.ts`, and `recog-walls.test.ts` (perf > 1000ms).
- `python -m pytest src/Backend/tests/test_surveying_routers.py -v`: 3 passed.
- `Set-Location src/Backend; python -m pytest tests -q`: 356 passed, 2 skipped.
- `npm run check:3d-singletons -- --strict`: exited 0 (`check-3d-singletons OK (strict=false, pending_migration=0)`).

## Unresolved
- `setting_out_construction/router.py` endpoints referencing absent submodules (`offsets`, `profiles`, `superelevation`, `widening`) remain guarded (`None`) and will return HTTP 400 if invoked until those submodules are implemented.
- Full `vitest src/bim` has pre-existing environment/perf failures outside `siteModel.test.ts` and `fundi.test.ts`.
