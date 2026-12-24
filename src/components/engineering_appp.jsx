import React, { useState, useRef, useEffect, useMemo, lazy, Suspense } from "react";
import { ACCEPTED_FILES } from "../utils/uploadConfig";
import "./floatingPalette.css";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  useNavigate,
  useLocation,
  Navigate,
} from "react-router-dom";
import {
  Settings,
  House,
  Menu,
  Send,
  Paperclip,
  X,
  Maximize2,
  Minimize2,
  Building2,
  MessageSquare,
  ChevronLeft,
  Loader2,
} from "lucide-react";
import Sidebar from "./components/Sidebar";
import RightSidebar from "./components/RightSidebar";
import MobileBottomNav from "./components/MobileBottomNav";
import { useSwipeSidebar } from "../hooks/useSwipeSidebar";
import { getToolMeta, getGroupLabel } from "../navigation/toolRegistry";
import { NavigationProvider, useNavigationController } from "../navigation/NavigationContext";
import AgentComposer from "./chat/AgentComposer";
import AgentWorkspaceShell from "./chat/AgentWorkspaceShell";
import ArtifactWorkspaceRenderer from "./chat/ArtifactWorkspaceRenderer";
import { AGENT_MODES, getModelProvider } from "../agent/modelAdapter";
import {
  loadArtifacts,
  saveArtifacts,
  createArtifactRecord,
  reviseArtifactRecord,
} from "../agent/artifactRegistry";
import { action } from "./shared/ui/tokens";
import { API_BASE } from "../config/runtime";
import { TakeoffBridgeProvider } from "../state/TakeoffBridgeContext";
import { rememberToolVisit } from "../state/recentTools";
import BrandLogo from "./shared/BrandLogo";
import SurveyingApp from "./Surveying/surveying_app";
import EarthworksQSModule from "./Surveying/Earthworks/erathworks";
import GNSSModuleDemo from "./Surveying/Geoid_model/geoid_model";
import RouteSurveyingModule from "./Surveying/Road_Railway/main_road";
import UtilitiesInfrastructureModule from "./Surveying/Utilities/Utilities_infrastructure";
import SurveyingDashboard from "./Surveying/Setting_&_construction/surveying_dashboard";
import TerrainModeler from "./Surveying/Contouring/Contouring_terrain";
import SiteWorkspace from "./Surveying/Site/SiteWorkspace";
import MonitoringDashboard from "./Surveying/Deformation_&_Monitoring/monitoring_deformation";
import HydrographicDashboard from "./Surveying/Hydrographic/HydrographicDashboard";
import SoilMechanicsModule from "./Soil_mechanics/soil_mechanics";
import StructuralEngineeeringSuite from "./ReinforcedConcrete/Beams/StructuralEngineeeringSuite";
import Columnmain from "./ReinforcedConcrete/Columns/Columnmain";
import StairDesignerApp from "./ReinforcedConcrete/Stairs/stair_main_app";
import FoundationMainApp from "./ReinforcedConcrete/Foundations/foundation_main_app";
import WallDesignCalculator from "./ReinforcedConcrete/Walls/main_wall_app";
import MainSlabApp from "./ReinforcedConcrete/Slabs/main_slab_app";
import MainRetainingApp from "./ReinforcedConcrete/Rwall/main_app_component";
import FramedStructureComponent from "./ReinforcedConcrete/FramedandTall/eurocode_structural_app";
import SteelDesignApp from "./SteelDesign/steel_design_app";
import BoltedConnectionsModule from "./SteelDesign/bolted_connections_frontend";
import WeldedConnectionsModule from "./SteelDesign/welded_joints_frontend";
import TimberUI from "./Timber/Timber_ui";
import MasonryUI from "./masonry/Masonry_ui";

//////////////////////////TakingOff /////////////////////
import EnglishMethodTakeoffSheet from "./takeoff2/ExternalWorks/EnglishMethodTakeoffSheet";
import { UniversalSheet, UniversalBOQ } from "./takeoff2/universal_component";
import DocumentViewer from "./takeoff2/DocumentViewer";
const Universal2D = lazy(() => import("./universal2d/Universal2D"));
const BIM3DViewport = lazy(() => import("./bim_studio/BIM3DViewport"));

import DrainageComponenet from "./takeoff2/Manhole/MainTakeoff";
import RoofComponent from "./takeoff2/RoofWorks/RoofMain";
import ExternalWorksComponent from "./takeoff2/ExternalWorks/MainExternalWorks";
import SepticTakeoffApp from "./takeoff2/septik/septik_tank";
import SwimmingPoolTakeoffApp from "./takeoff2/swimming/swimming_pool";
import BasementTakeoffApp from "./takeoff2/Basement_Takeoff";
import RCCSuperstructureApp from "./takeoff2/superstructure";
import DoorWindowTakeoff from "./takeoff2/Door_Window/Doors&Window";
import InternalFinishesTakeoff from "./takeoff2/Internal_Finishes/internal_finishes";
import SuperstructureTakeoffApp from "./takeoff2/Superstructure/Superstructure_takeoff";
import UnderGroundTankComponent from "./takeoff2/underground_tank";
import SubstructureTakeoffApp from "./takeoff2/SubStrucure_works/substructure_works";
import StaircaseTakeoffApp from "./takeoff2/Stairs/Enhanced_Stairs";
import ElectricalPlumbingTakeoff from "./takeoff2/Electrical_Plumbing/ElectricalPlumbingTakeoff";
//////////////////////////TakingOff /////////////////////
import RoadApp from "./Drawing_Components/Roads/RoadApp";
import ColumnsBeamsApp from "./Drawing_Components/Columns_Beams/ColumnsBeamsApp";
import { RoofStructureApp } from "./Drawing_Components/roof-structure/index";
import SlabModule from "./Drawing_Components/slabs/SlabModule";
import DimensionsApp from "./Drawing_Components/Dimensions/App";
import MaterialsApp from "./Drawing_Components/Materials/App";
import ElectricalApp from "./electrical/ElectricalApp";
import PlumbingApp from "./plumbing/PlumbingApp";
const ChatPage = lazy(() => import("./components/ChatPage"));
const SystemCheckPage = lazy(() => import("./SystemCheckPage"));
const FundiStudioShell = lazy(() => import("./bim_studio/FundiStudioShell"));
const Universal2D = lazy(() => import("./universal2d/Universal2D"));
const BIM3DViewport = lazy(() => import("./bim_studio/BIM3DViewport"));
const TemplateLibrary = lazy(() => import("./Templates/TemplateLibrary"));

