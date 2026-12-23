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
import { footprintFromModel } from '../../../bim/engine/site-transform';
import {
  getImageryProvider,
  listImageryProviders,
  MAP_PRELIMINARY_BANNER,
  registerCustomXyzProvider,
} from '../../../bim/map/imageryProviders';
import { getViewportHost } from '../../../bim/ViewportHost';

maplibregl.setWorkerUrl(
  `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/maplibre-gl-worker.mjs`,
);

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
  const { store } = useProjectContext();
  const site = useSite();
  const diagnostics = useSiteDiagnostics();

  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const drawRef = useRef(null);
  const drawModeRef = useRef('select');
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
  const [setbackRules, setSetbackRules] = useState({ default: 2.0, label: 'verify against county/planning rules' });
  const [footprintWidth, setFootprintWidth] = useState(20);
  const [footprintDepth, setFootprintDepth] = useState(12);
  const [footprintRotation, setFootprintRotation] = useState(0);
  const [footprintOrigin, setFootprintOrigin] = useState({ e: '', n: '' });
  const [footprintMessage, setFootprintMessage] = useState('');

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

    map.on('click', (event) => {
      if (drawModeRef.current !== 'move-footprint') return;
      const currentSite = store.getModel().site;
      const footprint = currentSite?.footprints?.[0];
      if (!footprint) {
        setFootprintMessage('Place a footprint before moving it.');
        return;
      }
      const epsg = currentSite.crs?.horizontalEpsg ?? 32737;
      const p = transform({ e: event.lngLat.lng, n: event.lngLat.lat }, 4326, epsg);
      store.execute(Commands.placeFootprint({ ...footprint, origin: { e: p.e, n: p.n } }));
      setFootprintOrigin({ e: p.e.toFixed(2), n: p.n.toFixed(2) });
      setFootprintMessage('Footprint moved to the selected map location.');
      drawModeRef.current = 'select';
      setDrawMode('select');
    });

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
    drawModeRef.current = mode;
    setDrawMode(mode);
    if (mode === 'move-footprint') {
      try {
        drawRef.current?.setMode('select');
      } catch {
        // Map still initializing
      }
      return;
    }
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

  const handlePlaceFootprint = () => {
    if (!site?.plot || site.plot.vertices.length < 3) {
      setFootprintMessage('Draw or import a plot before placing a footprint.');
      return;
    }
    const center = site.plot.vertices.reduce(
      (acc, vertex) => ({ e: acc.e + vertex.e / site.plot.vertices.length, n: acc.n + vertex.n / site.plot.vertices.length }),
      { e: 0, n: 0 },
    );
    const origin = {
      e: Number.isFinite(Number(footprintOrigin.e)) && footprintOrigin.e !== '' ? Number(footprintOrigin.e) : center.e,
      n: Number.isFinite(Number(footprintOrigin.n)) && footprintOrigin.n !== '' ? Number(footprintOrigin.n) : center.n,
    };
    const halfWidth = Math.max(0.5, Number(footprintWidth) || 20) / 2;
    const halfDepth = Math.max(0.5, Number(footprintDepth) || 12) / 2;
    const polygon = [
      { x: -halfWidth, y: -halfDepth },
      { x: halfWidth, y: -halfDepth },
      { x: halfWidth, y: halfDepth },
      { x: -halfWidth, y: halfDepth },
    ];
    const current = site.footprints?.[0];
    store.execute(Commands.placeFootprint({
      id: current?.id ?? newId('footprint'),
      polygon,
      origin,
      modelOrigin: { x: 0, y: 0 },
      rotationDeg: Number(footprintRotation) || 0,
    }));
    setFootprintOrigin({ e: origin.e.toFixed(2), n: origin.n.toFixed(2) });
    setFootprintMessage('Footprint placed. Adjust its centre or rotation, then update it.');
  };

  const handleFootprintFromBim = () => {
    if (!site?.plot) {
      setFootprintMessage('Draw a plot before deriving a georeferenced building footprint.');
      return;
    }
    const polygon = footprintFromModel(store.getModel());
    if (polygon.length < 3) {
      setFootprintMessage('No ground-floor slab or wall geometry is available in the BIM model.');
      return;
    }
    const center = site.plot.vertices.reduce(
      (acc, vertex) => ({ e: acc.e + vertex.e / site.plot.vertices.length, n: acc.n + vertex.n / site.plot.vertices.length }),
      { e: 0, n: 0 },
    );
    const modelOrigin = polygon.reduce(
      (acc, point) => ({ x: acc.x + point.x / polygon.length, y: acc.y + point.y / polygon.length }),
      { x: 0, y: 0 },
    );
    store.execute(Commands.placeFootprint({
      id: site.footprints?.[0]?.id ?? newId('footprint'),
      polygon,
      origin: center,
      modelOrigin,
      rotationDeg: Number(footprintRotation) || 0,
    }));
    setFootprintOrigin({ e: center.e.toFixed(2), n: center.n.toFixed(2) });
    setFootprintMessage('Ground-floor BIM geometry georeferenced to the site plot.');
  };

  const footprintValidation = useMemo(() => {
    const footprint = site?.footprints?.[0];
    if (!footprint || !site?.plot) return null;
    return validateFootprint(footprint, site.plot, setbackRules, { allFootprints: site.footprints });
  }, [site, setbackRules]);

  const providers = listImageryProviders();
  const activeProvider = getImageryProvider(providerId);
  const epsgOptions = [...new Set([32636, 32637, 32638, 32736, 32737, 32738, targetEpsg])].sort((a, b) => a - b);
  const [selectedEpsg, setSelectedEpsg] = useState(String(targetEpsg));
  const [crsMessage, setCrsMessage] = useState('');

  useEffect(() => {
    setSelectedEpsg(String(targetEpsg));
  }, [targetEpsg]);

  const handleSetCrs = () => {
    const horizontalEpsg = Number(selectedEpsg);
    if (!epsgOptions.includes(horizontalEpsg)) {
      setCrsMessage(`Unsupported project CRS: EPSG:${selectedEpsg}`);
      return;
    }
    store.execute(Commands.setSiteCrs({
      ...(site?.crs ?? {}),
      horizontalEpsg,
      verticalDatum: site?.crs?.verticalDatum ?? 'EGM96',
    }));
    setCrsMessage(`Project CRS set to EPSG:${horizontalEpsg}.`);
  };

  return (
    <div className="space-y-4">
      {(diagnostics.hasPreliminaryGeometry || !site?.plot) && (
        <div className="bg-amber-500/15 border border-amber-500 rounded-lg p-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400">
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
        <label className="flex items-center gap-1.5 text-xs">
          Project CRS
          <select
            aria-label="Project CRS"
            value={selectedEpsg}
            onChange={(event) => setSelectedEpsg(event.target.value)}
            className={`rounded border px-2 py-1.5 ${isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-300'}`}
          >
            {epsgOptions.map((epsg) => <option key={epsg} value={epsg}>EPSG:{epsg}</option>)}
          </select>
        </label>
        <button type="button" onClick={handleSetCrs} className="rounded border border-gray-300 px-2 py-1.5 text-xs dark:border-gray-700">
          Set CRS
        </button>
        {crsMessage && <span role="status" className="text-[11px] text-blue-600 dark:text-blue-400">{crsMessage}</span>}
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
        <button
            type="button"
            onClick={() => handleModeChange('move-footprint', 'select')}
            disabled={!site?.footprints?.length}
            className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1 ${drawMode === 'move-footprint' ? 'bg-blue-600 text-white' : 'bg-gray-200 dark:bg-gray-700'} disabled:opacity-50`}
        >
            Move Footprint
        </button>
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
          <div className="border-t border-gray-200 pt-2 text-[11px] dark:border-gray-700">
            <div className="font-semibold">Survey audit log ({site?.audit?.length ?? 0})</div>
            {(site?.audit ?? []).slice(-3).reverse().map((entry) => (
              <div key={entry.id} className="mt-1 text-gray-600 dark:text-gray-300">
                {entry.action.replaceAll('_', ' ')} — {entry.attestation.by} · {entry.attestation.ref} · {entry.timestamp}
              </div>
            ))}
          </div>

          <div className="space-y-2 border-t border-gray-200 pt-3 dark:border-gray-700">
            <div className="text-xs font-semibold">Setbacks &amp; Building Footprint</div>
            <label className="flex items-center justify-between gap-2 text-xs">
              <span>Default setback (m)</span>
              <input
                type="number"
                min="0"
                step="0.5"
                value={setbackRules.default}
                onChange={(event) => setSetbackRules((current) => ({ ...current, default: Math.max(0, Number(event.target.value) || 0) }))}
                className="w-20 rounded border bg-transparent px-2 py-1"
              />
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="text-[11px]">Width (m)<input type="number" min="1" value={footprintWidth} onChange={(event) => setFootprintWidth(event.target.value)} className="mt-0.5 w-full rounded border bg-transparent px-2 py-1" /></label>
              <label className="text-[11px]">Depth (m)<input type="number" min="1" value={footprintDepth} onChange={(event) => setFootprintDepth(event.target.value)} className="mt-0.5 w-full rounded border bg-transparent px-2 py-1" /></label>
              <label className="text-[11px]">Centre E<input type="number" value={footprintOrigin.e} onChange={(event) => setFootprintOrigin((current) => ({ ...current, e: event.target.value }))} className="mt-0.5 w-full rounded border bg-transparent px-2 py-1" /></label>
              <label className="text-[11px]">Centre N<input type="number" value={footprintOrigin.n} onChange={(event) => setFootprintOrigin((current) => ({ ...current, n: event.target.value }))} className="mt-0.5 w-full rounded border bg-transparent px-2 py-1" /></label>
              <label className="text-[11px] col-span-2">Rotation (deg)<input type="number" value={footprintRotation} onChange={(event) => setFootprintRotation(event.target.value)} className="mt-0.5 w-full rounded border bg-transparent px-2 py-1" /></label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={handlePlaceFootprint} disabled={!site?.plot} className="rounded bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                {site?.footprints?.length ? 'Update Footprint' : 'Place Footprint'}
              </button>
              <button type="button" onClick={handleFootprintFromBim} disabled={!site?.plot} className="rounded border border-gray-300 px-2.5 py-1.5 text-xs dark:border-gray-600 disabled:opacity-50">
                From BIM Model
              </button>
            </div>
            {footprintValidation && (
              <div role="status" className="space-y-1 text-[11px]">
                <div>Coverage: {footprintValidation.coveragePct.toFixed(1)}%</div>
                {footprintValidation.violations.length > 0
                  ? <ul className="list-disc pl-4 text-red-600 dark:text-red-400">{footprintValidation.violations.map((violation) => <li key={violation}>{violation}</li>)}</ul>
                  : <div className="text-green-700 dark:text-green-400">Footprint satisfies the configured setbacks.</div>}
              </div>
            )}
            {footprintMessage && <p role="status" className="text-[11px] text-blue-600 dark:text-blue-400">{footprintMessage}</p>}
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
