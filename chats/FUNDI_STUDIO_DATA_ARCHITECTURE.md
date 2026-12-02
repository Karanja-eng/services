# FUNDI STUDIO — PROJECT DATA ARCHITECTURE

> Cross-reference: [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md)

## 1. Current State: Fragmented Representations (No Single Canonical Owner)

Fundi Studio currently has **five disconnected project/building representations** across frontend and backend:

1. **Backend Project & Revision DB (`src/Backend/Databases/project_models.py`)**:
   - Tables: `fundi_projects`, `fundi_model_revisions`, `fundi_qs_takeoffs`, `fundi_design_records`.
   - `EngineeringModelRevision.document_json` is an **unvalidated JSON blob**. `StructuralWorkspace.jsx:165-176` stores `{ projectName, buildingName, units, stories, grid, elements, slabLoad }`, NOT `fundi.canonical/1`.
   - `QsTakeoffRecord` and `DesignCalculationRecord` have **zero frontend callers**.
2. **InteropWorkbench Canonical Model (`src/state/engineeringModel/core.js`, `cad_ifc/canonical.py`)**:
   - Schema: `fundi.engineering.model/1` <-> `fundi.canonical/1`.
   - Units: `m`, `N`, `N*m`, `Pa`, Z-up right-handed.
   - Fingerprinting: `fingerprintModel()` (FNV-1a) invalidates stale `analysis` results.
   - Persistence: Not saved to `/api/projects`! Lives in React state (`EngineeringModelContext.jsx`) and backend `public/cad/*.json` + `fundi_cad_ifc.sqlite`.
3. **Structure Builder Element State (`src/components/structural-workspace/useWorkspaceState.js`)**:
   - Stores `elements[]`, `stories[]`, `grid` (`StructuralGrid`), `slabLoad` in React state.
   - `ViewportHost.jsx:90-97` converts `elements` one-way via `builderToCanonicalModel()` for `Structure3DView`, while `WorkspaceCanvas` converts to/from `toPaletteElement`/`fromPaletteElement` (`canonicalBridgeAdapter.js`).
   - Analysis results from `useAnalysisEngine.js` are **never written back** to `ws.elements[].analysisResults`.
4. **QS Takeoff State (`AppLayout.takeoffData` + `TakeoffBridgeContext`)**:
   - Flat array of `{ id, billNo, description, unit, quantity, rate, amount, source, sourceRef }`.
   - Only `RoofMain.jsx` and `septik_tank.jsx` publish to it; 12 other `takeoff2` modules hold isolated local state. Zero linkage to `project_id`, `ifc_guid`, or structural `element_id`.
5. **AI Agent Artifact Registry (`src/agent/artifactRegistry.js`)**:
   - Stored in `localStorage` (`fundi_agent_artifacts_v1`) with `projectId: 'fundi-default'`. Never persisted to `/api/projects`.

## 2. Identity & Coordinate Mapping

- **CAD/BIM/IFC Identity (`src/Backend/cad_ifc/mapping.py`, `identity.py`)**:
  - `cad_ifc` derives deterministic `ifc_guid` from `internal_id` and persists `fundi_element_links` (`model_id`, `internal_id`, `ifc_guid`, `dxf_handle`, `drawing_id`, `status`) and `fundi_entity_links` (one-to-many handles) in `fundi_cad_ifc.sqlite`.
  - DXF files carry `FUNDI_ENGINE` XDATA (`cad_generator_service.py:145`); IFC4 files carry `Pset_FundiIdentity` and `Pset_FundiEngineering` (`ifc_export.py:62-64`).
  - **Gap**: `StructuralWorkspace` projects (`struct-${pid}`) do NOT register elements in `fundi_cad_ifc.sqlite`, and `BIMViewer.jsx` / `takeoff2` / `ElectricalApp` do not use `internal_id` or `ifc_guid` mapping.
- **Coordinate Systems & Units**:
  - `cad_ifc` & `engineeringModel/core.js`: Metres, Z-up right-handed; DXF in `mm` (`$INSUNITS = 4`).
  - `useAnalysisEngine.js:29-30`: Swaps `(x, z, y)` when building `buildOrchestratorPayload`.
  - `ElectricalApp.jsx:27`: Multiplies 2D coordinates by `* 100` into Y-up Three.js space.

## 3. Current Data-Flow Diagram

```mermaid
flowchart LR
    subgraph Frontend
        SW["StructuralWorkspace\n(ws.elements, stories)"]
        IW["InteropWorkbench\n(fundi.engineering.model/1)"]
        QS["AppLayout takeoffData\n(Roof & Septic only)"]
        AI["AgentWorkspaceShell\n(localStorage artifacts)"]
        EL["ElectricalApp\n(Zustand mock + NFE)"]
    end

    subgraph Backend
        PR["/api/projects\n(fundi_studio.db)"]
        CI["/api/cad-ifc\n(fundi_cad_ifc.sqlite + public/)"]
        DI["/api/drawing\n(/tmp/fundi_drawings)"]
        TK["/roof_router, /septicRouter,\n/superstructure_router..."]
    end

    SW -->|POST revisions (raw JSON)| PR
    SW -->|POST /analysis/orchestrate| CI
    SW -->|POST /export-structural-dxf| CI
    IW -->|generate, draw, analysis, reconcile| CI
    AI -->|cad_draw, orchestrate| CI
    EL -->|place-devices| DI
    QS -.->|No persistence| PR
    AI -.->|No persistence| PR
```
