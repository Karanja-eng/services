import React, { lazy, Suspense, useMemo, useState } from 'react';
import { useProjectContext, useSite } from '../../../bim/ProjectContext';
import { listAssemblies } from '../../../bim/assemblies/AssemblyRegistry';
import { isElementDesignStale } from '../../../bim/StructuralBridge';
import { getViewportHost } from '../../../bim/ViewportHost';
import { exportLayoutPdfBytes } from '../../../bim/layoutExport';
import { createQsSyncClient } from './qsSyncClient';
import { API_BASE } from '../../../config/runtime';

const LiveBOQPanel = lazy(() => import('./LiveBOQPanel'));
const ModelCheckerPanel = lazy(() => import('./ModelCheckerPanel'));
const StructuralPanel = lazy(() => import('./StructuralPanel'));
const BIMAssistant = lazy(() => import('../Assistant/BIMAssistant'));

const TABS = [
  { id: 'props', label: 'Props' },
  { id: 'boq', label: 'BOQ' },
  { id: 'checks', label: 'Checks' },
  { id: 'struct', label: 'Struct' },
  { id: 'layers', label: 'Layers' },
  { id: 'files', label: 'Files' },
  { id: 'ai', label: 'AI' },
];

const SITE_OVERLAY_LAYERS = [
  ['site-boundary', 'Site boundary'],
  ['site-terrain-eg', 'Terrain EG'],
  ['site-terrain-fg', 'Terrain FG'],
  ['site-contours', 'Contours'],
  ['site-setbacks', 'Setbacks'],
  ['site-footprints', 'Building footprints'],
  ['site-boreholes', 'Boreholes'],
];

