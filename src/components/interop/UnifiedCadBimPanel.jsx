import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  PencilRuler,
  RefreshCw,
} from 'lucide-react';
import { artefactUrl, fetchModel, generate } from './cadIfcApi';
import { fromCanonicalDocument } from '../../state/engineeringModel/core';

const CadDxfViewer = lazy(() => import('./CadDxfViewer'));
const ThatOpenBimViewer = lazy(() => import('./ThatOpenBimViewer'));
const Structure3DView = lazy(() => import('./Structure3DView'));

function ViewFallback({ label = 'Loading engine…' }) {
  return (
    <div className="flex h-full min-h-[260px] w-full items-center justify-center gap-2 bg-[#141414] text-xs text-slate-400">
      <Loader2 size={16} className="animate-spin text-blue-400" />
      <span>{label}</span>
    </div>
  );
}

/**
 * Reusable MLightCAD (2D) + That Open (3D BIM) + Structure3DView panel.
 * Feeds all three viewers from the same canonical engineering model / generator.
 */
export default function UnifiedCadBimPanel({
  generator = null,
  params = null,
  modelId = null,
  autoGenerate = false,
  dxfUrl: propDxfUrl = null,
  ifcUrl: propIfcUrl = null,
  canonicalModel: propCanonicalModel = null,
  analysisResults = null,
  defaultView = '2d',
  title = 'Engineering CAD & BIM View',
  onGenerated = null,
  className = '',
}) {
  const [view, setView] = useState(defaultView);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [result, setResult] = useState(null);
  const [canonicalDoc, setCanonicalDoc] = useState(propCanonicalModel);

  useEffect(() => {
    if (propCanonicalModel) setCanonicalDoc(propCanonicalModel);
  }, [propCanonicalModel]);

  const runGenerate = useCallback(async () => {
    if (!generator) return;
    setLoading(true);
    setError(null);
    try {
      const res = await generate({
        generator,
        params: params || {},
        modelId: modelId || undefined,
      });
      setResult(res);
      const resolvedModelId = res?.model_id || modelId || generator;
      let doc = res?.canonical_model || null;
      if (!doc && resolvedModelId) {
        try {
          doc = await fetchModel(resolvedModelId);
        } catch {
          doc = null;
        }
      }
      if (doc) setCanonicalDoc(doc);
      if (onGenerated) onGenerated(res, doc);
    } catch (err) {
      setError(err?.message || 'Failed to generate CAD/BIM artefacts');
    } finally {
      setLoading(false);
    }
  }, [generator, params, modelId, onGenerated]);

  useEffect(() => {
    if (autoGenerate && generator && !propDxfUrl && !propIfcUrl) {
      runGenerate();
    }
  }, [autoGenerate, generator, propDxfUrl, propIfcUrl, runGenerate]);

  const dxfUrl = propDxfUrl || result?.dxf_url || (result?.drawing_id ? artefactUrl(result.drawing_id, 'dxf') : null);
  const ifcUrl = propIfcUrl || result?.ifc_url || (result?.model_id ? artefactUrl(result.model_id, 'ifc') : null);

  const elements = useMemo(() => canonicalDoc?.elements || [], [canonicalDoc]);
  const engineeringModel = useMemo(() => {
    if (!canonicalDoc) return null;
    try {
      return fromCanonicalDocument(canonicalDoc);
    } catch {
      return null;
    }
  }, [canonicalDoc]);

  const selectedElement = useMemo(
    () => elements.find((el) => el.id === selectedId) || null,
    [elements, selectedId]
  );

  const focusGuid = selectedElement?.ifc_guid || selectedElement?.guid || null;

  return (
    <div className={`flex flex-col overflow-hidden rounded-xl border border-gray-200 dark:border-slate-800 bg-[#141414] text-slate-100 ${className}`}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#1b1f24] px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-200 truncate">{title}</span>
          {result?.drawing_id && (
            <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-mono text-blue-300">
              {result.drawing_id}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: '2d', label: '2D CAD (MLightCAD)', icon: PencilRuler },
            { id: 'bim', label: '3D BIM (Open)', icon: Layers },
            { id: '3d', label: '3D Structure', icon: Box },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                view === id
                  ? 'bg-blue-600 text-white'
                  : 'bg-[#262b33] text-slate-300 hover:bg-[#303640]'
              }`}
            >
              <Icon size={12} />
              <span>{label}</span>
            </button>
          ))}

          {generator && (
            <button
              type="button"
              onClick={runGenerate}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-[#262b33] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-[#303640] disabled:opacity-50"
            >
              {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
              <span>{result ? 'Regenerate' : 'Generate CAD/BIM'}</span>
            </button>
          )}

          {dxfUrl && (
            <a
              href={dxfUrl}
              download
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-[#262b33] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#303640]"
              title="Download DXF"
            >
              <Download size={12} /> DXF
            </a>
          )}
          {ifcUrl && (
            <a
              href={ifcUrl}
              download
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-[#262b33] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#303640]"
              title="Download IFC"
            >
              <Download size={12} /> IFC
            </a>
          )}
          <a
            href="/interop/cad-bim"
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-[#262b33] px-2 py-1 text-[11px] text-blue-300 hover:bg-[#303640]"
            title="Open Full Workbench"
          >
            <ExternalLink size={12} />
          </a>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex items-center justify-between gap-2 border-b border-red-900/50 bg-red-950/60 px-3 py-2 text-xs text-red-200">
          <div className="flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
          {generator && (
            <button
              type="button"
              onClick={runGenerate}
              className="rounded bg-red-800/60 px-2 py-0.5 text-[11px] font-medium hover:bg-red-700/60"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Viewport */}
      <div
        data-canvas-interactive="true"
        className="relative flex-1 min-h-[340px] w-full"
        style={{ height: 'min(62dvh, 540px)' }}
      >
        <Suspense fallback={<ViewFallback />}>
          {view === '2d' && (
            <CadDxfViewer
              dxfUrl={dxfUrl}
              dark
              height="100%"
            />
          )}
          {view === 'bim' && (
            <ThatOpenBimViewer
              ifcUrl={ifcUrl}
              elements={elements}
              focusGuid={focusGuid}
              selectedGuid={focusGuid}
              onSelect={(el) => setSelectedId(el?.id || null)}
            />
          )}
          {view === '3d' && (
            <Structure3DView
              model={engineeringModel}
              analysis={analysisResults}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
}
