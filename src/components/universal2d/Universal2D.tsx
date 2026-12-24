import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Circle,
  Copy,
  Crosshair,
  Download,
  FilePlus2,
  FolderOpen,
  Layers,
  Loader2,
  Minus,
  Move,
  Pencil,
  RefreshCcw,
  RotateCcw,
  RotateCw,
  Ruler,
  Square,
  Trash2,
  Type,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getAcceptForContext } from '../../utils/uploadConfig';
import { getViewportHost } from '../../bim/ViewportHost';
import {
  AcApDocManager,
  AcEdOpenMode,
  acuiRegisterSimpleUiPlugin,
  acedApplyUiTheme,
  cadEngineStatus,
  CAD_WORKER_URLS,
} from '../interop/compat/cadSimpleViewer';
import { BimCadSync } from './bimSync';
import { registerStageACommands } from './commands/stageA';
import { registerStageBCommands } from './commands/stageB';
import { registerStageCCommands } from './commands/stageC';
import type { BIMStoreAPI, Id } from '../../bim/engine/bim-contract';
import {
  DwgConverterUnavailableError,
  isDwgConverterRegistered,
  isDwgFile,
  LIBREDWG_WORKER_URL,
  registerLibreDwgConverter,
} from '../interop/compat/dwgConverter';
import { createViewerContainer } from '../interop/viewerHost';

const ENGINE_STATUS = cadEngineStatus();

const BLANK_DXF = [
  '0', 'SECTION',
  '2', 'HEADER',
  '9', '$ACADVER',
  '1', 'AC1027',
  '0', 'ENDSEC',
  '0', 'SECTION',
  '2', 'ENTITIES',
  '0', 'ENDSEC',
  '0', 'EOF',
].join('\n');

export interface Universal2DFile {
  name: string;
  data: ArrayBuffer | Uint8Array | string;
}

export interface Universal2DProps {
  file?: Universal2DFile | null;
  dxfUrl?: string;
  onSave?: (dxfText: string, fileName: string) => void;
  onDirty?: (dirty: boolean) => void;
  onDocReady?: (manager: any) => void;
  onSelectHandles?: (handles: string[]) => void;
  onSelectElementIds?: (ids: Id[]) => void;
  bimStore?: BIMStoreAPI;
  activeStoreyId?: Id;
  extraToolbar?: React.ReactNode;
  dark?: boolean;
  isDark?: boolean;
  height?: string | number;
  initialNew?: boolean;
}

const toolbarBtn =
  'inline-flex min-h-[28px] items-center gap-1 rounded border border-[#4c4d4f] bg-[#262727] ' +
  'px-2 py-1 text-[11px] text-[#e5eaf3] hover:bg-[#303030] focus-visible:outline-none ' +
  'focus-visible:ring-1 focus-visible:ring-[#409eff] disabled:cursor-not-allowed disabled:opacity-40';

// Missing in @mlightcad/cad-simple-viewer 1.7.5: 'trim', 'extend' (hidden per FIX 1).
const DRAW_COMMANDS = [
  { id: 'line', label: 'Line', cmd: 'line', icon: Minus },
  { id: 'pline', label: 'Polyline', cmd: 'pline', icon: Pencil },
  { id: 'rectang', label: 'Rect', cmd: 'rectang', icon: Square },
  { id: 'circle', label: 'Circle', cmd: 'circle', icon: Circle },
  { id: 'arc', label: 'Arc', cmd: 'arc', icon: RotateCcw },
] as const;

const MODIFY_COMMANDS = [
  { id: 'move', label: 'Move', cmd: 'move', icon: Move },
  { id: 'copy', label: 'Copy', cmd: 'copy', icon: Copy },
  { id: 'rotate', label: 'Rotate', cmd: 'rotate', icon: RotateCw },
  { id: 'offset', label: 'Offset', cmd: 'offset', icon: Layers },
  { id: 'erase', label: 'Erase', cmd: 'erase', icon: Trash2 },
] as const;

const ANNOTATE_COMMANDS = [
  { id: 'mtext', label: 'Text', cmd: 'mtext', icon: Type },
  { id: 'dimlinear', label: 'Dim', cmd: 'dimlinear', icon: Ruler },
] as const;

