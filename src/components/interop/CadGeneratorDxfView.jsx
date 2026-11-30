/**
 * CadGeneratorDxfView — Reusable Phase 12 2D Engineering Drawing Viewer.
 *
 * Requests an authoritative DXF from the Python CAD Generator via
 * `POST /api/cad-ifc/draw`, caches the DXF locally for offline viewing,
 * and renders/edits it inside MLightCAD (`CadDxfViewer`).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, Download, Loader2, Maximize2, Minimize2, RefreshCw, WifiOff } from 'lucide-react';
import { API_BASE } from '../../config/runtime';
import { useNavigationController } from '../../navigation/NavigationContext';
import CadDxfViewer from './CadDxfViewer';

const CACHE_PREFIX = 'fundi_cad_draw_cache_';

function base64ToBlobUrl(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'application/dxf' });
  return URL.createObjectURL(blob);
}

export default function CadGeneratorDxfView({
  projectId = 'fundi-design',
  elementId = 'member-1',
  elementType = 'beam',
  designRevision = 1,
  drawingRevision = 1,
  parameters = {},
  reinforcement = {},
  materials = {},
  codeChecks = {},
  height = '440px',
  isDark = false,
  title,
}) {
  const [dxfUrl, setDxfUrl] = useState(null);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [isOfflineCache, setIsOfflineCache] = useState(false);
  const [viewerStatus, setViewerStatus] = useState(null);
  const [immersive, setImmersive] = useState(false);
  const blobUrlRef = useRef(null);
  const nav = useNavigationController();

  useEffect(() => {
    if (!immersive || !nav?.registerImmersiveExit) return undefined;
    return nav.registerImmersiveExit(() => setImmersive(false));
  }, [immersive, nav]);

  const cacheKey = `${CACHE_PREFIX}${elementType}_${elementId}`;
  const paramsKey = useMemo(
    () => JSON.stringify({ elementType, designRevision, drawingRevision, parameters, reinforcement }),
    [elementType, designRevision, drawingRevision, parameters, reinforcement]
  );

  const revokeBlob = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  };

  const generateDrawing = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsOfflineCache(false);
    try {
      const res = await axios.post(`${API_BASE}/api/cad-ifc/draw`, {
        project_id: projectId,
        element_id: elementId,
        element_type: elementType,
        design_revision: designRevision,
        drawing_revision: drawingRevision,
        parameters,
        reinforcement,
        materials,
        code_checks: codeChecks,
        units: 'mm',
        include_dxf_base64: true,
      });
      const data = res.data || {};
      if (!data.success) {
        throw new Error((data.errors || []).join('; ') || 'CAD Generator failed');
      }

      revokeBlob();
      let resolvedUrl = data.dxf_api_url ? `${API_BASE}${data.dxf_api_url}` : null;
      if (data.dxf_base64) {
        try {
          localStorage.setItem(
            cacheKey,
            JSON.stringify({ dxf_base64: data.dxf_base64, drawing_id: data.drawing_id, paramsKey })
          );
          const blobUrl = base64ToBlobUrl(data.dxf_base64);
          blobUrlRef.current = blobUrl;
          resolvedUrl = blobUrl;
        } catch {
          // Ignore quota errors on localStorage; fall back to API URL
        }
      }
      setDxfUrl(resolvedUrl);
      setMeta(data);
    } catch (err) {
      // Fallback to offline cached DXF if available
      try {
        const cachedRaw = localStorage.getItem(cacheKey);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          if (cached?.dxf_base64) {
            revokeBlob();
            const blobUrl = base64ToBlobUrl(cached.dxf_base64);
            blobUrlRef.current = blobUrl;
            setDxfUrl(blobUrl);
            setIsOfflineCache(true);
            setError(null);
            setLoading(false);
            return;
          }
        }
      } catch {
        /* ignore cache parse errors */
      }
      setError(err.response?.data?.detail || err.message || 'Failed to generate CAD drawing');
    } finally {
      setLoading(false);
    }
  }, [API_BASE, cacheKey, codeChecks, designRevision, drawingRevision, elementId, elementType, materials, parameters, paramsKey, projectId, reinforcement]);

  useEffect(() => {
    generateDrawing();
    return () => revokeBlob();
  }, [generateDrawing]);

  return (
    <div
      className={
        immersive
          ? 'fixed inset-0 z-[95] flex flex-col bg-white dark:bg-[#0B132B] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]'
          : 'flex h-full min-h-0 flex-col rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-[#0B132B] overflow-hidden'
      }
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-[#111C38] text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-gray-800 dark:text-slate-100">
            {title || `CAD Generator + MLightCAD (${elementType})`}
          </span>
          {meta && (
            <span className="text-[11px] font-mono text-gray-500 dark:text-slate-400">
              {meta.entity_count} entities · {meta.xdata_count} XDATA
            </span>
          )}
          {isOfflineCache && (
            <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
              <WifiOff size={10} /> Offline cache
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {dxfUrl && (
            <a
              href={dxfUrl}
              download={`${elementType}_${elementId}.dxf`}
              className="inline-flex items-center gap-1 rounded border border-gray-300 dark:border-slate-600 px-2 py-1 text-[11px] font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
            >
              <Download size={12} /> DXF
            </a>
          )}
          <button
            type="button"
            onClick={generateDrawing}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            <span className="hidden sm:inline">Regenerate</span>
          </button>
          <button
            type="button"
            onClick={() => setImmersive((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-gray-300 dark:border-slate-600 px-2 py-1 text-[11px] font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
            title={immersive ? 'Exit full screen' : 'Full-screen canvas'}
          >
            {immersive ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            <span className="hidden sm:inline">{immersive ? 'Exit' : 'Expand'}</span>
          </button>
        </div>
      </div>

      {loading && !dxfUrl && (
        <div className="flex items-center justify-center gap-2 p-10 text-xs text-gray-500">
          <Loader2 size={16} className="animate-spin text-blue-600" />
          <span>Generating DXF from verified engineering parameters…</span>
        </div>
      )}

      {error && !dxfUrl && (
        <div className="flex items-start gap-2 p-4 text-xs text-red-700 bg-red-50 dark:bg-red-950/30 dark:text-red-300">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">CAD drawing generation failed</p>
            <p className="mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {dxfUrl && (
        <div className="relative min-h-0 flex-1" style={{ height: immersive ? '100%' : height }}>
          <CadDxfViewer
            dxfUrl={dxfUrl}
            height="100%"
            theme={isDark ? 'dark' : 'light'}
            onStatus={setViewerStatus}
          />
          {viewerStatus?.state === 'error' && (
            <div className="absolute bottom-2 left-2 right-2 rounded bg-amber-900/90 px-3 py-1.5 text-[11px] text-amber-100">
              MLightCAD viewer note: {viewerStatus.message}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
