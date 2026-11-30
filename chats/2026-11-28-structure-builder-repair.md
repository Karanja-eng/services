# Fundi Studio — Structure Builder, CAD/BIM Viewer & Drawing Integration Repair

**Date:** 2026-11-28  
**Branch:** `feature/cad-bim-ifc-integration` (`369c1446a42d6e4251394c2e324c336d076b1c06`)

## 1. Root Causes Identified

1. **Missing Beams & Slabs in RC Templates (`StructuralWelcomeScreen.jsx`):**
   - Slabs were emitted with `boundary: [[x0,z0], ...]` instead of `position: {x, y, z}` + `properties: {width, depth, thickness}`, causing `builderModelAdapter.js` to silently skip every slab.
   - Beams were emitted with top-level `start` / `end` instead of `position: { start, end }` and used Y-up coordinates (`y: baseY/topY`) instead of Z-up (`z: baseY/topY`), misaligning columns, beams, and slabs in `builderModelAdapter.js`.
2. **Missing `material` and `section` on Canonical Boxes (`modelGeometry.js`):**
   - `buildCanonicalBoxes` omitted `material` and `section` from generated box objects, preventing `Structure3DView.jsx` from rendering extruded steel profiles and PBR steel/concrete materials.
3. **Konva `VIEW_2D` in Structure Builder (`ViewportHost.jsx`, `ViewportHeader.jsx`, `types.js`, `StructuralWorkspace.jsx`):**
   - `VIEW_2D` rendered the legacy Konva `StructuralCanvas` instead of routing 2D CAD/plan drafting through MLightCAD.
4. **No Structural Model -> DXF Pipeline for MLightCAD:**
   - `CadDxfViewer` had no `dxfUrl` supplied by `ViewportHost` when switching to CAD mode.
5. **Blank 3D Viewer & Hardcoded Dark Theme (`Structure3DView.jsx`):**
   - `<Canvas>` had no `ErrorBoundary` or `webglcontextlost` handler.
   - `CameraRig` did not re-frame when `bounds` changed from an empty model to a populated model.
   - `Structure3DView.jsx` hardcoded `#141414` background regardless of light/dark mode.
6. **Amber Accent Drift:**
   - Multiple `structural-workspace` components still used `amber-500` instead of the Fundi Blue (`blue-600`) design system.

## 2. Changes Implemented

- **`src/components/structural-workspace/StructuralWelcomeScreen.jsx`**: Fixed `generateCanonicalFrameElements` to emit Z-up canonical coordinates (`x, y, z`), `position: { start, end }` for beams, and `position: { x, y, z }` + `properties: { width, depth, thickness }` for slabs.
- **`src/components/interop/modelGeometry.js`**: Preserved `material` and `section` on boxes returned by `buildCanonicalBoxes`.
- **`src/components/structural-workspace/types.js` & `ViewportHeader.jsx` & `StructuralWorkspace.jsx`**: Removed `VIEW_2D` (Konva), consolidated viewport modes to `3D Frame` (`3d`), `BIM / IFC` (`wireframe`), and `CAD / DXF` (`cad`), and replaced amber brand accents with Fundi Blue across `ViewportHeader.jsx`, `MobileWorkspaceShell.jsx`, `TopAppBar.jsx`, `StageNavToolbar.jsx`, `ModelTreeSidebar.jsx`, `AnalysisStagePanel.jsx`, `LoadsManagerPanel.jsx`, `DesignStagePanel.jsx`, `BottomResultsPanel.jsx`, `WireframeAnalysisToolbar.jsx`, `MemberDesignerBridge.jsx`, and `MembersStagePanel.jsx`.
- **`src/Backend/cad_ifc/router.py`**: Added `POST /api/cad-ifc/export-structural-dxf` using `ezdxf` (`$INSUNITS=4` mm) to export `FUNDI_GRID`, `FUNDI_COLUMNS`, `FUNDI_BEAMS`, `FUNDI_SLABS`, `FUNDI_WALLS`, `FUNDI_ANNO`, and `FUNDI_TITLE`.
- **`src/components/structural-workspace/structuralDxfGenerator.js`**: Added structural DXF generator calling `/api/cad-ifc/export-structural-dxf` with an offline R12 ASCII DXF `Blob` fallback.
- **`src/components/structural-workspace/ViewportHost.jsx`**: Removed Konva `StructuralCanvas`, wired `structuralDxfGenerator` into `CadDxfViewer`, and added reactive light/dark theme detection (`MutationObserver` on `document.documentElement`).
- **`src/components/interop/Structure3DView.jsx`**: Added `CanvasErrorBoundary`, WebGL context-loss handling, reactive `isDark` & `showGrid` support, and `CameraRig` bounds-change framing.
- **`src/components/structural-workspace/__tests__/structureBuilderIntegrity.test.js`**: Added regression tests verifying RC 2-storey and Steel template conversion through `builderToCanonicalModel` and `buildCanonicalBoxes`.
