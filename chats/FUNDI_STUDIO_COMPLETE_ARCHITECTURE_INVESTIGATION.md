# FUNDI STUDIO — COMPLETE SYSTEM ARCHITECTURE INVESTIGATION

**Investigation Start:** 2026-12-01T04:10:47+03:30  
**Investigation End:** 2026-12-02T02:48:30+03:30  
**Workspace Root:** `c:\Users\HP\Documents\programming\Java script\ReactApps\Services`  
**Mode:** Strictly Read-Only Discovery & Architecture Audit  

---

## 1. Current Git & Repository State (`VERIFIED`)

- **Branch:** `feature/cad-bim-ifc-integration` tracking `origin/feature/cad-bim-ifc-integration`
- **HEAD Commit:** `65a62a8c4d25cd7ed4fd12227c0d4a72ce07f7e` (`65a62a8 some updaytes`)
- **Recent Commits:** `65a62a8` (some updaytes), `369c144` (bim cad intelligence templates updates), `ac23a8b` (backend fix column), `b2f3b4f` (studio complete update), `f582689` (m-light cad fixes)
- **Working Tree Status:**
  - Modified: `chats/2026-11-30-fix-android-webpack-node-module.md`
  - Untracked: `build/asset-manifest.json`, `build/index.html`, `build/static/`
- **Note:** Root `main.py` is a legacy 27-line Flask stub; the active backend is `src/Backend/main.py` (FastAPI 2.0.0).

## 2. Executive Architecture Summary

Fundi Studio is a React 19 (CRA 5.0.1) + Capacitor 8.6 Android frontend paired with a Python FastAPI backend (`src/Backend/main.py`), SQLite/PostgreSQL persistence (`Databases/`), ThatOpen Components 3.3.3 + `web-ifc`, MLightCAD 1.7.5, `ezdxf` + `IfcOpenShell`, and structural solvers (`anaStruct`, `PyNiteFEA`, `OpenSeesPy`).

```mermaid
flowchart LR
    FE["React 19 + Capacitor\n(engineering_appp.jsx)"] --> SW["StructuralWorkspace\n(/structural/workspace)"]
    FE --> IW["InteropWorkbench\n(/interop/cad-bim, /drawing, /visualise)"]
    FE --> QS["Takeoff2 & BOQ\n(/quantity/manual/*)"]
    FE --> EL["ElectricalApp & DrawingImport\n(/drawing/electrical)"]
    FE --> AI["AgentWorkspaceShell\n(Dev Agent / 404 Real Model)"]

    SW --> PR["/api/projects\n(fundi_studio.db)"]
    SW & IW & AI --> CI["/api/cad-ifc\n(fundi_cad_ifc.sqlite + public/)"]
    EL & SW --> DI["/api/drawing & /api/electrical"]
    QS --> TK["/roof_router, /septicRouter...\n(6 have broken URL quotes)"]
```

## 3. Major Findings & Integration Failures

1. **Two Competing Structural/BIM Workbenches (`DEF-06`, `DEF-07`)**: `InteropWorkbench` (`/interop/cad-bim`, `/drawing`, `/visualise`) uses `EngineeringModelProvider` (`fundi.engineering.model/1`), `ThatOpenBimViewer.jsx`, and `CadDxfViewer.jsx`. `StructuralWorkspace` (`/structural/workspace`) uses `useWorkspaceState` (`ws.elements[]`), `BIMViewer.jsx`, and `CADViewer.jsx` + `CadDxfViewer.jsx`.
2. **Broken Structure Builder -> Solver -> Visualization -> Design Loop (`DEF-01`..`DEF-05`)**:
   - `useAnalysisEngine.js:13-52` hardcodes `E`, `A`, `Iy`, `Iz`, `w1=-5000`, ignores `slabLoad`, and swaps `(x, z, y)`.
   - `solver_orchestrator.py:837-855` omits `sign_convention`, causing `Structure3DView` (`viewModel3D.mjs:612`) to throw.
   - `OpenSeesAdapter.solve` (`solver_orchestrator.py:787-797`) calls non-existent `analysis3d.NodalLoad3D` and passes `loads=` instead of `cases=`.
   - Solver results are never mapped back to `ws.elements`, leaving `DesignStagePanel`, `MembersStagePanel`, and `MemberDesignerBridge` without utilization/forces.
   - `WIREFRAME` (`FrameScene.jsx`) ignores `elements` and renders an empty `<group>` for results; `Reports` tab is static placeholder text.
