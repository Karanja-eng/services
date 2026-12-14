import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  TerraDraw,
  TerraDrawLineStringMode,
  TerraDrawPointMode,
  TerraDrawPolygonMode,
  TerraDrawSelectMode,
} from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import { AlertTriangle, CheckCircle, Compass, Layers, MapPin, Ruler, ShieldCheck } from 'lucide-react';
import { useProjectContext, useSite, useSiteDiagnostics } from '../../../bim/ProjectContext';
import { Commands, newId } from '../../../bim/engine/bim-store';
import { pickUtmZone, transform } from '../../../bim/engine/site-crs';
import { exportGeoJsonWgs84 } from '../../../bim/engine/site-export';
import { sitePolygonArea, sitePolygonPerimeter } from '../../../bim/engine/site-math';
import { validateFootprint } from '../../../bim/engine/site-rules';
import {
  getImageryProvider,
  listImageryProviders,
  MAP_PRELIMINARY_BANNER,
  registerCustomXyzProvider,
} from '../../../bim/map/imageryProviders';
import { getViewportHost } from '../../../bim/ViewportHost';

/** Pluggable geocoder interface; default handles coordinate entry (lat, lon). */
export const DEFAULT_COORDINATE_GEOCODER = {
  id: 'coordinate-entry',
  async search(query) {
    const m = /^\s*([+-]?\d+(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)\s*$/.exec(query);
    if (!m) return [];
    const a = parseFloat(m[1]);
    const b = parseFloat(m[2]);
    // Accept lat, lon when |lat| <= 90
    if (Math.abs(a) <= 90 && Math.abs(b) <= 180) {
      return [{ label: `${a.toFixed(5)}, ${b.toFixed(5)}`, lat: a, lon: b }];
    }
    return [];
  },
};

export default function SiteMapSurface({
  isDark = false,
  geocoder = DEFAULT_COORDINATE_GEOCODER,
}) {
  const { store, scheduler } = useProjectContext();
  const site = useSite();
  const diagnostics = useSiteDiagnostics();

  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const drawRef = useRef(null);
  const [drawMode, setDrawMode] = useState('select');
  const [providerId, setProviderId] = useState('osm-standard');
  const [customUrl, setCustomUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('-1.2921, 36.8219');
  const [measureText, setMeasureText] = useState('');
  const [showAttestModal, setShowAttestModal] = useState(false);
  const [attestForm, setAttestForm] = useState({
    by: '',
    date: new Date().toISOString().slice(0, 10),
    ref: '',
    note: '',
    to: 'field-verified',
  });
  const [setbackRules] = useState({ default: 2.0, label: 'verify against county/planning rules' });

  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  const targetEpsg = site?.crs?.horizontalEpsg ?? 32737;

  // Exclusive WebGL mode: suspend ViewportHost on mount, resume on unmount
  useEffect(() => {
    const host = getViewportHost();
    host.suspend();
    return () => {
      host.resume();
    };
  }, []);

  // Build MapLibre instance
  useEffect(() => {
    if (!containerRef.current) return;
    const provider = getImageryProvider(providerId) ?? listImageryProviders()[0];
    const center = site?.crs?.originLatLon
      ? [site.crs.originLatLon[1], site.crs.originLatLon[0]]
      : [36.8219, -1.2921];

    const style = {
      version: 8,
      sources: {
        basemap:
          provider.type === 'local-image' && provider.coordinatesWgs84
            ? { type: 'image', url: provider.urlTemplate, coordinates: provider.coordinatesWgs84 }
            : {
                type: 'raster',
                tiles: [provider.urlTemplate],
                tileSize: 256,
                attribution: provider.attribution,
                maxzoom: provider.maxZoom,
              },
      },
      layers: [{ id: 'basemap-layer', type: 'raster', source: 'basemap' }],
    };

    const map = new maplibregl.Map({
      container: containerRef.current,
      style,
      center,
      zoom: 16,
      pitchWithRotate: !isAndroid,
      maxPitch: isAndroid ? 0 : 60,
      pixelRatio: isAndroid ? Math.min(window.devicePixelRatio || 1, 1.5) : undefined,
    });
    mapRef.current = map;

    map.on('load', () => {
      map.addSource('site-overlay', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'site-plot-fill',
        type: 'fill',
        source: 'site-overlay',
        filter: ['==', ['get', 'kind'], 'plot'],
        paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.15 },
      });
      map.addLayer({
        id: 'site-plot-line',
        type: 'line',
        source: 'site-overlay',
        filter: ['==', ['get', 'kind'], 'plot'],
        paint: { 'line-color': '#f59e0b', 'line-width': 2, 'line-dasharray': [2, 2] },
      });
      map.addLayer({
        id: 'site-setbacks-line',
        type: 'line',
        source: 'site-overlay',
        filter: ['==', ['get', 'kind'], 'setback'],
        paint: { 'line-color': '#ec4899', 'line-width': 1.5, 'line-dasharray': [3, 2] },
      });
      map.addLayer({
        id: 'site-footprints-line',
        type: 'line',
        source: 'site-overlay',
        filter: ['==', ['get', 'kind'], 'footprint'],
        paint: { 'line-color': '#2563eb', 'line-width': 2 },
      });
      map.addLayer({
        id: 'site-contours-line',
        type: 'line',
        source: 'site-overlay',
        filter: ['==', ['get', 'kind'], 'contour'],
        paint: { 'line-color': '#d97706', 'line-width': 1 },
      });
      map.addLayer({
        id: 'site-points',
        type: 'circle',
        source: 'site-overlay',
        filter: ['in', ['get', 'kind'], ['literal', ['station', 'borehole']]],
        paint: {
          'circle-radius': 5,
          'circle-color': ['case', ['==', ['get', 'kind'], 'borehole'], '#ef4444', '#22c55e'],
        },
      });

      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [
          new TerraDrawSelectMode(),
          new TerraDrawPolygonMode(),
          new TerraDrawPointMode(),
          new TerraDrawLineStringMode(),
        ],
      });
      draw.start();
      draw.on('finish', (id) => {
        const snap = draw.getSnapshot().find((f) => f.id === id);
        if (!snap) return;
        const epsg = store.getModel().site?.crs?.horizontalEpsg;

        if (snap.geometry.type === 'Polygon') {
          const ring = snap.geometry.coordinates[0] ?? [];
          const openRing = ring.length > 1 ? ring.slice(0, -1) : ring;
          if (openRing.length < 3) return;
          const resolvedEpsg = epsg ?? pickUtmZone(openRing[0][0], 'WGS84', openRing[0][1]).epsg;
          if (!epsg) {
            store.execute(
              Commands.setSiteCrs({
                horizontalEpsg: resolvedEpsg,
                verticalDatum: 'EGM96',
                originLatLon: [openRing[0][1], openRing[0][0]],
              }),
            );
          }
          const vertices = openRing.map(([lon, lat], idx) => {
            const p = transform({ e: lon, n: lat }, 4326, resolvedEpsg);
            return { id: `V${idx + 1}`, e: p.e, n: p.n, provenance: 'map-derived' };
          });
          store.execute(
            Commands.setPlot({
              id: store.getModel().site?.plot?.id ?? newId('plot'),
              vertices,
              provenance: 'map-derived',
            }),
          );
          draw.removeFeatures([id]);
        } else if (snap.geometry.type === 'Point') {
          const [lon, lat] = snap.geometry.coordinates;
          const resolvedEpsg = epsg ?? pickUtmZone(lon, 'WGS84', lat).epsg;
          if (!epsg) {
            store.execute(
              Commands.setSiteCrs({
                horizontalEpsg: resolvedEpsg,
                verticalDatum: 'EGM96',
                originLatLon: [lat, lon],
              }),
            );
          }
          const p = transform({ e: lon, n: lat }, 4326, resolvedEpsg);
          if (drawMode === 'borehole') {
            store.execute(
              Commands.addBorehole({
                id: newId('bh'),
                kind: 'borehole',
                e: p.e,
                n: p.n,
                provenance: 'map-derived',
              }),
            );
          } else {
            const kind = drawMode === 'control' ? 'control' : 'spot';
            store.execute(
              Commands.addStation({
                id: newId('st'),
                name: `${kind.toUpperCase()}_${(store.getModel().site?.stations?.length ?? 0) + 1}`,
                e: p.e,
                n: p.n,
                kind,
                provenance: 'map-derived',
              }),
            );
          }
          draw.removeFeatures([id]);
        } else if (snap.geometry.type === 'LineString') {
          const coords = snap.geometry.coordinates;
          if (coords.length >= 2) {
            const resolvedEpsg = epsg ?? pickUtmZone(coords[0][0], 'WGS84', coords[0][1]).epsg;
            let len = 0;
            for (let i = 0; i + 1 < coords.length; i++) {
              const a = transform({ e: coords[i][0], n: coords[i][1] }, 4326, resolvedEpsg);
              const b = transform({ e: coords[i + 1][0], n: coords[i + 1][1] }, 4326, resolvedEpsg);
              len += Math.hypot(b.e - a.e, b.n - a.n);
            }
            setMeasureText(`Measured distance: ${len.toFixed(2)} m`);
          }
        }
      });
      drawRef.current = draw;
    });

    return () => {
      drawRef.current?.stop?.();
      drawRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [providerId, isAndroid]);

  // Sync SiteModel GeoJSON overlay to MapLibre
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !site) return;
    const src = map.getSource('site-overlay');
    if (src && typeof src.setData === 'function') {
      src.setData(exportGeoJsonWgs84(site));
    }
  }, [site]);

  const handleModeChange = (mode, terraMode) => {
    setDrawMode(mode);
    try {
      drawRef.current?.setMode(terraMode);
    } catch {
      // Map still initializing
    }
  };

  const handleSearch = async () => {
    const hits = await geocoder.search(searchQuery);
    if (hits.length > 0 && mapRef.current) {
      mapRef.current.flyTo({ center: [hits[0].lon, hits[0].lat], zoom: 17 });
    }
  };

  const handleAddCustomBasemap = () => {
    if (!customUrl.trim()) return;
    const id = `custom_${Date.now()}`;
    registerCustomXyzProvider({ id, name: 'Custom XYZ', urlTemplate: customUrl.trim() });
    setProviderId(id);
    setCustomUrl('');
  };

  const handleVertexEdit = (vertexId, field, value) => {
    const num = parseFloat(value);
    if (!Number.isFinite(num)) return;
    store.execute(Commands.editPlotVertex(vertexId, { [field]: num, provenance: 'imported' }));
  };

  const handleAttestSubmit = () => {
    if (!site) return;
    const ids = [
      ...(site.plot ? [site.plot.id, ...site.plot.vertices.map((v) => v.id)] : []),
      ...site.stations.map((s) => s.id),
      ...site.boreholes.map((b) => b.id),
    ];
    if (!ids.length) return;
    store.execute(
      Commands.upgradeProvenance(ids, attestForm.to, {
        by: attestForm.by,
        date: attestForm.date,
        ref: attestForm.ref,
        note: attestForm.note,
      }),
    );
    setShowAttestModal(false);
  };

  const plotStats = useMemo(() => {
    if (!site?.plot || site.plot.vertices.length < 3) return { area: 0, perimeter: 0, coveragePct: 0 };
    const area = sitePolygonArea(site.plot.vertices);
    const perimeter = sitePolygonPerimeter(site.plot.vertices);
    let coveragePct = 0;
    if (site.footprints?.length) {
      const val = validateFootprint(site.footprints[0], site.plot, setbackRules, { allFootprints: site.footprints });
      coveragePct = val.coveragePct;
    }
    return { area, perimeter, coveragePct };
  }, [site, setbackRules]);

  const providers = listImageryProviders();
  const activeProvider = getImageryProvider(providerId);

  return (
    <div className="space-y-4">
      {(diagnostics.hasPreliminaryGeometry || !site?.plot) && (
        <div className="bg-amber-500/15 border border-amber-500 rounded-lg p-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{MAP_PRELIMINARY_BANNER}</span>
          </div>
          {site && (
            <button
              onClick={() => setShowAttestModal(true)}
              className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Attest Survey
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="lat, lon (e.g. -1.2921, 36.8219)"
          className={`px-3 py-1.5 rounded border text-xs w-56 ${isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-300'}`}
        />
        <button onClick={handleSearch} className="px-3 py-1.5 rounded bg-blue-600 text-white text-xs font-semibold flex items-center gap-1">
          <Compass className="w-3.5 h-3.5" /> Go
        </button>

        <select
          value={providerId}
          onChange={(e) => setProviderId(e.target.value)}
          className={`px-2 py-1.5 rounded border text-xs ${isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-300'}`}
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>

        <input
          type="text"
          value={customUrl}
          onChange={(e) => setCustomUrl(e.target.value)}
          placeholder="Custom XYZ URL ({z}/{x}/{y})"
          className={`px-2 py-1.5 rounded border text-xs w-48 ${isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-300'}`}
        />
        <button onClick={handleAddCustomBasemap} className="px-2 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs">
          Use XYZ
        </button>
      </div>

      {activeProvider && (
        <div className="text-[11px] opacity-70">
          Basemap: {activeProvider.attribution} — {activeProvider.licenceNote}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'select', label: 'Select', terra: 'select' },
          { id: 'plot', label: 'Draw Plot', terra: 'polygon' },
          { id: 'station', label: 'Add Station', terra: 'point' },
          { id: 'control', label: 'Add Control', terra: 'point' },
          { id: 'borehole', label: 'Add Borehole', terra: 'point' },
          { id: 'measure', label: 'Measure', terra: 'linestring' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => handleModeChange(t.id, t.terra)}
            className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1 ${
              drawMode === t.id ? 'bg-blue-600 text-white' : 'bg-gray-200 dark:bg-gray-700'
            }`}
          >
            {t.id === 'measure' ? <Ruler className="w-3.5 h-3.5" /> : <MapPin className="w-3.5 h-3.5" />}
            {t.label}
          </button>
        ))}
        {measureText && <span className="text-xs font-medium self-center ml-2 text-blue-500">{measureText}</span>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div ref={containerRef} className="lg:col-span-2 h-[480px] rounded-lg border border-gray-300 dark:border-gray-700 overflow-hidden" />

        <div className={`rounded-lg border p-4 space-y-4 ${isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`}>
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Layers className="w-4 h-4 text-blue-500" />
            Site Summary (EPSG:{targetEpsg})
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="p-2 rounded bg-gray-100 dark:bg-gray-900">
              <div className="opacity-70">Area</div>
              <div className="font-bold">{plotStats.area.toFixed(1)} m²</div>
            </div>
            <div className="p-2 rounded bg-gray-100 dark:bg-gray-900">
              <div className="opacity-70">Perimeter</div>
              <div className="font-bold">{plotStats.perimeter.toFixed(1)} m</div>
            </div>
            <div className="p-2 rounded bg-gray-100 dark:bg-gray-900">
              <div className="opacity-70">Coverage</div>
              <div className="font-bold">{plotStats.coveragePct.toFixed(1)}%</div>
            </div>
          </div>

          <div className="text-xs font-semibold">Plot Vertices (editable → imported)</div>
          <div className="max-h-64 overflow-y-auto space-y-1.5 text-xs">
            {(site?.plot?.vertices ?? []).map((v) => (
              <div key={v.id} className="grid grid-cols-4 gap-1 items-center">
                <span className="font-mono truncate">{v.id}</span>
                <input
                  type="number"
                  value={v.e.toFixed(2)}
                  onChange={(e) => handleVertexEdit(v.id, 'e', e.target.value)}
                  className="px-1.5 py-1 rounded border bg-transparent"
                />
                <input
                  type="number"
                  value={v.n.toFixed(2)}
                  onChange={(e) => handleVertexEdit(v.id, 'n', e.target.value)}
                  className="px-1.5 py-1 rounded border bg-transparent"
                />
                <span className="text-[10px] opacity-75 truncate">{v.provenance}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {showAttestModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className={`max-w-md w-full rounded-lg p-5 space-y-3 ${isDark ? 'bg-gray-800 text-white' : 'bg-white text-gray-900'}`}>
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle className="w-5 h-5 text-green-500" />
              Attest & Upgrade Survey Provenance
            </div>
            <input
              type="text"
              placeholder="Licensed Surveyor Name"
              value={attestForm.by}
              onChange={(e) => setAttestForm({ ...attestForm, by: e.target.value })}
              className="w-full px-3 py-2 rounded border text-xs bg-transparent"
            />
            <input
              type="text"
              placeholder="Registration / ISK Ref"
              value={attestForm.ref}
              onChange={(e) => setAttestForm({ ...attestForm, ref: e.target.value })}
              className="w-full px-3 py-2 rounded border text-xs bg-transparent"
            />
            <input
              type="date"
              value={attestForm.date}
              onChange={(e) => setAttestForm({ ...attestForm, date: e.target.value })}
              className="w-full px-3 py-2 rounded border text-xs bg-transparent"
            />
            <select
              value={attestForm.to}
              onChange={(e) => setAttestForm({ ...attestForm, to: e.target.value })}
              className="w-full px-3 py-2 rounded border text-xs bg-transparent"
            >
              <option value="field-verified">field-verified</option>
              <option value="cadastral">cadastral</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setShowAttestModal(false)} className="px-3 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs">Cancel</button>
              <button
                onClick={handleAttestSubmit}
                disabled={!attestForm.by.trim() || !attestForm.ref.trim()}
                className="px-3 py-1.5 rounded bg-green-600 disabled:bg-gray-400 text-white text-xs font-semibold"
              >
                Confirm Attestation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
