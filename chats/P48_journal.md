# P48 – FUNDI STUDIO FIX JOURNAL

## PHASE 0 — INVENTORY (NO CODE CHANGES)

### 1. Route & Page Inventory (`HEAD` vs `447c12a`)

| Page / Tool | Route | Component Now (`HEAD`) | Component Before (`447c12a`) | Status |
| --- | --- | --- | --- | --- |
| Home | `/` | `ChatPage` | `ChatPage` | working |
| Template Library | `/templates` | `TemplateLibrary` | `TemplateLibrary` | working (uses starter SVG previews) |
| System Check | `/system-check` | `SystemCheckPage` | — | working |
| Civil Surveying Suite | `/surveying` | `FundiStudioShell` (`site` preset) | `SurveyingApp` | **broken** (unrouted own UI) |
| Site & Map Workspace | `/surveying/site` | `FundiStudioShell` (`site` preset) | `SiteWorkspace` | **broken** (wrapped in BIM shell) |
| Earthworks | `/surveying/earthworks` | `FundiStudioShell` (`site` preset) | `EarthworksQSModule` | **broken** (unrouted own UI) |
| Contouring & Terrain | `/surveying/contouring` | `FundiStudioShell` (`site` preset) | `TerrainModeler` | **broken** (unrouted own UI) |
| Road & Railway Alignment | `/surveying/road-railway` | `FundiStudioShell` (`roads` preset) | `RouteSurveyingModule` | **broken** (unrouted own UI) |
| GNSS / Geoid Model | `/surveying/geoid-model` | `FundiStudioShell` (`site` preset) | `GNSSModuleDemo` | **broken** (unrouted own UI) |
| Utilities Infrastructure | `/surveying/utilities` | `FundiStudioShell` (`site` preset) | `UtilitiesInfrastructureModule` | **broken** (unrouted own UI) |
| Setting Out | `/surveying/setting-out` | `FundiStudioShell` (`site` preset) | `SurveyingDashboard` | **broken** (unrouted own UI) |
| Deformation Monitoring | `/surveying/monitoring` | `FundiStudioShell` (`site` preset) | `MonitoringDashboard` | **broken** (unrouted own UI) |
| Soil Mechanics | `/surveying/soil-mechanics` | `FundiStudioShell` (`soil` preset) | `SoilMechanicsModule` | **broken** (unrouted own UI) |
| 3D Visualiser | `/visualise` | `FundiStudioShell` (`visualise`, `3d`) | `InteropWorkbench` (`initialView="bim"`) | **broken** (replaced by BIM shell) |
| 2D CAD Drafting | `/drawing` | `FundiStudioShell` (`drawing`, `plan`) | `InteropWorkbench` (`initialView="cad"`) | **broken** (uses `Plan2DEditor`, wrong 2D) |
| CAD / BIM / IFC Workbench | `/interop/cad-bim` | `FundiStudioShell` (`core`) | `InteropWorkbench` | **broken** (replaced by BIM shell) |
| Road Cross-Sections | `/drawing/roads` | `FundiStudioShell` (`roads`) | `RoadApp` | **broken** (unrouted own UI) |
| Columns & Beams Drafting | `/drawing/columns_beams` | `FundiStudioShell` (`drawing`) | `ColumnsBeamsApp` | **broken** (unrouted own UI) |
| Roof Structure Drafting | `/drawing/roof_structure` | `FundiStudioShell` (`drawing`) | `RoofStructureApp` | **broken** (unrouted own UI) |
| Slab Detailing | `/drawing/slabs` | `FundiStudioShell` (`drawing`) | `SlabModule` | **broken** (unrouted own UI) |
| Dimensions & Annotation | `/drawing/dimensions` | `FundiStudioShell` (`drawing`) | `DimensionsApp` | **broken** (unrouted own UI) |
| Materials & Hatching | `/drawing/materials` | `FundiStudioShell` (`drawing`) | `MaterialsApp` | **broken** (unrouted own UI) |
| Electrical Schematics | `/drawing/electrical` | `FundiStudioShell` (`mep`) | `ElectricalApp` | **broken** (unrouted own UI) |
| Plumbing Schematics | `/drawing/plumbing` | `FundiStudioShell` (`mep`) | `PlumbingApp` | **broken** (unrouted own UI) |
| Structural Workspace | `/structural/workspace` | `FundiStudioShell` (`structure`) | `StructuralWorkspace` | **broken** (`StructuralWorkspace` deleted) |
| Framed & Tall Buildings | `/structural/manual/eurocode_structural_app` | `FundiStudioShell` (`structure`) | `FramedStructureComponent` | **broken** (unrouted own UI) |
| RC Beam / Column / Slabs / Foundation / Retaining / Wall / Stairs | `/structural/manual/{beam,column,slabs,foundation,retaining,wall,stairs}` | `FundiStudioShell` (`concrete_*`) | `StructuralEngineeeringSuite`, `Columnmain`, `MainSlabApp`, `FoundationMainApp`, `MainRetainingApp`, `WallDesignCalculator`, `StairDesignerApp` | **broken** (unrouted own UIs) |
| Steel / Bolted / Welded | `/structural/manual/steel`, `/structural/automatic/{bolt,weld}_connections` | `FundiStudioShell` (`steel`) | `SteelDesignApp`, `BoltedConnectionsModule`, `WeldedConnectionsModule` | **broken** (unrouted own UIs) |
| Timber & Masonry Design | `/structural/manual/{Timber,Masonry}_design` | `FundiStudioShell` (`timber`/`masonry`) | `TimberUI`, `MasonryUI` | **broken** (unrouted own UIs) |
| Taking-Off / Approx / BOQ / Docs | `/quantity/manual/{taking-off,approximate,boq,documents}` | `QuantityTakeoffWrapper`, `ApproximateQuantitiesWrapper`, `BOQWrapper`, `DocumentViewerWrapper` | Same (restored in P44/P47) | working |
| 14 Specialized Takeoffs | `/quantity/manual/{drainage,roof,external,septic,swimming-pool,basement,rcc-superstructure,door_window,internal_finishes,electrical_plumbing,superstructure-takeoff,Underground_tank,substructure_works,staircase_takeoff}` | Original takeoff components (restored in P44/P47) | Same | working (routes restored) |
| Quantity Catch-all | `/quantity/*` | `FundiStudioShell` (`qs`) | — | working |

