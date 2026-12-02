# FUNDI STUDIO — ENGINEERING WORKFLOWS AUDIT

> Cross-reference: [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md)

## 1. Structure Builder (`StructuralWorkspace` — `/structural/workspace`)

### Six Workspace Tabs (`StructuralWorkspace.jsx:59-92`)
1. **Model (`ModelStagePanel.jsx`)**: `VERIFIED` — Edits `ws.stories`, `ws.units`, `ws.grid`, `activeTool`, and `ws.elements` via `WorkspaceCanvas` (`GRID_PLAN`) or templates.
2. **Loads (`LoadsManagerPanel.jsx`)**: `PARTIALLY VERIFIED` — Edits `slabLoad` (`{ dead, live }`), but `onToggleSelfWeight={() => {}}` is a no-op (`StructuralWorkspace.jsx:80`), and `slabLoad` is **never passed** to `useAnalysisEngine(ws.elements, null)`.
3. **Analysis (`AnalysisStagePanel.jsx` + `useAnalysisEngine.js`)**: `PARTIALLY VERIFIED` — Calls `/api/cad-ifc/analysis/orchestrate` (hardcoding `E=30e9, A=0.09/0.12, w1=-5000` and swapping `(x,z,y)`), or `/framed_tall/analyze` (404, wrong prefix vs `/api/framed`). Results are NOT written back to `ws.elements`.
4. **Design (`DesignStagePanel.jsx` + `MemberDesignerBridge.jsx`)**: `DISCONNECTED` — Reads `member.analysisResults?.utilization`, which is always `undefined` because `useAnalysisEngine` never updates `ws.elements`.
5. **Members (`MembersStagePanel.jsx`)**: `PARTIALLY VERIFIED` — Filters/selects members and opens `MemberDesignerBridge`, which also sees `element.analysisResults === undefined`.
6. **Reports (`StructuralWorkspace.jsx:87-88`)**: `MOCKED` / Placeholder — Renders static text: *"Report generation requires a valid analysis run and approved design checks."*

### Model-View Destinations (`ViewportHost.jsx`)
1. **Structure 3D (`VIEW_3D` -> `Structure3DView.jsx`)**: `PARTIALLY VERIFIED` — Renders `canonicalModel` geometry, but `unwrapAnalysisResults(analysisResults)` throws on `fundi.orchestrated.analysis/1` because `sign_convention` is missing (`viewModel3D.mjs:612`).
2. **Wireframe (`WIREFRAME` -> `visualise_component.jsx` -> `FrameScene.jsx`)**: `DISCONNECTED` — `ViewportHost.jsx:162-175` does not pass `analysisResults`; `FrameScene.jsx:5-100` ignores `elements` and renders an empty `<group>` for `results`.
3. **Editable 2D (`GRID_PLAN` -> `WorkspaceCanvas.jsx`)**: `VERIFIED` — Converts via `toPaletteElement`/`fromPaletteElement` (`canonicalBridgeAdapter.js`).
4. **MLightCAD (`CAD` -> `CadDxfViewer.jsx`)**: `VERIFIED` — Calls `/api/cad-ifc/export-structural-dxf` (with local R12 ASCII fallback in `structuralDxfGenerator.js`) and loads DXF into MLightCAD. (Also has duplicate `CAD_DRAWING` -> `CADViewer.jsx`).
5. **ThatOpen BIM (`IFC_BIM` -> `BIMViewer.jsx`)**: `PARTIALLY VERIFIED` — Separate wrapper from `ThatOpenBimViewer.jsx`; `onModelLoaded` calls `syncBIMToWorkspace(fragments)` -> `handleCanonicalImport`, overwriting `ws.elements`.

## 2. BIM & IFC (`InteropWorkbench` + `ThatOpenBimViewer` + `web-ifc`)

- **ThatOpen (`ThatOpenBimViewer.jsx`)**: `VERIFIED` — Initializes `OBC.Components`, `SimpleScene`, `FragmentsManager` (worker `/thatopen/thatopen-fragments-worker.mjs`), `IfcLoader` (WASM `/thatopen/`), `Highlighter`, `Clipper`, `LengthMeasurement`. Maps `GlobalId` <-> `canonicalId` via `fragments.modelIdMapToGuids` and `buildGuidIndex(elements)`.
- **IFC Export (`cad_ifc/ifc_export.py`)**: `VERIFIED` — Server-side `IfcOpenShell` IFC4 export with `IfcProject/Site/Building/Storey`, `Pset_FundiIdentity`, `Pset_FundiEngineering`.
- **Limitation**: `ThatOpenBimViewer` is read/inspect-only (no IFC element authoring/editing); `StructuralWorkspace` uses `BIMViewer.jsx` instead of `ThatOpenBimViewer.jsx` and has no one-click "Export Structural Model to IFC" button.

## 3. CAD (MLightCAD) & CAD Generator

