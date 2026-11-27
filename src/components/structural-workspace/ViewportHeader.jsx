/**
 * Fundi Studio — Viewport Header Controls
 * Strictly <= 100 lines per code modularity rule.
 */
import React from 'react';
import { Box, Layout, Activity, PencilRuler, Maximize2, Minimize2, Eye, Grid3x3 } from 'lucide-react';
import { VIEW_MODES } from './types';

export default function ViewportHeader({
  viewMode,
  onViewChange,
  showGrid,
  onToggleGrid,
  isFullScreen,
  onToggleFullScreen,
}) {
  const views = [
    { id: VIEW_MODES.VIEW_3D, label: '3D Frame', icon: Box },
    { id: VIEW_MODES.VIEW_2D, label: '2D Plan', icon: Layout },
    { id: VIEW_MODES.WIREFRAME, label: 'Wireframe Analysis', icon: Activity },
    { id: VIEW_MODES.CAD, label: 'CAD Drafting', icon: PencilRuler },
  ];

  return (
    <div className="flex h-10 w-full items-center justify-between border-b border-gray-200 bg-white px-2 dark:border-[#1E305C] dark:bg-[#0B132B] select-none">
      <div className="flex items-center gap-1">
        {views.map((v) => {
          const Icon = v.icon;
          const isActive = viewMode === v.id;
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => onViewChange(v.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-amber-500/10 text-amber-500 font-semibold dark:bg-[#111C38] dark:text-amber-400'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Icon size={14} className={isActive ? 'text-amber-500' : 'text-gray-400'} />
              <span className="hidden sm:inline">{v.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onToggleGrid}
          className={`flex items-center gap-1 px-2 py-1 rounded text-xs ${
            showGrid ? 'text-amber-500 bg-amber-500/10 dark:bg-[#111C38]' : 'text-gray-500 hover:bg-gray-100'
          }`}
          title="Toggle Grid & Axes"
        >
          <Grid3x3 size={13} />
          <span className="hidden md:inline">Grid</span>
        </button>
        <button
          type="button"
          onClick={onToggleFullScreen}
          className="p-1.5 text-gray-500 hover:text-gray-900 dark:text-slate-400"
          title={isFullScreen ? 'Exit Full Screen' : 'Full Screen Viewport'}
        >
          {isFullScreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>
    </div>
  );
}