---

### 2. 2D Drawers
1. **`src/components/interop/CadDxfViewer.jsx`** (last commit: `447c12a`)
   - **Engine:** MLightCAD (`@mlightcad/cad-simple-viewer` 1.7.5 + `@mlightcad/cad-simple-ui-plugin`).
   - **DXF/DWG:** Opens `.dxf` and `.dwg` (via LibreDWG WASM worker), edits in Write mode, exports `.dxf` (`doc.database.dxfOut`).
   - **Tools:** MLightCAD command line & simple-ui-plugin toolbar/dock, zoom extents/in/out, entity handle selection mapping.
2. **`src/components/bim_studio/Plan2DEditor.tsx`** (last commit: `5be6758`)
   - **Engine:** Custom HTML5 Canvas on `BIMStore` + `src/bim/engine/cad-2d.ts`. Currently wired in `FundiStudioShell`.
   - **DXF/DWG:** Imports via `dxf-reader.ts` in shell; no native DWG or DXF export.
   - **Tools:** `select`, `line`, `polyline`, `rect`, `polygon`, `circle`, `arc`, `ellipse`, `spline`, `point`, `hatch`, `text`, `leader`, `revcloud`, `dim_*`, `wall`, `door`, `window`, `column`, `beam`, `slab`, `roof`, `stair`, `space`, `grid`, `section`, `elevation`, `move`, `copy`, `rotate`, `scale`, `mirror`, `offset`, `trim`, `fillet`.
3. **`src/components/bim_components/CADViewer.jsx`** + `useMLightCAD.js` (last commit: `5be6758`)
   - **Engine:** MLightCAD 1.7.5 + LibreDWG WASM.
   - **DXF/DWG:** Opens `.dxf` / `.dwg`, exports `.svg` only.
   - **Tools:** Viewer controls (`zoomIn`, `zoomOut`, `fitToView`, `exportSVG`).
4. **`src/components/canvas/MLightCADCanvas.jsx`** (last commit: `11f2e04`)
   - **Engine:** Borderless MLightCAD wrapper for legacy `BIMViewport.jsx` (deleted in `5be6758`).
   - **DXF/DWG:** Relies on `useMLightCAD` (`openFile` not exposed on bridge).
5. **`src/components/Drawings/cad_drawing.jsx`** (last commit: `5be6758`)
   - **Engine:** React-Konva + `CadEngine.js` (2,441 lines).
   - **DXF/DWG:** **None** (`Open`/`Save`/`Export` are `alert(...)` stubs).
   - **Tools:** Line, polyline, circle, arc, rectangle, ellipse, spline, hatch, move, copy, mirror, rotate, scale, delete, dimension, text, 9 snap modes, ortho, grid, layers, copilot, 3D extrude/revolve.
6. **`src/components/Cad_Dwg/{Lines,Layer_panel,Hatch_renderer,Paper_Layout}/CAD2DViewer.tsx`** (last commit: `5be6758`)
   - **Engine:** React-Konva read-only DXF JSON renderers (backend Python `main.py` output).
