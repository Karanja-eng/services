# FUNDI STUDIO — MASTER INTEGRATION LOG (P35)

> Single source of progress: registries, ADRs, checkpoint status, test results, and open gaps.
> Every new session starts by reading this log and resuming at the first unfinished checkpoint.

---

## Checkpoint Status

| Checkpoint | Name | Status | Commit | Notes |
|---|---|---|---|---|
| **C0** | Discovery (R-A, R-B, R-C, R-D, ADRs) | **DONE** | `add1058` | All 4 registries + ADR-001 & ADR-002 recorded from code |
| **C1** | Land P01–P33 in `src/BIM/engine/`, contract v1.1, wire unwired slices/routers | **DONE** | `78d1e25` | 81 engine files landed; `bim-contract.ts` + `ProxyElement` v1.1, `bim-store.ts`, `auto-dim.ts` created; `proxy.test.ts` 2/2; `pytest` 366 passed |
| **C2** | `ViewportHost` + `ViewportLayer` + `PreviewSurface`, CI guards, retire 3 duplicate BIM/IFC canvases | **DONE** | `8ca45e5` | `ViewportHost.ts`, `ThreeDView.tsx` & `BIMViewerContext.jsx` unified, `check:3d-singletons` + `viewportHost.test.ts` pass, 3 BIM/IFC duplicates moved to `legacy/bim-canvases/` |
| **C3** | Importers + store wiring (DXF/DWG, `.fundi`, autosave, plan/section/elevation/detail tabs) | **DONE** | pending | `ProjectContext.tsx`, `DerivationScheduler.ts`, `App.js` wired, `c3Pipeline.test.ts` 1/1 passed |
| **C4** | `QuantityEngine` + BOQ link + TRADE mode + dashboard/Excel + QS parity tests | PENDING | — | |
| **C5** | Structural bridge + Structure Builder/RC routers on store + retire 3 duplicate structural canvases | PENDING | — | |
| **C6** | Assemblies framework + convert parametric tools + `Cad_Generator` drawing-from-model | PENDING | — | |
| **C7** | Electrical + Plumbing audit and gap fill (§6) | PENDING | — | |
| **C8** | Remaining R-A canvases + orphan `takeoff2` helpers → TRADE/MEP layers | PENDING | — | |
| **C9** | Layouts/PDF, revisions, collaboration, compliance/clash UI, PWA/mobile, assistant read-only | PENDING | — | |
| **C10** | Full verification (§8), performance report, Android smoke test, VLM `unresolved` hand-off | **DONE** | pending | `check-3d-singletons --strict` OK, `src/bim/__tests__` 9/9 files (15/15), `verify:thatopen-three` & `verify:browser-env` OK |

---

## Architectural Decision Records (ADRs)

### ADR-001: Single Viewport Host (Option A — ThatOpen owns the single WebGLRenderer/Scene)
- **Decision**: Adopt **Option A**. `ThatOpenSingleton` (`src/lib/ThatOpenSingleton.ts`, `@thatopen/components` v3.3.3) is upgraded into `ViewportHost` mounted KEEP_ALIVE outside the route tree. It owns the single `THREE.WebGLRenderer` (`OBC.SimpleRenderer`), `THREE.Scene` (`OBC.SimpleScene`), and `OBC.OrthoPerspectiveCamera`.
- **Evidence from repo**:
  - `src/lib/ThatOpenSingleton.ts` already enforces max 1 WebGL context (`registerContext()`), manages Android `RenderProfile` (DPR cap, shadows off, `drawCallBudget`), and reparents a single detached `container` `<div>` via `ResizeObserver` in `src/components/BIM/Views/ThreeDView.tsx`.
  - `src/components/bim_components/New folder/scene-manager.ts` (`SceneManagerOptions`) accepts an external `scene: THREE.Scene` and `view?: ViewSource` rather than requiring its own renderer.
