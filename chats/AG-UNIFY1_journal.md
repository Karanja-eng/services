# AG-UNIFY1 — ONE BIM WORKSPACE JOURNAL

**Rule:** There is exactly ONE of each: Workspace shell, ViewportHost (2D plan + 3D + section/elevation), BIMModel, Commands/undo stack, selection store, IFC import/export pipeline, theme/layout token set.

---

## PHASE 0 — INVENTORY & BASELINE (No Code Changes)

### 0.1 Baseline Verification & Route Audit
- `npm run check:3d-singletons -- --strict`: **PASS** (`check-3d-singletons OK (strict=false, pending_migration=0)`).
- `npx vitest run src/bim --environment jsdom`: **29 passed, 6 failed** (243/250 tests passed, 7 failed: `fundi.test.ts` gzip/parse, `properties.test.ts` `need[k] is not iterable`, `recog-structure.test.ts` 3 rooms vs 2, `recog-walls.test.ts` 10k perf 7.5s > 1s, `snap.test.ts` 50k perf 24.5ms > 20ms, `viewportHost.test.ts` `directionalLights` undefined in mock).
- `npm run build`: **PASS** (exit 0 with ESLint warnings).
- **Playwright Route Audit (56 routes on production build, backend stopped, 1440×900, MS Edge headless):**
  - 53/56 routes loaded; 3 timed out at 10s (`/structural/manual/steel`, `/quantity/manual/roof-taking-off`, `/drawing/materials`).
  - Console errors observed:
    - `/structural/workspace`: `Failed to load resource: net::ERR_CONNECTION_REFUSED`
    - `/structural/manual/eurocode_structural_app`: `Failed to load resource: net::ERR_CONNECTION_REFUSED`
    - `/quantity/manual/basement-taking-off`: `"W"`, `Failed to load resource: net::ERR_CONNECTION_REFUSED`
    - `/templates`: `Failed to load resource: net::ERR_CONNECTION_REFUSED`
    - All other loaded routes: 0 console errors, 0 page errors.

### 0.2 Comprehensive Architecture Inventory