- **MLightCAD (`CadDxfViewer.jsx`)**: `VERIFIED` — Opens DXF in `AcEdOpenMode.Write` via `AcApDocManager`, registers MTEXT worker (`/cad-workers/`), optional LibreDWG converter (`compat/dwgConverter.js`), maps `objectId` <-> `handle` for selection, exports DXF.
- **CAD Generator (`cad_ifc/cad_generator_service.py` -> `Cad_Generator/engineering_system/template_api.py`)**: `VERIFIED` — Supports 21 `SUPPORTED_MEMBERS` (`beam`, `column`, `slab`, `slab_plan`, `wall`, `retaining_wall`, `pad_footing`, `strip_footing`, `stair`, `stair_mst2`, `stair_detail_dxf`, `corbel`, `half_joint`, `nib`, `intersection`, `bs8666`, `roof`, `water_tank`, `paving`, `civil_manhole`, `sanitation`). Attaches `FUNDI_ENGINE` XDATA, optional ISO paper-space sheet, rasterizes PNG/SVG via `DXFRasterizer`.
- **Legacy CAD**: `src/components/Drawings/cad_drawing.jsx` (Konva) + `src/Backend/calculations/drawings/drawing_api.py` (`/drawings/*`) are superseded by MLightCAD + `cad_ifc`.

## 4. Quantity Surveying, Electrical, Drawing Intelligence, & AI

- **QS**: `RoofMain.jsx` and `septik_tank.jsx` publish to `TakeoffBridgeContext` -> `EnglishMethodTakeoffSheet` / `UniversalSheet` / `UniversalBOQ`. 12 other `takeoff2` modules are isolated; 6 have broken `"${API_BASE}/..."` string literals; 6 call commented-out `/arch_pro`; `DocumentViewer.jsx` reads removed `localStorage` keys.
- **Drawing Intelligence (`/api/drawing/*`)**: `VERIFIED` deterministic DXF/PDF/raster ingestion, unit voting, spatial extraction (`walls`, `rooms`, `columns`, `grid`), structural proposals, and NRM2 QS measurements. Connected to `StructuralWorkspace` and `ElectricalApp` via `DrawingImportScreen.jsx`, but not connected to QS routes (`mode="qs"` unused).
- **Electrical (`/api/electrical/place-devices` + `ElectricalApp.jsx`)**: `PARTIALLY VERIFIED` — `Import Plan (NFE)` works via `DrawingImportScreen`, but `"Generate Schedule"` and `"Check Compliance"` buttons have no `onClick` handlers, and `ElectricalApp` loads mock data on mount.
- **AI/Agentic (`AgentWorkspaceShell` + `modelAdapter.js` + `toolRegistry.js`)**: `PARTIALLY VERIFIED` — `DEVELOPMENT` mode uses regex intent routing and invokes real `/api/cad-ifc/draw` and `/api/cad-ifc/analysis/orchestrate`, while `beam_design`, `takeoff_extract`, and `boq_generate` are client-side JS formulas/hardcoded rates. `REAL_MODEL` mode calls commented-out `/qwen_model/generate_stream` (404).

## 5. Cross-Discipline End-to-End Workflows (A–H)

| Workflow | Status | Verified Path & Breakpoints |
|---|---|---|
| **A. Project -> Building -> Storeys -> Structural Model -> Save -> Reopen** | `PARTIALLY VERIFIED` | Works in `StructuralWorkspace` via `POST /api/projects` + `/revisions` and `GET /api/projects/{id}`, but `InteropWorkbench` and `ChatPage` (`SAVED_PROJECTS = []`) are disconnected from `/api/projects`. |
| **B. Structural Builder -> Solver -> Results -> Visualization -> Design -> Report** | `DISCONNECTED` | Solver runs (`/api/cad-ifc/analysis/orchestrate`), but results are not mapped to `ws.elements`, `Structure3DView` rejects `fundi.orchestrated.analysis/1` (missing `sign_convention`), `FrameScene` ignores `elements`/`results`, and `Reports` tab is a placeholder. |
| **C. Structural Design -> CAD Generator -> DXF -> MLightCAD -> Edit -> Save** | `VERIFIED` (Generator -> MLightCAD) / `PARTIALLY VERIFIED` (Save back) | `TemplateLibrary` / `AgentWorkspaceShell` -> `POST /api/cad-ifc/draw` -> `CadDxfViewer` loads DXF. `InteropWorkbench` supports `reconcile`, but `StructuralWorkspace` has no DXF-to-model round-trip. |
| **D. Structural Builder -> BIM/ThatOpen -> Element Mapping -> IFC Export/Import** | `DISCONNECTED` | `InteropWorkbench` has `generate` -> IFC -> `ThatOpenBimViewer` with `Pset_FundiIdentity`. `StructuralWorkspace` uses `BIMViewer.jsx` and cannot export its `ws.elements` to IFC. |
| **E. BIM Model -> Quantity Extraction -> BOQ -> Rate -> Estimate -> Report** | `DISCONNECTED` | No BIM-to-QS extraction pipeline exists. |
| **F. CAD Drawing -> Drawing Intelligence -> Quantities -> BOQ** | `PARTIALLY VERIFIED` | `POST /api/drawing/qs-measurements/{file_id}` exists and `DrawingImportScreen` supports `mode="qs"`, but no QS page mounts it. |
| **G. AI Chat -> Tool -> Artifact -> Editor -> Revise -> Regenerate** | `PARTIALLY VERIFIED` | Works in `AGENT_MODES.DEVELOPMENT` for Beam Design -> `cad_draw` -> `CadGeneratorDxfView` (MLightCAD) -> revise depth. `REAL_MODEL` is 404; BOQ/Takeoff artifacts do not sync to global `takeoffData`. |
| **H. Project Revision -> Impact Propagation across Structural/BIM/CAD/QS** | `DISCONNECTED` | `EngineeringModelRevision` stores raw JSON snapshots; no cross-discipline dependency graph or propagation exists. |
