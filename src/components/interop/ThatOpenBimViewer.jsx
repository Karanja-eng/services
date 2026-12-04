// src/components/interop/ThatOpenBimViewer.jsx
//
// IFC/BIM viewport for the Fundi workbench, consuming the single shared
// ThatOpen Components 3.3.3 SimpleWorld from BIMViewerContext (no duplicate
// WebGLRenderer is ever created).

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import * as OBC from './compat/thatOpenComponents';
import * as OBF from './compat/thatOpenComponentsFront';
import { useBIMContext } from '../../context/BIMViewerContext';
import {
  AlertTriangle,
  Box,
  Eye,
  EyeOff,
  Loader2,
  MousePointerClick,
  PanelRight,
  RefreshCcw,
  Ruler,
  Scissors,
  X,
} from 'lucide-react';

const HIGHLIGHT_STYLE = 'fundi-select';

/** Guid -> canonical element, from the backend model (optional). */
function buildGuidIndex(elements) {
  const index = new Map();
  for (const element of elements || []) {
    const guid = element.ifc_guid || element.guid || element.ifcGlobalId;
    if (guid) index.set(guid, element);
  }
  return index;
}

const button =
  'inline-flex min-h-[36px] items-center gap-1 rounded border border-[#4c4d4f] bg-[#262727] ' +
  'px-2 py-1 text-[11px] text-[#e5eaf3] hover:bg-[#303030] focus-visible:outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-[#409eff] disabled:cursor-not-allowed disabled:opacity-40';
const buttonActive = 'bg-[#409eff] text-white border-[#409eff] hover:bg-[#66b1ff]';