7. **`src/components/BIM/Views/FloorPlanView.tsx`** (last commit: `66f2fb3`)
   - **Engine:** Redux-bound `mlightcad` plan viewer (unrouted).

### 3. 3D Viewers
- **`src/components/bim_studio/BIM3DViewport.tsx`** + **`src/bim/ViewportHost.ts`** + **`src/lib/ThatOpenSingleton.ts`**: Active unified ThatOpen 3.3.3 + Three.js viewer (`BIMStore` → `SceneManager`).
- **`src/components/bim_components/BIMViewer.jsx`** + **`src/context/BIMViewerContext.jsx`**: Legacy ThatOpen `SimpleWorld` + `Clipper` + IFC loader.
- **`src/components/canvas/ThatOpenCanvas.jsx`**: Borderless ThatOpen wrapper for legacy `BIMViewport`.
- Deleted in `5be6758`: `ThatOpenBimViewer.jsx`, `IfcBimViewer.jsx`, `Structure3DView.jsx`, `ThreeDView.tsx`.

### 4. IFC Parsers
- **`src/bim/engine/ifc-codec.ts`**: Client-side IFC2x3/IFC4 STEP text parser (`importIfcTextToModel`) + IFC4 exporter (`exportModelToIfc4`) feeding `BIMModel`.
- **`src/bim/engine/ifc-core.ts`**: Low-level IFC STEP writer (`createIfcWriter`, `exportIfc`).
- **`src/components/interop/compat/webIfc.js`** (`web-ifc` 0.0.78 WASM `IfcAPI`) + **`thatOpenComponents.js`** (`@thatopen/components` `IfcLoader`, `FragmentsManager`).
- **`src/Backend/cad_ifc/`**: Python backend IFC/DXF pipeline.

### 5. Survey Calculators
- `src/components/Surveying/surveying_app.jsx` (Levelling, Traverse, Tacheometry, Sewer, Control, Corrections)
- `src/components/Surveying/Earthworks/erathworks.jsx` (Area, Volume, Cut/Fill, Mass Haul)
- `src/components/Surveying/Contouring/Contouring_terrain.jsx` (TIN/Contours via `site-terrain.ts` & `site-import.ts`)
- `src/components/Surveying/Setting_&_construction/surveying_dashboard.jsx` + `SettingOut2D.jsx` (Horizontal/Vertical Curves, Setting Out)
- `src/components/Surveying/Geoid_model/geoid_model.jsx` (ECEF/ENU baseline, UTM, Geoid)
- `src/components/Surveying/Road_Railway/main_road.jsx` (Cross-sections, Alignment)
- `src/components/Surveying/Utilities/Utilities_infrastructure.tsx` (Manning, Rational, Inverts)
- `src/components/Surveying/Deformation_&_Monitoring/monitoring_deformation.jsx` (Settlement & Displacement)
- `src/components/Surveying/Hydrographic/HydrographicDashboard.tsx` (Hydrography & Catchment)
- `src/components/Surveying/Site/{SiteWorkspace.jsx,SiteMapSurface.jsx,BoreholeLogEditor.jsx}` (MapLibre + Terra Draw)
- `src/components/Soil_mechanics/soil_mechanics.jsx` (Phase, Atterberg, Compaction, Shear, Bearing, Consolidation, Slope, 3D Profile)
- Backend: `src/Backend/calculations/Surveying/`

### 6. Universal 2D Pick (Awaiting Confirmation)
- **Pick:** **`src/components/interop/CadDxfViewer.jsx`** (MLightCAD 1.7.5 + LibreDWG WASM).
- **Reason:** It is the only AutoCAD-like 2D drawer in the repo that natively opens `.dxf` and `.dwg`, runs a real CAD command system + toolbar/dock, maps entity handles, and exports edited `.dxf`. (`Plan2DEditor.tsx` is a custom `BIMStore` canvas without DWG/DXF export; `cad_drawing.jsx` has no DXF/DWG loader.)
- **Status:** **STOPPED at Phase 0 — awaiting user confirmation before Phase 1.**


---

## PHASE 1 — GIVE PAGES BACK (COMPLETE)

### Commits
- `6cf17f1` — Batch A: Restored Surveying, Hydrographic (`/surveying/hydrographic`), and Soil Mechanics (`/surveying/soil-mechanics`) routes + navigation links in `SurveyingApp`.
- `cd0ded9` — Batch B: Restored Structural routes (`/structural/manual/*`, `/structural/automatic/*`) and merged member-designer navigation links into `StructureModuleDock.tsx`.
- `4a3eb11` — Batch C: Restored `/drawing` (`CadDxfViewer`), `/drawing/*`, `/visualise` (`BIM3DViewport`), and `/interop/cad-bim` (`FundiStudioShell`).
- `e5ec6c8` — Fixed `import/first` lint ordering in `engineering_appp.jsx`.