const WorkspaceSuspenseFallback = ({ title = "Engineering Workspace" }) => (
  <div className="flex h-full w-full items-center justify-center bg-gray-50 dark:bg-[#04112B] text-slate-400">
    <div className="flex flex-col items-center gap-3">
      <BrandLogo variant="symbol" size={44} />
      <Loader2 className="animate-spin text-[#08C8ED]" size={24} />
      <span className="text-sm font-semibold tracking-wide text-gray-800 dark:text-white">
        Loading {title}...
      </span>
      <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500 dark:text-[#AFC2DF]">
        Precision at Speed<span className="text-[#08C8ED]">.</span>
      </span>
    </div>
  </div>
);

/**
 * Assistant endpoint.
 *
 * Resolved from the runtime configuration instead of a hardcoded loopback
 * address, so a phone opening this page reaches the backend on the host machine
 * rather than its own loopback interface (see src/config/runtime.js).
 *
 * The route itself is optional on the backend: `main.py` mounts the Qwen router
 * only when the model dependencies are installed (`include_router` is commented
 * out in the default configuration), so a 404 here means "this deployment has no
 * assistant", not "the backend is down".
 */
const ASSISTANT_URL = `${API_BASE}/qwen_model/generate_stream`;

/* -------------------------------------------------------------------------- */
/*  Quantity-surveying document wrappers                                      */
/*                                                                            */
/*  These deliberately stay thin: the measurement documents (taking-off      */
/*  sheet, dimension paper, BOQ) are standard documents and must not be       */
/*  redesigned. Only the shared page header/action row is standardised, and   */
/*  it collapses to a wrap-friendly layout on phones.                         */
/* -------------------------------------------------------------------------- */

const DocumentShell = ({ title, subtitle, actions, children }) => (
  <div className="flex h-full min-h-0 flex-col">
    <div className="flex flex-col gap-2 border-b border-gray-200 bg-white px-3 py-2.5 dark:border-[#1E305C] dark:bg-[#0B132B] sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-3">
      <div className="min-w-0">
        <h1 className="truncate text-base font-bold text-gray-900 dark:text-white sm:text-xl">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-0.5 text-[11px] text-gray-500 dark:text-slate-400 sm:text-xs">
            {subtitle}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
    <div className="min-h-0 flex-1 overflow-auto bg-gray-50 p-2 dark:bg-[#070D1E] sm:p-4">
      {children}
    </div>
  </div>
);

const QSDrawingWorkspace = ({ initialTab = "takeoff", takeoffData, setTakeoffData }) => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [drawingMode, setDrawingMode] = useState("off"); // "off" | "split" | "full"
  const [drawingEngine, setDrawingEngine] = useState("2d"); // "2d" | "3d"
  const [splitPct, setSplitPct] = useState(52);
  const containerRef = useRef(null);

  const startSplitDrag = (e) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const onMove = (ev) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width) return;
      const pct = Math.min(80, Math.max(20, ((ev.clientX - rect.left) / rect.width) * 100));
      setSplitPct(pct);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <DocumentShell
      title={
        activeTab === "takeoff"
          ? "Quantity Takeoff"
          : activeTab === "sheet"
          ? "Dimension Paper"
          : "Bill of Quantities"
      }
      subtitle="Timesing · Dimension · Squaring · BOQ"
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "takeoff", label: "Takeoff" },
            { id: "sheet", label: "Sheet" },
            { id: "boq", label: "BOQ" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`${action.base} ${activeTab === t.id ? action.primary : action.secondary}`}
              data-testid={`qs-tab-${t.id}`}
            >
              {t.label}
            </button>
          ))}
          <div className="mx-1 h-5 w-px bg-gray-300" />
          <div className="inline-flex items-center rounded-md border border-gray-300 bg-white text-[13px] overflow-hidden" data-testid="qs-drawing-control">
            <span className="px-2 py-1 font-medium text-gray-700 bg-gray-50 border-r border-gray-300">Drawing</span>
            {[
              { id: "off", label: "Off" },
              { id: "split", label: "Side by side" },
              { id: "full", label: "Full" },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setDrawingMode(m.id)}
                className={`px-2 py-1 text-xs font-semibold ${
                  drawingMode === m.id ? "bg-blue-600 text-white" : "text-gray-700 hover:bg-gray-100"
                }`}
                data-testid={`qs-drawing-${m.id}`}
              >
                {m.label}
              </button>
            ))}
          </div>
          {drawingMode !== "off" && (
            <div className="inline-flex items-center rounded-md border border-gray-300 bg-white text-xs overflow-hidden">
              <button
                type="button"
                onClick={() => setDrawingEngine("2d")}
                className={`px-2 py-1 font-semibold ${drawingEngine === "2d" ? "bg-slate-800 text-white" : "text-gray-700"}`}
              >
                2D
              </button>
              <button
                type="button"
                onClick={() => setDrawingEngine("3d")}
                className={`px-2 py-1 font-semibold ${drawingEngine === "3d" ? "bg-slate-800 text-white" : "text-gray-700"}`}
              >
                3D
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => navigate("/quantity/manual/documents")}
            className={`${action.base} ${action.secondary}`}
          >
            Documents
          </button>
        </div>
      }
    >
      <div ref={containerRef} className="flex h-[calc(100vh-140px)] min-h-[480px] w-full overflow-hidden">
        <div
          className={drawingMode === "full" ? "hidden" : "min-w-0 overflow-auto"}
          style={{ width: drawingMode === "split" ? `${splitPct}%` : "100%" }}
        >
          {activeTab === "takeoff" ? (
            <EnglishMethodTakeoffSheet
              hideInternalTabs
              initialItems={takeoffData}
              onChange={setTakeoffData}
              projectInfo={{
                projectName: "Manual Takeoff Project",
                clientName: "Client Name",
                projectDate: new Date().toLocaleDateString(),
              }}
            />
          ) : activeTab === "sheet" ? (
            <UniversalSheet items={takeoffData} />
          ) : (
            <UniversalBOQ items={takeoffData} />
          )}
        </div>
        {drawingMode === "split" && (
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={startSplitDrag}
            className="w-1.5 shrink-0 cursor-col-resize bg-gray-300 hover:bg-blue-500"
            data-testid="qs-drawing-splitter"
          />
        )}
        {drawingMode !== "off" && (
          <div
            className="min-w-0 flex-1 overflow-hidden border border-gray-300 rounded"
            style={{ width: drawingMode === "full" ? "100%" : undefined }}
            data-testid="qs-drawing-pane"
          >
            <Suspense fallback={<div className="flex h-full items-center justify-center text-xs">Loading Drawing…</div>}>
              {drawingEngine === "2d" ? <Universal2D isDark={false} /> : <BIM3DViewport isDark={false} />}
            </Suspense>
          </div>
        )}
      </div>
    </DocumentShell>
  );
};

