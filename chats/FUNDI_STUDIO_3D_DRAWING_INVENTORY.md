# FUNDI STUDIO — 3D DRAWING INVENTORY

**Audit Date:** 2026-12-04  
**Scope:** Complete scan of `src/` (all `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.vue` files; `frontend/src/`, `components/`, `pages/`, `views/` do not exist at repo root).  
**Libraries Scanned:** Three.js, React Three Fiber (`@react-three/fiber`), ThatOpen (`@thatopen/components`, `@thatopen/fragments`), `web-ifc`, Babylon.js (0 instances), custom WebGL (0 standalone non-Three.js instances), Konva 3D (0 instances).

---

## 1. Structured JSON Inventory

```json
[
  {
    "file": "src/components/interop/ThatOpenBimViewer.jsx",
    "library": "ThatOpen",
    "has_own_canvas": true,
    "canvas_type": "WebGLRenderer",
    "entry_point": "ThatOpenBimViewer",
    "is_standalone": false,
    "dependencies": ["three", "./compat/thatOpenComponents", "./compat/thatOpenComponentsFront"],
    "purpose": "Primary ThatOpen 3.3.3 IFC/BIM 3D viewer with Highlighter, Clipper, LengthMeasurement, and GlobalId selection bridge",
    "status": "active"
  },
  {
    "file": "src/components/bim_components/useBIMViewer.js",
    "library": "ThatOpen",
    "has_own_canvas": true,
    "canvas_type": "WebGLRenderer",
    "entry_point": "useBIMViewer",
    "is_standalone": false,
    "dependencies": ["three", "../interop/compat/thatOpenComponents"],
    "purpose": "Duplicate ThatOpen 3.3.3 SimpleWorld/SimpleRenderer hook used by StructuralWorkspace via BIMViewer.jsx",
    "status": "active"
  },
  {
    "file": "src/components/bim_components/BIMViewer.jsx",
    "library": "ThatOpen",
    "has_own_canvas": false,
    "canvas_type": null,
    "entry_point": "BIMViewer",
    "is_standalone": false,
    "dependencies": ["./useBIMViewer", "../interop/compat/thatOpenComponents"],
    "purpose": "UI wrapper around useBIMViewer hook with IFC file picker, wireframe toggle, and Clipper section plane",
    "status": "active"
  },
  {
    "file": "src/components/interop/IfcBimViewer.jsx",
    "library": "Three.js",
    "has_own_canvas": true,
    "canvas_type": "WebGLRenderer",
    "entry_point": "IfcBimViewer",
    "is_standalone": false,
    "dependencies": ["three", "three/examples/jsm/controls/OrbitControls", "./compat/webIfc"],
    "purpose": "Browser-side web-ifc WASM parser + raw Three.js WebGLRenderer used as 'IFC check' tab in InteropWorkbench",
    "status": "active"
  },
  {
    "file": "src/components/interop/Structure3DView.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Structure3DView",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three", "./modelGeometry", "../../analysis/viewModel3D.mjs", "../structural-workspace/steelAdapter"],
    "purpose": "Canonical Z-up structural 3D viewport with deformed shape and force diagrams (throws on orchestrated analysis missing sign_convention)",
    "status": "partial"
  },
  {
    "file": "src/components/Drawings/visualise_component.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "StructuralVisualizationComponent",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three", "./CadObjects3D", "../SteelDesign/SteelStructure3D", "../ReinforcedConcrete/FramedandTall/FrameScene", "../ReinforcedConcrete/Beams/Beam_THree", "../ReinforcedConcrete/Columns/Columns_THree", "../ReinforcedConcrete/Foundations/Foundation_Three", "../ReinforcedConcrete/Walls/wall_Three", "../ReinforcedConcrete/Slabs/slab_THReeD", "../ReinforcedConcrete/Stairs/Stairs_Three", "../ReinforcedConcrete/Rwall/Retaining_Three"],
    "purpose": "Universal legacy R3F 3D visualizer for RC elements, steel BIM, QS objects, and tall-framed wireframe",
    "status": "partial"
  },
  {
    "file": "src/components/ReinforcedConcrete/FramedandTall/Frame3D.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Frame3D",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three"],
    "purpose": "3D structural frame viewer with BM/SF diagram overlays for Framed & Tall Buildings",
    "status": "active"
  },
  {
    "file": "src/components/ReinforcedConcrete/FramedandTall/FrameScene.jsx",
    "library": "R3F",
    "has_own_canvas": false,
    "canvas_type": null,
    "entry_point": "FrameScene",
    "is_standalone": false,
    "dependencies": ["three", "@react-three/drei"],
    "purpose": "R3F child scene generating a hardcoded regular frame grid; ignores StructuralWorkspace elements and renders empty results group",
    "status": "broken"
  },
  {
    "file": "src/components/SteelDesign/SteelBIM.jsx",
    "library": "Three.js",
    "has_own_canvas": true,
    "canvas_type": "WebGLRenderer",
    "entry_point": "SteelBIM",
    "is_standalone": true,
    "dependencies": ["three"],
    "purpose": "Standalone raw Three.js WebGLRenderer on <canvas ref> for steel trusses, portal frames, and connections",
    "status": "active"
  },
  {
    "file": "src/components/SteelDesign/SteelStructure3D.jsx",
    "library": "Three.js",
    "has_own_canvas": false,
    "canvas_type": null,
    "entry_point": "SteelStructure3D",
    "is_standalone": false,
    "dependencies": ["three", "@react-three/drei"],
    "purpose": "R3F child scene rendering steel members, connections, and force diagrams inside StructuralVisualizationComponent",
    "status": "active"
  },
  {
    "file": "src/components/SteelDesign/Steelsystemrenderer.jsx",
    "library": "R3F",
    "has_own_canvas": false,
    "canvas_type": null,
    "entry_point": "SteelSystemRenderer",
    "is_standalone": false,
    "dependencies": ["three", "@react-three/fiber", "@react-three/drei"],
    "purpose": "R3F child scene rendering steel system members and labels",
    "status": "active"
  },
  {
    "file": "src/components/electrical/components/3D/Electrical3DView.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Electrical3DView",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./Conduit3D"],
    "purpose": "3D electrical conduit, luminaire, switch, and socket viewer for ElectricalApp",
    "status": "active"
  },
  {
    "file": "src/components/plumbing/components/3D/Plumbing3DView.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Plumbing3DView",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./Pipe3D"],
    "purpose": "3D plumbing pipe and fixture viewer for PlumbingApp (uses mock store data)",
    "status": "partial"
  },
  {
    "file": "src/components/Drawing_Components/Columns_Beams/Scene3D.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Scene3D",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./Beam3d", "./Column3d"],
    "purpose": "3D columns and beams scene for ColumnsBeamsApp",
    "status": "active"
  },
  {
    "file": "src/components/Drawing_Components/Roads/Viewport3D.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Viewport3D",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./Road3D", "./Terrain3D", "./Intersection3D", "./ParkingArea3D", "./Fence3D", "./Tree3D"],
    "purpose": "3D road, terrain, and intersection viewport for RoadApp",
    "status": "active"
  },
  {
    "file": "src/components/Drawing_Components/roof-structure/src/components/RoofStructureApp.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "RoofStructureApp",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./3d/PortalFrame3D", "./3d/RoofFraming3D", "./3d/RoofTruss3D"],
    "purpose": "3D roof truss and portal frame visualizer",
    "status": "active"
  },
  {
    "file": "src/components/Drawing_Components/slabs/Slab3D.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Slab3D",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three"],
    "purpose": "3D slab and reinforcement visualizer for SlabModule",
    "status": "active"
  },
  {
    "file": "src/components/Drawing_Components/Materials/App.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "App",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "three", "./rendering/DemoScene.jsx", "./lighting/LightingSystem.jsx", "./rendering/RenderingEngine.jsx"],
    "purpose": "Material & PBR lighting studio demo scene",
    "status": "active"
  },
  {
    "file": "src/components/Soil_mechanics/soil_mechanics.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "SoilMechanicsModule",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three"],
    "purpose": "3D borehole/soil stratigraphy and slope/foundation visualization",
    "status": "active"
  },
  {
    "file": "src/components/Surveying/Contouring/Contouring_terrain.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "TerrainModeler",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three"],
    "purpose": "3D contoured terrain mesh viewer",
    "status": "active"
  },
  {
    "file": "src/components/Surveying/Hydrographic/Bathymetry3D.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Bathymetry3D",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three"],
    "purpose": "3D hydrographic seabed bathymetry mesh",
    "status": "active"
  },
  {
    "file": "src/components/Surveying/Road_Railway/Road_visualisation.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "RoadVisualisation",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three"],
    "purpose": "3D road/railway alignment corridor visualizer",
    "status": "active"
  },
  {
    "file": "src/components/Surveying/Setting_&_construction/Alignment3D.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Alignment3D",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three"],
    "purpose": "3D setting-out alignment and stakeout visualizer",
    "status": "active"
  },
  {
    "file": "src/components/takeoff2/Superstructure/main.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Superstructure3DViewer",
    "is_standalone": false,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./Superstructure3DScene"],
    "purpose": "3D superstructure building takeoff viewer",
    "status": "active"
  },
  {
    "file": "src/components/takeoff2/septik/ThreeD.jsx",
    "library": "Three.js",
    "has_own_canvas": true,
    "canvas_type": "WebGLRenderer",
    "entry_point": "ThreeD",
    "is_standalone": false,
    "dependencies": ["three"],
    "purpose": "Raw Three.js WebGLRenderer 3D septic tank viewer",
    "status": "active"
  },
  {
    "file": "src/components/takeoff2/Stairs/3DViewer.jsx",
    "library": "Three.js",
    "has_own_canvas": true,
    "canvas_type": "WebGLRenderer",
    "entry_point": "ThreeDViewer",
    "is_standalone": false,
    "dependencies": ["three"],
    "purpose": "Raw Three.js WebGLRenderer 3D staircase takeoff viewer",
    "status": "active"
  },
  {
    "file": "src/components/arch_pro/SanitationEngineeringBIM.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "SanitationEngineeringBIM",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three"],
    "purpose": "Standalone 3D sanitation BIM viewer (not routed or imported anywhere)",
    "status": "orphaned"
  },
  {
    "file": "src/components/Cad_Dwg/Materials/CAD3DViewer.tsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "CAD3DViewer",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "three", "./materials"],
    "purpose": "Standalone 3D CAD material viewer (not routed or imported anywhere)",
    "status": "orphaned"
  },
  {
    "file": "src/components/takeoff2/ExternalWorks/3DExternalWorksVisualizer.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "ExternalWorks3DVisualizer",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./ExternalWorksScene"],
    "purpose": "Orphaned 3D external works canvas (0 external references)",
    "status": "orphaned"
  },
  {
    "file": "src/components/takeoff2/RoofWorks/Roof3DVisualizer.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Roof3DVisualizer",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./RoofScene"],
    "purpose": "Orphaned 3D roof takeoff canvas (0 external references)",
    "status": "orphaned"
  },
  {
    "file": "src/components/takeoff2/Superstructure/main2.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "SuperstructureMain2",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./Superstructure3DScene"],
    "purpose": "Duplicate/orphaned 3D superstructure canvas (0 external references)",
    "status": "orphaned"
  },
  {
    "file": "src/components/takeoff2/swimming/Pool3_D.jsx",
    "library": "R3F",
    "has_own_canvas": true,
    "canvas_type": "Canvas element",
    "entry_point": "Pool3D",
    "is_standalone": true,
    "dependencies": ["@react-three/fiber", "@react-three/drei", "./PoolScene"],
    "purpose": "Orphaned 3D swimming pool canvas (0 external references)",
    "status": "orphaned"
  },
  {
    "file": "src/components/takeoff2/Door_Window/DoorWindow3DScene.jsx",
    "library": "Three.js",
    "has_own_canvas": false,
    "canvas_type": null,
    "entry_point": "DoorWindow3DScene",
    "is_standalone": false,
    "dependencies": ["three"],
    "purpose": "Orphaned 3D door/window scene helper with no canvas and 0 external references",
    "status": "orphaned"
  },
  {
    "file": "src/components/takeoff2/Electrical_Plumbing/ElectricalPlumbing3DScene.jsx",
    "library": "Three.js",
    "has_own_canvas": false,
    "canvas_type": null,
    "entry_point": "ElectricalPlumbing3DScene",
    "is_standalone": false,
    "dependencies": ["three"],
    "purpose": "Orphaned 3D MEP scene helper with no canvas and 0 external references",
    "status": "orphaned"
  },
  {
    "file": "src/components/takeoff2/Internal_Finishes/InternalFinishes3DScene.jsx",
    "library": "Three.js",
    "has_own_canvas": false,
    "canvas_type": null,
    "entry_point": "InternalFinishes3DScene",
    "is_standalone": false,
    "dependencies": ["three"],
    "purpose": "Orphaned 3D finishes scene helper with no canvas and 0 external references",
    "status": "orphaned"
  },
  {
    "file": "src/components/takeoff2/SubStrucure_works/Substructure3DScene.jsx",
    "library": "Three.js",
    "has_own_canvas": false,
    "canvas_type": null,
    "entry_point": "Substructure3DScene",
    "is_standalone": false,
    "dependencies": ["three"],
    "purpose": "Orphaned 3D substructure scene helper with no canvas and 0 external references",
    "status": "orphaned"
  }
]
```

