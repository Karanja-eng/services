import React, { useEffect, useState } from 'react';
import { useElectricalStore } from './stores/electricalStore';
import FloatingPalette from '../FloatingPalette';
import ElectricalPaletteContent from './ui/ElectricalSidebar';
import ElectricalPropertiesContent from './ui/PropertiesPanel';
import Electrical2DView from './components/2D/Electrical2DView';
import Electrical3DView from './components/3D/Electrical3DView';
import DrawingImportScreen from '../interop/DrawingImportScreen';

export default function ElectricalApp({ isDark }) {
  const { viewMode, setViewMode, loadMockData } = useElectricalStore();
  const [showLibrary, setShowLibrary] = useState(true);
  const [showProperties, setShowProperties] = useState(true);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => { loadMockData(); }, [loadMockData]);

  const handleImportElectrical = ({ result }) => {
    const nextElements = {};
    (result?.devices || []).forEach((d) => {
      const isLight = d.kind.includes('luminaire');
      const isSwitch = d.kind.includes('switch');
      nextElements[d.id] = {
        id: d.id,
        elementType: isLight ? 'light' : isSwitch ? 'switch' : 'socket',
        subType: d.kind,
        position: { x: d.position[0] * 100, y: isLight ? 2.8 : 0.45, z: d.position[1] * 100 },
        rotation: 0,
        config: { loadVa: d.load_va, roomLabel: d.room_label, rule: d.rule },
        system: isLight ? 'lighting' : 'power',
        circuitRef: (result?.circuits || []).find((c) => c.device_ids.includes(d.id))?.id || 'C1',
      };
    });
    const nextCircuits = {};
    (result?.circuits || []).forEach((c) => {
      nextCircuits[c.id] = {
        ref: c.id,
        mcbRating: c.breaker_a,
        cableSize: c.kind === 'lighting' ? 1.5 : 2.5,
        rcdProtected: c.kind === 'power',
        elements: c.device_ids,
      };
    });
    if (Object.keys(nextElements).length > 0) {
      useElectricalStore.setState({ elements: nextElements, circuits: nextCircuits });
    }
  };

  return (
    <div className={`relative w-full h-screen overflow-hidden ${isDark ? 'dark bg-gray-950' : 'bg-gray-100'}`}>

      {/* ── Top toolbar ──────────────────────────────────── */}
      <div className="absolute top-0 left-0 right-0 h-14 bg-white/80 dark:bg-[#0B132B]/80
        backdrop-blur-md border-b border-gray-200/60 dark:border-[#1E305C]/60
        z-40 flex items-center px-4 justify-between shadow-sm">

        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-amber-500 flex items-center justify-center text-white font-black text-sm shadow">⚡</div>
          <div>
            <h1 className="text-sm font-bold text-gray-900 dark:text-white tracking-tight">ElectricalCAD</h1>
            <p className="text-[10px] text-gray-400">BS 7671 · IEC 60364 · EPRA 2025</p>
          </div>
        </div>

        {/* View toggle */}
        <div className="flex bg-gray-100 dark:bg-[#111C38] p-1 rounded-xl shadow-inner">
          {['2D', '3D'].map(mode => (
            <button key={mode}
              onClick={() => setViewMode(mode)}
              className={`px-5 py-1.5 text-xs font-bold rounded-lg transition-all ${
                viewMode === mode
                  ? 'bg-white dark:bg-[#0D1730] shadow text-amber-500'
                  : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
              }`}
            >{mode === '2D' ? '2D Plan' : '3D View'}</button>
          ))}
        </div>

        <div className="flex gap-2 items-center">
          <button
            onClick={() => setShowLibrary(!showLibrary)}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
              showLibrary
                ? 'bg-amber-500 text-slate-950 font-semibold shadow'
                : 'text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-[#1E305C] hover:bg-gray-50 dark:hover:bg-gray-850'
            }`}
          >
            ELECTRICAL LIBRARY
          </button>
          <button
            onClick={() => setShowProperties(!showProperties)}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
              showProperties
                ? 'bg-amber-500 text-slate-950 font-semibold shadow'
                : 'text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-[#1E305C] hover:bg-gray-50 dark:hover:bg-gray-850'
            }`}
          >
            PROPERTIES
          </button>
          <div className="w-px h-6 bg-gray-200 dark:bg-[#111C38] mx-1" />
          <button
            onClick={() => setImportOpen(true)}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg shadow"
          >
            Import Plan (NFE)
          </button>
          <button className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg shadow">
            Generate Schedule
          </button>
          <button className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg shadow">
            Check Compliance
          </button>
        </div>
      </div>

      {/* ── Full-bleed viewport ───────────────────────────── */}
      <div className="absolute inset-0 pt-14">
        {viewMode === '2D' ? <Electrical2DView /> : <Electrical3DView />}
      </div>

      {/* ── Floating Palette (left) ───────────────────────── */}
      {showLibrary && (
        <FloatingPalette
          title="Electrical Library"
          onClose={() => setShowLibrary(false)}
          width={258}
        >
          <ElectricalPaletteContent />
        </FloatingPalette>
      )}

      {/* ── Floating Properties Panel (right) ────────────── */}
      {showProperties && (
        <FloatingPalette
          title="Properties"
          onClose={() => setShowProperties(false)}
          width={280}
        >
          <ElectricalPropertiesContent />
        </FloatingPalette>
      )}

      {/* ── Status bar ───────────────────────────────────── */}
      <div className="absolute bottom-0 left-0 right-0 h-7 z-40
        bg-white/70 dark:bg-[#0B132B]/70 backdrop-blur-sm
        border-t border-gray-200/60 dark:border-[#1E305C]/60
        flex items-center px-4 justify-between text-[10px] text-gray-500">
        <div className="flex gap-4">
          <span>View: {viewMode}</span>
          <span>240V / 50Hz — Kenya/UK</span>
        </div>
        <span>Electrical Compliance Engine</span>
      </div>

      <DrawingImportScreen
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        mode="electrical"
        onImport={handleImportElectrical}
      />
    </div>
  );
}
