# P36 — Surveying, Terrain & Soil Mechanics Audit

## A. Capability Table — Surveying & Mapping

| Capability | File(s) | Status | Reusable? | Notes |
| --- | --- | --- | --- | --- |
| Levelling (Rise-Fall / HOC) | `src/components/Surveying/surveying_app.jsx`, `src/Backend/calculations/surveying/surveying_backend.py` | OK | Yes | Arithmetic checks, RL reduction; local `useState` only |
| Traverse (Bowditch / closure) | `src/components/Surveying/surveying_app.jsx`, `src/Backend/calculations/surveying/surveying_backend.py` | OK | Yes | Bearing/dist, closure error, relative accuracy; no DXF/plot export |
| Tacheometry & Sewer Invert | `src/components/Surveying/surveying_app.jsx`, `src/Backend/calculations/surveying/surveying_backend.py` | OK | Yes | Stadia reduction + Manning sewer sizing |
| Control Survey & Corrections | `src/Backend/calculations/surveying/control_survey.py`, `corrections.py` | OK | Yes | Triangulation, trilateration, 3-pt resection, 2D Helmert/local-national |
| Terrain / Contours / Slope | `src/components/Surveying/Contouring/Contouring_terrain.jsx`, `src/Backend/calculations/surveying/Contouring.py` | BROKEN | Partial | `Contouring.py` NOT mounted in `main.py` (`/surveying_terrain/*` 404s); RBF/griddata DEM + marching squares (not TIN); assumes (0,0) origin |
| Earthworks (Area/Vol/Mass Haul) | `src/components/Surveying/Earthworks/erathworks.jsx`, `src/Backend/calculations/surveying/Erathworks/eartworks_backend.py` | OK | Yes | Coord/triangulation/trapezoidal/Simpson areas, end-area/prismoidal, EG/FG cut-fill, borrow/spoil, mass haul; no TIN/grid or BOQ link |
| Geoid / GNSS / UTM | `src/components/Surveying/Geoid_model/geoid_model.jsx`, `src/Backend/calculations/surveying/Geoid_model/` | PARTIAL | Partial | Frontend runs JS math only (ignores backend `/geoid/*`); simplified harmonic geoid (`geoid_undulation.py`); `helmert.py` has WGS84↔NAD83/ETRS89 only (no Arc1960); `latlon_to_utm.py` WGS84 UTM only |
| Road & Railway Alignment | `src/components/Surveying/Road_Railway/main_road.jsx`, `src/Backend/calculations/surveying/Road_railway/rail_router.py` | PARTIAL | Partial | Frontend computes client-side only; backend `/route-surveying/*` mounted but unused by UI |
| Utilities & Drainage | `src/components/Surveying/Utilities/Utilities_infrastructure.jsx`, `src/Backend/calculations/surveying/Utilities/utilities.py` | PARTIAL | Partial | Frontend computes client-side only; backend `utilities_router` mounted but unused by UI |
| Setting Out & Alignment | `src/components/Surveying/Setting_&_construction/surveying_dashboard.jsx`, `useSurveyingAPI.js`, `setting_out_construction/router.py` | BROKEN | Partial | `setting_out_router` commented out in `main.py` (`# TODO: Fix module structure`); all `/surveying_alignment/*` calls 404 |
| Deformation Monitoring | `src/components/Surveying/Deformation_&_Monitoring/monitoring_deformation.jsx`, `monitoring_backend.py` | OK | Yes | Epoch comparison, statistical CI (`ISO 4463`), tolerance checks |
| Hydrographic Survey | `src/components/Surveying/Hydrographic/HydrographicDashboard.jsx` | PARTIAL | Partial | Component exists (`Bathymetry3D`, `Catchmentplan2D`) but unrouted in `src/components/engineering_appp.jsx` |
| Web Map / Tile Imagery | — | MISSING | No | No map library (`leaflet`/`maplibre`/`mapbox`/`openlayers`) or tile provider anywhere |
| Plot Boundary / Setbacks / Coverage | — | MISSING | No | No site boundary, setback, or site-coverage model in surveying or `BIMModel` |