function toArrayBuffer(data: ArrayBuffer | Uint8Array | string): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  if (data instanceof Uint8Array) {
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  }
  return new TextEncoder().encode(data).buffer as ArrayBuffer;
}

function indexEntityHandles(manager: any): Map<string, string> {
  const index = new Map<string, string>();
  try {
    const modelSpace = manager?.curDocument?.database?.tables?.blockTable?.modelSpace;
    if (!modelSpace) return index;
    for (const entity of modelSpace.newIterator()) {
      const objectId = entity.objectId ?? entity.id ?? entity.objectID;
      if (objectId !== undefined && entity.handle !== undefined) {
        index.set(String(objectId), String(entity.handle));
      }
    }
  } catch {
    /* best effort */
  }
  return index;
}

export default function Universal2D({
  file = null,
  dxfUrl,
  onSave,
  onDirty,
  onDocReady,
  onSelectHandles,
  onSelectElementIds,
  bimStore,
  activeStoreyId,
  extraToolbar,
  dark,
  isDark = true,
  height = '100%',
  initialNew = true,
}: Universal2DProps) {
  const useDark = dark ?? isDark;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLElement | null>(null);
  const managerRef = useRef<any>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const handleIndexRef = useRef<Map<string, string>>(new Map());
  const selectionBindingRef = useRef<any>(null);
  const dbDirtyCleanupRef = useRef<(() => void) | null>(null);
  const bimSyncRef = useRef<BimCadSync | null>(null);
  const bimCleanupRef = useRef<(() => void) | null>(null);
  const storeyRef = useRef<Id>(activeStoreyId || 'storey-1');
  storeyRef.current = activeStoreyId || bimStore?.getModel().storeys[0]?.id || 'storey-1';

  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'error' | 'unavailable'>(
    ENGINE_STATUS.available ? 'idle' : 'unavailable'
  );
  const [failure, setFailure] = useState<string | null>(ENGINE_STATUS.reason);
  const [statusMessage, setStatusMessage] = useState(
    ENGINE_STATUS.available ? 'Starting 2D CAD editor…' : ENGINE_STATUS.reason || 'MLightCAD unavailable'
  );
  const [activeFileName, setActiveFileName] = useState('untitled.dxf');
  const [entityCount, setEntityCount] = useState(0);
  const [workersReady, setWorkersReady] = useState<boolean | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);

  const markDirty = useCallback(
    (dirty: boolean) => {
      onDirty?.(dirty);
    },
    [onDirty]
  );

  const bindDatabaseDirtyEvents = useCallback(
    (manager: any) => {
      dbDirtyCleanupRef.current?.();
      dbDirtyCleanupRef.current = null;
      const db = manager?.curDocument?.database;
      const events = db?.events;
      if (!events) return;
      const onMutate = () => markDirty(true);
      const unsubs: Array<() => void> = [];
      for (const evName of ['entityAppended', 'entityModified', 'entityErased']) {
        const ev = events[evName];
        if (ev?.addEventListener && ev?.removeEventListener) {
          ev.addEventListener(onMutate);
          unsubs.push(() => ev.removeEventListener(onMutate));
        }
      }
      dbDirtyCleanupRef.current = () => unsubs.forEach((fn) => fn());
    },
    [markDirty]
  );

  const setupBimSyncForDoc = useCallback(
    (manager: any) => {
      bimCleanupRef.current?.();
      bimCleanupRef.current = null;
      bimSyncRef.current = null;
      if (!bimStore || !manager?.curDocument?.database) return;

      const sync = new BimCadSync(manager, bimStore, (msg) => setStatusMessage(msg));
      bimSyncRef.current = sync;
      const getStorey = () => storeyRef.current;
      const resync = () => sync.project(getStorey());

      const cmdStack = manager.commandManager;
      if (cmdStack?.addCommand) {
        registerStageACommands(cmdStack, bimStore, getStorey, resync);
        registerStageBCommands(cmdStack, bimStore, getStorey, resync);
        registerStageCCommands(cmdStack, bimStore, getStorey, resync);
      }

      sync.project(getStorey());
      const unbindDb = sync.bindDatabaseEvents(getStorey);
      const unsubStore = bimStore.subscribe((cs: any) => {
        const ids = [...(cs?.added ?? []), ...(cs?.updated ?? []), ...(cs?.removed ?? [])];
        if (ids.length) sync.redrawElements(ids, getStorey());
      });
      bimCleanupRef.current = () => {
        unbindDb();
        unsubStore();
      };
    },
    [bimStore]
  );

  const openBuffer = useCallback(
    async (fileName: string, data: ArrayBuffer | Uint8Array | string) => {
      const manager = managerRef.current;
      if (!manager) return;

      setPhase('loading');
      setFailure(null);
      setActiveFileName(fileName);

      try {
        if (isDwgFile(fileName) && !isDwgConverterRegistered()) {
          try {
            await registerLibreDwgConverter(LIBREDWG_WORKER_URL);
          } catch {
            throw new DwgConverterUnavailableError(
              'DWG conversion is unavailable: LibreDWG WASM worker failed to load. Open a DXF file or verify /cad-workers/libredwg-parser-worker.js.'
            );
          }
        }

        const buffer = toArrayBuffer(data);
        setStatusMessage(isDwgFile(fileName) ? `Converting & opening ${fileName}…` : `Opening ${fileName}…`);
        const ok = await manager.openDocument(fileName, buffer, {
          mode: AcEdOpenMode.Write,
          progressiveRendering: false,
        });
        if (!ok) {
          throw new Error(`${fileName} could not be parsed as a ${isDwgFile(fileName) ? 'DWG' : 'DXF'} drawing.`);
        }

        handleIndexRef.current = indexEntityHandles(manager);
        setEntityCount(handleIndexRef.current.size);
        setPhase('ready');
        setStatusMessage(`Opened ${fileName} (${handleIndexRef.current.size} entities)`);
        markDirty(false);
        bindDatabaseDirtyEvents(manager);
        setupBimSyncForDoc(manager);
        try {
          manager.sendStringToExecute('zoom\ne\n');
        } catch {
          /* ignore */
        }
        onDocReady?.(manager);
      } catch (err: any) {
        const msg = err instanceof DwgConverterUnavailableError ? `DWG conversion unavailable: ${err.message}` : err?.message || String(err);
        setPhase('error');
        setFailure(msg);
        setStatusMessage(msg);
      }
    },
    [bindDatabaseDirtyEvents, markDirty, onDocReady]
  );

  const openBlankDrawing = useCallback(async () => {
    await openBuffer('untitled.dxf', BLANK_DXF);
  }, [openBuffer]);

  const loadFromUrl = useCallback(
    async (url: string) => {
      setPhase('loading');
      setStatusMessage(`Fetching ${url}…`);
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        const buf = await res.arrayBuffer();
        const name = url.split('/').pop()?.split('?')[0] || 'drawing.dxf';
        await openBuffer(name, buf);
      } catch (err: any) {
        const msg = err?.message || String(err);
        setPhase('error');
        setFailure(msg);
        setStatusMessage(`Could not fetch drawing: ${msg}`);
      }
    },
    [openBuffer]
  );

  useEffect(() => {
    try {
      getViewportHost().suspend();
    } catch {}
    let disposed = false;
    let instance: any = null;

    async function init() {
      if (!ENGINE_STATUS.available) {
        setPhase('unavailable');
        return;
      }
      const host = hostRef.current;
      if (!host) return;

      // Ensure container has non-zero height before AcApDocManager init
      if (host.clientHeight === 0) {
        await new Promise<void>((resolve) => {
          const ro = new ResizeObserver(() => {
            if (host.clientHeight > 0 || disposed) {
              ro.disconnect();
              resolve();
            }
          });
          ro.observe(host);
          setTimeout(() => {
            ro.disconnect();
            resolve();
          }, 500);
        });
      }
      if (disposed || !hostRef.current) return;

      try {
        const existing = AcApDocManager.tryGetInstance();
        if (existing) await existing.destroy();

        if (useDark) acedApplyUiTheme('dark', hostRef.current);

        try {
          await registerLibreDwgConverter(LIBREDWG_WORKER_URL);
        } catch (err) {
          console.warn('[Universal2D] LibreDWG converter not available:', err);
        }

        containerRef.current = createViewerContainer(hostRef.current);
        const manager = AcApDocManager.createInstance({
          container: containerRef.current,
          autoResize: true,
          useMainThreadDraw: true,
          disableExport: false,
          webworkerFileUrls: CAD_WORKER_URLS,
          checkWorkersOnInit: true,
        });
        if (!manager) throw new Error('AcApDocManager.createInstance returned null');
        managerRef.current = manager;
        instance = manager;

        manager.events?.workersReady?.addEventListener?.(({ ready }: { ready: boolean }) => {
          if (!disposed) setWorkersReady(Boolean(ready));
        });

        try {
          const selectionSet = manager.curView?.selectionSet;
          if (selectionSet?.events?.selectionAdded) {
            const handler = ({ ids }: { ids?: unknown[] }) => {
              const handles = (ids || []).map((id) => handleIndexRef.current.get(String(id))).filter(Boolean) as string[];
              if (handles.length && onSelectHandles) onSelectHandles(handles);
              if (handles.length && onSelectElementIds && bimSyncRef.current) {
                const map = bimSyncRef.current.getHandleMap();
                const elIds = handles.map((h) => map.get(h)).filter((x): x is Id => Boolean(x) && !x!.startsWith('grid:'));
                if (elIds.length) onSelectElementIds(elIds);
              }
            };
            selectionSet.events.selectionAdded.addEventListener(handler);
            selectionBindingRef.current = { selectionSet, handler };
          }
        } catch {
          /* selection bridge optional */
        }

        if (!disposed && acuiRegisterSimpleUiPlugin) {
          await acuiRegisterSimpleUiPlugin(manager.pluginManager, {
            host: hostRef.current,
            dockPanel: { defaultOpen: false, defaultSide: 'left', defaultWidth: 260 },
            toolbar: { placement: 'right', items: 'default', collapsible: true },
          });
        }

        if (!disposed) {
          setPhase('ready');
          if (file?.data) {
            await openBuffer(file.name || 'drawing.dxf', file.data);
          } else if (dxfUrl) {
            await loadFromUrl(dxfUrl);
          } else if (initialNew) {
            await openBlankDrawing();
          } else {
            setStatusMessage('2D CAD ready — open a DXF/DWG or start a new drawing');
            onDocReady?.(manager);
          }
        }
      } catch (err: any) {
        if (!disposed) {
          const msg = err?.message || String(err);
          setPhase('error');
          setFailure(msg);
          setStatusMessage(`2D CAD init failed: ${msg}`);
        }
      }
    }

    init();

    return () => {
      disposed = true;
      dbDirtyCleanupRef.current?.();
      dbDirtyCleanupRef.current = null;
      bimCleanupRef.current?.();
      bimCleanupRef.current = null;
      try {
        const b = selectionBindingRef.current;
        if (b?.selectionSet?.events?.selectionAdded?.removeEventListener) {
          b.selectionSet.events.selectionAdded.removeEventListener(b.handler);
        }
      } catch {
        /* ignore */
      }
      selectionBindingRef.current = null;
      if (instance) instance.destroy().catch(() => {});
      managerRef.current = null;
      containerRef.current?.remove();
      containerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load new file prop when changed
  const lastFileRef = useRef<Universal2DFile | null>(null);
  useEffect(() => {
    if (!file || file === lastFileRef.current || !managerRef.current) return;
    lastFileRef.current = file;
    openBuffer(file.name || 'drawing.dxf', file.data);
  }, [file, openBuffer]);

  // Load new URL prop when changed
  const lastUrlRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!dxfUrl || dxfUrl === lastUrlRef.current || !managerRef.current) return;
    lastUrlRef.current = dxfUrl;
    loadFromUrl(dxfUrl);
  }, [dxfUrl, loadFromUrl]);

  // Re-project linked BIM entities on storey switch
  useEffect(() => {
    if (bimSyncRef.current && activeStoreyId) {
      bimSyncRef.current.project(activeStoreyId);
    }
  }, [activeStoreyId]);

  const runCmd = useCallback((cmd: string, label?: string) => {
    const manager = managerRef.current;
    if (!manager) return;
    try {
      manager.sendStringToExecute(`${cmd}\n`);
      if (label) setStatusMessage(`Command: ${label}`);
    } catch (err: any) {
      setStatusMessage(`Command failed: ${err?.message || err}`);
    }
  }, []);

  const nudgeZoom = useCallback((direction: 'in' | 'out') => {
    const canvas = containerRef.current?.querySelector('canvas');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: direction === 'in' ? -240 : 240,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        bubbles: true,
        cancelable: true,
      })
    );
  }, []);

  const handleSaveDxf = useCallback(() => {
    const doc = managerRef.current?.curDocument;
    try {
      if (!doc?.database?.dxfOut) throw new Error('No drawing database to export');
      const content = doc.database.dxfOut(undefined, 6);
      const outName = `${(activeFileName || 'drawing').replace(/\.[^.]+$/, '')}_edited.dxf`;
      if (onSave) {
        onSave(content, outName);
      } else {
        const blob = new Blob([content], { type: 'application/dxf;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = outName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
      markDirty(false);
      setStatusMessage(`Saved ${outName}`);
    } catch (err: any) {
      setStatusMessage(`Save DXF failed: ${err?.message || err}`);
    }
  }, [activeFileName, markDirty, onSave]);

  const handleFileUpload = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (!f) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        if (ev.target?.result) openBuffer(f.name, ev.target.result);
      };
      reader.readAsArrayBuffer(f);
    },
    [openBuffer]
  );

  const toggleLayers = useCallback(() => {
    const next = !layersOpen;
    setLayersOpen(next);
    runCmd(next ? '-layer' : 'layerclose', next ? 'Layers' : 'Close Layers');
  }, [layersOpen, runCmd]);

  const statusTone = useMemo(() => {
    if (phase === 'error' || phase === 'unavailable') return 'text-rose-300';
    if (phase === 'loading') return 'text-sky-400';
    return 'text-[#909399]';
  }, [phase]);

  return (
    <div className="flex h-full min-h-[360px] w-full flex-col overflow-hidden bg-[#141414]" style={{ height }}>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[#4c4d4f] bg-[#1d1e1f] px-2 py-1 select-none">
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => fileInputRef.current?.click()} className={toolbarBtn} title="Open DXF or DWG">
            <FolderOpen size={12} /> Open
          </button>
          <input ref={fileInputRef} type="file" accept={getAcceptForContext('bim_import')} onChange={handleFileUpload} className="hidden" />
          <button type="button" onClick={openBlankDrawing} className={toolbarBtn} title="New blank drawing">
            <FilePlus2 size={12} /> New
          </button>
          <button
            type="button"
            onClick={handleSaveDxf}
            disabled={phase !== 'ready'}
            className="inline-flex min-h-[28px] items-center gap-1 rounded bg-[#409eff] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#66b1ff] disabled:opacity-40"
            title="Save drawing as DXF"
          >
            <Download size={12} /> Save DXF
          </button>
          <span className="mx-1 h-4 w-px bg-[#4c4d4f]" />
          {DRAW_COMMANDS.map(({ id, label, cmd, icon: Icon }) => (
            <button key={id} type="button" onClick={() => runCmd(cmd, label)} disabled={phase !== 'ready'} className={toolbarBtn} title={cmd}>
              <Icon size={12} /> {label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-[#4c4d4f]" />
          {MODIFY_COMMANDS.map(({ id, label, cmd, icon: Icon }) => (
            <button key={id} type="button" onClick={() => runCmd(cmd, label)} disabled={phase !== 'ready'} className={toolbarBtn} title={cmd}>
              <Icon size={12} /> {label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-[#4c4d4f]" />
          {ANNOTATE_COMMANDS.map(({ id, label, cmd, icon: Icon }) => (
            <button key={id} type="button" onClick={() => runCmd(cmd, label)} disabled={phase !== 'ready'} className={toolbarBtn} title={cmd}>
              <Icon size={12} /> {label}
            </button>
          ))}
          {bimStore && (
            <>
              <span className="mx-1 h-4 w-px bg-[#4c4d4f]" />
              <button type="button" onClick={() => runCmd('S_COLUMN', 'Column')} disabled={phase !== 'ready'} className={toolbarBtn} title="S_COLUMN">Col</button>
              <button type="button" onClick={() => runCmd('S_BEAM', 'Beam')} disabled={phase !== 'ready'} className={toolbarBtn} title="S_BEAM">Beam</button>
              <button type="button" onClick={() => runCmd('S_WALL', 'Wall')} disabled={phase !== 'ready'} className={toolbarBtn} title="S_WALL">Wall</button>
              <button type="button" onClick={() => runCmd('S_SLAB', 'Slab')} disabled={phase !== 'ready'} className={toolbarBtn} title="S_SLAB">Slab</button>
              <button type="button" onClick={() => runCmd('S_GRID', 'Grid')} disabled={phase !== 'ready'} className={toolbarBtn} title="S_GRID">Grid</button>
            </>
          )}
          {extraToolbar && (
            <>
              <span className="mx-1 h-4 w-px bg-[#4c4d4f]" />
              {extraToolbar}
            </>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button type="button" onClick={() => runCmd('undo', 'Undo')} disabled={phase !== 'ready'} className={toolbarBtn} title="Undo">
            <Undo2 size={12} />
          </button>
          <button type="button" onClick={() => runCmd('redo', 'Redo')} disabled={phase !== 'ready'} className={toolbarBtn} title="Redo">
            <Redo2 size={12} />
          </button>
          <button type="button" onClick={toggleLayers} disabled={phase !== 'ready'} className={toolbarBtn} title="Layers panel">
            <Layers size={12} /> Layers
          </button>
          <button type="button" onClick={() => runCmd('zoom\ne', 'Zoom Extents')} disabled={phase !== 'ready'} className={toolbarBtn} title="Zoom Extents">
            <Crosshair size={12} /> Extents
          </button>
          <button type="button" onClick={() => nudgeZoom('in')} className={toolbarBtn} title="Zoom in" aria-label="Zoom in">
            <ZoomIn size={12} />
          </button>
          <button type="button" onClick={() => nudgeZoom('out')} className={toolbarBtn} title="Zoom out" aria-label="Zoom out">
            <ZoomOut size={12} />
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {(phase === 'unavailable' || phase === 'error') && (
          <div className="absolute inset-0 z-20 flex items-center justify-center overflow-auto bg-[#141414] p-4 text-[#cdd3dd]">
            <div className="w-full max-w-md space-y-3 rounded-xl border border-[#4c4d4f] bg-[#1f2022] p-4 shadow-xl">
              <div className="flex items-start gap-2">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" />
                <div>
                  <h3 className="text-sm font-semibold text-[#e5eaf3]">
                    {phase === 'unavailable' ? '2D CAD engine unavailable' : 'Drawing could not be opened'}
                  </h3>
                  <p className="mt-1 text-[11px] text-[#909399]">{failure || ENGINE_STATUS.reason}</p>
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={openBlankDrawing} className={toolbarBtn}>
                  <RefreshCcw size={12} /> New Blank Drawing
                </button>
              </div>
            </div>
          </div>
        )}

        <div
          ref={hostRef}
          data-fundi-cad-host="true"
          style={{ position: 'relative', flex: '1 1 auto', display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, overflow: 'hidden' }}
        />

        {phase === 'loading' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#141414]/85 text-[12px] text-[#e5eaf3]">
            <Loader2 size={18} className="animate-spin text-[#409eff]" />
            <span>{statusMessage}</span>
          </div>
        )}
      </div>

      <footer className={`flex shrink-0 items-center justify-between gap-2 border-t border-[#4c4d4f] bg-[#1d1e1f] px-2 py-1 text-[10px] ${statusTone}`}>
        <span className="truncate">
          {activeFileName} {entityCount > 0 ? `(${entityCount} entities) · ` : '· '}
          {statusMessage}
        </span>
        <span className="shrink-0 text-[#909399]">
          workers {workersReady === null ? 'checking' : workersReady ? 'ready' : 'unreachable'}
        </span>
      </footer>
    </div>
  );
}