export default function StudioInspectorTabs({ selectedElement, children }) {
  const [tab, setTab] = useState('props');
  const [tradeColor, setTradeColor] = useState(false);
  const [clashOverlay, setClashOverlay] = useState(false);
  const [mepOverlay, setMepOverlay] = useState(false);
  const [siteLayerVisibility, setSiteLayerVisibility] = useState(
    () => Object.fromEntries(SITE_OVERLAY_LAYERS.map(([id]) => [id, false])),
  );
  const [fileMsg, setFileMsg] = useState('');

  const { store, projectId, importDxfFile, importFundiBytes, exportFundiBytes } = useProjectContext();
  const site = useSite();
  const model = store.getModel();
  const version = store.getVersion();

  const qsClient = useMemo(() => createQsSyncClient(projectId || 'default'), [projectId]);
  const assemblies = useMemo(() => listAssemblies(), []);

  const isStale = useMemo(() => {
    if (!selectedElement) return false;
    const el = model.elements.find((e) => e.id === selectedElement.id);
    return el ? isElementDesignStale(el, version, model) : false;
  }, [selectedElement, model, version]);

  const toggleMep = () => {
    const next = !mepOverlay;
    setMepOverlay(next);
    try {
      getViewportHost().setLayerVisible('mode:mep', next);
    } catch {}
  };

  const toggleSiteLayer = async (layerId) => {
    const nextState = { ...siteLayerVisibility, [layerId]: !siteLayerVisibility[layerId] };
    setSiteLayerVisibility(nextState);
    if (!site) {
      setFileMsg('No site model is available. Create a site plot or import survey data first.');
      return;
    }
    try {
      const host = getViewportHost();
      const { createSiteOverlayLayers } = await import('../../../bim/siteLayers');
      for (const layer of createSiteOverlayLayers(site)) {
        layer.setVisible(Boolean(nextState[layer.id]));
        host.addLayer(layer);
      }
      setFileMsg(`Updated ${layerId.replace('site-', '').replaceAll('-', ' ')} visibility.`);
    } catch (error) {
      setFileMsg(`Site layer render failed: ${error.message}`);
    }
  };

  const handleExportLayoutPdf = () => {
    const bytes = exportLayoutPdfBytes(model, {
      sheetNumber: 'A101',
      title: 'General Arrangement',
      paperSize: 'a3',
      views: [],
    });
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${model.meta?.name || 'layout'}_A101.pdf`;
    a.click();
    URL.revokeObjectURL(url);
    setFileMsg('Layout PDF exported.');
  };

  const handleExportFundi = async () => {
    const bytes = await exportFundiBytes();
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${model.meta?.name || 'project'}.fundi`;
    a.click();
    URL.revokeObjectURL(url);
    setFileMsg('.fundi exported.');
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap gap-1 border-b border-gray-200 dark:border-[#1E305C] p-1.5 bg-gray-50 dark:bg-[#070D1E]">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-2 py-1 rounded text-[11px] font-semibold ${
              tab === t.id
                ? 'bg-blue-600 text-white'
                : 'text-gray-600 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto">
        {tab === 'props' && (
          <div>
            {isStale && (
              <div className="m-2 rounded border border-amber-500 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-blue-600">
                STALE — model/soil changed since last design
              </div>
            )}
            {children}
          </div>
        )}

        {tab === 'boq' && (
          <div className="p-2 space-y-2">
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={tradeColor} onChange={(e) => setTradeColor(e.target.checked)} />
              TRADE colour mode
            </label>
            <Suspense fallback={<div className="text-xs opacity-60 p-2">Loading BOQ…</div>}>
              <LiveBOQPanel client={qsClient} />
            </Suspense>
          </div>
        )}

        {tab === 'checks' && (
          <div className="p-2 space-y-2">
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={clashOverlay} onChange={(e) => setClashOverlay(e.target.checked)} />
              Clash overlay
            </label>
            <Suspense fallback={<div className="text-xs opacity-60 p-2">Loading Checker…</div>}>
              <ModelCheckerPanel projectId={projectId || 'default'} onZoomToClash={() => {}} />
            </Suspense>
          </div>
        )}

        {tab === 'struct' && (
          <div className="p-2 space-y-2">
            {isStale && <span className="inline-block rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-blue-600">STALE</span>}
            <Suspense fallback={<div className="text-xs opacity-60 p-2">Loading Structural…</div>}>
              <StructuralPanel
                projectId={projectId || 'default'}
                entityId={selectedElement?.id ?? null}
                entityType={selectedElement?.type ?? null}
              />
            </Suspense>
            <div className="border-t pt-2">
              <div className="text-xs font-bold mb-1">Assemblies ({assemblies.length})</div>
              <ul className="space-y-1 text-[11px]">
                {assemblies.slice(0, 8).map((a) => (
                  <li key={a.id} className="rounded border border-gray-200 dark:border-slate-700 px-2 py-1">
                    {a.name}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {tab === 'layers' && (
          <div className="p-3 space-y-2 text-xs">
            <div className="font-semibold">Site model overlays</div>
            {SITE_OVERLAY_LAYERS.map(([id, label]) => (
              <label key={id} className="flex items-center gap-2">
                <input type="checkbox" checked={Boolean(siteLayerVisibility[id])} onChange={() => toggleSiteLayer(id)} />
                {label}
              </label>
            ))}
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={mepOverlay} onChange={toggleMep} />
              MEP Overlay &amp; Circuits
            </label>
            {fileMsg && <p role="status" className="text-[11px] text-blue-600 dark:text-blue-400">{fileMsg}</p>}
          </div>
        )}

        {tab === 'files' && (
          <div className="p-3 space-y-2 text-xs">
            <button type="button" onClick={handleExportLayoutPdf} className="w-full rounded bg-blue-600 px-3 py-1.5 text-white font-semibold">
              Export Layout PDF (NCA)
            </button>
            <button type="button" onClick={handleExportFundi} className="w-full rounded bg-slate-700 px-3 py-1.5 text-white font-semibold">
              Export .fundi Project
            </button>
            <label className="block">
              <span className="block font-semibold mb-1">Import .fundi</span>
              <input
                type="file"
                accept=".fundi"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const buf = new Uint8Array(await f.arrayBuffer());
                  await importFundiBytes(buf);
                  setFileMsg(`Imported ${f.name}`);
                }}
              />
            </label>
            <label className="block">
              <span className="block font-semibold mb-1">Import DXF</span>
              <input
                type="file"
                accept=".dxf"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  await importDxfFile(f);
                  setFileMsg(`Imported ${f.name}`);
                }}
              />
            </label>
            {fileMsg && <div className="text-emerald-600 font-medium">{fileMsg}</div>}
          </div>
        )}

        {tab === 'ai' && (
          <div className="p-2">
            <Suspense fallback={<div className="text-xs opacity-60 p-2">Loading Assistant…</div>}>
              <BIMAssistant projectId={projectId || 'default'} apiBaseUrl={API_BASE} />
            </Suspense>
          </div>
        )}
      </div>
    </div>
  );
}
