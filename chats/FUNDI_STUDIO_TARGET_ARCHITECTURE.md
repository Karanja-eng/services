# FUNDI STUDIO — TARGET ARCHITECTURE PROPOSAL (PROPOSED)

> **STATUS: PROPOSED ARCHITECTURE** — This document describes the recommended target architecture, NOT the current implementation.  
> Cross-reference: [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md)

## 1. Core Architectural Principles

1. **One Project, Multiple Connected Representations (No Monolithic Collapse)**:
   - **Project & Revision Envelope** (`fundi_projects` + `fundi_model_revisions`): Owns `project_id`, `building_id`, `storeys[]`, `grids[]`, `revision_index`, `fingerprint`, and user/revision provenance.
   - **BIM / Spatial Representation** (`ThatOpen` + `IfcOpenShell`): Owns `IfcProject/Site/Building/Storey`, `ifc_guid`, `Pset_FundiIdentity`, spatial zones/rooms, and 3D coordination.
   - **Structural Physical Representation** (`EngineeringModel` / `fundi.canonical/1`): Owns structural members (`beam`, `column`, `slab`, `wall`, `footing`), sections, materials, and design utilization/rebar.
   - **Analytical Representation** (`CanonicalStructuralModel` -> `fundi.analysis.results/1`): Derived deterministically from Structural Physical + Loads + Boundary Conditions; stamped with `model_fingerprint`.
   - **2D CAD Representation** (`MLightCAD` + `Cad_Generator` + `ezdxf`): Owns DXF sheets, layers, `FUNDI_ENGINE` XDATA, and `dxf_handle` <-> `internal_id` links in `fundi_element_links`.
   - **Quantity & Cost Representation** (`QsTakeoffRecord` + `TakeoffBridge`): References `project_id`, `model_revision_id`, and source `internal_id` / `ifc_guid` with provenance (`manual`, `calculated`, `extracted`).

2. **Preserve, Consolidate, Retire**:
   - **Preserve**: `src/Backend/cad_ifc/` (canonical, `ifc_export`, `dxf_export`, `mapping`, `solver_orchestrator`, `analysis3d`), `src/Backend/Cad_Generator/engineering_system/` (`TemplateAPI`), `src/Backend/drawing_intelligence/`, `src/Backend/electrical_intelligence/`, `src/analysis/viewModel3D.mjs`, `src/state/engineeringModel/core.js`, `src/agent/` architecture, `src/config/runtime.js`, `src/navigation/NavigationContext.jsx`.
   - **Consolidate**: Merge `StructuralWorkspace` + `InteropWorkbench` onto one shared `EngineeringModelProvider` + `/api/projects` persistence; consolidate `BIMViewer.jsx` into `ThatOpenBimViewer.jsx`; consolidate `CADViewer.jsx` into `CadDxfViewer.jsx` (MLightCAD); route all 14 `takeoff2` modules through `TakeoffBridge` + `/api/projects/{id}/takeoffs`.
   - **Retire (after dependency check)**: Root `main.py` (Flask stub), `src/components/Drawings/cad_drawing.jsx` (Konva clone) + `/drawings` (`drawing_api.py`), and dead `/arch_pro` / `/qwen_model` references unless explicitly restored.

## 2. Proposed System Architecture Diagram (PROPOSED)

```mermaid
flowchart TB
    subgraph Client["Frontend (React 19 + Capacitor Android)"]
        Shell["AppLayout + NavigationContext\n(Project Context + Contextual Back)"]
        SB["Unified Structural & BIM Workspace\n(Model | Loads | Analysis | Design | Members | Reports)"]
        V3D["Structure3DView\n(R3F + viewModel3D.mjs)"]
        BIM["ThatOpenBimViewer\n(ThatOpen 3.3.3 + web-ifc)"]
        CAD["CadDxfViewer\n(MLightCAD 1.7.5)"]
        QS["QS & BOQ Workspace\n(TakeoffBridge -> Sheet -> BOQ)"]
        EL["Electrical & Drawing Import\n(DrawingImportScreen)"]
        AI["AgentWorkspaceShell\n(ModelAdapter -> ToolRegistry -> ArtifactRegistry)"]
    end

    subgraph State["Shared Canonical State"]
        EM["EngineeringModelProvider\n(fundi.engineering.model/1 + fingerprint)"]
    end

    subgraph API["FastAPI Backend (src/Backend/main.py)"]
        PR["/api/projects\n(Projects, Revisions, Takeoffs, Designs)"]
        CI["/api/cad-ifc\n(Canonical, IFC4, TemplateAPI DXF, Mapping)"]
        SO["/api/cad-ifc/analysis/orchestrate\n(anaStruct | PyNiteFEA | OpenSeesPy)"]
        DI["/api/drawing & /api/electrical\n(Deterministic Ingestion & Placement)"]
        CALC["Discipline Calculators\n(RC, Steel, Timber, Masonry, Takeoff, Survey)"]
    end

    subgraph Storage["Persistence"]
        DB["PostgreSQL / SQLite\n(fundi_studio.db + fundi_cad_ifc.sqlite)"]
        FS["Project Artifact Store\n(DXF, IFC, PNG/SVG, Uploads)"]
    end

    Shell --> SB & QS & EL & AI
    SB --> V3D & BIM & CAD
    SB <--> EM
    AI --> CI & SO & PR
    EM <--> PR
    SB --> CI & SO & CALC
    QS <--> PR
    EL --> DI
    PR & CI --> DB & FS
```

## 3. Proposed Cross-Discipline Data Flow (PROPOSED)

```mermaid
sequenceDiagram
    participant U as Engineer
    participant SB as Structural Workspace
    participant EM as EngineeringModel
    participant SO as Solver Orchestrator
    participant V3D as Structure3D / Design
    participant CI as CAD Generator / IFC4
    participant QS as QS / BOQ

    U->>SB: Edit building storeys, members, loads
    SB->>EM: applyEdit() -> bump revision & fingerprint
    U->>SB: Run Analysis
    SB->>SO: CanonicalStructuralModel (SI units)
    SO-->>EM: fundi.analysis.results/1 (with units & sign_convention)
    EM-->>V3D: Map forces to member_id & render 3D diagrams
    U->>CI: Generate DXF / IFC4
    CI-->>EM: Attach dxf_handle & ifc_guid via fundi_element_links
    EM-->>QS: Extract element quantities linked by internal_id
    Note over EM,QS: Model edit bumps fingerprint -> marks Analysis, CAD, IFC & QS stale
```