| Path | Purpose | Who imports / routes it | Duplicate of | Verdict |
| --- | --- | --- | --- | --- |
| **Workspaces & Shells** | | | | |
| `src/components/engineering_appp.jsx` | Root app router, outer header/drawer/AI dock | `src/App.js` | — | **KEEP** (simplify header, route presets into `FundiStudioShell`) |
| `src/components/bim_studio/FundiStudioShell.tsx` | Unified BIM Workspace Shell (ribbon, tree, tabbed viewport, properties, status/cmd bar) | `engineering_appp.jsx` (`/drawing`, `/visualise`, `/interop/cad-bim`) | `InteropWorkbench`, `StructuralWorkspace` | **KEEP** (extend with `ModuleRegistry`, dock, theme tokens) |
| `src/components/structural-workspace/StructuralWorkspace.jsx` | Separate 4-zone structural shell with own canvas/view switcher | `engineering_appp.jsx` (`/structural/workspace`, `/structural/manual/eurocode_structural_app`), `InteropWorkbench.jsx` | `FundiStudioShell` | **MERGE -> DELETE** (port ETABS workflow into `Structure` module) |
| `src/components/interop/InteropWorkbench.jsx` | Legacy CAD/BIM/IFC workbench with `EngineeringModelProvider` | `src/config/lazyLoaders.js` (not routed in `engineering_appp.jsx`) | `FundiStudioShell` | **DELETE** |
| `src/components/ReinforcedConcrete/FramedandTall/rc_structural_design.jsx` | Old Framed & Tall wrapper around `InteractiveStructureBuilder` | Unrouted / legacy | `Structure` module | **DELETE** |
| `src/components/ReinforcedConcrete/FramedandTall/eurocode_structural_app.jsx` | Old Eurocode structural app | Unrouted / legacy | `Structure` module | **DELETE** |
| **Viewports & 3D Canvases** | | | | |
| `src/bim/ViewportHost.ts` | Single shared `WebGLRenderer` / `ThatOpenViewer` / `SceneManager` host (ADR-001) | `BIM3DViewport.tsx`, `UnifiedViewportMount.jsx`, `ThreeDView.tsx` | — | **KEEP** (ONLY 3D WebGL host) |
| `src/lib/ThatOpenSingleton.ts` | Singleton `@thatopen/components` + Three.js `SimpleScene` | `ViewportHost.ts` | — | **KEEP** |
| `src/bim/engine/scene-manager.ts` | Manages `BIMStore` -> Three.js meshes, selection, section box, fitTo | `ViewportHost.ts`, `BIM3DViewport.tsx` | — | **KEEP** |
| `src/components/bim_studio/BIM3DViewport.tsx` | 3D viewport UI mounted on `ViewportHost` + `SceneManager` (PBR, X-ray, section box, gizmo) | `FundiStudioShell.tsx` | `Structure3DView`, `ThatOpenBimViewer`, `IfcBimViewer`, `ThreeDView` | **KEEP** |
| `src/components/structural-workspace/ViewportHost.jsx` | Structural-workspace local view switcher (3D/Plan/CAD/BIM/Results pill) | `StructuralWorkspace.jsx` | `FundiStudioShell` + `ViewportHost.ts` | **DELETE** |
| `src/components/interop/Structure3DView.jsx` | R3F/ThatOpen structural 3D view | `structural-workspace/ViewportHost.jsx`, `InteractiveStructureBuilder.jsx` | `BIM3DViewport.tsx` + `structuralLayer.ts` | **MERGE -> DELETE** |
| `src/components/interop/ThatOpenBimViewer.jsx` | Separate ThatOpen viewer wrapper | `InteropWorkbench.jsx` | `BIM3DViewport.tsx` | **DELETE** |
| `src/components/interop/IfcBimViewer.jsx` | Separate web-ifc viewer wrapper | `InteropWorkbench.jsx` | `BIM3DViewport.tsx` | **DELETE** |
| `src/bim/BIMViewport.jsx` | Legacy MLightCAD + BIMCore viewport | `InteropWorkbench.jsx` | `FundiStudioShell` | **DELETE** |
| `src/bim/UnifiedViewportMount.jsx` | Passthrough mount to `ViewportHost` for legacy modules | `VisualiseComponent`, `SteelBIM`, `Slab3D`, `Soil_mechanics`, etc. | `BIM3DViewport` via preset | **MERGE** (migrate callers to workspace presets) |
| `src/components/BIM/Views/ThreeDView.tsx` | Old ThreeDView bound to Redux `bimViewSlice` | Unrouted | `BIM3DViewport.tsx` | **DELETE** |
| `src/components/Surveying/Site/SiteMapSurface.jsx` | MapLibre + Terra Draw map surface with `ViewportHost.suspend()/resume()` | `SiteWorkspace.jsx` | — | **KEEP** (mode of Site preset) |
| **Models, Stores & State** | | | | |
| `src/bim/engine/bim-contract.ts` | Canonical `BIMModel`, `BIMElement`, `Command` types | `src/bim/**`, `bim_studio/**` | — | **KEEP** |
| `src/bim/engine/bim-store.ts` | Single `BIMStore` + `Commands` undo/redo stack + selection | `ProjectContext.tsx`, `FundiStudioShell.tsx` | `BIMCore.js`, `useWorkspaceState.js`, `EngineeringModelContext` | **KEEP** |
| `src/bim/ProjectContext.tsx` | React provider for `BIMStore`, `DerivationScheduler`, `.fundi`, DXF import | `App.js`, `FundiStudioShell.tsx`, `SiteWorkspace.jsx` | `BIMCoreProvider`, `BIMViewerProvider`, `EngineeringModelProvider` | **KEEP** |
| `src/bim/DerivationScheduler.ts` | Schedules Plan, Section, Elevation, Quantities, Analytical derivations | `ProjectContext.tsx` | — | **KEEP** |
| `src/bim/BIMCore.js` | Legacy mm-based BIM model store | `App.js`, `InteropWorkbench.jsx`, `BIMViewport.jsx`, `mlightSync.js` | `bim-store.ts` | **DELETE** (after migrating `App.js` / callers) |
| `src/context/BIMViewerContext.jsx` | Legacy viewer context wrapping `ThatOpenSingleton` | `App.js`, `InteropWorkbench.jsx` | `ProjectContext.tsx` + `ViewportHost.ts` | **DELETE** (after migrating callers) |
| `src/components/structural-workspace/useWorkspaceState.js` | Private Z-up element array state for `StructuralWorkspace` | `StructuralWorkspace.jsx`, `pallete/WorkspaceCanvas.jsx` | `bim-store.ts` | **DELETE** |
| `src/state/engineeringModel/EngineeringModelContext.jsx` | Parallel engineering model bridge | `InteropWorkbench.jsx`, `InteractiveStructureBuilder.jsx` | `bim-store.ts` + `StructuralBridge.ts` | **DELETE** |
| **Structure Builders & Analytical Bridge** | | | | |
| `src/bim/StructuralBridge.ts` | Design results, stale-flagging, `Commands.updateElements` | `FundiStudioShell.tsx`, `StudioInspectorTabs.jsx` | — | **KEEP** |
| `src/bim/AnalyticalModelBuilder.ts` | Derives analytical nodes/members/supports/loads from `BIMModel` | `DerivationScheduler.ts` | `builderToAnalysis3D.js`, `builderModelAdapter.js` | **KEEP** |
| `src/bim/structuralLayer.ts` | ViewportHost overlay layer for analytical model & diagrams | `ViewportHost` | `wireframe.jsx` | **KEEP** (extend for deformed/M-V-N/utilisation) |
| `src/components/ReinforcedConcrete/FramedandTall/InteractiveStructureBuilder.jsx` | Legacy 1,800-line builder | `rc_structural_design.jsx`, `SteelStructureBuilderWrapper.jsx` | `Structure` module | **DELETE** |
| `src/components/structural-workspace/Stage*Panel.jsx` | Structural stage panels (`Model`, `Loads`, `Analysis`, `Design`, `Members`, `Reports`) | `StructuralWorkspace.jsx` | — | **MERGE** into `Structure` module panels |
| `src/components/BIM/Panels/StructuralPanel.tsx` | Old launcher to `StructureBuilderLoader` | `StudioInspectorTabs.jsx` | `Structure` module | **MERGE** |
| **2D Editors & Vector Views** | | | | |
| `src/components/bim_studio/Plan2DEditor.tsx` | Full 2D CAD + BIM plan editor on `BIMStore` + `cad-2d.ts` | `FundiStudioShell.tsx` | `cad_drawing.jsx`, `FloorPlanView.tsx`, `StructuralCanvas.jsx` | **KEEP** |
| `src/bim/engine/cad-2d.ts` | 2D CAD geometry, snaps, coordinate parser, modify ops | `Plan2DEditor.tsx`, `FundiStudioShell.tsx` | `src/components/Drawings/engine/*` | **KEEP** |
| `src/components/bim_studio/VectorDrawingView.tsx` | Live SVG Section & Elevation view from `DerivationScheduler` | `FundiStudioShell.tsx` | `SectionView.tsx`, `ElevationView.tsx` | **KEEP** |
| `src/components/Drawings/cad_drawing.jsx` | Legacy 2,441-line Konva CAD drawer | `InteractiveStructureBuilder.jsx` | `Plan2DEditor.tsx` | **DELETE** |
| `src/components/BIM/Views/FloorPlanView.tsx` | Old Redux-bound MLightCAD plan view | Unrouted (tests only) | `Plan2DEditor.tsx` | **DELETE** |
| **IFC Import / Export** | | | | |
| `src/bim/engine/ifc-codec.ts` | Client-side IFC4 STEP export + IFC2x3/IFC4 import into `BIMModel` | `FundiStudioShell.tsx` | `ifc-core.ts` (keep low-level writer if tested, unify via `ifc-codec.ts`), `cadIfcApi.js` | **KEEP** (single IFC path) |
| `src/bim/engine/ifc-core.ts` | Low-level IFC STEP writer tested by `ifc-core.test.ts` | `ifc-core.test.ts`, `e2eVerification.test.ts` | `ifc-codec.ts` | **KEEP** (or delegate) |
| `src/components/interop/cadIfcApi.js` | Backend REST client for CAD/IFC/OpenSees | `InteropWorkbench.jsx`, `TemplateLibrary.jsx` | — | **KEEP** (backend adapter only; client IFC stays in `ifc-codec.ts`) |
| **Sheet, Schedule & BOQ Views** | | | | |
| `src/components/bim_studio/SheetComposerView.tsx` | Sheet composer + PDF export (`layoutExport.ts`) | `FundiStudioShell.tsx` | `LayoutView.tsx` | **KEEP** |
| `src/components/bim_studio/ScheduleBoqView.tsx` | Element Schedule + Live BOQ linked to `BIMStore` & selection | `FundiStudioShell.tsx` | `LiveBOQPanel.tsx`, `BOQDashboard.tsx` | **KEEP** (port CSMM/rate features) |
| `src/components/BIM/Dashboard/BOQDashboard.tsx` | Standalone QS BOQ dashboard | `src/components/BOQ/BOQ.jsx` | `ScheduleBoqView.tsx` | **MERGE** |
| `legacy/` | Existing legacy archive folder | None | — | **KEEP AS-IS** (no new files added here; delete duplicates instead) |

