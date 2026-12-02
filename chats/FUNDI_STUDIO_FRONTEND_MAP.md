# FUNDI STUDIO — FRONTEND ARCHITECTURE MAP

> Cross-reference: [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md)

## 1. Application Entry & Shell Hierarchy

```text
src/index.js (ReactDOM.createRoot)
 └─ src/App.js
     └─ src/components/engineering_appp.jsx (EngineeringApp)
         └─ BrowserRouter (react-router-dom v7.5.0)
             └─ NavigationProvider (src/navigation/NavigationContext.jsx)
                 └─ AppLayout (header, Sidebar, RightSidebar, AgentWorkspaceShell, MobileBottomNav)
                     └─ TakeoffBridgeProvider (src/state/TakeoffBridgeContext.jsx)
                         └─ <Routes> (49 routes + catch-all *)
```

- **State & Context Providers**:
  1. `NavigationProvider` (`src/navigation/NavigationContext.jsx:19-172`): Tracks `historyStack`, overlays (`registerOverlay`), immersive exit (`registerImmersiveExit`), artifact exit (`registerArtifactExit`), unsaved guard (`registerUnsavedGuard`), and Capacitor Android `backButton`.
  2. `TakeoffBridgeProvider` (`src/state/TakeoffBridgeContext.jsx`, backed by `takeoffData` in `AppLayout` at `engineering_appp.jsx:499, 955`): Global taking-off item array for QS document views.
  3. `EngineeringModelProvider` (`src/state/engineeringModel/EngineeringModelContext.jsx`): **Scoped ONLY to `InteropWorkbench`** (`InteropWorkbench.jsx:82-85`), NOT global!
  4. `BIMViewerProvider` (`src/components/structural-workspace/BIMViewerContext.jsx`): **Scoped ONLY to `StructuralWorkspace`** (`StructuralWorkspace.jsx:401`).
  5. `useElectricalStore` (`src/components/electrical/stores/electricalStore.js`): Zustand store for `ElectricalApp`.
  6. `localStorage` registries: `fundi_agent_artifacts_v1` (`src/agent/artifactRegistry.js:9`), `fundi_api_base_override` (`src/config/runtime.js:41`), recent tools (`src/state/recentTools.js`), template cache (`src/components/Templates/libraryStorage.js`).

## 2. Route & Workspace Inventory

