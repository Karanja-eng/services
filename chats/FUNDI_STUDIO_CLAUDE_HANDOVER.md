# FUNDI STUDIO — CLAUDE HANDOVER BRIEF

> Cross-reference: [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md)

## 1. Mission & Context for Next Stage

You are receiving a complete, source-grounded reverse-engineering dossier of **Fundi Studio** (`feature/cad-bim-ifc-integration` @ `65a62a8`).  
Your role in the next stage is to **plan and execute a staged cleanup and architectural revamp** without breaking working engineering modules.

## 2. Read Order

1. [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md) — Executive summary, Git state, & execution journal.
2. [FUNDI_STUDIO_DEFECT_REGISTER.md](./FUNDI_STUDIO_DEFECT_REGISTER.md) — Prioritized, evidence-backed defects (`DEF-01` to `DEF-14`).
3. [FUNDI_STUDIO_TARGET_ARCHITECTURE.md](./FUNDI_STUDIO_TARGET_ARCHITECTURE.md) — Proposed unified architecture.
4. Supporting maps: [Frontend](./FUNDI_STUDIO_FRONTEND_MAP.md), [Backend](./FUNDI_STUDIO_BACKEND_MAP.md), [Data](./FUNDI_STUDIO_DATA_ARCHITECTURE.md), [Workflows](./FUNDI_STUDIO_ENGINEERING_WORKFLOWS.md), [Index](./FUNDI_STUDIO_INVESTIGATION_INDEX.md).

## 3. Non-Negotiable Constraints

1. **Product Boundaries**: Fundi Studio is separate from Fundi Pulse and Fundi Technologies.
2. **Engine Roles**:
   - **ThatOpen** = primary 3D BIM/IFC coordination viewer (`web-ifc` is infrastructure, not a competing canvas).
   - **MLightCAD** = default 2D CAD editor (`Cad_Generator` feeds MLightCAD, not a competing editor).
   - **OpenSeesPy / PyNiteFEA / anaStruct** = backend solver engines (keep OpenSeesPy subprocess-isolated for BSD-2 commercial licensing compliance).
3. **Engineering Honesty**: Deterministic calculations only; never invent `E`, loads, or safety pass/fail; always mark stale results when model fingerprint changes.
4. **Build & Android**: Use `npm run build` (`scripts/build.js` with 4 GB heap & `check-no-node-builtins.mjs`); preserve `src/config/runtime.js` LAN/Capacitor resolution.

## 4. Recommended Staging Order

- **Stage 1 (Critical Bug Fixes — Zero Risk)**:
  - Fix `OpenSeesAdapter.solve` (`DEF-01`), `sign_convention` in `solver_orchestrator.py` (`DEF-02`), and `takeoff2` `"${API_BASE}"` string literals (`DEF-08`).
  - Fix `Sidebar.jsx:60` active route check (`DEF-12`).
- **Stage 2 (Structure Builder End-to-End)**:
  - Wire `useAnalysisEngine` to use real member properties + `slabLoad` + correct coordinates (`DEF-04`), map solver results back to `ws.elements` (`DEF-03`), fix `WIREFRAME` (`DEF-05`), and implement deterministic `Reports` tab.
- **Stage 3 (Unify Workspaces & Persistence)**:
  - Consolidate `StructuralWorkspace` + `InteropWorkbench` onto `EngineeringModelProvider` + `/api/projects` (`DEF-06`), and consolidate duplicate `BIMViewer`/`CADViewer` wrappers (`DEF-07`).
- **Stage 4 (QS, Electrical, AI & Cleanup)**:
  - Connect remaining `takeoff2` modules + `DocumentViewer` to `TakeoffBridge` + `/api/projects/{id}/takeoffs` (`DEF-10`), resolve dead `/arch_pro` & `/qwen_model` calls (`DEF-09`), and retire legacy Konva `cad_drawing.jsx` (`DEF-13`).

## 5. Open Questions Requiring Product Owner Clarification

1. Should `qwen_3_vl_4B.py` (Ollama `gemma3:1b-it-qat`) or an external LLM API power `AGENT_MODES.REAL_MODEL`?
2. Should `FundiStudio-template-library` (`/api/templates`) be merged into `cad_ifc` (`TemplateAPI`) or kept as a separate iframe/service?
3. What is the target deployment auth model (local single-user desktop/LAN vs multi-user cloud)?