## A2. Capability Table — Soil Mechanics & Geotech

| Capability | File(s) | Status | Reusable? | Notes |
| --- | --- | --- | --- | --- |
| Phase Relations | `src/components/Soil_mechanics/soil_mechanics.jsx`, `src/Backend/calculations/SoilMechanics/calculations.py` | OK | Yes | Moisture, unit weights, void ratio, porosity, saturation, ZAV curve |
| Atterberg & Classification | `src/Backend/calculations/SoilMechanics/atterberg.py` | PARTIAL | Yes | USCS fine-grained (Casagrande A-line) only; no sieve/grading, no AASHTO, no BS 5930 |
| Compaction (Proctor / Field) | `src/Backend/calculations/SoilMechanics/proctor.py` | OK | Yes | Standard/Modified Proctor curve fit + ZAV + field relative compaction |
| Shear Strength (DS / Triaxial) | `src/Backend/calculations/SoilMechanics/strength.py` | OK | Yes | Direct shear + UU/CU/CD triaxial Mohr-Coulomb regression |
| Bearing Capacity & Settlement | `src/Backend/calculations/SoilMechanics/bearing__setlement.py` | OK | Yes | Terzaghi & Meyerhof bearing, 1D primary consolidation (`Cc`, `Cr`, `Cv`) |
| Slope Stability | `src/Backend/calculations/SoilMechanics/bishop.py`, `advanced_methods.py` | OK | Yes | Simplified Bishop, Janbu, Spencer, method comparison |
| Permeability / Earth Pressure / SPT-CPT / Pile Geotech | — | MISSING | No | Absent from `SoilMechanics/`; earth pressure exists only in `Retaining/New_retaining.py` |
| Boreholes / Samples / Logs DB | `src/Backend/calculations/SoilMechanics/models.py`, `soil_router.py` | PARTIAL | Partial | SQLAlchemy ORM (`Project`, `Boring`, `SoilSample`, `LaboratoryTest`, `EngineeringAnalysis`) in `soil_mechanics.db`, but `soil_router.py` exposes only project + test save/get (no boring/sample endpoints) |
| 3D Soil Profile | `src/components/Soil_mechanics/soil_mechanics.jsx` (`SoilProfile3D`) | PARTIAL | No | Hardcoded 4-layer `useState` mock; does not read DB or borehole logs |
| PDF / Excel Reports | `src/Backend/calculations/SoilMechanics/pdf_generator.py`, `excel_generator.py` | OK | Yes | ReportLab PDF + OpenPyXL workbook via `/soil/export/pdf` & `/soil/export/excel` |

## B. Data-Flow Table

| Module | Storage | Reads From | Writes To | Siloed? |
| --- | --- | --- | --- | --- |
| Surveying (`/surveying/*`) | React `useState` | User inputs / CSV (`Contouring_terrain.jsx`) | Local state / JSON download (`Contouring_terrain.jsx`) | Y |
| Soil Mechanics (`/surveying/soil-mechanics`) | React `useState` + `sqlite:///soil_mechanics.db` | User inputs + `soil_mechanics.db` | `soil_mechanics.db` + PDF/XLSX download | Y |
| BIM Core (`ProjectContext` / `BIMStore`) | In-memory `BIMModel` + `localStorage` autosave | `.fundi`, DXF (`dxf-reader.ts`, `import-dxf.ts`) | `.fundi` (`fundi-file.ts`), `QuantityEngine.ts`, `ViewportHost.ts` | N |
| RC Foundations (`/structural/manual/foundation`) | React `useState` | Manual `soil_bearing` / `ground_bearing` input | Local state / DXF export (`/api/export-foundation-dxf`) | Y |
| Retaining Wall (`/structural/manual/retaining`) | React `useState` | Manual + hardcoded `SOIL_PROPERTIES` in `New_retaining.py` | Local state / DXF export | Y |
| Basement & External Works Takeoff | React `useState` + backend takeoff | Manual dimensions (`Basement.py`, `ExternalWorksBackend.py`) | Takeoff BOQ response (CESMM4 / English Method) | Y |

