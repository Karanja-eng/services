import React, { useRef } from 'react';
import { FolderOpen, ZoomIn, ZoomOut, Maximize2, Download, AlertTriangle } from 'lucide-react';
import { useMLightCAD } from './useMLightCAD';
import { getAcceptForContext } from '../../utils/uploadConfig';

/**
 * MLightCAD 2D DWG/DXF Viewport with zoom, fit, and SVG export controls.
 */
export default function CADViewer({ initialFile = null }) {
  const containerRef = useRef(null);
  const fileInputRef = useRef(null);

  const { openFile, zoomIn, zoomOut, fitToView, exportSVG, isReady, initError } = useMLightCAD(
    containerRef,
    initialFile
  );

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await openFile(file, file.name);
  };

  const handleExportSvg = () => {
    const svg = exportSVG();
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'drawing.svg';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="relative flex h-full w-full flex-col bg-[#070D1E] text-white overflow-hidden">
      <div className="z-10 flex items-center justify-between border-b border-[#1E305C] bg-[#0B132B] px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!isReady}
            className="inline-flex items-center gap-1.5 rounded bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <FolderOpen size={14} />
            <span>Open DWG/DXF</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={getAcceptForContext('bim_import')}
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            onClick={zoomIn}
            disabled={!isReady}
            className="inline-flex items-center gap-1 rounded border border-[#1E305C] bg-[#111C38] px-2 py-1.5 text-slate-200 hover:bg-[#162344] disabled:opacity-50"
            title="Zoom In"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            onClick={zoomOut}
            disabled={!isReady}
            className="inline-flex items-center gap-1 rounded border border-[#1E305C] bg-[#111C38] px-2 py-1.5 text-slate-200 hover:bg-[#162344] disabled:opacity-50"
            title="Zoom Out"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            onClick={fitToView}
            disabled={!isReady}
            className="inline-flex items-center gap-1 rounded border border-[#1E305C] bg-[#111C38] px-2.5 py-1.5 text-slate-200 hover:bg-[#162344] disabled:opacity-50"
          >
            <Maximize2 size={14} />
            <span>Fit View</span>
          </button>
          <button
            type="button"
            onClick={handleExportSvg}
            disabled={!isReady}
            className="inline-flex items-center gap-1 rounded border border-[#1E305C] bg-[#111C38] px-2.5 py-1.5 text-slate-200 hover:bg-[#162344] disabled:opacity-50"
          >
            <Download size={14} />
            <span>Export SVG</span>
          </button>
        </div>
        <span className="text-[11px] text-slate-400">MLightCAD 1.7.5</span>
      </div>

      {initError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-amber-300">
          <AlertTriangle size={24} className="text-amber-400" />
          <div className="font-semibold">CAD Viewer Unavailable</div>
          <p className="max-w-md text-slate-400">{initError}</p>
        </div>
      ) : (
        <div ref={containerRef} className="flex-1 min-h-0 w-full" />
      )}
    </div>
  );
}
