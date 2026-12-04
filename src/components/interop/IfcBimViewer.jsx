// src/components/interop/IfcBimViewer.jsx
//
// Browser-side IFC validation & property extraction via web-ifc (WASM).
// Renders into the single shared ThatOpen world from BIMViewerContext — no
// separate WebGLRenderer is created.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IfcAPI, isAvailable, IFC_WASM_PATH, IFC_WASM_PATH_ABSOLUTE, webIfcStatus } from './compat/webIfc';
import { useBIMContext } from '../../context/BIMViewerContext';
import { PanelRight, X } from 'lucide-react';

const WASM_PATH = IFC_WASM_PATH || `${process.env.PUBLIC_URL || ''}/web-ifc/`;
const ENGINE = webIfcStatus();

function classOf(api, modelID, expressID) {
  try {
    const line = api.GetLine(modelID, expressID);
    return line?.constructor?.name || line?.type || 'IfcProduct';
  } catch {
    return 'IfcProduct';
  }
}

function globalIdOf(api, modelID, expressID) {
  try {
    const line = api.GetLine(modelID, expressID);
    const value = line?.GlobalId;
    return typeof value === 'string' ? value : value?.value ?? null;
  } catch {
    return null;
  }
}

function propertyOf(api, modelID, expressID, name) {
  try {
    const line = api.GetLine(modelID, expressID);
    const value = line?.[name];
    if (value === undefined || value === null) return null;
    return typeof value === 'object' ? value.value ?? null : value;
  } catch {
    return null;
  }
}