## C. Stack Table

| Library | Present? | Version | Used Where |
| --- | --- | --- | --- |
| `three` / `@react-three/fiber` / `@react-three/drei` | Yes | `0.172.0` / `9.4.0` / `10.7.6` | `ViewportHost.ts`, `Contouring_terrain.jsx`, `soil_mechanics.jsx` (via `UnifiedViewportMount`) |
| `konva` / `react-konva` | Yes | `10.0.12` / `19.2.1` | `Contouring_terrain.jsx` (2D contours) |
| `recharts` | Yes | `2.15.1` | `erathworks.jsx`, `geoid_model.jsx`, `soil_mechanics.jsx` |
| `@velipso/polybool` | Yes | `1.1.1` | `package.json` (boolean polygon ops) |
| `ezdxf` / `shapely` | Yes | `>=1.1.0` / `>=2` | `src/Backend/requirements.txt` (`dxf_import.py`, CAD/BIM) |
| `numpy` / `scipy` | Yes | `numpy>=1.23.0` (`scipy` unpinned/implicit) | `Contouring.py` (`RBFInterpolator`, `griddata`), `bearing__setlement.py` (`scipy.interpolate`) |
| `reportlab` / `openpyxl` | Yes | unpinned in `requirements.txt` | `SoilMechanics/pdf_generator.py`, `excel_generator.py`, `bim/boq/` |
| `turf` / `proj4` / `delaunator` | No | — | Missing from `package.json` |
| `leaflet` / `maplibre-gl` / `mapbox-gl` | No | — | Missing from `package.json` |
| `pyproj` / `gdal` / `rasterio` / `GeoAlchemy2` | No | — | Missing from `src/Backend/requirements.txt` & `requirements_db.txt` |

## D. Soil-Specific Table

| Calculator / Data Model | Standard / Code | Inputs | Outputs | Feeds Design Module | Duplicated Inputs? |
| --- | --- | --- | --- | --- | --- |
| Phase & Proctor (`calculations.py`, `proctor.py`) | ASTM / BS 1377 (general) | Wet/dry mass, volume, `Gs`, `(w, γd)` points | `w`, `γ`, `γd`, `γsat`, `e`, `n`, `Sr`, OMC, MDD | None | N |
| Atterberg (`atterberg.py`) | USCS (ASTM D2487) | `LL`, `PL` | `PI`, USCS symbol (`CL/ML/CH/MH`), description | None | N |
| Shear Strength (`strength.py`) | Mohr-Coulomb (UU/CU/CD) | `σn`, `τ` or `σ3`, `Δσd`, `u` | `c`, `φ`, `R²`, stress path | None | Y (`New_retaining.py` hardcodes `c`, `φ`) |
| Bearing & Settlement (`bearing__setlement.py`) | Terzaghi / Meyerhof / 1D Terzaghi | `c`, `φ`, `γ`, `B`, `Df`, `shape`, `FoS`, `H`, `e0`, `Cc`, `σ0`, `σf` | `q_ult`, `q_allow`, `Nc/Nq/Nγ`, primary settlement | None | Y (`New_foundation.py` & `eurocode_foundation_api.py` ask manual `soil_bearing`) |
| Slope Stability (`bishop.py`, `advanced_methods.py`) | Bishop / Janbu / Spencer | `H`, `β`, `γ`, `c`, `φ`, `water_table_depth` | `FoS`, critical circle `(x, y, R)`, status | None | N |
| Boring / Sample / Lab ORM (`models.py`) | Custom SQLAlchemy (`soil_mechanics.db`) | `Boring` `(N, E, elev, depth, GWT)`, `SoilSample`, `SoilLayer` | Persisted ORM records (partial API exposure) | None | Y (separate `projects` table vs `Databases/`) |

## E. Gap List vs Target Workflow

