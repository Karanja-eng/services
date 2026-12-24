# Fundi Studio — Feature Access Map (C1–P40)

| Feature | Where in UI (Menu Path / Route) | Status |
| --- | --- | --- |
| Unified BIM / CAD / Structure Workbench | Sidebar → `CAD / BIM / IFC` (`/interop/cad-bim`), `/visualise`, `/drawing` | **VISIBLE** |
| Single Shared 3D Viewport (`ViewportHost` + `ThatOpenSingleton`) | All 3D routes via `UnifiedViewportMount` & `ThatOpenCanvas` | **BROKEN** — the generated 70-element model now renders on `/structural/workspace` in Chromium, but other migrated components still lack registered component-specific layers and remain unverified |
| Unified Structure Builder & 3D Frame (`StructuralWorkspace` + `Structure3DView`) | Sidebar → `Structural design` (`/structural/workspace`), `/structural/manual/eurocode_structural_app`, `/interop/cad-bim` → `Tall builder` | **VISIBLE** — the generated frame is visible in the `/structural/workspace` Chromium screenshot; the other two routes and BIMStore synchronization remain unverified |
| Live BOQ Panel + TRADE Colour Mode Toggle | `/interop/cad-bim` → Right Inspector → `BOQ` tab (`StudioInspectorTabs`) | **VISIBLE** |
| Compliance / Clash Checker + Clash Overlay Toggle | `/interop/cad-bim` → Right Inspector → `Checks` tab (`ModelCheckerPanel`) | **VISIBLE** |
| Structural Member Panel, Assemblies & STALE Badges | `/interop/cad-bim` → Right Inspector → `Props` / `Struct` tabs (`StructuralPanel`, `isElementDesignStale`) | **VISIBLE** |
| Site Layer Toggles & MEP Overlay Toggle | `/interop/cad-bim` → Right Inspector → `Layers` tab (`siteLayers`, `mode:mep`) | **VISIBLE** |
| DXF / `.fundi` Import & Export + NCA Layout PDF Export | `/interop/cad-bim` → Right Inspector → `Files` tab (`importDxfFile`, `importFundiBytes`, `exportFundiBytes`, `exportLayoutPdfBytes`) | **VISIBLE** |
| Read-Only BIM Assistant | `/interop/cad-bim` → Right Inspector → `AI` tab (`BIMAssistant`) | **VISIBLE** |
| Site Workspace (Map, Terrain, Investigation, Survey Grid, Calibration) | Sidebar → `Site & Surveying` (`/surveying/site`) | **VISIBLE** — Chromium opened all five tabs and saved screenshots; after rebuilding, the focused test reported no MapLibre worker errors. Editing/export workflows remain unverified |
| Map plot, CRS, basemap, attestation, audit log | Sidebar → `Site & Surveying` (`/surveying/site`) → `Map`; coordinate search; `Set CRS`; `Draw Plot`; `Attest Survey` | **VISIBLE** — implementation present; real plot/attestation workflow unverified |
| Survey grid and measured-RL import | `/surveying/site` → `Survey Grid & Exports` → Generate Grid, CSV/GeoJSON/PDF/DXF exports, measured-RL file | **VISIBLE** — export/import implementation present; browser downloads and reload remain unverified |
| Setbacks and building footprints | `/surveying/site` → `Map` → Setbacks & Building Footprint; `Place Footprint`, `Move Footprint`, `From BIM Model` | **VISIBLE** — implementation present; browser violation proof remains unverified |
| Levelling/Traverse send to Site Model | `/surveying` → Levelling / Traverse → `Send to Site Model` | **VISIBLE** — shared BIM store wiring added; provenance and browser proof remain unverified |
| Terrain Modeler (TIN, Contours, Sections, DXF/CSV Import) | `/surveying/contouring` and `/surveying/site` → `Terrain` tab | **VISIBLE** |
| Borehole Log Editor, USCS/AASHTO & Geotech Design Linkage | `/surveying/site` → `Investigation` tab; `SiteSoilSelector` in Foundation & Retaining Wall | **VISIBLE** |
| Template Library | Sidebar → `Templates` (`/templates`) | **VISIBLE** |
| System Diagnostics Self-Check | `/system-check` (`SystemCheckPage`) | **VISIBLE** |