export default function IfcBimViewer({ ifcUrl, selectedGuid, onSelect, onStatus }) {
  const { ready, attachContainer, loadIFC } = useBIMContext();
  const mountRef = useRef(null);
  const [status, setStatus] = useState(
    isAvailable
      ? 'Initializing IFC check…'
      : 'Shared BIM viewport active. (web-ifc parser is optional/omitted on mobile)'
  );
  const [info, setInfo] = useState(null);
  const [parsedElements, setParsedElements] = useState([]);
  const [parseErrors, setParseErrors] = useState([]);
  const [elementCount, setElementCount] = useState(0);
  const [showProperties, setShowProperties] = useState(
    typeof window !== 'undefined' ? window.innerWidth > 768 : false
  );

  const publish = useCallback(
    (message, extra = {}) => {
      setStatus(message);
      if (onStatus) onStatus({ message, ...extra });
    },
    [onStatus]
  );

  useEffect(() => {
    if (!ready || !mountRef.current) return undefined;
    return attachContainer(mountRef.current);
  }, [ready, attachContainer]);

  useEffect(() => {
    let cancelled = false;
    if (!ifcUrl || !ready) return undefined;

    async function loadAndCheck() {
      setParseErrors([]);
      try {
        publish(`Fetching ${ifcUrl}…`);
        const response = await fetch(ifcUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${ifcUrl}`);
        const buffer = new Uint8Array(await response.arrayBuffer());
        if (cancelled) return;

        // Render in the shared ThatOpen world
        const fileName = ifcUrl.split('/').pop()?.split('?')[0] || 'model.ifc';
        await loadIFC(buffer, fileName);
        if (cancelled) return;

        if (!isAvailable) {
          publish(
            `Model loaded into shared BIM world. web-ifc parser unavailable (${ENGINE.reason || 'IfcAPI missing'}).`
          );
          return;
        }

        publish('Parsing IFC metadata (web-ifc)…');
        const api = new IfcAPI();
        api.SetWasmPath(WASM_PATH, IFC_WASM_PATH_ABSOLUTE);
        await api.Init();
        const modelID = api.OpenModel(buffer, { COORDINATE_TO_ORIGIN: true });
        const flatMeshes = api.LoadAllGeometry(modelID);

        const classCounts = new Map();
        const extracted = [];
        for (let i = 0; i < flatMeshes.size(); i += 1) {
          const flat = flatMeshes.get(i);
          const expressID = flat.expressID;
          const ifcClass = classOf(api, modelID, expressID);
          const globalId = globalIdOf(api, modelID, expressID);
          classCounts.set(ifcClass, (classCounts.get(ifcClass) || 0) + 1);
          extracted.push({
            expressID,
            ifcClass,
            globalId,
            name: propertyOf(api, modelID, expressID, 'Name'),
            predefinedType: propertyOf(api, modelID, expressID, 'PredefinedType'),
            tag: propertyOf(api, modelID, expressID, 'Tag'),
          });
        }

        api.CloseModel(modelID);
        if (cancelled) return;

        setParsedElements(extracted);
        setElementCount(extracted.length);
        setInfo({
          classes: [...classCounts.entries()],
        });
        publish(`Verified ${extracted.length} IFC elements from ${fileName}`);
      } catch (error) {
        console.error('[Fundi IFC] load/parse error:', error);
        setParseErrors((prev) => [...prev, error.message || String(error)]);
        publish(`IFC check failed: ${error.message}`);
      }
    }

    loadAndCheck();

    return () => {
      cancelled = true;
    };
  }, [ifcUrl, ready, loadIFC, publish]);

  const activeItem =
    (selectedGuid && parsedElements.find((e) => e.globalId === selectedGuid)) ||
    parsedElements[0] ||
    null;

  return (
    <div className="relative w-full h-full min-h-[300px] flex flex-col bg-[#141414] overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#1d1e1f] border-b border-[#4c4d4f] shrink-0 select-none">
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-[#909399]">IFC Check:</span>
          <span className="text-[11px] text-[#e5eaf3] truncate max-w-[180px]">
            {ifcUrl ? ifcUrl.split('/').pop() : 'none'}
          </span>
          <span className="text-[10px] text-[#909399]">({elementCount} elements)</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowProperties((prev) => !prev)}
            className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded border transition-colors ${
              showProperties
                ? 'bg-[#409eff]/20 text-[#409eff] border-[#409eff]/50'
                : 'bg-[#262727] text-[#909399] border-[#4c4d4f] hover:text-[#e5eaf3]'
            }`}
            title={showProperties ? 'Hide parse report' : 'Show parse report'}
          >
            <PanelRight className="w-3 h-3" />
            <span className="hidden sm:inline">Parse Report</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0 relative">
        <div ref={mountRef} style={{ flex: 1, minWidth: 0, minHeight: 0, position: 'relative' }} />

        {showProperties && (
          <aside className="w-[280px] max-w-[85vw] shrink-0 border-l border-[#4c4d4f] bg-[#1a1b1c] text-[11px] text-[#cdd3dd] overflow-auto">
            <div className="flex items-center justify-between px-3 py-2 border-b border-[#333] text-[#909399] uppercase tracking-wide text-[10px]">
              <span>IFC Parse Summary</span>
              <button
                type="button"
                onClick={() => setShowProperties(false)}
                className="text-[#909399] hover:text-[#e5eaf3] p-1"
                title="Hide report"
              >
                <X className="w-3 h-3" />
              </button>
            </div>

            {parseErrors.length > 0 && (
              <div className="px-3 py-2 border-b border-[#333] text-rose-400 space-y-1">
                {parseErrors.map((err, idx) => (
                  <div key={idx}>{err}</div>
                ))}
              </div>
            )}

            {info?.classes?.length > 0 && (
              <div className="px-3 py-2 border-b border-[#333] space-y-1">
                <div className="text-[10px] uppercase tracking-wide text-[#909399]">Class Counts</div>
                {info.classes.map(([cls, count]) => (
                  <Row key={cls} label={cls} value={count} mono />
                ))}
              </div>
            )}

            {activeItem ? (
              <div className="px-3 py-2 space-y-1">
                <div className="text-[10px] uppercase tracking-wide text-[#909399]">Inspected Element</div>
                <Row label="Ifc class" value={activeItem.ifcClass} />
                <Row label="GlobalId" value={activeItem.globalId} mono />
                <Row label="Name" value={activeItem.name} />
                <Row label="Predefined" value={activeItem.predefinedType} />
                <Row label="Tag" value={activeItem.tag} mono />
                <Row label="expressID" value={activeItem.expressID} mono />
                {onSelect && activeItem.globalId && (
                  <button
                    type="button"
                    onClick={() => onSelect(activeItem)}
                    className="mt-2 text-[10px] text-[#409eff] hover:underline"
                  >
                    Select in model
                  </button>
                )}
              </div>
            ) : (
              <div className="px-3 py-3 text-[#7d838d]">
                Load an IFC file to inspect parsed element counts and properties.
              </div>
            )}
          </aside>
        )}
      </div>

      <footer className="px-3 py-1 bg-[#1d1e1f] border-t border-[#4c4d4f] text-[10px] text-[#909399] truncate shrink-0">
        {status}
      </footer>
    </div>
  );
}

function Row({ label, value, mono = false }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-[#7d838d] shrink-0">{label}</span>
      <span className={`text-right break-all ${mono ? 'font-mono' : ''}`}>
        {value === null || value === undefined || value === '' ? '—' : String(value)}
      </span>
    </div>
  );
}
