import React, { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Sparkles,
  LayoutGrid,
  Building2,
  FileSpreadsheet,
  MoreHorizontal,
  Ruler,
  Box,
  Compass,
  Zap,
  Droplets,
  Settings,
  Menu,
  X,
} from "lucide-react";

const PRIMARY_TABS = [
  { id: "ai", label: "Fundi AI", path: "/", icon: Sparkles, match: (p) => p === "/" },
  { id: "templates", label: "Templates", path: "/templates", icon: LayoutGrid, match: (p) => p.startsWith("/templates") },
  { id: "structural", label: "Structural", path: "/structural/workspace", icon: Building2, match: (p) => p.startsWith("/structural") },
  { id: "boq", label: "BOQ", path: "/quantity/manual/boq", icon: FileSpreadsheet, match: (p) => p.startsWith("/quantity") },
];

const MORE_ITEMS = [
  { label: "CAD / BIM / IFC", path: "/interop/cad-bim", icon: Box },
  { label: "2D CAD (MLightCAD)", path: "/drawing", icon: Ruler },
  { label: "Surveying & Soil", path: "/surveying", icon: Compass },
  { label: "ElectricalCAD", path: "/drawing/electrical", icon: Zap },
  { label: "Plumbing", path: "/drawing/plumbing", icon: Droplets },
];

export default function MobileBottomNav({ onOpenSettings, onOpenSidebar, isImmersive = false }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);

  const isPrimaryMatch = PRIMARY_TABS.some((t) => t.match(pathname));

  return (
    <>
      {moreOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs md:hidden"
          onClick={() => setMoreOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="More navigation options"
        >
          <div
            className="absolute bottom-[calc(3.5rem+env(safe-area-inset-bottom))] left-2 right-2 rounded-2xl border border-gray-200 bg-white p-3 shadow-2xl dark:border-[#1E305C] dark:bg-[#0B132B]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400">
                More Workspaces &amp; Tools
              </span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 dark:text-slate-400 dark:hover:bg-[#162344]"
                aria-label="Close more menu"
              >
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {MORE_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.path;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => {
                      navigate(item.path);
                      setMoreOpen(false);
                    }}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-colors ${
                      active
                        ? "border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300"
                        : "border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-slate-200"
                    }`}
                  >
                    <Icon size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenSidebar?.();
                }}
                className="flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-slate-200"
              >
                <Menu size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />
                <span className="truncate">All Modules &amp; History</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenSettings?.();
                }}
                className="col-span-2 flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs font-medium text-gray-700 hover:bg-gray-100 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-slate-200"
              >
                <Settings size={15} className="text-blue-600 dark:text-blue-400" />
                <span>Account, Theme &amp; Backend Settings</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <nav
        aria-label="Mobile primary navigation"
        className="relative z-40 shrink-0 border-t border-gray-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-[#1E305C] dark:bg-[#0B132B]/95 md:hidden"
      >
        <div className={`grid grid-cols-5 ${isImmersive ? "h-[52px]" : "h-14"}`}>
          {PRIMARY_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.match(pathname);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate(tab.path);
                }}
                className={`flex flex-col items-center justify-center gap-0.5 px-1 font-medium transition-colors ${
                  isImmersive ? "text-[9px]" : "text-[10px]"
                } ${
                  active
                    ? "text-blue-600 dark:text-blue-400"
                    : "text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-white"
                }`}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={isImmersive ? 16 : 18} strokeWidth={active ? 2.25 : 1.75} />
                <span className="truncate max-w-full">{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex flex-col items-center justify-center gap-0.5 px-1 font-medium transition-colors ${
              isImmersive ? "text-[9px]" : "text-[10px]"
            } ${
              moreOpen || !isPrimaryMatch
                ? "text-blue-600 dark:text-blue-400"
                : "text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-white"
            }`}
            aria-expanded={moreOpen}
          >
            <MoreHorizontal size={isImmersive ? 16 : 18} />
            <span>More</span>
          </button>
        </div>
      </nav>
    </>
  );
}