3. **QS Fragmentation & URL Bugs (`DEF-08`, `DEF-10`)**: Only 2 of 14 `takeoff2` modules publish to `TakeoffBridgeContext`; 6 modules use uninterpolated `"${API_BASE}/..."` strings; `DocumentViewer.jsx` reads removed `localStorage` keys.
4. **Commented-Out AI/CV Routers (`DEF-09`)**: `src/Backend/main.py:281-294` comments out `/qwen_model`, `/arch_pro`, and `/electrical_plumbing_takeoff`, causing 404s in `REAL_MODEL` chat and 6 `takeoff2` uploaders.
5. **Android & Verification Checks (`VERIFIED`)**:
   - `npm run verify:thatopen-three`: PASSED (`three@172`, `@thatopen/components@3.3.3`, `@thatopen/fragments@3.3.3`).
   - `npm run verify:browser-env`: PASSED (zero Node builtin imports in browser graph).
   - `pytest src/Backend/tests -q`: **11 passed, 1 error** (`test_structure_builder_dxf.py::test_deterministic_cad_extractor_fixture` missing `fixture_path`).
   - `npx jest --watchAll=false ...`: Failed with ESM `SyntaxError` because CRA `react-scripts test` transform is required.
   - Android (`capacitor.config.json`, `AndroidManifest.xml`, `src/config/runtime.js`) resolves `127.0.0.1:8001` (physical/Termux) or `10.0.2.2:8001` (emulator) with cleartext enabled; runtime WebGL/MLightCAD/ThatOpen behavior on physical Android hardware is **UNKNOWN / UNTESTED** in this session.

## 4. Deliverable Dossier (`chats/`)

1. [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md) (This report + execution journal)
2. [FUNDI_STUDIO_FRONTEND_MAP.md](./FUNDI_STUDIO_FRONTEND_MAP.md)
3. [FUNDI_STUDIO_BACKEND_MAP.md](./FUNDI_STUDIO_BACKEND_MAP.md)
4. [FUNDI_STUDIO_DATA_ARCHITECTURE.md](./FUNDI_STUDIO_DATA_ARCHITECTURE.md)
5. [FUNDI_STUDIO_ENGINEERING_WORKFLOWS.md](./FUNDI_STUDIO_ENGINEERING_WORKFLOWS.md)
6. [FUNDI_STUDIO_DEFECT_REGISTER.md](./FUNDI_STUDIO_DEFECT_REGISTER.md)
7. [FUNDI_STUDIO_TARGET_ARCHITECTURE.md](./FUNDI_STUDIO_TARGET_ARCHITECTURE.md)
8. [FUNDI_STUDIO_CLAUDE_HANDOVER.md](./FUNDI_STUDIO_CLAUDE_HANDOVER.md)
9. [FUNDI_STUDIO_INVESTIGATION_INDEX.md](./FUNDI_STUDIO_INVESTIGATION_INDEX.md)

---

## 5. Execution Journal

- **2026-12-01 04:12**: Verified Git state (`feature/cad-bim-ifc-integration` @ `65a62a8`), dirty `chats/2026-11-30-fix-android-webpack-node-module.md`, untracked `build/`. Read `package.json`, `capacitor.config.json`, root `main.py` (Flask stub).
- **2026-12-01 04:14**: Read `src/index.js`, `src/App.js`, `src/Backend/main.py` (568 lines), `src/Backend/.env.example`, `src/Backend/requirements.txt`, `docker-compose.yml`, `start_app.bat`.
- **2026-12-01 04:15**: Inspected `src/components/engineering_appp.jsx` (1107 lines), `src/navigation/NavigationContext.jsx`, `src/navigation/toolRegistry.js`, `Sidebar.jsx`, `RightSidebar.jsx`, `MobileBottomNav.jsx`, `Databases/{config,project_models,project_router}.py`.
- **2026-12-01 23:06–23:13**: Received `QS Electrical AI Researcher` subagent findings (takeoff2, TakeoffBridge, Drawing/Electrical Intelligence, Agent/ArtifactRegistry). Other 3 subagents hit quota 429; continued direct file inspection.
- **2026-12-02 02:37–02:43**: Inspected `StructuralWorkspace.jsx`, `useWorkspaceState.js`, `useAnalysisEngine.js`, `ViewportHost.jsx`, `DesignStagePanel.jsx`, `MembersStagePanel.jsx`, `AnalysisStagePanel.jsx`, `MemberDesignerBridge.jsx`, `canonicalBridgeAdapter.js`, `structuralDxfGenerator.js`, `FrameScene.jsx`, `visualise_component.jsx`, `InteropWorkbench.jsx`, `Structure3DView.jsx`, `ThatOpenBimViewer.jsx`, `CadDxfViewer.jsx`, `BIMViewer.jsx`, `CADViewer.jsx`, `cad_drawing.jsx`, `TemplateLibrary.jsx`, `cad_ifc/{router,solver_orchestrator,solver_adapter,analysis3d,cad_generator_service,mapping,ifc_export,store}.py`, `template_api.py`, `drawing_api.py`, `runtime.js`, `scripts/build.js`, `AndroidManifest.xml`.
- **2026-12-02 02:44–02:47**: Executed read-only checks (`verify:thatopen-three`, `verify:browser-env`, `npx jest`, `pytest src/Backend/tests -q`).
- **2026-12-02 02:48**: Authored all 9 deliverables under `chats/`. Zero source or configuration files modified.