| Workflow Step | Status | Gap Summary |
| --- | --- | --- |
| 1. Plot boundary (map or import) | BUILD | No map/tile viewer, no `site`/`plot` entity in `BIMModel`, DXF `site` layer recognized (`import-dxf.ts`) as generic only |
| 2. Survey grid | ADAPT | `BIMModel.grids` (`GridLine`) exists; no CRS/coordinate-system binding or survey-grid generator |
| 3. Coordinate schedule | BUILD | No coordinate schedule generator/table from plot vertices or survey stations |
| 4. Field levelling / traverse | ADAPT | `surveying_backend.py` + `surveying_app.jsx` work standalone; must read/write `BIMModel` site stations |
| 5. Terrain / TIN / contours | ADAPT | `Contouring.py` unmounted, grid-based (not Delaunay TIN), `(0,0)`-anchored; `Contouring_terrain.jsx` needs real world coords + `ViewportHost` layer |
| 6. Building footprint / setbacks / coverage | BUILD | No setback rules, plot-ratio/coverage calculator, or footprint placement constraint in `BIMStore` |
| 7. Boreholes / trial pits located on site | ADAPT | `Boring` ORM exists in `models.py` with `easting/northing/elevation/GWT`, but unexposed in API and absent from `BIMModel` |
| 8. Soil logs & lab results | ADAPT | Lab calculators & `SoilSample`/`LaboratoryTest` ORM exist; missing boring/sample endpoints, BS 5930/AASHTO, SPT/CPT, permeability |
| 9. Soil params feeding foundation/retaining/basement | BUILD | Zero linkage; `New_foundation.py`, `eurocode_foundation_api.py`, `New_retaining.py` take manual/hardcoded soil inputs |
| 10. EG / FG cut-fill | ADAPT | `eartworks_backend.py` computes section/level cut-fill; needs TIN/grid EG vs FG surface volume + topsoil stripping |
| 11. BOQ | ADAPT | `QuantityEngine.ts` has Bill C title & `rate_table.json` has KES earthworks rates, but zero Bill C `QuantityRule`s; `ExternalWorksBackend.py` is siloed |
| 12. Drawings | ADAPT | `drawingFromModel.ts` / `elevation-engine.ts` / `section-engine.ts` exist for buildings; need site plan, contour overlay, and borehole log sheets |

## F. Risks

| Category | Risk | Evidence / Impact |
| --- | --- | --- |
| CRS & Georeferencing | No `proj4`/`pyproj`, no Arc1960 (`EPSG:21036`/`21037`), simplified harmonic geoid | `latlon_to_utm.py` & `geoid_model.jsx` assume WGS84 UTM & demo geoid (±10m); Kenya/East Africa Arc1960 surveys will have ~200–300m datum offset |
| Offline / Android | `@capacitor/android` build cannot run Python backend locally; surveying/soil modules are online-only or broken | `Contouring_terrain.jsx` & `surveying_dashboard.jsx` hit unmounted endpoints; no offline tile/geoid cache |
| Duplicate Engines | Frontend JS (`geoid_model.jsx`, `main_road.jsx`, `Utilities_infrastructure.jsx`) duplicates backend Python routers; `ExternalWorksBackend.py` duplicates `QuantityEngine.ts` Bill C | Divergent results and maintenance drift across 3+ parallel calculation stacks |
| Siloed Persistence | `soil_mechanics.db` has its own `projects` table; surveying has no persistence; `BIMModel` (`bim-contract.ts`) has no `site` block | Impossible to share plot, terrain, or geotech data in `.fundi` project files |
| Licensing & Perf | No map imagery provider configured (OSM/Mapbox/Google TOS must be vetted before adding); `RBFInterpolator` + `gaussian_filter` on large point clouds is `O(N³)` | Large survey CSVs (>2k points) risk backend timeouts without Delaunay TIN (`scipy.spatial.Delaunay` / `delaunator`) |

## G. Recommended Integration Points

