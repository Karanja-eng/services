import React, { useRef, useState } from 'react';
import { Upload, X, Loader2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useBIMContext } from '../../context/BIMViewerContext';
import { useMLightCAD } from './useMLightCAD';
import { useLibreDWG } from './useLibreDWG';
import { mapEntitiesToCanonical } from './DrawingIntelligenceBridge';
import { getAcceptForContext } from '../../utils/uploadConfig';

/**
 * Dual-tab modal for opening IFC (ThatOpen) and DWG/DXF (LibreDWG + MLightCAD)
 * files and forwarding the resulting canonical model to `onCanonicalReady`.
 */
export default function FileOpenModal({ isOpen, onClose, onCanonicalReady, bimContext = null }) {
  const [activeTab, setActiveTab] = useState('ifc'); // 'ifc' | 'dwg'
  const [statusMessage, setStatusMessage] = useState('');

  const bimHostRef = useRef(null);
  const cadHostRef = useRef(null);

  const sharedBim = useBIMContext();
  const loadIFC = bimContext?.loadIFC || sharedBim.loadIFC;
  const ifcLoading = bimContext?.isLoading ?? sharedBim.isLoading;
  const ifcError = bimContext?.loadError ?? sharedBim.loadError;

  const { openFile } = useMLightCAD(cadHostRef);
  const { parseDWG, parseError, isParsing } = useLibreDWG();

  if (!isOpen) return null;

  const handleIfcDrop = async (file) => {
    if (!file) return;
    setStatusMessage(`Loading ${file.name}…`);
    const model = await loadIFC(file, file.name);
    if (model) {
      setStatusMessage(`Loaded ${file.name}`);
    }
  };

  const handleDwgDrop = async (file) => {
    if (!file) return;
    setStatusMessage(`Parsing and opening ${file.name}…`);
    const [parsedEntities] = await Promise.all([parseDWG(file), openFile(file, file.name)]);
    const canonical = mapEntitiesToCanonical(parsedEntities);
    setStatusMessage(`Extracted ${canonical.elements.length} canonical element(s).`);
    if (onCanonicalReady) {
      onCanonicalReady(canonical);
    }
  };

  const busy = ifcLoading || isParsing;
  const error = activeTab === 'ifc' ? ifcError : parseError;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-xl border border-[#1E305C] bg-[#0B132B] text-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#1E305C] px-4 py-3">
          <h2 className="text-sm font-bold">Open Engineering File</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X size={16} />
          </button>
        </div>

        <div className="flex border-b border-[#1E305C] bg-[#070D1E] text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('ifc')}
            className={`flex-1 py-2.5 ${activeTab === 'ifc' ? 'border-b-2 border-blue-500 text-blue-400' : 'text-slate-400'}`}
          >
            IFC
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dwg')}
            className={`flex-1 py-2.5 ${activeTab === 'dwg' ? 'border-b-2 border-blue-500 text-blue-400' : 'text-slate-400'}`}
          >
            DWG/DXF
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const dropped = e.dataTransfer.files?.[0];
              if (activeTab === 'ifc') handleIfcDrop(dropped);
              else handleDwgDrop(dropped);
            }}
            className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#2A3F73] bg-[#111C38]/50 p-8 cursor-pointer hover:border-blue-500 transition"
          >
            {busy ? (
              <Loader2 size={28} className="animate-spin text-blue-400 mb-2" />
            ) : (
              <Upload size={28} className="text-blue-400 mb-2" />
            )}
            <span className="font-semibold">
              {activeTab === 'ifc' ? 'Drop .ifc file or click to browse' : 'Drop .dwg or .dxf file or click to browse'}
            </span>
            <input
              type="file"
              accept={getAcceptForContext('bim_import')}
              className="hidden"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (activeTab === 'ifc') handleIfcDrop(file);
                else handleDwgDrop(file);
              }}
            />
          </label>

          {statusMessage && !error && (
            <div className="flex items-center gap-2 rounded bg-blue-600/15 px-3 py-2 text-blue-300">
              <CheckCircle2 size={14} />
              <span>{statusMessage}</span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded bg-red-950/70 border border-red-800 px-3 py-2 text-red-200">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="hidden">
            <div ref={bimHostRef} />
            <div ref={cadHostRef} />
          </div>
        </div>
      </div>
    </div>
  );
}