### Browser Verification Proof (38/38 routes open own UI)
Verified against production `build/` (`1366×768`, MS Edge headless, backend offline):

| Route | Opens Own UI | Console Errors | Screenshot |
| --- | --- | --- | --- |
| `/surveying` | Y | 0 | `chats/P48_phase1_evidence/surveying.png` |
| `/surveying/site` | Y | 0 | `chats/P48_phase1_evidence/surveying_site.png` |
| `/surveying/earthworks` | Y | 0 | `chats/P48_phase1_evidence/surveying_earthworks.png` |
| `/surveying/contouring` | Y | 0 | `chats/P48_phase1_evidence/surveying_contouring.png` |
| `/surveying/road-railway` | Y | 0 | `chats/P48_phase1_evidence/surveying_road-railway.png` |
| `/surveying/geoid-model` | Y | 0 | `chats/P48_phase1_evidence/surveying_geoid-model.png` |
| `/surveying/utilities` | Y | 0 | `chats/P48_phase1_evidence/surveying_utilities.png` |
| `/surveying/setting-out` | Y | 0 | `chats/P48_phase1_evidence/surveying_setting-out.png` |
| `/surveying/monitoring` | Y | 0 | `chats/P48_phase1_evidence/surveying_monitoring.png` |
| `/surveying/hydrographic` | Y | 0 | `chats/P48_phase1_evidence/surveying_hydrographic.png` |
| `/surveying/soil-mechanics` | Y | 1 (`ERR_CONNECTION_REFUSED` backend health check) | `chats/P48_phase1_evidence/surveying_soil-mechanics.png` |
| `/structural/workspace` | Y | 0 | `chats/P48_phase1_evidence/structural_workspace.png` |
| `/structural/manual/eurocode_structural_app` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_eurocode_structural_app.png` |
| `/structural/manual/beam` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_beam.png` |
| `/structural/manual/column` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_column.png` |
| `/structural/manual/slabs` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_slabs.png` |
| `/structural/manual/foundation` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_foundation.png` |
| `/structural/manual/retaining` | Y | 1 (`Failed to fetch constants` backend offline) | `chats/P48_phase1_evidence/structural_manual_retaining.png` |
| `/structural/manual/wall` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_wall.png` |
| `/structural/manual/stairs` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_stairs.png` |
| `/structural/manual/steel` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_steel.png` |
| `/structural/automatic/bolt_connections` | Y | 0 | `chats/P48_phase1_evidence/structural_automatic_bolt_connections.png` |
| `/structural/automatic/weld_connections` | Y | 0 | `chats/P48_phase1_evidence/structural_automatic_weld_connections.png` |
| `/structural/manual/Timber_design` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_Timber_design.png` |
| `/structural/manual/Masonry_design` | Y | 0 | `chats/P48_phase1_evidence/structural_manual_Masonry_design.png` |
| `/drawing` | Y | 0 | `chats/P48_phase1_evidence/drawing.png` |
| `/visualise` | Y | 0 | `chats/P48_phase1_evidence/visualise.png` |
| `/interop/cad-bim` | Y | 0 | `chats/P48_phase1_evidence/interop_cad-bim.png` |
| `/drawing/roads` | Y | 0 | `chats/P48_phase1_evidence/drawing_roads.png` |
| `/drawing/columns_beams` | Y | 0 | `chats/P48_phase1_evidence/drawing_columns_beams.png` |
| `/drawing/roof_structure` | Y | 0 | `chats/P48_phase1_evidence/drawing_roof_structure.png` |
| `/drawing/slabs` | Y | 0 | `chats/P48_phase1_evidence/drawing_slabs.png` |
| `/drawing/dimensions` | Y | 0 | `chats/P48_phase1_evidence/drawing_dimensions.png` |
| `/drawing/materials` | Y | 0 | `chats/P48_phase1_evidence/drawing_materials.png` |
| `/drawing/electrical` | Y | 0 | `chats/P48_phase1_evidence/drawing_electrical.png` |
| `/drawing/plumbing` | Y | 0 | `chats/P48_phase1_evidence/drawing_plumbing.png` |
| `/quantity/manual/taking-off` | Y | 0 | `chats/P48_phase1_evidence/quantity_manual_taking-off.png` |
| `/quantity/manual/boq` | Y | 0 | `chats/P48_phase1_evidence/quantity_manual_boq.png` |
