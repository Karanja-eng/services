# FUNDI STUDIO — INVESTIGATION INDEX

> Cross-reference: [FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md](./FUNDI_STUDIO_COMPLETE_ARCHITECTURE_INVESTIGATION.md)

## Inspected Files & Subsystems

| Subsystem | Key Files Inspected | Status |
|---|---|---|
| **Root & Build** | `package.json`, `capacitor.config.json`, `docker-compose.yml`, `start_app.bat`, `main.py` (Flask stub), `scripts/build.js`, `android/app/src/main/AndroidManifest.xml` | `VERIFIED` |
| **Frontend Shell & Nav** | `src/index.js`, `src/App.js`, `src/components/engineering_appp.jsx`, `src/navigation/NavigationContext.jsx`, `src/navigation/toolRegistry.js`, `src/components/components/{Sidebar,RightSidebar,MobileBottomNav,ChatPage}.jsx`, `src/config/runtime.js` | `VERIFIED` |
| **Canonical Model & Analysis** | `src/state/engineeringModel/core.js`, `src/analysis/viewModel3D.mjs`, `src/components/ReinforcedConcrete/FramedandTall/{builderModelAdapter,FrameScene}.jsx` | `VERIFIED` |
| **Structure Builder** | `src/components/structural-workspace/{StructuralWorkspace,useWorkspaceState,useAnalysisEngine,ViewportHost,DesignStagePanel,MembersStagePanel,AnalysisStagePanel,MemberDesignerBridge,canonicalBridgeAdapter,structuralDxfGenerator,types}.*`, `src/components/Drawings/visualise_component.jsx` | `VERIFIED` |
| **BIM / CAD / Templates** | `src/components/interop/{InteropWorkbench,Structure3DView,ThatOpenBimViewer,CadDxfViewer,DrawingImportScreen}.jsx`, `src/components/bim_components/{BIMViewer,CADViewer}.jsx`, `src/components/Drawings/cad_drawing.jsx`, `src/components/Templates/TemplateLibrary.jsx` | `VERIFIED` |
| **QS / Electrical / AI** | `src/state/takeoffBridge.js`, `src/components/takeoff2/{universal_component,DocumentViewer,RoofWorks/RoofMain,septik/septik_tank}.jsx`, `src/components/electrical/ElectricalApp.jsx`, `src/agent/{modelAdapter,toolRegistry,artifactRegistry}.js`, `src/components/chat/{AgentWorkspaceShell,ArtifactWorkspaceRenderer}.jsx` | `VERIFIED` |
| **Backend Core & DB** | `src/Backend/main.py`, `src/Backend/requirements.txt`, `src/Backend/.env.example`, `src/Backend/alembic.ini`, `src/Backend/Classes.py`, `src/Backend/Databases/{__init__,config,models,project_models,project_router}.py` | `VERIFIED` |
| **Backend CAD/IFC/Solvers** | `src/Backend/cad_ifc/{router,mapping,ifc_export,cad_generator_service,solver_orchestrator,solver_adapter,analysis3d,store}.py`, `src/Backend/Cad_Generator/engineering_system/template_api.py`, `src/Backend/calculations/drawings/drawing_api.py`, `src/Backend/drawing_intelligence/router.py`, `src/Backend/electrical_intelligence/router.py` | `VERIFIED` |