| Route | Component (`engineering_appp.jsx`) | `toolRegistry.js` Group | Backend Dependencies | Status |
|---|---|---|---|---|
| `/` | `ChatPage` + `AgentComposer` | `home` | `/qwen_model/generate_stream` (404) or `DevelopmentModelProvider` | `PARTIALLY VERIFIED` |
| `/structural/workspace` | `StructuralWorkspace` | `structural` | `/api/projects`, `/api/cad-ifc/analysis/orchestrate`, `/api/cad-ifc/export-structural-dxf`, `/api/drawing/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/eurocode_structural_app` | `FramedStructureComponent` | `structural` | `/api/framed/*`, `/api/framed_full/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/beam` | `StructuralEngineeeringSuite` | `structural` | `/eurocode_beam/*`, `/beam_analysis/*`, `/api/export-dxf` | `PARTIALLY VERIFIED` |
| `/structural/manual/column` | `Columnmain` | `structural` | `/column_interaction/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/slabs` | `MainSlabApp` | `structural` | `/slab_backend/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/foundation` | `FoundationMainApp` | `structural` | `/foundation_bakend/*`, `/api/export-foundation-dxf` | `PARTIALLY VERIFIED` |
| `/structural/manual/wall` | `WallDesignCalculator` | `structural` | `/BS_walls/*`, `/eurocode_walls/*`, `/api/export-wall-dxf` | `PARTIALLY VERIFIED` |
| `/structural/manual/retaining` | `MainRetainingApp` | `structural` | `/retaining_eurocode/*`, `/retaining_backend/*`, `/retaining_bs/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/stairs` | `StairDesignerApp` | `structural` | `/stair_backend/*`, `/stair_euro_backend/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/steel` | `SteelDesignApp` | `structural` | `/steel_backend/*`, `/steel_structure_*` | `PARTIALLY VERIFIED` |
| `/structural/automatic/bolt_connections` | `BoltedConnectionsModule` | `structural` | `/connections_backend/*` | `PARTIALLY VERIFIED` |
| `/structural/automatic/weld_connections` | `WeldedConnectionsModule` | `structural` | `/connections_backend/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/Timber_design` | `TimberUI` | `structural` | `/timber_router/*` | `PARTIALLY VERIFIED` |
| `/structural/manual/Masonry_design` | `MasonryUI` | `structural` | `/masonry_router/*` | `PARTIALLY VERIFIED` |
| `/interop/cad-bim` | `InteropWorkbench` (lazy) | `cad` | `/api/cad-ifc/*` | `VERIFIED` |
| `/drawing` | `InteropWorkbench initialView="cad"` | `cad` | `/api/cad-ifc/*` | `VERIFIED` |
| `/visualise` | `InteropWorkbench initialView="bim"` | `cad` | `/api/cad-ifc/*` | `VERIFIED` |
| `/templates` | `TemplateLibrary` (lazy) | `cad` | `/api/cad-ifc/generators`, `/api/cad-ifc/draw`, `/template-library.html` | `VERIFIED` |
| `/drawing/electrical` | `ElectricalApp` | `cad` | `/api/drawing/*`, `/api/electrical/place-devices` | `PARTIALLY VERIFIED` |
| `/drawing/plumbing` | `PlumbingApp` | `cad` | None (local mock state) | `MOCKED` |
| `/drawing/{roads,columns_beams,roof_structure,slabs,dimensions,materials}` | `Drawing_Components/*` | `cad` | Standalone visualizers | `LEGACY` / `PARTIALLY VERIFIED` |
| `/quantity/manual/taking-off` | `QuantityTakeoffWrapper` (`EnglishMethodTakeoffSheet`) | `quantity` | None (React state `takeoffData`) | `VERIFIED` |
| `/quantity/manual/approximate` | `ApproximateQuantitiesWrapper` (`UniversalSheet`) | `quantity` | None (`takeoffData`) | `VERIFIED` |
| `/quantity/manual/boq` | `BOQWrapper` (`UniversalBOQ`) | `quantity` | None (`takeoffData`; `onUpdateItem` omitted) | `PARTIALLY VERIFIED` |
| `/quantity/manual/documents` | `DocumentViewerWrapper` (`DocumentViewer`) | `quantity` | Reads removed `localStorage` keys (`takeoff-rows`, `boq-data`) | `DISCONNECTED` |
| `/quantity/manual/{roof,septic}-taking-off` | `RoofComponent`, `SepticTakeoffApp` | `quantity` | `/roof_router` (broken URL quotes), `/septicRouter` | `PARTIALLY VERIFIED` |
| `/quantity/manual/{12 other takeoff2 routes}` | `takeoff2/*` | `quantity` | Various routers (4 have broken `"${API_BASE}"` quotes, 6 call commented-out `/arch_pro`) | `PARTIALLY VERIFIED` / `DISCONNECTED` |
| `/surveying/*` (9 routes) | `Surveying/*`, `SoilMechanicsModule` | `survey` | `/surveying_router`, `/earthworks`, `/monitoring_router`, etc. | `PARTIALLY VERIFIED` |

## 3. Overlapping & Competing Frontend Subsystems

1. **Two Structural Workspaces**:
   - `InteropWorkbench` (`/interop/cad-bim`, `/drawing`, `/visualise`) uses `EngineeringModelProvider` (`fundi.engineering.model/1`).
   - `StructuralWorkspace` (`/structural/workspace`) uses `useWorkspaceState` (`ws.elements[]`) and `BIMViewerProvider`.
   - Plus `FramedStructureComponent` (`/structural/manual/eurocode_structural_app`) is the older standalone builder.
2. **Two MLightCAD Wrappers**: `src/components/interop/CadDxfViewer.jsx` vs `src/components/bim_components/CADViewer.jsx`.
3. **Two ThatOpen Wrappers + One web-ifc Viewer**: `src/components/interop/ThatOpenBimViewer.jsx` vs `src/components/bim_components/BIMViewer.jsx`, plus `src/components/interop/IfcBimViewer.jsx` (`web-ifc`).
4. **Retired Konva CAD Clone**: `src/components/Drawings/cad_drawing.jsx` (2,382 lines) is lazy-imported at `engineering_appp.jsx:121` but has no active `<Route>`.
5. **Sidebar Active-State Bug**: `src/components/components/Sidebar.jsx:60` checks `item.path === "/structural/manual/beam"`, but `NAV_ITEMS` at line 25 uses `"/structural/workspace"`.
6. **Navigation Context**: `NavigationContext.jsx` handles overlay priority, immersive exit, artifact exit, and Android hardware Back, but `StructuralWorkspace` and `InteropWorkbench` do not share project context across route transitions.