const QuantityTakeoffWrapper = ({ takeoffData, setTakeoffData }) => (
  <QSDrawingWorkspace initialTab="takeoff" takeoffData={takeoffData} setTakeoffData={setTakeoffData} />
);

const ApproximateQuantitiesWrapper = ({ takeoffData, setTakeoffData }) => (
  <QSDrawingWorkspace initialTab="sheet" takeoffData={takeoffData} setTakeoffData={setTakeoffData} />
);

const BOQWrapper = ({ takeoffData, setTakeoffData }) => (
  <QSDrawingWorkspace initialTab="boq" takeoffData={takeoffData} setTakeoffData={setTakeoffData} />
);

const DocumentViewerWrapper = () => {
  const navigate = useNavigate();
  return (
    <DocumentViewer
      onViewDiagram={() => {}}
      onGoToTakeoff={() => navigate("/quantity/manual/taking-off")}
      onGoToApproximate={() => navigate("/quantity/manual/approximate")}
      onGoToBOQ={() => navigate("/quantity/manual/boq")}
    />
  );
};

/* -------------------------------------------------------------------------- */
/*  Chat input                                                                */
/* -------------------------------------------------------------------------- */

const ChatInputWithLogic = ({
  input,
  setInput,
  handleSend,
  attachments,
  setAttachments,
  fileInputRef,
  handleFileSelect,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const textareaRef = useRef(null);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto"; // Reset height
      const scrollHeight = textareaRef.current.scrollHeight;
      // Cap at roughly 6 lines (approx 150px)
      textareaRef.current.style.height = Math.min(scrollHeight, 150) + "px";
    }
  }, [input]);

  const handleExpandToggle = () => setIsExpanded(!isExpanded);

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
      // Reset height manually
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    }
  };

  return (
    <>
      {/* Standard Input Bubble */}
      <div className="relative w-full transition-all duration-300">
        <div className="relative group">
          <div className="absolute -inset-0.5 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-2xl opacity-75 group-hover:opacity-100 transition duration-200 blur shadow-lg filter"></div>
          <div className="relative flex items-end bg-white dark:bg-[#0B132B] rounded-2xl shadow-xl overflow-hidden p-1">
            <div className="flex-1 min-h-[36px]">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask Fundi anything..."
                aria-label="Ask Fundi"
                className="w-full bg-transparent border-none focus:ring-0 px-4 py-1.5 text-gray-800 dark:text-white placeholder-gray-500 resize-none max-h-[150px] overflow-y-auto custom-scrollbar leading-relaxed"
                rows={1}
                style={{ minHeight: "36px" }}
              />
            </div>

            <div className="flex items-center pb-1 gap-1 pl-2">
              <button
                type="button"
                onClick={handleExpandToggle}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:text-blue-600 dark:hover:text-blue-600 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                title="Expand to fullscreen"
                aria-label="Expand query editor"
              >
                <Maximize2 size={18} />
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label="Attach files"
              >
                <Paperclip size={18} />
              </button>
              <button
                type="button"
                onClick={handleSend}
                className="inline-flex h-11 w-11 items-center justify-center bg-amber-500 text-slate-950 font-semibold rounded-xl hover:bg-amber-600 transition shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                aria-label="Send message"
              >
                <Send size={18} />
              </button>
            </div>
            <input type="file" ref={fileInputRef} accept={ACCEPTED_FILES.all} onChange={handleFileSelect} className="hidden" multiple />
          </div>
        </div>
        {attachments.length > 0 && (
          <div className="absolute top-full mt-2 left-0 bg-white dark:bg-[#111C38] p-2 rounded-lg shadow-lg flex gap-2 text-xs z-50">
            {attachments.length} file(s) attached
          </div>
        )}
      </div>

      {/* Expanded Fullscreen Input Modal */}
      {isExpanded && (
        <div className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white dark:bg-[#0B132B] w-full max-w-4xl h-[90dvh] sm:h-[80vh] rounded-2xl shadow-2xl border border-gray-200 dark:border-[#1E305C] flex flex-col overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="flex justify-between items-center p-4 border-b border-gray-200 dark:border-[#1E305C] bg-gray-50 dark:bg-gray-950">
              <h3 className="font-semibold text-gray-700 dark:text-gray-200">Detailed Query Editor</h3>
              <button
                type="button"
                onClick={handleExpandToggle}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label="Close detailed query editor"
              >
                <Minimize2 size={20} />
              </button>
            </div>
            <div className="flex-1 min-h-0 p-4">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                className="w-full h-full bg-transparent border-none focus:ring-0 text-gray-800 dark:text-white text-base sm:text-lg leading-relaxed resize-none p-0"
                placeholder="Type your detailed engineering query here..."
                aria-label="Detailed engineering query"
                autoFocus
              />
            </div>
            <div className="p-4 border-t border-gray-200 dark:border-[#1E305C] bg-gray-50 dark:bg-gray-950 flex flex-wrap justify-between items-center gap-2">
              <div className="text-xs text-gray-500">
                {attachments.length} attachment(s)
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`${action.base} ${action.secondary}`}
                >
                  <Paperclip size={18} /> Attach
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleSend();
                    handleExpandToggle();
                  }}
                  className={`${action.base} ${action.primary}`}
                >
                  <Send size={18} /> Send Query
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

/* -------------------------------------------------------------------------- */
/*  Application shell                                                         */
/* -------------------------------------------------------------------------- */

/**
 * AppLayout — the one and only application chrome.
 *
 * Layout contract (responsive):
 * - The header and footer are *in flow* (`shrink-0`) and the main region owns the
 *   scroll (`flex-1 min-h-0 overflow-y-auto`). Workflow pages therefore never
 *   hide content behind fixed bars, and canvases that need the full viewport can
 *   do so inside the main region.
 * - Phones: compact single-row header with menu / home / back / active tool /
 *   chat / settings. The text chat input lives in the chat sheet instead of
 *   consuming a second header row (that two-row header used to eat ~96px of a
 *   360px-wide screen).
 * - Tablets and desktops: the inline chat input is restored in the header.
 * - The active tool name is always visible, so the user knows where they are,
 *   and a back control returns to the tool's registered parent route.
 */
const IMMERSIVE_ROUTES = [
  "/structural",
  "/interop",
  "/drawing",
  "/visualise",
  "/surveying",
  "/quantity",
];

const AppLayout = ({ children, isDark, toggleTheme }) => {
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(false);
  const [rightSidebarOpen, setRightSidebarOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState(() => {
    try {
      return localStorage.getItem("fundi_workspace_mode") === "agentic" ? "agentic" : "ide";
    } catch {
      return "ide";
    }
  });
  const [isDesktopWorkspace, setIsDesktopWorkspace] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches
  );

  // Chat State
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState([]);
  const [attachments, setAttachments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [chatOpen, setChatOpen] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia("(min-width: 768px)").matches) return false;
    try {
      return localStorage.getItem("fundi_workspace_mode") === "agentic";
    } catch {
      return false;
    }
  });
  const fileInputRef = useRef(null);

  // Shared Takeoff State
  const [takeoffData, setTakeoffData] = useState([]);

  // AI Quality of Life Features
  const [thinkingTime, setThinkingTime] = useState(0);
  // null = not verified yet; true/false is set from real request outcomes so the
  // status badge never claims the service is online or offline without evidence.
  const [isAiLive, setIsAiLive] = useState(null);
  const [agentMode, setAgentMode] = useState(AGENT_MODES.DEVELOPMENT);
  const [agentTimeline, setAgentTimeline] = useState([]);
  const [artifacts, setArtifacts] = useState(() => loadArtifacts());
  const [activeArtifactId, setActiveArtifactId] = useState(null);
  const timerRef = useRef(null);

  const navigate = useNavigate();
  const location = useLocation();
  const nav = useNavigationController();
  const isHomePage = location.pathname === "/";
  const isImmersive = IMMERSIVE_ROUTES.some((r) => location.pathname.startsWith(r));
  const activeArtifact = useMemo(
    () => artifacts.find((artifact) => artifact.id === activeArtifactId) || null,
    [artifacts, activeArtifactId]
  );

  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const updateWorkspaceSize = () => setIsDesktopWorkspace(media.matches);
    updateWorkspaceSize();
    media.addEventListener("change", updateWorkspaceSize);
    return () => media.removeEventListener("change", updateWorkspaceSize);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("fundi_workspace_mode", workspaceMode);
    } catch {
      // Storage can be unavailable in private or embedded webviews.
    }
  }, [workspaceMode]);

  useEffect(() => {
    saveArtifacts(artifacts);
  }, [artifacts]);

  useEffect(() => {
    if (!leftSidebarOpen || !nav?.registerOverlay) return undefined;
    return nav.registerOverlay("left-sidebar", () => setLeftSidebarOpen(false), 2);
  }, [leftSidebarOpen, nav]);

  useEffect(() => {
    if (!rightSidebarOpen || !nav?.registerOverlay) return undefined;
    return nav.registerOverlay("right-sidebar", () => setRightSidebarOpen(false), 2);
  }, [rightSidebarOpen, nav]);

  useEffect(() => {
    if (!chatOpen || !nav?.registerOverlay) return undefined;
    return nav.registerOverlay("agent-workspace", () => setChatOpen(false), 1);
  }, [chatOpen, nav]);

  // Route metadata drives the header title, the back control and the document
  // title. Purely presentational — routes themselves are unchanged.
  const activeTool = useMemo(() => getToolMeta(location.pathname), [location.pathname]);
  const groupLabel = getGroupLabel(activeTool.group);

  useEffect(() => {
    document.title = `${activeTool.title} · Fundi Studio`;
  }, [activeTool.title]);

  // Minimal recent-tools history: records the tool route (path/title/group
  // only) in localStorage. No engineering inputs or results are stored.
  useEffect(() => {
    if (isHomePage) return;
    if (!activeTool?.path || activeTool.path === "/") return;
    rememberToolVisit({
      path: activeTool.path,
      title: activeTool.title,
      group: groupLabel,
    });
  }, [activeTool.path, activeTool.title, groupLabel, isHomePage]);

  const handleAddOrReviseArtifact = (record, targetId = null) => {
    if (targetId) {
      setArtifacts((prev) =>
        prev.map((a) =>
          a.id === targetId
            ? reviseArtifactRecord(a, { data: record.data, fileRef: record.fileRef })
            : a
        )
      );
      setActiveArtifactId(targetId);
      return;
    }
    setArtifacts((prev) => [...prev, record]);
    setActiveArtifactId(record.id);
  };

  const handleUpdateArtifactData = (artifactId, nextData) => {
    setArtifacts((prev) =>
      prev.map((a) => (a.id === artifactId ? { ...a, data: nextData } : a))
    );
  };

  const handleArtifactFormResult = ({ design, cad, parameters }) => {
    const record = createArtifactRecord({
      type: "cad",
      title: `Beam ${parameters.width_mm}×${parameters.depth_mm}mm Detail`,
      sourceTool: "cad_draw",
      data: { ...cad, parameters, design },
      fileRef: cad?.dxf_api_url,
    });
    handleAddOrReviseArtifact(record);
  };

  const selectWorkspaceMode = (mode) => {
    setWorkspaceMode(mode);
    setChatOpen(mode === "agentic");
  };

  const handleSend = async () => {
    if (!input.trim() && attachments.length === 0) return;

    const promptText = input.trim();
    setWorkspaceMode("agentic");
    setChatOpen(true);
    const userMessage = {
      text: promptText,
      user: true,
      attachments,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setAttachments([]);
    setLoading(true);
    setAgentTimeline([]);

    if (agentMode === AGENT_MODES.DEVELOPMENT) {
      try {
        const provider = getModelProvider(AGENT_MODES.DEVELOPMENT);
        const result = await provider.runTurn({
          prompt: promptText,
          artifacts,
          onTimelineStep: (step) => setAgentTimeline((prev) => [...prev, step]),
        });
        setMessages((prev) => [
          ...prev,
          { id: Date.now() + 1, text: result.reply, user: false, timestamp: new Date().toISOString() },
        ]);
        for (const act of result.actions || []) {
          if (act.type === "revise_artifact" && act.targetId) {
            handleAddOrReviseArtifact(act, act.targetId);
          } else if (act.artifactType) {
            const rec = createArtifactRecord({
              type: act.artifactType,
              title: act.title,
              sourceTool: act.sourceTool,
              data: act.data,
              fileRef: act.fileRef,
            });
            handleAddOrReviseArtifact(rec);
          }
        }
      } catch (err) {
        setMessages((prev) => [
          ...prev,
          { id: Date.now() + 1, text: `Agent error: ${err.message}`, user: false, timestamp: new Date().toISOString() },
        ]);
      } finally {
        setLoading(false);
      }
      return;
    }

    // Real Model Mode: preserve existing streaming endpoint
    const aiMessageId = Date.now() + 1;
    setMessages((prev) => [
      ...prev,
      {
        id: aiMessageId,
        text: "",
        user: false,
        timestamp: new Date().toISOString(),
      },
    ]);

    // Timer Logic for Thinking Time
    setThinkingTime(0);
    const startTime = Date.now();
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setThinkingTime(((Date.now() - startTime) / 1000).toFixed(1));
    }, 100);

    try {
      const imageAttachments = (userMessage.attachments || []).filter(
        (att) => att?.file && (!att.type || att.type.startsWith("image/"))
      );
      const images = await Promise.all(
        imageAttachments.map(
          (att) =>
            new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ""));
              reader.onerror = () => reject(reader.error || new Error("Failed to read image"));
              reader.readAsDataURL(att.file);
            })
        )
      );

      const payload = { text: userMessage.text };
      if (images.length > 0) {
        payload.images = images;
      }

      const response = await fetch(ASSISTANT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let accumulatedResponse = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });

        // Stop timer and confirm the service on the first chunk.
        if (accumulatedResponse === "") {
          clearInterval(timerRef.current);
          setIsAiLive(true);
        }

        accumulatedResponse += chunk;

        // Snapshot the text for this update so a deferred state update cannot
        // read a later chunk (also keeps the loop callback lint-clean).
        const currentChunkResult = accumulatedResponse;
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === aiMessageId ? { ...msg, text: currentChunkResult } : msg
          )
        );
      }

      if (!accumulatedResponse.trim()) {
        setIsAiLive(false);
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === aiMessageId
              ? {
                  ...msg,
                  text: "Fundi service returned no content.\n\nThe AI service responded without any analysis text, so no engineering result is available. Check the service logs, then try again.",
                }
              : msg
          )
        );
      }
      setLoading(false);
    } catch (err) {
      console.error("Fundi AI service error:", err);
      clearInterval(timerRef.current);
      setIsAiLive(false);
      // Never fabricate an engineering answer. Report the service failure
      // explicitly instead of the previous mock "analysis".
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === aiMessageId
            ? {
                ...msg,
                text:
                  "Fundi service unavailable.\n\n" +
                  `The assistant could not reach ${ASSISTANT_URL}. No engineering analysis was generated.\n\n` +
                  "This page resolves the backend from its own host, so check that the backend is " +
                  "running and reachable from this device (see the CAD/BIM workbench diagnostics for " +
                  "the exact start command). If the backend is up, this deployment may not mount the " +
                  "assistant route. The engineering modules remain usable while the assistant is offline.",
              }
            : msg
        )
      );
      setLoading(false);
    }
  };

  const handleFileSelect = (e) => {
    // Basic file handling logic reused
    const files = Array.from(e.target.files);
    const newAttachments = files.map((file) => ({
      id: Math.random().toString(36).substr(2, 9),
      name: file.name,
      type: file.type,
      url: URL.createObjectURL(file),
      file: file,
    }));
    setAttachments((prev) => [...prev, ...newAttachments]);
  };

  // Helper to render spacious two-row engineering composer
  const renderSearchInput = () => (
    <AgentComposer
      input={input}
      setInput={setInput}
      onSend={handleSend}
      attachments={attachments}
      setAttachments={setAttachments}
      isSending={loading}
      agentMode={agentMode}
      onAgentModeChange={setAgentMode}
    />
  );

  // Escape closes the topmost open drawer or the chat overlay.
  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key !== "Escape") return;
      if (chatOpen) {
        setChatOpen(false);
      } else if (rightSidebarOpen) {
        setRightSidebarOpen(false);
      } else if (leftSidebarOpen) {
        setLeftSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [chatOpen, rightSidebarOpen, leftSidebarOpen]);

  // Stop the thinking timer if the shell unmounts mid-stream.
  useEffect(() => () => clearInterval(timerRef.current), []);

  useSwipeSidebar({
    isOpen: leftSidebarOpen,
    onOpen: () => setLeftSidebarOpen(true),
    onClose: () => setLeftSidebarOpen(false),
  });

  const aiStatusMeta = {
    live: {
      badge: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
      dot: "bg-green-500 animate-pulse",
      label: "AI Live",
    },
    offline: {
      badge: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
      dot: "bg-red-500",
      label: "AI Offline",
    },
    connecting: {
      badge: "bg-amber-100 text-blue-600 dark:bg-amber-900/30 dark:text-blue-400",
      dot: "bg-amber-500 animate-pulse",
      label: "Connecting",
    },
    standby: {
      badge: "bg-gray-100 text-gray-600 dark:bg-[#111C38] dark:text-gray-300",
      dot: "bg-gray-400",
      label: "AI Standby",
    },
  };
  const aiStatus =
    loading ? "connecting" : isAiLive === true ? "live" : isAiLive === false ? "offline" : "standby";
  const { badge: aiBadgeClass, dot: aiDotClass, label: aiStatusLabel } = aiStatusMeta[aiStatus];

  return (
    <div
      className={`flex h-screen w-full flex-col overflow-hidden bg-gray-50 dark:bg-black transition-colors duration-300 ${
        isDark ? "dark" : ""
      } fundi-app-shell`}
      // `100dvh` accounts for mobile browser chrome; the inline style wins over
      // the `h-screen` fallback regardless of Tailwind's utility ordering.
      style={{ height: "100dvh" }}
      data-active-tool={activeTool.path}
    >
      {/* Keyboard skip link: visible only when focused. */}
      <a
        href="#fundi-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[110] focus:rounded-lg focus:bg-blue-600 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      {/* ---------------------------------------------------------------- header */}
      <header
        className={`relative z-40 shrink-0 ${
          isHomePage
            ? "bg-transparent"
            : "border-b border-gray-200 bg-white/95 backdrop-blur dark:border-[#1E305C] dark:bg-[#0B132B]/95"
        }`}
      >
        <div
          className={`flex items-center gap-1 px-2 sm:gap-2 sm:px-4 ${
            isImmersive ? "h-10 py-0 md:h-auto md:py-1.5" : "py-1.5"
          }`}
        >
          {/* Left: navigation cluster */}
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <button
              type="button"
              onClick={() => setLeftSidebarOpen(true)}
              className={`${action.icon} ${isImmersive ? "hidden md:inline-flex" : ""}`}
              aria-label="Open navigation and history"
              aria-expanded={leftSidebarOpen}
            >
              <Menu size={20} aria-hidden="true" />
            </button>

            {!isHomePage && (
              <button
                type="button"
                onClick={() => (nav ? nav.handleBack() : navigate(activeTool.parent || "/"))}
                className={action.icon}
                aria-label={`Back to ${nav?.previousEntry?.label || getToolMeta(activeTool.parent || "/").title}`}
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate("/")}
              className={`${action.icon} ${isHomePage ? "hidden sm:inline-flex" : ""} ${isImmersive ? "hidden md:inline-flex" : ""}`}
              aria-label="Go to home"
            >
              <House size={20} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => navigate("/")}
              className="hidden items-center pl-1 sm:inline-flex rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#08C8ED]"
              aria-label="Fundi Studio Home"
            >
              <BrandLogo variant="lockup" size={24} />
            </button>
          </div>

          {/* Middle: active tool identity */}
          <div className="min-w-0 flex-1 px-1">
            {!isHomePage && (
              <div className="min-w-0">
                <p className={`truncate font-bold leading-tight text-gray-900 dark:text-white ${isImmersive ? "text-[13px] font-semibold" : "text-[13px] sm:text-sm"}`}>
                  {activeTool.title}
                </p>
                <p className="hidden truncate text-[10px] leading-tight text-gray-500 dark:text-slate-400 sm:block">
                  {groupLabel}
                  {activeTool.standard ? ` · ${activeTool.standard}` : ""}
                </p>
              </div>
            )}
          </div>

          {/* Desktop work mode: keep the engineering view primary and dock chat beside it. */}
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <div
              className="hidden items-center rounded-lg border border-gray-200 bg-white p-0.5 dark:border-[#1E305C] dark:bg-[#0B132B] md:flex"
              role="group"
              aria-label="Workspace mode"
            >
              <button
                type="button"
                onClick={() => selectWorkspaceMode("ide")}
                aria-pressed={workspaceMode === "ide"}
                className={`min-h-8 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                  workspaceMode === "ide"
                    ? "bg-amber-500/10 text-blue-600 dark:text-blue-400"
                    : "text-gray-500 hover:bg-gray-50 dark:text-slate-400 dark:hover:bg-[#111C38]"
                }`}
              >
                IDE
              </button>
              <button
                type="button"
                onClick={() => selectWorkspaceMode("agentic")}
                aria-pressed={workspaceMode === "agentic"}
                className={`min-h-8 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                  workspaceMode === "agentic"
                    ? "bg-amber-500/10 text-blue-600 dark:text-blue-400"
                    : "text-gray-500 hover:bg-gray-50 dark:text-slate-400 dark:hover:bg-[#111C38]"
                }`}
              >
                Agentic
              </button>
            </div>

            <button
              type="button"
              onClick={() => setChatOpen(true)}
              className={`${action.icon} ${isImmersive ? "hidden" : "md:hidden"}`}
              aria-label="Open Fundi assistant"
            >
              <MessageSquare size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setRightSidebarOpen(true)}
              className={action.icon}
              aria-label="Open settings"
              aria-expanded={rightSidebarOpen}
            >
              <Settings size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <div
        className={`relative ${
          chatOpen && !(isDesktopWorkspace && workspaceMode === "agentic") ? "z-[100]" : "z-0"
        } flex min-h-0 flex-1 overflow-hidden`}
      >
        {/* Main engineering canvas stays visible while the assistant is docked. */}
        <main
          id="fundi-main"
          className="relative min-h-0 min-w-0 flex-1 overflow-y-auto"
          // Workflow pages own their own padding through the shared layout kit.
          // No `overflow-x-hidden` here on purpose: widening an unwrapped technical
          // table must never silently clip engineering data. Tables are wrapped in
          // the shared `TableScrollRegion` instead.
        >
          {isDesktopWorkspace && activeArtifact ? (
            <div className="flex h-full min-h-0 flex-col">
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 py-2.5 dark:border-[#1E305C] dark:bg-[#0B132B]">
                <div className="min-w-0">
                  <p className="text-[10px] font-mono font-semibold uppercase tracking-widest text-gray-500 dark:text-slate-400">
                    Workspace output
                  </p>
                  <h1 className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                    {activeArtifact.title}
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveArtifactId(null)}
                  className="shrink-0 rounded-md border border-gray-200 px-2.5 py-1.5 text-[11px] font-medium text-gray-600 hover:bg-gray-50 dark:border-[#1E305C] dark:text-slate-300 dark:hover:bg-[#111C38]"
                >
                  Back to {activeTool.title}
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                <ArtifactWorkspaceRenderer
                  artifact={activeArtifact}
                  isDark={isDark}
                  onUpdateArtifact={handleUpdateArtifactData}
                  onSubmitFormResult={handleArtifactFormResult}
                />
              </div>
            </div>
          ) : (
            /* Takeoff bridge preserves the shared quantity state for routes. */
            <TakeoffBridgeProvider items={takeoffData} setItems={setTakeoffData}>
              <Suspense fallback={<WorkspaceSuspenseFallback title="Engineering Workspace" />}>
          <Routes>
          <Route path="/" element={<ChatPage isDark={isDark} renderSearch={renderSearchInput} />} />
          <Route path="/templates" element={<TemplateLibrary isDark={isDark} />} />
          <Route path="/system-check" element={<SystemCheckPage isDark={isDark} />} />
          <Route path="/surveying" element={<SurveyingApp isDark={isDark} />} />
          <Route path="/surveying/geoid-model" element={<GNSSModuleDemo isDark={isDark} />} />
          <Route path="/surveying/road-railway" element={<RouteSurveyingModule isDark={isDark} />} />
          <Route path="/surveying/utilities" element={<UtilitiesInfrastructureModule isDark={isDark} />} />
          <Route path="/surveying/earthworks" element={<EarthworksQSModule isDark={isDark} />} />
          <Route path="/surveying/setting-out" element={<SurveyingDashboard isDark={isDark} />} />
          <Route path="/surveying/contouring" element={<TerrainModeler isDark={isDark} />} />
          <Route path="/surveying/site" element={<SiteWorkspace isDark={isDark} />} />
          <Route path="/surveying/monitoring" element={<MonitoringDashboard isDark={isDark} />} />
          <Route path="/surveying/hydrographic" element={<HydrographicDashboard />} />
          <Route path="/surveying/soil-mechanics" element={<SoilMechanicsModule isDark={isDark} />} />
          <Route path="/surveying/*" element={<FundiStudioShell isDark={isDark} />} />
          <Route path="/drawing" element={<Universal2D isDark={isDark} />} />
          <Route path="/drawing/roads" element={<RoadApp isDark={isDark} />} />
          <Route path="/drawing/columns_beams" element={<ColumnsBeamsApp isDark={isDark} />} />
          <Route path="/drawing/roof_structure" element={<RoofStructureApp isDark={isDark} />} />
          <Route path="/drawing/slabs" element={<SlabModule isDark={isDark} />} />
          <Route path="/drawing/dimensions" element={<DimensionsApp />} />
          <Route path="/drawing/materials" element={<MaterialsApp />} />
          <Route path="/drawing/electrical" element={<ElectricalApp isDark={isDark} />} />
          <Route path="/drawing/plumbing" element={<PlumbingApp isDark={isDark} />} />
          <Route path="/drawing/*" element={<FundiStudioShell isDark={isDark} />} />
          <Route path="/visualise" element={<BIM3DViewport isDark={isDark} />} />
          <Route path="/interop/cad-bim" element={<FundiStudioShell isDark={isDark} />} />
          <Route path="/interop/*" element={<FundiStudioShell isDark={isDark} />} />
          <Route path="/structural/manual/beam" element={<StructuralEngineeeringSuite isDark={isDark} />} />
          <Route path="/structural/manual/column" element={<Columnmain isDark={isDark} />} />
          <Route path="/structural/manual/stairs" element={<StairDesignerApp isDark={isDark} />} />
          <Route path="/structural/manual/retaining" element={<MainRetainingApp isDark={isDark} />} />
          <Route path="/structural/manual/foundation" element={<FoundationMainApp isDark={isDark} />} />
          <Route path="/structural/manual/wall" element={<WallDesignCalculator isDark={isDark} />} />
          <Route path="/structural/manual/slabs" element={<MainSlabApp isDark={isDark} />} />
          <Route path="/structural/manual/steel" element={<SteelDesignApp isDark={isDark} />} />
          <Route path="/structural/automatic/bolt_connections" element={<BoltedConnectionsModule isDark={isDark} />} />
          <Route path="/structural/automatic/weld_connections" element={<WeldedConnectionsModule isDark={isDark} />} />
          <Route path="/structural/manual/eurocode_structural_app" element={<FramedStructureComponent isDark={isDark} />} />
          <Route path="/structural/manual/Timber_design" element={<TimberUI isDark={isDark} />} />
          <Route path="/structural/manual/Masonry_design" element={<MasonryUI isDark={isDark} />} />
          <Route path="/structural/*" element={<FundiStudioShell isDark={isDark} />} />
          <Route
            path="/quantity/manual/taking-off"
            element={<QuantityTakeoffWrapper takeoffData={takeoffData} setTakeoffData={setTakeoffData} />}
          />
          <Route
            path="/quantity/manual/approximate"
            element={<ApproximateQuantitiesWrapper takeoffData={takeoffData} setTakeoffData={setTakeoffData} />}
          />
          <Route path="/quantity/manual/boq" element={<BOQWrapper takeoffData={takeoffData} setTakeoffData={setTakeoffData} />} />
          <Route path="/quantity/manual/documents" element={<DocumentViewerWrapper />} />

          {/* // Taking Off ///////////////*/}
          <Route path="/quantity/manual/drainage-taking-off" element={<DrainageComponenet isDark={isDark} />} />
          <Route path="/quantity/manual/roof-taking-off" element={<RoofComponent isDark={isDark} />} />
          <Route path="/quantity/manual/external-taking-off" element={<ExternalWorksComponent isDark={isDark} />} />
          <Route path="/quantity/manual/septic-taking-off" element={<SepticTakeoffApp isDark={isDark} />} />
          <Route path="/quantity/manual/swimming-pool-taking-off" element={<SwimmingPoolTakeoffApp isDark={isDark} />} />
          <Route path="/quantity/manual/basement-taking-off" element={<BasementTakeoffApp isDark={isDark} />} />
          <Route path="/quantity/manual/rcc-superstructure" element={<RCCSuperstructureApp isDark={isDark} />} />
          <Route path="/quantity/manual/door_window" element={<DoorWindowTakeoff isDark={isDark} />} />
          <Route path="/quantity/manual/internal_finishes" element={<InternalFinishesTakeoff isDark={isDark} />} />
          <Route path="/quantity/manual/electrical_plumbing" element={<ElectricalPlumbingTakeoff isDark={isDark} />} />
          <Route path="/quantity/manual/superstructure-takeoff" element={<SuperstructureTakeoffApp isDark={isDark} />} />
          <Route path="/quantity/manual/Underground_tank" element={<UnderGroundTankComponent isDark={isDark} />} />
          <Route path="/quantity/manual/substructure_works" element={<SubstructureTakeoffApp isDark={isDark} />} />
          <Route path="/quantity/manual/staircase_takeoff" element={<StaircaseTakeoffApp isDark={isDark} />} />
          {/* // Taking Off ///////////////*/}

          <Route path="/quantity/*" element={<FundiStudioShell isDark={isDark} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
              </Suspense>
            </TakeoffBridgeProvider>
          )}
        </main>

        <AgentWorkspaceShell
          open={chatOpen}
          onClose={() => {
            setChatOpen(false);
            if (isDesktopWorkspace) setWorkspaceMode("ide");
          }}
          messages={messages}
          timeline={agentTimeline}
          artifacts={artifacts}
          activeArtifactId={activeArtifactId}
          onSelectArtifact={setActiveArtifactId}
          onUpdateArtifactData={handleUpdateArtifactData}
          onSubmitFormResult={handleArtifactFormResult}
          input={input}
          setInput={setInput}
          onSend={handleSend}
          attachments={attachments}
          setAttachments={setAttachments}
          isSending={loading}
          agentMode={agentMode}
          onAgentModeChange={setAgentMode}
          isDark={isDark}
          dockedOnDesktop={isDesktopWorkspace && workspaceMode === "agentic"}
          renderArtifactInMain={isDesktopWorkspace}
        />
      </div>

      {/* ---------------------------------------------------------- mobile bottom nav */}
      <MobileBottomNav
        onOpenSettings={() => setRightSidebarOpen(true)}
        onOpenSidebar={() => setLeftSidebarOpen(true)}
        isImmersive={isImmersive}
      />

      {/* ---------------------------------------------------------- footer (desktop) */}
      {!isImmersive && (
        <footer className="relative z-30 hidden md:block shrink-0 border-t border-gray-200 bg-white/90 px-3 py-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] text-[10px] text-gray-500 dark:border-[#1E305C] dark:bg-[#061633]/95 dark:text-[#AFC2DF] sm:px-4">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium">
              Fundi Studio · <span className="tracking-wider uppercase">Precision at Speed.</span>
            </span>
            <span className="hidden sm:inline tracking-wider uppercase text-gray-400 dark:text-[#AFC2DF]/80">
              Design · Analyse · Build
            </span>
          </div>
        </footer>
      )}

      {/* Sidebars - Moved to Root for better z-index handling */}
      <Sidebar isOpen={leftSidebarOpen} onClose={() => setLeftSidebarOpen(false)} isDark={isDark} />

      <RightSidebar
        isOpen={rightSidebarOpen}
        toggleTheme={toggleTheme}
        onClose={() => setRightSidebarOpen(false)}
        isDark={isDark}
      />
    </div>
  );
};

// Main App Component with Providers
const EngineeringApp = () => {
  const [isDark, setIsDark] = useState(() => {
    try {
      const savedTheme = localStorage.getItem("fundi_theme");
      return savedTheme === null ? true : savedTheme === "dark";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const mode = isDark ? "dark" : "light";
    const root = document.documentElement;
    const body = document.body;
    root.setAttribute("data-theme", mode);
    root.classList.toggle("dark", isDark);
    body.classList.toggle("dark", isDark);
    root.classList.toggle("light", !isDark);
    body.classList.toggle("light", !isDark);
    try {
      localStorage.setItem("fundi_theme", mode);
    } catch {
      /* noop */
    }
  }, [isDark]);

  const toggleTheme = () => setIsDark((prev) => !prev);

  return (
    <Router>
      <NavigationProvider>
        <AppLayout isDark={isDark} toggleTheme={toggleTheme}>
          {/* Routes are handled inside AppLayout to access renderSearchInput */}
        </AppLayout>
      </NavigationProvider>
    </Router>
  );
};

export default EngineeringApp;
