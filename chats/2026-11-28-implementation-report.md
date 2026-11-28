# Fundi Studio — Implementation Report (2026-11-28)

Branch: `feature/cad-bim-ifc-integration`

## 1. LibreDWG + MLightCAD Integration (Replicated from `siteflow-mobile`)
- Added `@mlightcad/libredwg-converter@^3.15.5` (and `@mlightcad/libredwg-web@^0.7.17`) to `package.json` / `node_modules`.
- Updated `scripts/copy-cad-bim-assets.js` to copy `libredwg-parser-worker.js` and `libredwg-web.wasm` into `public/cad-workers/`.
- Created `src/components/interop/compat/dwgConverter.js` implementing `registerLibreDwgConverter(LIBREDWG_WORKER_URL)`, `isDwgFile()`, `assertDwgConverterAvailable()`, and `DwgConverterUnavailableError`.
- Updated `src/components/interop/CadDxfViewer.jsx` to register the LibreDWG WASM converter before `AcApDocManager.createInstance(...)`, accept `.dxf,.dwg` files, and route `.dwg` buffers directly through `manager.openDocument(...)` in `AcEdOpenMode.Write` mode.
- Aligned `src/Backend/drawing_intelligence/dwg_converter.py` with `siteflow-mobile`'s `dwg_adapter.py` (`dwgread -O DXF -o <out> <in>` and `ODAFileConverter` directory arguments, plus `dwg2dxf` fallback).
- Added `src/components/interop/__tests__/dwgConverter.test.js`.

## 2. Structure Builder Canonical Authoring Workflow
- **`src/components/structural-workspace/useWorkspaceState.js`**: Added canonical `stories` (with elevations & heights), `units` (`m`/`mm`), `grid` (`StructuralGrid`), `addElements`, `updateElementPosition`, `deleteElement`, `copyElement`, and undo/redo history across all modelling actions.
- **`src/components/structural-workspace/ModelStagePanel.jsx`**: Added **Building Setup** drawer for project units, X/Y grid spacing & bay configuration, and storey addition/removal/height editing.
- **`src/components/ReinforcedConcrete/FramedandTall/StructuralCanvas.jsx`**: Added `ResizeObserver`-based responsive Stage sizing, grid-intersection & structural-node snapping with a visible snap indicator, `wall` tool support, storey elevation lookup, and `visible !== false` guard.
- **`src/components/structural-workspace/ViewportHost.jsx` & `StructuralWorkspace.jsx`**: Wired `onElementsAdd`, `onElementDragEnd`, `grid`, `onGridUpdate`, `stories`, `units`, fixed `handleImportProposals` plan coordinates `(x, y, z)`, and persisted/restored `stories`, `units`, `grid`, `elements`, and `slabLoad` in `/api/projects/:id/revisions`.
- **`src/components/structural-workspace/ContextualPropertiesPanel.jsx`**: Added storey selector, column height, slab thickness, structural steel material option, Copy/Delete actions, and replaced amber accents with Fundi Blue.
- **`src/components/interop/Structure3DView.jsx`**: Added `Iso`, `Top`, `Front`, `Side` standard views and `Fit Model`.

## 3. Android URLs, Moment Distribution Mobile & Design System
- Replaced remaining hardcoded legacy URLs in `src/components/surveying/surveying_app.jsx` (line 1023) and `src/components/Drawings/cad_drawing.jsx` (line 1440) with `API_BASE`.
- Updated `src/components/ReinforcedConcrete/Beams/distribution.jsx` (`UnifiedDiagrams`) with `MIN_READABLE_PX_PER_M = 48`, `Fit Diagram` / `Readable Scroll` toggle, `Prev/Next Span` horizontal scroll navigation, `orientationchange` handling, and `pixelRatio` clamping for 10-span continuous beams on mobile.
- Replaced ordinary `amber-*` UI accents with Fundi Blue in `src/components/SteelDesign/AdvancedSteelDesignResults.jsx` and `src/components/SteelDesign/bolted_connections_frontend.jsx`.

## 4. Engineering Resource Library (`/templates`)
- Created `src/components/Templates/libraryCatalogue.js` organising real resources across 8 disciplines (`structural`, `steel`, `cad`, `civil`, `qs`, `surveying`, `mep`, `geotech`) and 5 resource types (`parametric`, `drawing`, `preset`, `measurement`, `bim`), each mapped to its registered route in `src/components/engineering_appp.jsx`.
- Created `src/components/Templates/libraryStorage.js` for offline-first `localStorage` caching of backend generators, saved favourites, recently opened resources, and workspace handoff payloads (`fundi_library_handoff_v1`).
- Created `src/components/Templates/ResourcePreviewSvg.jsx` for engineering schematic SVG previews.
- Redesigned `src/components/Templates/TemplateLibrary.jsx` with responsive desktop/tablet/mobile layouts, online/offline indicator, search, discipline pills, resource-type filter, `All` / `Saved` / `Recent` collections, parameter configuration drawer, and **Configure & Open** workspace routing (BOQ -> `/quantity/manual/boq`, 2D CAD -> `/drawing` MLightCAD, IFC/BIM -> `/visualise` ThatOpen, Structural Frame -> `/structural/workspace` Structure Builder).
- Added `src/components/Templates/__tests__/libraryCatalogue.test.js`.

## 5. Unified RC + Steel + Materials + Render Modes in Structure Builder
- Inspected `src/components/SteelDesign/` (`SteelBIM_Core.jsx`, `SteelBIM_Generators.jsx`, `SteelStructure3D.jsx`), `src/components/Drawing_Components/Columns_Beams/` (`Beam3d.jsx`, `geometry3d.js`, `sectionLibraryData.js`), `src/components/Drawing_Components/slabs/Slab3D.jsx`, `src/components/Drawing_Components/Materials/index.js`, `src/components/Drawing_Components/Dimensions/`, and `src/components/Cad_Dwg/Materials/CAD3DViewer.tsx`.
- Created `src/components/structural-workspace/steelAdapter.js` reusing `SECTIONS`, `MATERIALS`, `getSectionProfile`, and the `SteelBIM_Generators` truss/portal generators, adapting their output into canonical Z-up `elements[]`.
- Upgraded `src/components/interop/Structure3DView.jsx` with true extruded steel profiles (`getSectionProfile`), PBR metallic/concrete material rendering (`MATERIAL_COLORS` / `STEEL_MATERIALS`), render modes (`Solid`, `Edges`, `Wire`, `X-Ray`), and selected-member dimension callouts.
- Updated `builderModelAdapter.js`, `StructuralWelcomeScreen.jsx` (Steel template optgroup), and `ContextualPropertiesPanel.jsx` (Steel BS/EN `SECTIONS` & `S275`/`S355`/`S420` grade inspector).
- Added `src/components/structural-workspace/__tests__/steelAdapter.test.js`.