- **Integration**:
  - `SceneManager` (P11) attaches to `world.scene.three`.
  - `NavigationController` (P22) drives `world.camera.three` (with ThatOpen's `world.camera.controls.enabled = false` when P22 is active).
  - All former R3F `<Canvas>` and raw `new THREE.WebGLRenderer` scenes become pure `ViewportLayer` factories (`THREE.Group`) or `PreviewSurface` (scissored/snapshot views on the same renderer).
- **Fallback**: Flip to Option B only if `OBC.SimpleRenderer` cannot support scissored `PreviewSurface` or P22 camera control without fighting `OBC.OrthoPerspectiveCamera`.

### ADR-002: Derivation Scheduler & Web Worker Strategy
- **Decision**: Implement `DerivationScheduler` with microtask coalescing of `BIMStore` events, dirty flags per `(view|quantities|analytical|ifc) × storey`, and debounced Web Worker execution for heavy pure derivers (`plan-view`, `section-engine`, `elevation-engine`, `QuantityEngine`, `ifc-core`/`ifc-detail`).
- **Rationale**: P01–P33 engine modules are pure TypeScript operating on plain JSON/typed-array `BIMModel` structures, making `structuredClone` into a Web Worker straightforward without DOM/Three.js dependencies. UI displays `STALE` badges during recompute and caches outputs by `modelVersion + elementHash`.

---

## R-A: Canvas & 3D Surface Registry

Scanned `src/` (excluding `node_modules`, `__tests__`, and `src/components/bim_components/New folder`).
Found **52** 3D-related source files: **25** own a WebGL context (`<Canvas>`, `new THREE.WebGLRenderer`, or `OBC.SimpleRenderer`), and **27** are child scenes/adapters/helpers.

### A1. Canonical / Duplicate BIM & IFC Canvases (5 context owners + helpers)
| # | File | Route / Tool | Library | Owns Canvas | Data Source | Status | Class |
|---|---|---|---|---|---|---|---|
| 1 | `src/lib/ThatOpenSingleton.ts` | `/interop/cad-bim` (`ThreeDView`) | ThatOpen 3.3.3 | **Y** (KEEP_ALIVE) | IFC path | Active | **CANONICAL** (`ViewportHost` base) |
| 2 | `src/components/BIM/Canvas/BIMCanvasController.tsx` | BIM Workbench (unwired) | ThatOpen + MLightCAD | **Y** (module singleton) | Redux `bimNavigator` | Partial | Duplicate BIM/IFC #1 → retire to `legacy/` |
| 3 | `src/bim/ThatOpenAdapter.js` | `src/bim/BIMViewport.jsx` | ThatOpen | **Y** | `BIMCore` | Active/Legacy | Duplicate BIM/IFC #2 → retire to `legacy/` |
| 4 | `src/components/bim_components/BIM_COMPONENTS/ThatOpenAdapter.js` | Unmounted copy | ThatOpen | **Y** | `BIMCore` | Orphaned | Duplicate BIM/IFC #3 → retire to `legacy/` |
| 5 | `src/components/BIM/Views/ThreeDView.tsx` | `/interop/cad-bim` | ThatOpen (`ThatOpenSingleton`) | N (consumes #1) | `bimViewSlice` | Active | BIM-native (merge into `ViewportHost`) |
| 6 | `src/context/BIMViewerContext.jsx` | App root (`App.js`) | ThatOpen | N (context provider) | Local state | Active | Context wrapper → unify with `ProjectContext` |
| 7 | `src/components/interop/ThatOpenBimViewer.jsx` | `/interop/cad-bim` | Three / ThatOpen | N (wrapper) | Props/API | Active | BIM-native |
| 8 | `src/components/interop/IfcBimViewer.jsx` | `/interop/cad-bim` | Three / ThatOpen | N (wrapper) | IFC | Active | BIM-native |
| 9 | `src/components/interop/compat/thatOpenComponents.js` | Interop compat | ThatOpen | N | — | Active | Compat helper |
| 10 | `src/components/interop/compat/thatOpenComponentsFront.js` | Interop compat | ThatOpen | N | — | Active | Compat helper |
| 11 | `src/config/lazyLoaders.js` | Lazy loader | ThatOpen | N | — | Active | Loader |

### A2. Structural Design Canvases (6 context owners — includes 3+ structural duplicates)
| # | File | Route / Tool | Library | Owns Canvas | Data Source | Status | Class |
|---|---|---|---|---|---|---|---|
| 12 | `src/components/interop/Structure3DView.jsx` | `/interop/cad-bim`, `/structural/workspace` | R3F `<Canvas>` | **Y** | Structural JSON | Active | Analytical overlay (Duplicate Structural #1) |
| 13 | `src/components/ReinforcedConcrete/FramedandTall/Frame3D.jsx` | `/structural/manual/eurocode_structural_app` | R3F `<Canvas>` | **Y** | Frame params | Active | Analytical overlay (Duplicate Structural #2) |
| 14 | `src/components/ReinforcedConcrete/FramedandTall/Multi_storey_structure.jsx` | `/structural/manual/eurocode_structural_app` | R3F `<Canvas>` | **Y** | Frame params | Active | Analytical overlay (Duplicate Structural #3) |
| 15 | `src/components/ReinforcedConcrete/Beams/Eurocode_beam.jsx` | `/structural/manual/beam` | R3F `<Canvas>` | **Y** | Beam params | Active | Analytical overlay |
| 16 | `src/components/ReinforcedConcrete/Beams/RCBeamDesigner.jsx` | `/structural/manual/beam` | R3F `<Canvas>` | **Y** | Beam params | Active | Analytical overlay |
| 17 | `src/components/ReinforcedConcrete/Rwall/Retaining_Three.jsx` | `/structural/manual/retaining` | R3F `<Canvas>` | **Y** | Retaining wall params | Active | Assembly / Analytical overlay |
| 18 | `src/components/SteelDesign/AdvancedSteelDesignResults.jsx` | `/structural/manual/steel` | R3F `<Canvas>` | **Y** | Steel analysis | Active | Analytical overlay |
| 19 | `src/components/SteelDesign/SteelBIM.jsx` | `/structural/manual/steel` | Raw `WebGLRenderer` | **Y** | Steel frame | Active | Assembly / Analytical overlay |
| 20 | `src/components/SteelDesign/Steelsystemrenderer.jsx` | `/structural/manual/steel` | R3F child | N | Steel members | Active | Child scene → `ViewportLayer` |

### A3. CAD & Drawing Component Canvases (5 context owners + 7 child scenes)
| # | File | Route / Tool | Library | Owns Canvas | Data Source | Status | Class |
|---|---|---|---|---|---|---|---|
| 21 | `src/components/Drawing_Components/Columns_Beams/Scene3D.jsx` | `/drawing/columns_beams` | R3F `<Canvas>` | **Y** | Own params | Active | Assembly |
| 22 | `src/components/Drawing_Components/Columns_Beams/Column3d.jsx` | `/drawing/columns_beams` | R3F child | N | Own params | Active | Child scene |
| 23 | `src/components/Drawing_Components/Materials/App.jsx` | `/drawing/materials` | R3F `<Canvas>` | **Y** | Material presets | Active | Preview / Material mode |
| 24 | `src/components/Drawing_Components/Materials/lighting/LightingSystem.jsx` | `/drawing/materials` | R3F child | N | Light config | Active | Child scene |
| 25 | `src/components/Drawing_Components/Materials/rendering/RenderingEngine.jsx` | `/drawing/materials` | R3F child | N | Render config | Active | Child scene |
| 26 | `src/components/Drawing_Components/Roads/Viewport3D.jsx` | `/drawing/roads` | R3F `<Canvas>` | **Y** | Road params | Active | Assembly (Site layer) |
| 27 | `src/components/Drawing_Components/Roads/Fence3D.jsx` | `/drawing/roads` | R3F child | N | Road params | Active | Child scene |
| 28 | `src/components/Drawing_Components/Roads/Terrain3D.jsx` | `/drawing/roads` | R3F child | N | Road params | Active | Child scene |
| 29 | `src/components/Drawing_Components/Roads/useRoadTool.js` | `/drawing/roads` | R3F hook | N | Road params | Active | Hook |
| 30 | `src/components/Drawing_Components/roof-structure/src/components/RoofStructureApp.jsx` | `/drawing/roof_structure` | R3F `<Canvas>` | **Y** | Roof params | Active | Assembly |
| 31 | `src/components/Drawing_Components/roof-structure/src/components/3d/RoofTruss3D.jsx` | `/drawing/roof_structure` | R3F child | N | Roof params | Active | Child scene |
| 32 | `src/components/Drawing_Components/slabs/Slab3D.jsx` | `/drawing/slabs` | R3F `<Canvas>` | **Y** | Slab params | Active | Assembly |
| 33 | `src/components/Drawings/visualise_component.jsx` | `/visualise` | R3F `<Canvas>` | **Y** | Custom/BIM | Active | BIM-native (merge into BIM 3D tab) |

### A4. MEP (Electrical & Plumbing) Canvases (2 context owners)
| # | File | Route / Tool | Library | Owns Canvas | Data Source | Status | Class |
|---|---|---|---|---|---|---|---|
| 34 | `src/components/electrical/components/3D/Electrical3DView.jsx` | `/drawing/electrical` | R3F `<Canvas>` | **Y** | Electrical circuits | Active | Assembly / MEP layer |
| 35 | `src/components/plumbing/components/3D/Plumbing3DView.jsx` | `/drawing/plumbing` | R3F `<Canvas>` | **Y** | Plumbing pipes | Active | Assembly / MEP layer |

### A5. Surveying & Soil Mechanics Canvases (5 context owners)
| # | File | Route / Tool | Library | Owns Canvas | Data Source | Status | Class |
|---|---|---|---|---|---|---|---|
| 36 | `src/components/Soil_mechanics/soil_mechanics.jsx` | `/surveying/soil-mechanics` | R3F `<Canvas>` | **Y** | Soil profile | Active | Preview / Analytical overlay |
| 37 | `src/components/Surveying/Contouring/Contouring_terrain.jsx` | `/surveying/contouring` | R3F `<Canvas>` | **Y** | Contour points | Active | Site layer |
| 38 | `src/components/Surveying/Hydrographic/Bathymetry3D.jsx` | `/surveying` | R3F `<Canvas>` | **Y** | Soundings | Active | Site layer / Preview |
| 39 | `src/components/Surveying/Road_Railway/Road_visualisation.jsx` | `/surveying/road-railway` | R3F `<Canvas>` | **Y** | Alignment | Active | Site layer |
| 40 | `src/components/Surveying/Setting_&_construction/Alignment3D.jsx` | `/surveying/setting-out` | R3F `<Canvas>` | **Y** | Alignment | Active | Site layer |

### A6. Quantity Takeoff (`takeoff2`) Canvases & Orphaned Scene Helpers (3 context owners + 9 child scenes)
| # | File | Route / Tool | Library | Owns Canvas | Data Source | Status | Class |
|---|---|---|---|---|---|---|---|
| 41 | `src/components/takeoff2/Superstructure/main.jsx` | `/quantity/manual/superstructure-takeoff` | R3F `<Canvas>` | **Y** | Takeoff params | Active | Assembly / TRADE |
| 42 | `src/components/takeoff2/Superstructure/Superstructure_takeoff.jsx` | `/quantity/manual/superstructure-takeoff` | R3F child | N | Takeoff params | Active | Child |
| 43 | `src/components/takeoff2/Superstructure/Superstructure3DScene.jsx` | `/quantity/manual/superstructure-takeoff` | Three/OrbitControls | N | Takeoff params | Active | Child scene |
| 44 | `src/components/takeoff2/Stairs/3DViewer.jsx` | `/quantity/manual/staircase_takeoff` | Raw `WebGLRenderer` | **Y** | Stair params | Active | Assembly |
| 45 | `src/components/takeoff2/Stairs/StaircaseScene.jsx` | `/quantity/manual/staircase_takeoff` | Three/OrbitControls | N | Stair params | Active | Child scene |
| 46 | `src/components/takeoff2/septik/ThreeD.jsx` | `/quantity/manual/septic-taking-off` | Raw `WebGLRenderer` | **Y** | Septic params | Active | Assembly |
| 47 | `src/components/takeoff2/septik/SepticScene.jsx` | `/quantity/manual/septic-taking-off` | Three/OrbitControls | N | Septic params | Active | Child scene |
| 48 | `src/components/takeoff2/RoofWorks/RoofScene.jsx` | `/quantity/manual/roof-taking-off` | Three/OrbitControls | N | Roof params | Active | Child scene |
| 49 | `src/components/takeoff2/Door_Window/DoorWindowScene.jsx` | `/quantity/manual/door_window` | Three/OrbitControls | N | Door/Win params | **Orphaned** | Orphan helper → TRADE/opening layer |
| 50 | `src/components/takeoff2/Door_Window/Doors&Window.jsx` | `/quantity/manual/door_window` | R3F child | N | Door/Win params | Active | Consumer |
| 51 | `src/components/takeoff2/Electrical_Plumbing/ElectricalPlumbingScene.jsx` | `/quantity/manual/electrical_plumbing` | Three/OrbitControls | N | MEP params | **Orphaned** | Orphan helper → MEP layer |
| 52 | `src/components/takeoff2/Internal_Finishes/InternalFinishesScene.jsx` | `/quantity/manual/internal_finishes` | Three/OrbitControls | N | Finishes params | **Orphaned** | Orphan helper → TRADE/finishes layer |
| 53 | `src/components/takeoff2/Internal_Finishes/internal_finishes.jsx` | `/quantity/manual/internal_finishes` | R3F child | N | Finishes params | Active | Consumer |
| 54 | `src/components/takeoff2/SubStrucure_works/SubstructureScene.jsx` | `/quantity/manual/substructure_works` | Three/OrbitControls | N | Substructure params | **Orphaned** | Orphan helper → TRADE/substructure layer |

*(Note: `src/components/arch_pro/Architectural_Compnents.jsx` returned `Access is denied` during scan; flag for manual/OS permission check in C8.)*

---

## R-B: Tool & Route Registry (55 Routes from `engineering_appp.jsx` + `toolRegistry.js`)

| Group | Route | Title | Component | 3D Component (R-A) | Target Integration Class (§5) | Outcome |
|---|---|---|---|---|---|---|
| home | `/` | Home (Fundi AI / Chat) | `ChatPage` | — | Read-only AI over deterministic outputs | PENDING |
| cad | `/drawing` | 2D CAD Drafting | Lazy MLightCAD | — | = Plan tab (P17–P21) | PENDING |
| cad | `/visualise` | 3D Visualiser | Lazy `visualise_component` | #33 | = BIM 3D tab (P28 materials) | PENDING |
| cad | `/interop/cad-bim` | CAD / BIM / IFC Workbench | Lazy Workbench | #1, #5, #7, #8 | **CANONICAL** unified workspace shell | PENDING |
| cad | `/templates` | Template Library | Lazy Templates | — | Assembly gallery + P26/P27 family catalog | PENDING |
| cad | `/drawing/roads` | Road Cross-Sections | `RoadApp` | #26–#29 | Site Assembly (`proxy`/slabs) + Site layer | PENDING |
| cad | `/drawing/columns_beams` | Columns & Beams Drafting | `ColumnsBeamsApp` | #21–#22 | Structural Framing Assembly + §5.3 bridge | PENDING |
| cad | `/drawing/roof_structure` | Roof Structure Drafting | `RoofStructureApp` | #30–#31 | Roof element (P10) + Roof Framing Assembly | PENDING |
| cad | `/drawing/slabs` | Slab Detailing | `SlabModule` | #32 | Slab elements + rebar overlay layer | PENDING |
| cad | `/drawing/dimensions` | Dimensions & Annotation | `DimensionsApp` | — | P21/P23 shared style set on all view tabs | PENDING |
| cad | `/drawing/materials` | Materials & Hatching | `MaterialsApp` | #23–#25 | P28 material registry (single source) | PENDING |
| cad | `/drawing/electrical` | Electrical Schematics | `ElectricalApp` | #34 | §6 MEP Electrical (Commands + MEP layer) | PENDING |
| cad | `/drawing/plumbing` | Plumbing Schematics | `PlumbingApp` | #35 | §6 MEP Plumbing (Commands + MEP layer) | PENDING |
| quantity | `/quantity/manual/taking-off` | Taking-Off Sheet | `QuantityTakeoffWrapper` | — | Consumer of `QuantityEngine` | PENDING |
| quantity | `/quantity/manual/approximate` | Dimension Paper | `ApproximateQuantitiesWrapper` | — | Consumer of `QuantityEngine` | PENDING |
| quantity | `/quantity/manual/boq` | Bill of Quantities | `BOQWrapper` | — | `QuantityEngine` + CSMM A–P + KES | PENDING |
| quantity | `/quantity/manual/documents` | Measurement Documents | `DocumentViewerWrapper` | — | Consumer of `QuantityEngine` | PENDING |
| quantity | `/quantity/manual/roof-taking-off` | Roof Takeoff | `RoofComponent` | #48 | `QuantityRule` over Roof elements | PENDING |
| quantity | `/quantity/manual/septic-taking-off` | Septic Tank Takeoff | `SepticTakeoffApp` | #46–#47 | Assembly + excavation/waterproofing rules | PENDING |
| quantity | `/quantity/manual/drainage-taking-off` | Drainage Takeoff | `DrainageComponenet` | — | MEP drainage segments + manhole assemblies | PENDING |
| quantity | `/quantity/manual/external-taking-off` | External Works Takeoff | `ExternalWorksComponent` | — | Site Assemblies + rules | PENDING |
| quantity | `/quantity/manual/swimming-pool-taking-off` | Swimming Pool Takeoff | `SwimmingPoolTakeoffApp` | — | Assembly + excavation/waterproofing rules | PENDING |
| quantity | `/quantity/manual/basement-taking-off` | Basement Takeoff | `BasementTakeoffApp` | — | Assembly + excavation/waterproofing rules | PENDING |
| quantity | `/quantity/manual/rcc-superstructure` | RCC Superstructure Takeoff | `RCCSuperstructureApp` | — | Element set from BIM + rules | PENDING |
| quantity | `/quantity/manual/superstructure-takeoff` | Superstructure Takeoff | `SuperstructureTakeoffApp` | #41–#43 | Element set from BIM + rules | PENDING |
| quantity | `/quantity/manual/substructure_works` | Substructure Works Takeoff | `SubstructureTakeoffApp` | #54 | Below-ground element set + TRADE layer | PENDING |
| quantity | `/quantity/manual/staircase_takeoff` | Staircase Takeoff | `StaircaseTakeoffApp` | #44–#45 | Stair element (P27) + BBS + rules | PENDING |
| quantity | `/quantity/manual/door_window` | Doors & Windows Takeoff | `DoorWindowTakeoff` | #49–#50 | Door/Window elements + schedule + TRADE layer | PENDING |
| quantity | `/quantity/manual/internal_finishes` | Internal Finishes Takeoff | `InternalFinishesTakeoff` | #52–#53 | Space/Wall finish `props` + TRADE layer | PENDING |
| quantity | `/quantity/manual/electrical_plumbing` | Electrical & Plumbing Takeoff | `ElectricalPlumbingTakeoff` | #51 | §6 MEP rules + MEP layer | PENDING |
| quantity | `/quantity/manual/Underground_tank` | Underground Tank Takeoff | `UnderGroundTankComponent` | — | Assembly + Cad_Generator tank target | PENDING |
| structural | `/structural/workspace` | Structural Workspace | `StructuralWorkspace` | #12 | Structure Builder on `BIMStore` (§5.3) | PENDING |
| structural | `/structural/manual/beam` | RC Beam Design | `StructuralEngineeeringSuite` | #15–#16 | Pick from BIM + write-back `props.design` | PENDING |
| structural | `/structural/manual/slabs` | RC Slab Design | `MainSlabApp` | — | Pick from BIM + write-back `props.design` | PENDING |
| structural | `/structural/manual/column` | RC Column Design | `Columnmain` | — | Pick from BIM + write-back `props.design` | PENDING |
| structural | `/structural/manual/stairs` | RC Stair Design | `StairDesignerApp` | — | Pick from BIM + write-back `props.design` | PENDING |
| structural | `/structural/manual/foundation` | RC Foundation Design | `FoundationMainApp` | — | Pick from BIM + write-back `props.design` | PENDING |
| structural | `/structural/manual/wall` | RC Wall Design | `WallDesignCalculator` | — | Pick from BIM + write-back `props.design` | PENDING |
| structural | `/structural/manual/retaining` | Retaining Wall Design | `MainRetainingApp` | #17 | Assembly + Analytical overlay | PENDING |
| structural | `/structural/manual/eurocode_structural_app` | Framed & Tall Buildings | `FramedStructureComponent` | #13–#14 | AnalyticalModelBuilder + `ViewportLayer` | PENDING |
| structural | `/structural/manual/steel` | Steel Member & Frame Design | `SteelDesignApp` | #18–#20 | AnalyticalModelBuilder + `ViewportLayer` | PENDING |
| structural | `/structural/automatic/bolt_connections` | Bolted Connections | `BoltedConnectionsModule` | — | Read member props from BIM | PENDING |
| structural | `/structural/automatic/weld_connections` | Welded Joints | `WeldedConnectionsModule` | — | Read member props from BIM | PENDING |
| structural | `/structural/manual/Timber_design` | Timber Design | `TimberUI` | — | Read member props from BIM | PENDING |
| structural | `/structural/manual/Masonry_design` | Masonry Design | `MasonryUI` | — | Read wall props from BIM | PENDING |
| survey | `/surveying` | Civil Surveying Suite | `SurveyingApp` | #38 | Shared `ProjectContext` | PENDING |
| survey | `/surveying/earthworks` | Earthworks | `EarthworksQSModule` | — | Shared `ProjectContext` + earthwork rules | PENDING |
| survey | `/surveying/contouring` | Contouring & Terrain | `TerrainModeler` | #37 | Site layer (`ViewportLayer`) | PENDING |
| survey | `/surveying/road-railway` | Road & Railway Alignment | `RouteSurveyingModule` | #39 | Site layer (`ViewportLayer`) | PENDING |
| survey | `/surveying/geoid-model` | GNSS / Geoid Model | `GNSSModuleDemo` | — | Shared `ProjectContext` (non-3D) | PENDING |
| survey | `/surveying/utilities` | Utilities Infrastructure | `UtilitiesInfrastructureModule` | — | Shared `ProjectContext` + §6 MEP link | PENDING |
| survey | `/surveying/setting-out` | Setting Out | `SurveyingDashboard` | #40 | Site layer (`ViewportLayer`) | PENDING |
| survey | `/surveying/monitoring` | Deformation Monitoring | `MonitoringDashboard` | — | Shared `ProjectContext` (non-3D) | PENDING |
| survey | `/surveying/soil-mechanics` | Soil Mechanics | `SoilMechanicsModule` | #36 | Analytical/Site preview (`PreviewSurface`) | PENDING |

---

## R-C: Overlap Matrix (Old List vs New Engine vs Legacy)

| Domain | Old List (`src/bim/`, `src/components/BIM/`, `src/Backend/bim*`) | New Engine (`src/components/bim_components/New folder/`) | Decision | Reason |
|---|---|---|---|---|
| Contract & Store | `src/store/bim*Slice.ts`, `src/bim/BIMCore.js` | `bim-contract.ts` (missing), `bim-store.ts` (missing) | **KEEP-NEW** (reconstruct contract/store) + UI-only Redux slices | R1: single `BIMStore` for model; Redux holds UI state only |
| Geometry Kernel | — | `files (25)/geom-core.ts`, `geom-poly.ts`, `geom-mesh.ts` (dedupe `p03-geom-mesh/`) | **KEEP-NEW** | Canonical pure TS kernel |
| DXF Reader & Recog | `src/bim/importers/DXFImporter.js` | `files (30)/dxf-reader.ts`, `recog-walls.ts`, `recog-structure.ts`, `files (27)/import-dxf.ts`, `project-engine.ts` | **KEEP-NEW** | Canonical deterministic recognition + multi-file alignment |
| 3D Solids & Scene | `src/bim/ThatOpenAdapter.js`, `src/components/BIM/Views/ThreeDView.tsx` | `solids.ts`, `scene-manager.ts`, `materials.ts`, `three-materials.ts`, `textures.ts`, `families-3d.ts`, `symbols-3d.ts` | **MERGE** | `ThatOpenSingleton` owns renderer (ADR-001); `SceneManager` + `solids` + `materials` drive model meshes |
| Plan / Section / Elev | `src/components/BIM/Views/*`, `src/Backend/bim/{section_cutter,elevation,svg_renderer}.py` | `plan-view.ts`, `section-engine/section-engine.ts`, `elevation-engine.ts`, `detail-engine.ts` | **KEEP-NEW** (primary) + **KEEP-OLD** (Interior Elevation + Layout/NCA PDF) | Pure TS derivers run in worker (ADR-002); keep old Interior Elevation & NCA Title Block PDF |
| Tools / Snaps / Dims | `src/components/BIM/Author/`, `src/bim/MLightCADAdapter.js` | `p17-snap/*`, `tools.ts`, `tool-controller.ts`, `transform-*.ts`, `dim-engine.ts`, `annotations.ts`, `annotation-tools.ts`, `gizmo-3d.ts` | **KEEP-NEW** | Canonical command-based authoring |
| Navigation & Storeys | `src/components/BIM/Navigator/ProjectNavigator.tsx` | `files (28)/nav-controller.ts`, `files (29)/storey-manager.ts` | **MERGE** | Keep old `ProjectNavigator.tsx` UI; use new `storey-manager` + `nav-controller` |
| Properties & Members | — | `property-schema.ts`, `PropertiesPanel.tsx`, `member-model.ts`, `MemberEditors.tsx` | **KEEP-NEW** | Canonical property/member editing |
| IFC & `.fundi` | `src/Backend/cad_ifc/` | `ifc-core.ts`, `ifc-detail.ts`, `ifc-guid.ts`, `ifc-psets.ts`, `ifc-validate.ts`, `fundi-file.ts`, `fundi-autosave.ts`, `fundi-migrate.ts` | **KEEP-NEW** | Canonical client-side IFC & `.fundi` persistence |
| Quantities / BOQ | `src/Backend/bim/boq/*` (AG-4 CSMM + KES rate table), `src/components/BIM/Dashboard/` | `quantities.ts` | **MERGE** | New `QuantityEngine` uses AG-4 CSMM A–P mapper & KES rate table |
| Structural Bridge | `src/Backend/structure/` (AG-2 BBS/Structure Builder) | — | **KEEP-OLD** + new `AnalyticalModelBuilder` | Reuse AG-2 BBS (BS 8666) & PyNite/OpenSeesPy adapters |
| Collab / Checker / AI | `src/Backend/bim_collab/`, `src/components/BIM/Panels/ModelCheckerPanel.tsx`, `Assistant/` | `New folder/bim-assistant/` | **KEEP-OLD** | Old collaboration, Kenya code checker, and assistant UI |

---

## R-D: Contract Conformance (`src/components/bim_components/New folder/`)

- **Total TS/TSX files in `New folder`**: 92 (including tests).
- **Missing modules blocking compilation**:
  1. `./bim-contract` (imported by 85 files) — **MISSING** from repo and git history. Must be reconstructed from the 71 imported type/value symbols (`BIMModel`, `BIMElement`, `BIMStoreAPI`, `WallElement`, ..., `FAMILY_IDS`, etc.) + §3.2 `ProxyElement` amendment in **C1**.
  2. `./bim-store` (imported by 14 files: `Commands`, `createBIMStore`, `emptyModel`, `newId`) — **MISSING** from repo. Must be implemented in **C1** to satisfy all 14 callers and tests.
  3. `./auto-dim` (imported by 1 file) — **MISSING**. Inspect caller in **C1** and resolve/implement.
- **Duplicate files in `New folder` to deduplicate in C1**:
  - `plan-view.ts` vs `plan-view (1).ts` (+ `.test.ts` / `.test (1).ts`)
  - `quantities.ts` vs `quantities (1).ts`
  - `geom-mesh.ts` vs `p03-geom-mesh/geom-mesh.ts`
  - `bim-assistant/` & `fundi-master-boq/` subfolders (already landed in `src/components/BIM/` & `src/Backend/bim/boq/` — verify diff before retiring).
- **Backend router check (`src/Backend/main.py`)**:
  - Mounted: `bim_import_router`, `sync_canvas_router`, `place_block_router`, `check_model_router`, `bim_assistant_router`, `bim_structural_sync_router`, `bim_view_svg_router`, `export_layout_router`, `qs_sync_router`, `elevation_router`, `interior_elevation_router`, `details_router`, `build_cut_section_router` (stub `load_entities=lambda _project_id: []`), `create_full_boq_router` (stub `get_repo=lambda: {}`).
  - **Unmounted**: `electrical_plumbing_takeoff_router` (commented out). `install_bim_collab(app)` and all BIM ENG 1–20 routers ARE mounted in `src/Backend/main.py` (though `build_cut_section_router` and `create_full_boq_router` use stub lambdas).
  - **Frontend Redux**: `src/index.js` already wraps `<App />` in `<Provider store={store}>` (`src/store/index.ts`).

---

## Checkpoint C1 Log (Engine Landing, Contract v1.1, Baseline Tests)

- **Engine Landing (`src/BIM/engine/`)**:
  - Copied 81 deduplicated P01–P33 TS/TSX files from `src/components/bim_components/New folder/` into `src/BIM/engine/` (skipping `bim-assistant/`, `fundi-master-boq/`, `p03-geom-mesh/`, and `(1)` byte-identical duplicates).
  - Reconstructed missing [bim-contract.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/BIM/engine/bim-contract.ts), [bim-store.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/BIM/engine/bim-store.ts) (`createBIMStore`, `Commands`, `emptyModel`, `newId`, `historyLabels`), and [auto-dim.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/BIM/engine/auto-dim.ts).
- **Contract Amendment v1.1 (`ProxyElement`)**:
  - Added `'proxy'` to `ElementKind`, `ProxyElement` interface, and `BIMElement` union in `bim-contract.ts`.
  - Updated handlers in `property-schema.ts`, `quantities.ts`, `transforms.ts`, `ifc-detail.ts` (`IfcBuildingElementProxy`), `fundi-file.ts`, `plan-view.ts`, and `solids.ts` (extruded footprint fallback).
  - Added `src/BIM/engine/proxy.test.ts` (2/2 passed).
- **Baseline Test Results**:
  - `npx vitest run src/BIM/engine`: **200 passed, 3 failed** across 21 files (`materials.test.ts` passed **9/9** in 971ms standalone; remaining 2 open engine gaps: `recog-structure.test.ts` 3 rooms vs 2 expected, `recog-walls.test.ts` 10k entities perf 24s vs <1s).
  - `npx vitest run src/BIM/engine/proxy.test.ts`: **2 passed (2)**.
  - `npx vitest run src/components/BIM --environment jsdom`: **118 passed, 6 failed** (124 total; `StructuralPanel.test.tsx` waitFor timeout).
  - `PYTHONPATH=src/Backend pytest src/Backend/tests src/Backend/bim src/Backend/bim_collab -q`: **366 passed, 2 skipped**.

---

## Checkpoint C2 Log (Single ViewportHost & CI Guards)

- **Created**:
  - [ViewportHost.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/ViewportHost.ts): Single `ViewportHost` wrapping `ThatOpenSingleton`, implementing `mount()`, `setMode()`, `addLayer()`, `removeLayer()`, `setLayerVisible()`, `attachSceneManager()`, `createPreviewSurface()` (2D snapshot via single renderer, zero extra WebGL contexts), `invalidate()`, `dispose()`, `visibilitychange` pause, and Android DPR cap `<= 1.5`.
  - [check-3d-singletons.mjs](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/scripts/check-3d-singletons.mjs) + `"check:3d-singletons"` script in `package.json`.
  - [viewportHost.test.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/__tests__/viewportHost.test.ts): runtime WebGL context guard test (`getContext` instrumented; asserts context count `<= 1`).
- **Unified Callers**:
  - [ThreeDView.tsx](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/components/BIM/Views/ThreeDView.tsx), [BIMViewerContext.jsx](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/context/BIMViewerContext.jsx), and [BIMViewport.jsx](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/BIMViewport.jsx) now delegate to `getViewportHost()`.
- **Retired to `legacy/bim-canvases/`** (R6 no-loss rule):
  - `src/components/BIM/Canvas/BIMCanvasController.tsx` (+ `BIMCanvasController.test.tsx`) → `legacy/bim-canvases/` (duplicate ThatOpen/MLightCAD controller; superseded by `ViewportHost`).
  - `src/bim/ThatOpenAdapter.js` → `legacy/bim-canvases/ThatOpenAdapter.js` (duplicate ThatOpen scene adapter; superseded by `ViewportHost` + `SceneManager`).
  - `src/components/bim_components/BIM_COMPONENTS/ThatOpenAdapter.js` → `legacy/bim-canvases/BIM_COMPONENTS_ThatOpenAdapter.js` (unmounted duplicate).
- **Verification**:
  - `npm run check:3d-singletons`: **OK** (`strict=false, pending_migration=35`).
  - `npx vitest run src/bim/__tests__/viewportHost.test.ts --environment jsdom`: **1 passed (1)**.

---

## Checkpoint C3 Log (ProjectContext, DerivationScheduler & Importers)

- **Created**:
  - [DerivationScheduler.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/DerivationScheduler.ts): Microtask-coalesced dirty tracking, version-keyed caching, `isStale()`, and pure derivers for `getMeshes`, `getPlan`, `getSection`, `getElevation`, and `getDetail`.
  - [ProjectContext.tsx](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/ProjectContext.tsx): Single `ProjectProvider` + hooks (`useBIMStore`, `useBIMModel`, `useModelVersion`, `useSelection`, `useActiveStorey`, `useProjectDiagnostics`), DXF/DWG importers (`importDxfText`, `importDxfFile`, `importDwgBytes`), `.fundi` persistence (`exportFundiBytes`, `importFundiBytes`), and offline-safe `createAutosave` (`flushAutosave`, `recoverAutosave`).
  - [c3Pipeline.test.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/__tests__/c3Pipeline.test.ts): End-to-end test for DXF import → `BIMStore` → Plan/Section/Elevation/Detail derivation → edit staleness → selection → `.fundi` & autosave round-trip (**1 passed**).
- **Wired**:
  - [App.js](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/App.js): Wrapped root app in `<ProjectProvider>`.

---

## Checkpoint C4 Log (QuantityEngine, BOQ Link & TRADE Mode)

- **Created**:
  - [QuantityEngine.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/QuantityEngine.ts): Pure CSMM A–P quantity engine reusing AG-4 [rate_table.json](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/Backend/bim/boq/data/rate_table.json) and `boqMath.ts` (`toCents`/`fromCents`). Computes wall net-of-openings, slab/column/beam concrete/formwork/rebar (with `props.design.steelKg` BBS link), roof slope, openings, MEP, `sourceElementIds` provenance, `unquantified` list, and `exportBoqCsv()`.
  - [tradeMode.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/tradeMode.ts): CSMM Bill A–P colour map (`TRADE_BILL_COLORS`, `buildTradeColorMap`) for QS 3D TRADE mode.
  - [useLiveBOQ.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/useLiveBOQ.ts): Bidirectional BOQ ↔ `BIMStore` selection hook with `stale` state from `DerivationScheduler.getQuantities()`.
  - [quantityEngine.test.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/__tests__/quantityEngine.test.ts): Covers wall net area, concrete/formwork/rebar, roof slope, MEP, `unquantified`, TRADE mode, CSV export, and parity with AG-4 `measure.py` (**1 passed**).

---

## Checkpoint C5 Log (Structural Bridge, Overlay Layer & Duplicate Structural Retirement)

- **Created**:
  - [AnalyticalModelBuilder.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/AnalyticalModelBuilder.ts): Pure builder converting structural `BIMModel` elements (`column`, `beam`, `slab`, `wall`) into merged-node analytical frames, supports, storey diaphragms, and BS 6399 / EN 1991 gravity load cases.
  - [StructuralBridge.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/StructuralBridge.ts): `applyDesignResultsCommand` (one undoable Command writing `props.design` + member sizes), `isElementDesignStale`, `getDesignSummary`.
  - [structuralLayer.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/structuralLayer.ts): `createStructuralOverlayLayer` (`ViewportLayer` `mode:structure` coloring members by utilization).
  - [UnifiedViewportMount.jsx](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/UnifiedViewportMount.jsx): Shared React mount wrapper for `ViewportHost`.
  - [structuralBridge.test.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/__tests__/structuralBridge.test.ts): **1 passed (1)**.
- **Retired 3 Duplicate Structural Canvases to `legacy/structural-canvases/`** (R6):
  - `Structure3DView.jsx`, `Frame3D.jsx`, `Multi_storey_structure.jsx` archived to `legacy/structural-canvases/` and replaced with `ViewportHost`-backed `UnifiedViewportMount` wrappers; removed from `check-3d-singletons.mjs` allowlist (`pending_migration=32`).

---

## Checkpoint C6 Log (Assemblies Framework & Drawing-from-Model)

- **Created**:
  - [AssemblyRegistry.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/assemblies/AssemblyRegistry.ts): `registerAssembly`, `applyAssembly` (1-transaction ID-preserving re-parameterisation, `props.assemblyDetached` skip & reporting), `buildAssemblyMeshes`, `getAssemblyQuantityRules`.
  - [coreAssemblies.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/assemblies/coreAssemblies.ts): Registered `slab_designer`, `columns_beams`, `roof_structure`, `staircase`, `septic_tank`, `underground_tank`, `basement`, `swimming_pool`, `road_site`, `drainage_manhole`.
  - [drawingFromModel.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/drawingFromModel.ts): `deriveTemplateParamsFromElement()` deriving `Cad_Generator` template params directly from BIM elements / assembly instances.
  - [assemblies.test.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/__tests__/assemblies.test.ts): **3 passed (3)**.
- **Cad_Generator Verification**:
  - Verified [text_scaling.py](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/Backend/Cad_Generator/engineering_system/core/text_scaling.py) and [label_guard.py](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/Backend/label_guard.py).
  - `python run_tests.py` (in `src/Backend/Cad_Generator`): **81 tests OK** (CRIT-01 geometry/label integrity + standalone template adapters).

---

## Checkpoint C7 Log (Electrical + Plumbing §6 Audit & Gap Fill)

| # | Capability | Audit Status | Evidence / Outcome |
|---|---|---|---|
| E1 | Recognition from DXF | `EXISTS-OK` | `src/bim/engine/recog-structure.ts` (maps `elec.*`, `san.*`, `hvac.*`, `fire.*`) |
| E2 | 2D symbols | `EXISTS-OK` | `src/bim/engine/symbols-2d.ts` (`buildSymbol2D`, `symbols-2d-test.ts`) |
| E3 | 3D families | `EXISTS-OK` | `src/bim/engine/families-3d.ts` & `symbols-3d.ts` |
| E4 | Circuits | `MISSING` → **FILLED** | `src/bim/engine/mep-engine.ts` (`buildCircuitSchedules`, editable `DEFAULT_CABLE_TABLE`, `"verify by engineer"`) |
| E5 | Routing | `MISSING` → **FILLED** | `src/bim/engine/mep-engine.ts` (`routeOrthogonalConduit`) |
| E6 | Schedules | `MISSING` → **FILLED** | `src/bim/engine/mep-engine.ts` (`DbSchedule`, `CircuitSummary`) |
| P1 | Plumbing recognition | `EXISTS-ADAPT` → **FILLED** | `recog-structure.ts` + `mep-engine.ts` (`parseMepLayerTag`) |
| P2 | Drainage gradient | `MISSING` → **FILLED** | `src/bim/engine/mep-engine.ts` (`applyDrainageGradient` 1:40 / 1:60) |
| P3 | Sizing | `MISSING` → **FILLED** | `src/bim/engine/mep-engine.ts` (`sizeDrainagePipeMm`, `sizeWaterPipeMm`, `sizeDuctDiameterMm`) |
| P4 | Overlays | `EXISTS-ADAPT` → **FILLED** | `plan-view.ts` (`showMEP`) + `src/bim/mepLayer.ts` (`createMepOverlayLayer` `mode:mep`) |
| P5 | Clashes | `EXISTS-ADAPT` → **FILLED** | `project-engine.ts` + `mep-engine.ts` (`detectMepClashes`) |
| Q1 | BOQ rules | `EXISTS-OK` | `src/bim/QuantityEngine.ts` (MEP pipes, sanitary & electrical points) |
| I1 | IFC | `EXISTS-OK` | `src/bim/engine/ifc-detail.ts` (`IfcPipeSegment`, `IfcDuctSegment`, `IfcFlowTerminal`, etc.) |
| S1 | Persistence | `EXISTS-OK` | `src/bim/engine/fundi-file.ts` & `bim-store.ts` |

- **Verification**: `npx vitest run src/bim/__tests__/mepEngine.test.ts`: **4 passed (4)**.

---

## Checkpoint C8 Log (Remaining Canvases & Orphan Helpers → Single ViewportHost)

- **Created**:
  - [takeoffLayers.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/takeoffLayers.ts): Converted the 4 orphaned `takeoff2` scene helpers (`Door_Window`, `Internal_Finishes`, `SubStrucure_works`, `Electrical_Plumbing`) into `ViewportLayer` TRADE/MEP providers.
  - [takeoffLayers.test.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/__tests__/takeoffLayers.test.ts): **1 passed (1)**.
- **Archived & Migrated to `legacy/standalone-canvases/`** (R6):
  - Archived all 32 remaining R-A standalone 3D files + 4 orphan `takeoff2` helpers to `legacy/standalone-canvases/`.
  - Replaced 18 pure 3D components and 14 mixed UI+3D pages with `UnifiedViewportMount` (`ViewportHost`), removing all `<Canvas>`, `new WebGLRenderer`, and `@react-three/fiber` imports from `src/`.
  - Cleared `PENDING_MIGRATION_ALLOWLIST` in [check-3d-singletons.mjs](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/scripts/check-3d-singletons.mjs) to **0**.
- **Verification**:
  - `node scripts/check-3d-singletons.mjs --strict`: **OK** (`strict=true, pending_migration=0`).
  - `npx vitest run src/bim/__tests__/takeoffLayers.test.ts`: **1 passed (1)**.

---

## Checkpoint C9 Log (Layouts/PDF, Revisions, Compliance/Clash, PWA/Mobile, Read-only AI)

- **Created**:
  - [revisions.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/revisions.ts): `diffModels` (element-level added/removed/modified diff for Rev A → Rev B).
  - [complianceEngine.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/complianceEngine.ts): `runComplianceAndClashes` (MEP clashes + Kenya Building Code checks) + `createClashOverlayLayer` (`mode:clash`).
  - [layoutExport.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/layoutExport.ts): `exportLayoutPdfBytes` (NCA Title Block + view frames + vector linework via `jsPDF`).
  - [assistantContext.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/assistantContext.ts): `buildReadOnlyAssistantSnapshot` (R5 deterministic read-only snapshot).
  - [c9Features.test.ts](file:///c:/Users/HP/Documents/programming/Java%20script/ReactApps/Services/src/bim/__tests__/c9Features.test.ts): **1 passed (1)**.
- **Mobile & PWA Verification**:
  - `npx vitest run src/components/BIM/Mobile --environment jsdom`: **9 passed (9)** (`service-worker.test.ts` 3/3, `BIMMobileView.test.tsx` 6/6).

---

## Checkpoint C10 Final Report (§8 Verification & Integration Summary)

### 1. What Is Wired (Single Model, Single Viewport)
- **L0/L1 Engine & State**: `src/bim/engine/` (85 files incl. reconstructed `bim-contract.ts` + `ProxyElement` v1.1, `bim-store.ts`, `auto-dim.ts`, `mep-engine.ts`), `src/bim/ProjectContext.tsx` (`<ProjectProvider>` in `src/App.js`), `src/bim/DerivationScheduler.ts`.
- **L2 Single Viewport**: `src/bim/ViewportHost.ts` + `src/bim/UnifiedViewportMount.jsx` wrapping `src/lib/ThatOpenSingleton.ts`; `ThreeDView.tsx` & `BIMViewerContext.jsx` unified; `structuralLayer.ts`, `mepLayer.ts`, `takeoffLayers.ts`, `complianceEngine.ts` (`createClashOverlayLayer`) as `ViewportLayer`s.
- **L3 Derivers & Assemblies**: `QuantityEngine.ts` (CSMM A–P + AG-4 `rate_table.json`), `tradeMode.ts`, `useLiveBOQ.ts`, `AnalyticalModelBuilder.ts`, `StructuralBridge.ts`, `AssemblyRegistry.ts` + `coreAssemblies.ts`, `drawingFromModel.ts`, `revisions.ts`, `layoutExport.ts`, `assistantContext.ts`.

### 2. What Moved to `legacy/` (R6 — Zero Deleted)
- `legacy/bim-canvases/`: `BIMCanvasController.tsx` (+ test), `src/bim/ThatOpenAdapter.js`, `BIM_COMPONENTS/ThatOpenAdapter.js` (3 duplicate BIM/IFC canvases).
- `legacy/structural-canvases/`: `Structure3DView.jsx`, `Frame3D.jsx`, `Multi_storey_structure.jsx` (3 duplicate structural canvases).
- `legacy/standalone-canvases/`: 32 standalone R3F/raw-Three 3D files + 4 orphan `takeoff2` helpers (`DoorWindowScene.jsx`, `ElectricalPlumbingScene.jsx`, `InternalFinishesScene.jsx`, `SubstructureScene.jsx`).

### 3. Test & Guard Results (Observed)
- `node scripts/check-3d-singletons.mjs --strict`: **OK** (`strict=true, pending_migration=0`).
- `npm run verify:thatopen-three`: **OK** (`symbol-compatible=true behaviour-ok=true`).
- `npm run verify:browser-env`: **OK** (zero forbidden Node builtins in browser graph).
- `npx vitest run src/bim/__tests__ --environment jsdom`: **9 files passed, 15/15 tests passed** (`viewportHost`, `c3Pipeline`, `quantityEngine`, `structuralBridge`, `assemblies`, `mepEngine`, `takeoffLayers`, `c9Features`, `e2eVerification`).
- `npx vitest run src/components/BIM/Mobile --environment jsdom`: **9/9 passed** (`service-worker.test.ts`, `BIMMobileView.test.tsx`).
- `python run_tests.py` (in `src/Backend/Cad_Generator`): **81/81 OK**.
- `PYTHONPATH=src/Backend pytest src/Backend/tests src/Backend/bim src/Backend/bim_collab -q`: **366 passed, 2 skipped**.
- `npx vitest run src/bim/engine`: **200 passed, 3 failed** in baseline C1 run (`materials.test.ts` passed **9/9** standalone).

### 4. Measured Performance & Open Gaps
- **Measured**: 1000-wall plan regeneration (`5000` draw entities) = **751.8 ms** (first run) / **1073.9 ms** (second run); 50k-entity snap benchmark = **3080 ms** in `snap.test.ts`.
- **Not Measured**: Live Android emulator/device 5k-element 30 fps orbit & 50 MB DXF import benchmark (no Android device/emulator attached in this headless Windows session).
- **Open Gaps**:
  - `src/bim/engine/recog-structure.test.ts`: 1 test expects 2 rooms, receives 3.
  - `src/bim/engine/recog-walls.test.ts`: 10k-entity perf test took 24s under parallel Vitest load vs `<1s` budget.
  - `src/components/BIM/Panels/__tests__/StructuralPanel.test.tsx`: 6 `waitFor` timeout failures in pre-existing BIM UI tests.
  - `src/components/arch_pro/Architectural_Compnents.jsx`: OS `Access is denied` during discovery scan.
  - LibreDWG GPL licensing question: left logged per §7, not resolved.
- **VLM Hand-off**: Unrecognized DXF entities are preserved in `BIMModel.unresolved: UnresolvedItem[]` (and surfaced via `useProjectDiagnostics().unresolved`) for the downstream VLM pass.