export default function ThatOpenBimViewer({
  ifcUrl,
  elements = [],
  focusGuid = null,
  onStatus,
  onSelect,
  selectedGuid = null,
}) {
  const {
    components,
    world,
    fragments,
    loader,
    model: sharedModelRef,
    ready,
    error: contextError,
    engineStatus: ENGINE,
    workerUrl: WORKER_URL,
    wasmPath: WASM_PATH,
    attachContainer,
    loadIFC,
  } = useBIMContext();

  const containerRef = useRef(null);
  const toolsRef = useRef({
    highlighter: null,
    clipper: null,
    measure: null,
    guidIndex: new Map(),
    loadedUrl: null,
  });

  const [phase, setPhase] = useState(ENGINE.available ? 'idle' : 'unavailable');
  const [status, setStatus] = useState(
    ENGINE.available ? 'Initializing the BIM engine…' : ENGINE.reason
  );
  const [failure, setFailure] = useState(contextError || null);
  const [activeTool, setActiveTool] = useState(null);
  const [capabilities, setCapabilities] = useState({
    highlighter: false,
    clipper: false,
    measure: false,
    visibility: false,
  });
  const [selection, setSelection] = useState(null);
  const [geometryItems, setGeometryItems] = useState(null);
  const [hiddenIds, setHiddenIds] = useState([]);
  const [showDetails, setShowDetails] = useState(
    typeof window !== 'undefined' ? window.innerWidth > 900 : false
  );
  const [retryNonce, setRetryNonce] = useState(0);

  const publish = useCallback(
    (message, extra = {}) => {
      setStatus(message);
      if (onStatus) onStatus({ message, ...extra });
    },
    [onStatus]
  );

  // Keep the GUID index current without rebuilding the viewer.
  useEffect(() => {
    toolsRef.current.guidIndex = buildGuidIndex(elements);
  }, [elements]);

  // Propagate context init errors
  useEffect(() => {
    if (!ENGINE.available) {
      setPhase('unavailable');
      return;
    }
    if (contextError) {
      setPhase('error');
      setFailure(contextError);
      publish(`BIM engine failed to initialise: ${contextError}`);
    }
  }, [ENGINE.available, contextError, publish]);

  // Attach shared canvas host into this viewer's container and bind optional tools
  useEffect(() => {
    if (!ready || !containerRef.current || !components.current || !world.current) return undefined;
    const detach = attachContainer(containerRef.current);

    const comps = components.current;
    const w = world.current;
    const frags = fragments.current;
    const tools = toolsRef.current;

    const detector = { highlighter: false, clipper: false, measure: false, visibility: false };
    try {
      const highlighter = comps.get(OBF.Highlighter);
      highlighter.setup({ world: w });
      highlighter.zoomToSelection = false;
      highlighter.add(HIGHLIGHT_STYLE);
      tools.highlighter = highlighter;
      detector.highlighter = true;

      const selectEvent = highlighter.events?.select;
      const addListener =
        selectEvent?.addEventListener?.bind(selectEvent) || selectEvent?.add?.bind(selectEvent);
      if (addListener) {
        addListener(async (selected) => {
          try {
            const map =
              selected?.selection?.[HIGHLIGHT_STYLE] ?? selected?.[HIGHLIGHT_STYLE] ?? null;
            if (!map || !frags) return;
            const guids = await frags.modelIdMapToGuids(map);
            const guid = guids?.[0] || null;
            const element = guid ? tools.guidIndex.get(guid) || null : null;
            setSelection({ guid, element, localIds: null, source: 'engine' });
            if (onSelect) onSelect({ guid, element });
          } catch (error) {
            console.warn('[That Open] selection event mapping failed:', error);
          }
        });
      }
    } catch (error) {
      publish(`Selection highlight unavailable: ${error.message}`);
    }

    try {
      const clipper = comps.get(OBC.Clipper);
      clipper.setup({ world: w });
      clipper.enabled = false;
      tools.clipper = clipper;
      detector.clipper = true;
    } catch (error) {
      console.warn('[That Open] Clipper unavailable:', error);
    }

    try {
      const measure = comps.get(OBF.LengthMeasurement);
      measure.world = w;
      measure.enabled = false;
      tools.measure = measure;
      detector.measure = true;
    } catch (error) {
      console.warn('[That Open] Measurement unavailable:', error);
    }

    if (typeof sharedModelRef.current?.setVisible === 'function') detector.visibility = true;

    setCapabilities(detector);
    setPhase(ifcUrl ? 'loading' : 'ready');
    publish(
      ifcUrl
        ? 'BIM engine ready — loading the IFC model…'
        : 'BIM engine ready — generate a model to load an IFC file'
    );

    return () => {
      detach();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, attachContainer]);

  /* ---------------------------------------------------------------- load model */

  const loadModelFromUrl = useCallback(
    async (url) => {
      if (!ready || !loader.current || !world.current || !url) return;
      setPhase('loading');
      setFailure(null);
      publish('Downloading and parsing IFC…');
      const started = performance.now();
      try {
        const model = await loadIFC(url);
        toolsRef.current.loadedUrl = url;
        const durationMs = Math.round(performance.now() - started);

        let items = null;
        try {
          items = model.getItemsCount?.() ?? null;
        } catch {
          items = null;
        }
        setGeometryItems(items);
        setCapabilities((current) => ({
          ...current,
          visibility: typeof model.setVisible === 'function',
        }));
        setHiddenIds([]);
        setPhase('ready');
        const name = url.split('/').pop()?.split('?')[0] || 'model.ifc';
        publish(`Loaded ${name} in ${durationMs} ms${items ? ` (${items} geometry items)` : ''}`);
      } catch (error) {
        console.error('[That Open] IFC load error:', error);
        setPhase('error');
        setFailure(error.message || String(error));
        publish(`Could not load the IFC model: ${error.message || error}`);
      }
    },
    [ready, loader, world, loadIFC, publish]
  );

  // Load whenever a new IFC URL appears (and after a retry).
  useEffect(() => {
    if (!ready || !ifcUrl) return;
    if (toolsRef.current.loadedUrl === ifcUrl && retryNonce === 0) return;
    loadModelFromUrl(ifcUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, ifcUrl, retryNonce]);

  /* -------------------------------------------------------------- interactions */

  const applyHighlight = useCallback(
    async (guid, { zoom = false } = {}) => {
      const highlighter = toolsRef.current.highlighter;
      const frags = fragments.current;
      if (!highlighter || !frags) return { ok: false, reason: 'no highlighter' };
      try {
        if (!guid) {
          await highlighter.clear(HIGHLIGHT_STYLE);
          return { ok: true };
        }
        const map = await frags.guidsToModelIdMap([guid]);
        const entries = map ? Object.keys(map).length : 0;
        if (!entries) {
          return { ok: false, reason: `GlobalId ${guid} is not present in the loaded IFC model` };
        }
        await highlighter.highlightByID(HIGHLIGHT_STYLE, map, true, zoom);
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: `highlight failed: ${error.message}` };
      }
    },
    [fragments]
  );

  useEffect(() => {
    if (!focusGuid || !ready) return;
    applyHighlight(focusGuid).then((result) => {
      if (result.ok) publish(`Highlighted ${focusGuid}`);
      else publish(result.reason);
    });
  }, [focusGuid, ready, applyHighlight, publish]);

  useEffect(() => {
    if (selectedGuid || !ready) return;
    applyHighlight(null);
  }, [selectedGuid, ready, applyHighlight]);

  const pickAt = useCallback(
    async (event) => {
      const frags = fragments.current;
      const w = world.current;
      if (!frags || !w || !ready) return;
      const dom = w.renderer?.three?.domElement;
      const camera = w.camera?.three;
      if (!dom || !camera) return;
      const rect = dom.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1
      );
      try {
        const hit = await frags.raycast({ camera, mouse, dom });
        if (!hit) {
          setSelection(null);
          if (onSelect) onSelect(null);
          return;
        }
        const guids = await hit.fragments?.getGuidsByLocalIds?.([hit.localId]);
        const guid = guids?.[0] || null;
        const element = guid ? toolsRef.current.guidIndex.get(guid) || null : null;
        setSelection({ guid, element, localIds: [hit.localId], source: 'pick' });
        if (onSelect) onSelect({ guid, element, localIds: [hit.localId] });
        if (guid) await applyHighlight(guid);
        publish(
          element
            ? `Selected ${element.name || element.id} (${guid})`
            : guid
              ? `Selected ${guid} — no matching element in the canonical model`
              : 'Clicked empty space'
        );
      } catch (error) {
        publish(`Picking failed: ${error.message}`);
      }
    },
    [ready, fragments, world, onSelect, applyHighlight, publish]
  );

  useEffect(() => {
    if (!ready) return undefined;
    const dom = world.current?.renderer?.three?.domElement;
    if (!dom) return undefined;
    let down = null;
    const onDown = (event) => {
      down = { x: event.clientX, y: event.clientY, at: Date.now() };
    };
    const onUp = (event) => {
      if (!down) return;
      const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
      const elapsed = Date.now() - down.at;
      down = null;
      if (moved > 6 || elapsed > 700) return;
      pickAt(event);
    };
    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointerup', onUp);
    return () => {
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointerup', onUp);
    };
  }, [ready, world, pickAt]);

  const resetView = useCallback(async () => {
    try {
      await world.current?.camera?.fitToItems?.();
      publish('Camera fitted to the model');
    } catch (error) {
      publish(`Fit failed: ${error.message}`);
    }
  }, [world, publish]);

  const toggleTool = useCallback(
    (tool) => {
      const tools = toolsRef.current;
      const next = activeTool === tool ? null : tool;
      setActiveTool(next);
      try {
        if (tools.clipper) tools.clipper.enabled = next === 'clip';
        if (tools.measure) tools.measure.enabled = next === 'measure';
        publish(next ? `Active tool: ${next}` : 'Tools disabled');
      } catch (error) {
        publish(`${tool} failed: ${error.message}`);
      }
    },
    [activeTool, publish]
  );

  const clearSelection = useCallback(async () => {
    await applyHighlight(null);
    setSelection(null);
    if (onSelect) onSelect(null);
  }, [applyHighlight, onSelect]);

  const toggleSelectedVisibility = useCallback(async () => {
    const model = sharedModelRef.current;
    const frags = fragments.current;
    if (!model || typeof model.setVisible !== 'function') {
      publish('Visibility control is not available in this build');
      return;
    }
    const guid = selection?.guid;
    if (!guid) {
      publish('Select an element first');
      return;
    }
    try {
      const map = await frags.guidsToModelIdMap([guid]);
      const modelKey = Object.keys(map || {})[0];
      const localIds = modelKey ? Array.from(map[modelKey] || []) : [];
      if (!localIds.length) {
        publish(`GlobalId ${guid} has no geometry to hide`);
        return;
      }
      const isHidden = hiddenIds.includes(guid);
      await model.setVisible(localIds, isHidden);
      setHiddenIds((current) =>
        isHidden ? current.filter((entry) => entry !== guid) : [...current, guid]
      );
      publish(`${isHidden ? 'Shown' : 'Hidden'} ${guid}`);
    } catch (error) {
      publish(`Visibility change failed: ${error.message}`);
    }
  }, [sharedModelRef, fragments, selection, hiddenIds, publish]);

  const showAll = useCallback(async () => {
    try {
      await sharedModelRef.current?.resetVisible?.();
      setHiddenIds([]);
      publish('All elements shown');
    } catch (error) {
      publish(`Could not reset visibility: ${error.message}`);
    }
  }, [sharedModelRef, publish]);

  const retry = useCallback(() => {
    setFailure(null);
    setRetryNonce((value) => value + 1);
  }, []);

  const selectedElement = selection?.element || null;

  /* ------------------------------------------------------------------- render */

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#141414]">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[#4c4d4f] bg-[#1d1e1f] px-2 py-1.5 select-none">
        <div className="flex min-w-0 items-center gap-2">
          <Box size={14} className="shrink-0 text-[#409eff]" aria-hidden="true" />
          <span className="truncate text-[11px] text-[#e5eaf3]">That Open · IFC 4</span>
          {geometryItems != null && (
            <span className="hidden shrink-0 text-[10px] text-[#909399] sm:inline">
              {geometryItems} items
            </span>
          )}
          {hiddenIds.length > 0 && (
            <span className="shrink-0 rounded bg-amber-900/40 px-1 text-[10px] text-amber-300">
              {hiddenIds.length} hidden
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <button type="button" onClick={resetView} className={button} title="Fit the camera to the model">
            <RefreshCcw size={12} aria-hidden="true" />
            <span className="hidden sm:inline">Fit</span>
          </button>
          <button
            type="button"
            onClick={() => toggleTool('clip')}
            disabled={!capabilities.clipper}
            className={`${button} ${activeTool === 'clip' ? buttonActive : ''}`}
            title={capabilities.clipper ? 'Add a clipping plane' : 'Clipper unavailable in this build'}
          >
            <Scissors size={12} aria-hidden="true" />
            <span className="hidden sm:inline">Clip</span>
          </button>
          <button
            type="button"
            onClick={() => toggleTool('measure')}
            disabled={!capabilities.measure}
            className={`${button} ${activeTool === 'measure' ? buttonActive : ''}`}
            title={capabilities.measure ? 'Measure a length' : 'Measurement unavailable in this build'}
          >
            <Ruler size={12} aria-hidden="true" />
            <span className="hidden sm:inline">Measure</span>
          </button>
          <button
            type="button"
            onClick={toggleSelectedVisibility}
            disabled={!selection?.guid || !capabilities.visibility}
            className={button}
            title="Hide or show the selected element"
          >
            {selection?.guid && hiddenIds.includes(selection.guid) ? (
              <Eye size={12} aria-hidden="true" />
            ) : (
              <EyeOff size={12} aria-hidden="true" />
            )}
            <span className="hidden sm:inline">Hide</span>
          </button>
          <button type="button" onClick={clearSelection} className={button} title="Clear the selection">
            <MousePointerClick size={12} aria-hidden="true" />
            <span className="hidden sm:inline">Clear</span>
          </button>
          <button
            type="button"
            onClick={() => setShowDetails((value) => !value)}
            className={`${button} ${showDetails ? buttonActive : ''}`}
            title={showDetails ? 'Hide details' : 'Show details'}
            aria-pressed={showDetails}
          >
            <PanelRight size={12} aria-hidden="true" />
            <span className="hidden sm:inline">Details</span>
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <div ref={containerRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden" />

        {!ready && ENGINE.available && !contextError && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#141414]/85 px-4 text-center text-[12px] text-[#e5eaf3]">
            <Loader2 size={18} className="animate-spin text-[#409eff]" aria-hidden="true" />
            <span>Initializing shared BIM engine…</span>
          </div>
        )}

        {(phase === 'unavailable' || phase === 'error') && (
          <div className="absolute inset-0 z-20 flex items-center justify-center overflow-auto bg-[#141414] p-4 text-[#cdd3dd]">
            <div className="w-full max-w-md space-y-3 rounded-xl border border-[#4c4d4f] bg-[#1f2022] p-4 shadow-xl">
              <div className="flex items-start gap-2">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#e5eaf3]">
                    {phase === 'unavailable' ? 'BIM engine unavailable' : 'The IFC model could not be loaded'}
                  </h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#909399]">
                    {failure || ENGINE.reason}
                  </p>
                </div>
              </div>
              <ul className="list-disc space-y-0.5 pl-5 text-[10px] text-[#909399]">
                <li>engine: {ENGINE.engine} {ENGINE.version}</li>
                <li>worker: {WORKER_URL}</li>
                <li>wasm: {WASM_PATH}</li>
                <li>model: {ifcUrl || 'none generated yet'}</li>
              </ul>
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={retry} className={button} disabled={!ifcUrl}>
                  <RefreshCcw size={13} aria-hidden="true" /> Retry loading
                </button>
                {ifcUrl && (
                  <a
                    href={ifcUrl}
                    download
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded bg-[#409eff] px-3 text-[11px] font-medium text-white"
                  >
                    Download IFC
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {phase === 'loading' && ready && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#141414]/80 px-4 text-center text-[12px] text-[#e5eaf3]">
            <Loader2 size={18} className="animate-spin text-[#409eff]" aria-hidden="true" />
            <span>{status}</span>
          </div>
        )}
      </div>

      {showDetails && (
        <div className="absolute bottom-16 right-2 z-30 max-h-[55%] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-[#4c4d4f] bg-[#1a1b1c]/95 shadow-xl">
          <div className="flex items-center justify-between border-b border-[#4c4d4f] px-3 py-2">
            <span className="text-[10px] uppercase tracking-wide text-[#909399]">Selection</span>
            <button
              type="button"
              onClick={() => setShowDetails(false)}
              className="p-1 text-[#909399] hover:text-[#e5eaf3]"
              aria-label="Hide details"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          {!selection && (
            <p className="p-3 text-[11px] text-[#909399]">
              Click an element in the model, or pick one in the canonical elements list.
            </p>
          )}
          {selection && (
            <div className="space-y-1 p-3">
              <div className="break-all text-[11px] text-[#e5eaf3]">{selection.guid || 'no GlobalId'}</div>
              {selection.localIds && (
                <div className="text-[10px] text-[#909399]">local ids: {selection.localIds.join(', ')}</div>
              )}
              {selectedElement ? (
                <div className="mt-1 text-[11px] text-[#e5eaf3]">
                  <div>{selectedElement.name || selectedElement.id}</div>
                  <div className="text-[10px] text-[#909399]">
                    {selectedElement.id} · {selectedElement.ifc_class || selectedElement.ifcClass || 'class unknown'}
                  </div>
                  {selectedElement.dimensions && (
                    <div className="text-[10px] text-[#909399]">
                      {Object.entries(selectedElement.dimensions)
                        .map(([key, value]) => `${key}=${value} m`)
                        .join(' ')}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-1 flex items-start gap-1 text-[10px] text-amber-300">
                  <AlertTriangle size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>This GlobalId has no matching element in the canonical model.</span>
                </div>
              )}
            </div>
          )}

          <div className="border-t border-[#4c4d4f] px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-[#909399]">Capabilities</div>
            <ul className="mt-1 space-y-0.5 text-[11px]">
              {[
                ['selection highlight', capabilities.highlighter],
                ['clipping planes', capabilities.clipper],
                ['length measurement', capabilities.measure],
                ['visibility control', capabilities.visibility],
              ].map(([label, ok]) => (
                <li key={label} className={ok ? 'text-emerald-400' : 'text-rose-400'}>
                  {ok ? '✓' : '✕'} {label}
                </li>
              ))}
            </ul>
            <button type="button" onClick={showAll} className="mt-2 w-full text-[10px] text-[#409eff] hover:underline">
              Show all hidden elements
            </button>
          </div>
        </div>
      )}

      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[#4c4d4f] bg-[#1d1e1f] px-2 py-1 text-[10px] text-[#909399]">
        <span className="min-w-0 truncate">{status}</span>
        <span className="shrink-0">{phase}</span>
      </footer>
    </div>
  );
}