*(Note: 18+ additional child mesh/scene modules—such as `Beam_THree.jsx`, `Columns_THree.jsx`, `Foundation_Three.jsx`, `wall_Three.jsx`, `slab_THReeD.jsx`, `Stairs_Three.jsx`, `Retaining_Three.jsx`, `CadObjects3D.jsx`, `DrainageScene3D.jsx`, `SepticScene.jsx`, `StaircaseScene.jsx`, `PoolScene.jsx`, `RoofScene.jsx`, `ExternalWorksScene.jsx`, `Superstructure3DScene.jsx`—are pure child `<group>`/`<mesh>` components mounted inside the canvases above and have `has_own_canvas: false`.)*

---

## 2. Summary Table

| # | File | Library | Own Canvas | Purpose | Status |
|---|---|---|---|---|---|
| 1 | `src/components/interop/ThatOpenBimViewer.jsx` | ThatOpen | Yes (`WebGLRenderer`) | Primary ThatOpen 3.3.3 IFC/BIM viewer (`InteropWorkbench`) | `active` |
| 2 | `src/components/bim_components/useBIMViewer.js` | ThatOpen | Yes (`WebGLRenderer`) | Duplicate ThatOpen 3.3.3 hook (`StructuralWorkspace`) | `active` |
| 3 | `src/components/bim_components/BIMViewer.jsx` | ThatOpen | No | UI wrapper around `useBIMViewer` | `active` |
| 4 | `src/components/interop/IfcBimViewer.jsx` | Three.js + `web-ifc` | Yes (`WebGLRenderer`) | Browser-side `web-ifc` WASM parse-check viewer | `active` |
| 5 | `src/components/interop/Structure3DView.jsx` | R3F | Yes (`Canvas`) | Canonical Z-up structural 3D + analysis results | `partial` |
| 6 | `src/components/Drawings/visualise_component.jsx` | R3F | Yes (`Canvas`) | Legacy universal RC/Steel/QS/Wireframe 3D viewer | `partial` |
| 7 | `src/components/ReinforcedConcrete/FramedandTall/Frame3D.jsx` | R3F | Yes (`Canvas`) | Framed & Tall 3D frame + BM/SF diagrams | `active` |
| 8 | `src/components/ReinforcedConcrete/FramedandTall/FrameScene.jsx` | R3F | No | Hardcoded grid scene; ignores `elements`/`results` | `broken` |
| 9 | `src/components/SteelDesign/SteelBIM.jsx` | Three.js | Yes (`WebGLRenderer`) | Standalone raw Three.js steel BIM viewer | `active` |
| 10 | `src/components/SteelDesign/SteelStructure3D.jsx` | Three.js | No | Child scene for steel members in `visualise_component` | `active` |
| 11 | `src/components/SteelDesign/Steelsystemrenderer.jsx` | R3F | No | Child scene for steel system members | `active` |
| 12 | `src/components/electrical/components/3D/Electrical3DView.jsx` | R3F | Yes (`Canvas`) | 3D electrical conduit & fixture viewer | `active` |
| 13 | `src/components/plumbing/components/3D/Plumbing3DView.jsx` | R3F | Yes (`Canvas`) | 3D plumbing pipe viewer (mock store data) | `partial` |
| 14 | `src/components/Drawing_Components/Columns_Beams/Scene3D.jsx` | R3F | Yes (`Canvas`) | 3D columns & beams scene (`ColumnsBeamsApp`) | `active` |
| 15 | `src/components/Drawing_Components/Roads/Viewport3D.jsx` | R3F | Yes (`Canvas`) | 3D road & terrain viewport (`RoadApp`) | `active` |
| 16 | `src/components/Drawing_Components/roof-structure/src/components/RoofStructureApp.jsx` | R3F | Yes (`Canvas`) | 3D roof truss & portal frame viewer | `active` |
| 17 | `src/components/Drawing_Components/slabs/Slab3D.jsx` | R3F | Yes (`Canvas`) | 3D slab & rebar visualizer (`SlabModule`) | `active` |
| 18 | `src/components/Drawing_Components/Materials/App.jsx` | R3F | Yes (`Canvas`) | Material & PBR lighting studio demo | `active` |
| 19 | `src/components/Soil_mechanics/soil_mechanics.jsx` | R3F | Yes (`Canvas`) | 3D borehole/soil stratigraphy viewer | `active` |
| 20 | `src/components/Surveying/Contouring/Contouring_terrain.jsx` | R3F | Yes (`Canvas`) | 3D contoured terrain mesh viewer | `active` |
| 21 | `src/components/Surveying/Hydrographic/Bathymetry3D.jsx` | R3F | Yes (`Canvas`) | 3D bathymetry mesh viewer | `active` |
| 22 | `src/components/Surveying/Road_Railway/Road_visualisation.jsx` | R3F | Yes (`Canvas`) | 3D road/rail alignment visualizer | `active` |
| 23 | `src/components/Surveying/Setting_&_construction/Alignment3D.jsx` | R3F | Yes (`Canvas`) | 3D setting-out alignment visualizer | `active` |
| 24 | `src/components/takeoff2/Superstructure/main.jsx` | R3F | Yes (`Canvas`) | 3D superstructure takeoff viewer | `active` |
| 25 | `src/components/takeoff2/septik/ThreeD.jsx` | Three.js | Yes (`WebGLRenderer`) | Raw Three.js 3D septic tank viewer | `active` |
| 26 | `src/components/takeoff2/Stairs/3DViewer.jsx` | Three.js | Yes (`WebGLRenderer`) | Raw Three.js 3D staircase takeoff viewer | `active` |
| 27 | `src/components/arch_pro/SanitationEngineeringBIM.jsx` | R3F | Yes (`Canvas`) | Standalone sanitation BIM viewer (0 refs) | `orphaned` |
| 28 | `src/components/Cad_Dwg/Materials/CAD3DViewer.tsx` | R3F | Yes (`Canvas`) | Standalone CAD material 3D viewer (0 refs) | `orphaned` |
| 29 | `src/components/takeoff2/ExternalWorks/3DExternalWorksVisualizer.jsx` | R3F | Yes (`Canvas`) | External works 3D canvas (0 refs) | `orphaned` |
| 30 | `src/components/takeoff2/RoofWorks/Roof3DVisualizer.jsx` | R3F | Yes (`Canvas`) | Roof takeoff 3D canvas (0 refs) | `orphaned` |
| 31 | `src/components/takeoff2/Superstructure/main2.jsx` | R3F | Yes (`Canvas`) | Duplicate superstructure 3D canvas (0 refs) | `orphaned` |
| 32 | `src/components/takeoff2/swimming/Pool3_D.jsx` | R3F | Yes (`Canvas`) | Swimming pool 3D canvas (0 refs) | `orphaned` |
| 33 | `src/components/takeoff2/Door_Window/DoorWindow3DScene.jsx` | Three.js | No | Door/window 3D scene (0 refs, no canvas) | `orphaned` |
| 34 | `src/components/takeoff2/Electrical_Plumbing/ElectricalPlumbing3DScene.jsx` | Three.js | No | MEP 3D scene (0 refs, no canvas) | `orphaned` |
| 35 | `src/components/takeoff2/Internal_Finishes/InternalFinishes3DScene.jsx` | Three.js | No | Finishes 3D scene (0 refs, no canvas) | `orphaned` |
| 36 | `src/components/takeoff2/SubStrucure_works/Substructure3DScene.jsx` | Three.js | No | Substructure 3D scene (0 refs, no canvas) | `orphaned` |