| Target File / Store | Role in Unified Project Site Model |
| --- | --- |
| `src/bim/engine/bim-contract.ts` | Extend `BIMModel` with optional `site?: SiteModel` (CRS/EPSG, origin lat/lon, plot boundary polygon, setbacks, survey stations, boreholes, EG/FG TIN surfaces) using `Discipline = 'site'` |
| `src/bim/engine/bim-store.ts` & `fundi-file.ts` | Add `Commands` for site/boundary/terrain/borehole mutations; serialize `site` inside `.fundi` archive with schema migration in `fundi-migrate.ts` |
| `src/bim/ProjectContext.tsx` | Expose site/geotech selectors and derived design parameters (`allowableBearing`, `phi`, `c`, `gamma`, `gwtDepth`) to structural & QS views |
| `src/bim/ViewportHost.ts` | Add `ViewportLayer`s for `site-boundary`, `site-terrain-eg`, `site-terrain-fg`, `site-contours`, and `site-boreholes` |
| `src/bim/QuantityEngine.ts` | Add Bill C `QuantityRule`s consuming `site` cut/fill/topsoil volumes and mapping to `rate_table.json` KES rates (`excavate_topsoil`, `excavate_foundation_trench`, `backfill_selected`, `hardcore_filling`) |
| `src/bim/importers/DXFImporter.js` & `src/bim/engine/import-dxf.ts` | Map `site` / `CONTOUR` / `BOUNDARY` / `TOPO` layers to `SiteModel` boundary polygons & spot-level points instead of `UnresolvedItem` |
| `src/Backend/main.py` | Mount `Contouring.py` (fix `/surveying_terrain`) and repair/mount `setting_out_construction/router.py` (`/surveying_alignment`); unify `SoilDatabase` into `Databases/` |

## H. Proposed Phases (Max 6)

| Phase | Scope | Files Likely Touched |
| --- | --- | --- |
| 1. Repair Broken Routes & Wire Existing Backends | Mount `Contouring.py`, fix `setting_out_construction/router.py`, wire `geoid_model.jsx`/`main_road.jsx`/`Utilities_infrastructure.jsx` to backend or shared TS/Py contract | `src/Backend/main.py`, `src/Backend/calculations/surveying/setting_out_construction/*`, `src/components/Surveying/*` |
| 2. Canonical `SiteModel` & CRS Foundation | Add `SiteModel` (CRS/EPSG incl. Arc1960 `21036`/`21037` + WGS84 `32736`/`32737`, boundary, stations, boreholes) to `BIMModel` + `.fundi`; add `proj4`/`pyproj` | `src/bim/engine/bim-contract.ts`, `bim-store.ts`, `fundi-file.ts`, `fundi-migrate.ts`, `package.json`, `src/Backend/requirements.txt` |
| 3. Site Boundary, DXF Topo Import & TIN Terrain | Map/DXF plot boundary import, setback/coverage checks, Delaunay TIN + contours + `ViewportHost` terrain/borehole 3D layers | `src/bim/importers/DXFImporter.js`, `src/bim/engine/import-dxf.ts`, `src/bim/ViewportHost.ts`, `src/Backend/calculations/surveying/Contouring.py` |
| 4. Borehole/Geotech Integration into Design | Expose `Boring`/`SoilSample` endpoints, link `soil_mechanics.db` to project ID, feed soil params into Foundation, Retaining Wall, and Basement modules | `src/Backend/calculations/SoilMechanics/soil_router.py`, `models.py`, `src/bim/ProjectContext.tsx`, `Foundations/New_foundation.py`, `Retaining/New_retaining.py` |
| 5. Surface Cut/Fill & CSMM Bill C BOQ | TIN/grid EG-vs-FG cut/fill with topsoil/bulking/shrinkage, emit Bill C rules in `QuantityEngine.ts` using `rate_table.json` KES rates | `src/Backend/calculations/surveying/Erathworks/eartworks_backend.py`, `src/bim/QuantityEngine.ts`, `src/Backend/bim/boq/data/rate_table.json` |
| 6. Site Drawings & Verification Tests | Site plan / contour / borehole log sheet generation + Vitest/Pytest suite for CRS, TIN, cut/fill, soil→foundation flow | `src/bim/drawingFromModel.ts`, `src/bim/__tests__/*`, `src/Backend/tests/*` |