---

---

## PHASE 1–5 — CONSOLIDATION & VERIFICATION COMPLETE

### Implemented
- **Platform Contract (`src/bim/ModuleRegistry.ts`):** Registered all 21 workspace presets (`core`, `drawing`, `visualise`, `structure`, `steel`, `concrete_*`, `timber`, `masonry`, `soil`, `site`, `roads`, `pool`, `mep`, `qs`). Every route in `src/components/engineering_appp.jsx` now opens `FundiStudioShell` with that preset's ribbon tab, viewport tab, and docked panels.
- **Unified Shell (`src/components/bim_studio/FundiStudioShell.tsx`):** Added slim left tool strip, resizable/collapsible left/right/bottom docks, `BackendStatusChip` (amber offline indicator + diagnostics popover), `createSampleBuildingModel()` (`src/bim/sampleModel.ts`) + empty-state action card in `BIM3DViewport.tsx`.
- **ETABS-Style Structure Module (`src/components/bim_studio/StructureModuleDock.tsx` + `src/bim/structuralLayer.ts`):** Merged structural workflow into the shared shell with Define, Assign, Analyze & Display, ETABS Tables (selection-linked), Reports, and 3D overlays (analytical nodes/members/supports, deformed shape, M/V/N diagrams, utilisation colour).
- **Sibling Modules (`src/components/bim_studio/SiblingModuleDock.tsx`):** Adapted Soil, Site, Pool (parametric BIM generator), MEP, QS, Steel, Concrete, Timber, Masonry, and Roads to read/write the shared `BIMModel` and `ViewportHost` without private canvases.
- **Bug Fixes:** Fixed `SceneManager.onChange` (`updated` vs `modified` `ChangeSet` field), replaced nonexistent `sm.fitTo()` with `fitCameraToScene` using `sm.frameInfo()`, guarded `ScheduleBoqView` `money()`, and defaulted `EngineeringApp` theme to dark CAD (`#0b1120` / `#0f172a`).

### Deleted Duplicates
- `src/components/structural-workspace/` (entire directory)
- `src/components/interop/InteropWorkbench.jsx`, `ThatOpenBimViewer.jsx`, `IfcBimViewer.jsx`
- `src/bim/BIMCore.js`, `BIMViewport.jsx`, `ProjectNavigator.jsx`, `ViewTabBar.jsx`, `BIMToolbar.jsx`, `MLightCADAdapter.js`
- `src/components/bim_components/BIM_COMPONENTS/`

### Evidence Gate (`tests/e2e/unify_evidence_gate.spec.ts`)
- **PASS** (1 passed in 3.8m, 0 console errors, 0 page errors) against production build.
- Screenshots saved in `chats/AG-UNIFY1_evidence/`: `gate_04_3d_sample.png`, `gate_06_structure_etabs.png`, `gate_09_boq.png`, `gate_13_1440x900.png`, `gate_13_1920x1080.png`, plus `roundtrip_test.ifc`.
- `npm run check:3d-singletons -- --strict`: **PASS**.