---

## 3. Audit Flags

### 1. Duplicate Canvases Rendering the Same Thing
- **BIM / IFC Viewers (3 separate WebGL canvases):**
  1. `ThatOpenBimViewer.jsx` (ThatOpen `SimpleRenderer`, used in `InteropWorkbench`)
  2. `BIMViewer.jsx` + `useBIMViewer.js` (ThatOpen `SimpleRenderer`, used in `StructuralWorkspace`)
  3. `IfcBimViewer.jsx` (raw `THREE.WebGLRenderer` + `web-ifc`, used in `InteropWorkbench` "IFC check" tab)
- **Structural 3D / Frame Viewers (3 separate R3F canvases):**
  1. `Structure3DView.jsx` (canonical Z-up R3F, used in `InteropWorkbench` & `StructuralWorkspace` `VIEW_3D`)
  2. `visualise_component.jsx` -> `FrameScene.jsx` (used in `StructuralWorkspace` `WIREFRAME`)
  3. `Frame3D.jsx` (used in legacy `Framed & Tall` workflow)
- **Takeoff Superstructure 3D:** `takeoff2/Superstructure/main.jsx` (active) vs `takeoff2/Superstructure/main2.jsx` (orphaned duplicate).

### 2. 3D Code With No Canvas (Orphaned Drawing Code)
- `src/components/takeoff2/Door_Window/DoorWindow3DScene.jsx` (`Refs=0`)
- `src/components/takeoff2/Electrical_Plumbing/ElectricalPlumbing3DScene.jsx` (`Refs=0`)
- `src/components/takeoff2/Internal_Finishes/InternalFinishes3DScene.jsx` (`Refs=0`)
- `src/components/takeoff2/SubStrucure_works/Substructure3DScene.jsx` (`Refs=0`)
- Plus 6 orphaned standalone `<Canvas>` components with `Refs=0`: `SanitationEngineeringBIM.jsx`, `CAD3DViewer.tsx`, `3DExternalWorksVisualizer.jsx`, `Roof3DVisualizer.jsx`, `Superstructure/main2.jsx`, `Pool3_D.jsx`.

### 3. Canvas Conflicts (Two Renderers on Same DOM Element)
- **None observed directly on the same DOM node**, because `ViewportHost.jsx` and `InteropWorkbench.jsx` conditionally mount/unmount or hide (`KEEP_ALIVE`) separate container `<div>`s. However, keeping multiple WebGL contexts alive simultaneously (`KEEP_ALIVE` in `InteropWorkbench` + `Structure3DView`) risks **WebGL context exhaustion** on mobile/Android WebView (typically capped at 8–16 contexts).

### 4. ThatOpen Worlds Not Initialized / Misconfigured
- **None uninitialized:** Both `ThatOpenBimViewer.jsx:148-167` and `useBIMViewer.js:57-75` properly call `worlds.create()`, assign `SimpleScene`, `SimpleRenderer`, `SimpleCamera`, call `components.init()`, `world.scene.setup()`, `fragments.init(WORKER_URL)`, and `await loader.setup()`.
- **Note:** `ThatOpenBimViewer` only initializes if `ENGINE.available` is true (`bimEngineStatus()`).
