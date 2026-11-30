import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, Grid, Scissors, Loader2, AlertTriangle } from 'lucide-react';
import * as OBC from '../interop/compat/thatOpenComponents';
import { useBIMViewer } from './useBIMViewer';

/**
 * Full-screen Three.js BIM Viewport powered by ThatOpen Components 3.3.3.
 */
export default function BIMViewer({ onModelLoaded }) {
  const containerRef = useRef(null);
  const fileInputRef = useRef(null);
  const clipperRef = useRef(null);

  const { world, components, fragments, loadIFC, isLoading, loadError } = useBIMViewer(containerRef);
  const [wireframe, setWireframe] = useState(false);
  const [sectionEnabled, setSectionEnabled] = useState(false);

  useEffect(() => {
    if (!components || !world) return undefined;
    try {
      const clipper = components.get(OBC.Clipper);
      clipper.setup({ world });
      clipper.enabled = false;
      clipperRef.current = clipper;
    } catch {
      clipperRef.current = null;
    }
    return () => {
      clipperRef.current = null;
    };
  }, [components, world]);

  const handleToggleWireframe = () => {
    const next = !wireframe;
    setWireframe(next);
    if (!world?.scene?.three) return;
    world.scene.three.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if ('wireframe' in m) {
            m.wireframe = next;
            m.needsUpdate = true;
          }
        }
      }
    });
  };

  const handleToggleSection = () => {
    const next = !sectionEnabled;
    setSectionEnabled(next);
    const clipper = clipperRef.current;
    if (!clipper) return;
    clipper.enabled = next;
    if (next && typeof clipper.create === 'function' && world) {
      clipper.create(world);
    } else if (!next && typeof clipper.deleteAll === 'function') {
      clipper.deleteAll();
    }
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const model = await loadIFC(file, file.name);
    if (model && onModelLoaded) {
      onModelLoaded({ model, fragments });
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col bg-[#070D1E] text-white overflow-hidden">
      <div className="z-10 flex items-center justify-between border-b border-[#1E305C] bg-[#0B132B] px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700"
          >
            <FolderOpen size={14} />
            <span>Load IFC</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".ifc"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            onClick={handleToggleWireframe}
            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 font-medium ${
              wireframe
                ? 'border-blue-500 bg-blue-600/20 text-blue-300'
                : 'border-[#1E305C] bg-[#111C38] text-slate-300 hover:bg-[#162344]'
            }`}
          >
            <Grid size={14} />
            <span>Wireframe</span>
          </button>
          <button
            type="button"
            onClick={handleToggleSection}
            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 font-medium ${
              sectionEnabled
                ? 'border-blue-500 bg-blue-600/20 text-blue-300'
                : 'border-[#1E305C] bg-[#111C38] text-slate-300 hover:bg-[#162344]'
            }`}
          >
            <Scissors size={14} />
            <span>Section Plane</span>
          </button>
        </div>
        <span className="text-[11px] text-slate-400">ThatOpen BIM 3.3.3</span>
      </div>

      {loadError && (
        <div className="z-10 flex items-center gap-2 border-b border-red-800 bg-red-950/80 px-3 py-2 text-xs text-red-200">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      <div className="relative flex-1 min-h-0 w-full">
        <div ref={containerRef} className="h-full w-full" />
        {isLoading && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#070D1E]/75 backdrop-blur-sm">
            <Loader2 size={28} className="animate-spin text-blue-400" />
            <span className="text-xs font-medium text-slate-200">Loading IFC model…</span>
          </div>
        )}
      </div>
    </div>
  );
}
