import { jsPDF } from 'jspdf';
import type { ProjectMeta, SiteModel, SiteStation } from './bim-contract';
import { transform } from './site-crs';
import { footprintSitePolygon } from './site-transform';

function escCsv(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** (a) Coordinate schedule CSV: Name,E,N,RL */
export function exportCoordinateScheduleCsv(site: SiteModel): string {
  const rows: string[] = ['Name,E,N,RL'];
  if (site.plot) {
    site.plot.vertices.forEach((v, idx) => {
      rows.push([escCsv(v.id || `P${idx + 1}`), v.e.toFixed(4), v.n.toFixed(4), ''].join(','));
    });
  }
  for (const st of site.stations) {
    rows.push([
      escCsv(st.name || st.id),
      st.e.toFixed(4),
      st.n.toFixed(4),
      typeof st.rl === 'number' ? st.rl.toFixed(3) : '',
    ].join(','));
  }
  return rows.join('\n');
}

/** (b) Total-station CSV: PointID,Easting,Northing,Elevation,Code */
export function exportTotalStationCsv(site: SiteModel, stations: ReadonlyArray<SiteStation> = site.stations): string {
  const rows: string[] = ['PointID,Easting,Northing,Elevation,Code'];
  for (const st of stations) {
    const code = st.kind.toUpperCase();
    rows.push([
      escCsv(st.name || st.id),
      st.e.toFixed(4),
      st.n.toFixed(4),
      typeof st.rl === 'number' ? st.rl.toFixed(3) : '0.000',
      escCsv(code),
    ].join(','));
  }
  return rows.join('\n');
}

/** (c) GeoJSON FeatureCollection in WGS84 (EPSG:4326) with [lon, lat] coordinate order. */
export function exportGeoJsonWgs84(site: SiteModel): {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] } | { type: 'Polygon'; coordinates: [number, number][][] };
    properties: Record<string, unknown>;
  }>;
} {
  const fromEpsg = site.crs.horizontalEpsg;
  const toLonLat = (e: number, n: number): [number, number] => {
    const p = transform({ e, n }, fromEpsg, 4326);
    return [p.e, p.n];
  };

  const features: Array<{
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] } | { type: 'Polygon'; coordinates: [number, number][][] };
    properties: Record<string, unknown>;
  }> = [];

  if (site.plot && site.plot.vertices.length >= 3) {
    const ring = site.plot.vertices.map(v => toLonLat(v.e, v.n));
    ring.push(ring[0]!);
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { kind: 'plot', id: site.plot.id, provenance: site.plot.provenance },
    });
  }

  for (const st of site.stations) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: toLonLat(st.e, st.n) },
      properties: {
        kind: 'station',
        stationKind: st.kind,
        id: st.id,
        name: st.name,
        rl: st.rl ?? null,
        provenance: st.provenance,
      },
    });
  }

  for (const bh of site.boreholes) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: toLonLat(bh.e, bh.n) },
      properties: {
        kind: 'borehole',
        boreholeKind: bh.kind,
        id: bh.id,
        rl: bh.rl ?? null,
        depth: bh.depth ?? null,
        gwtDepth: bh.gwtDepth ?? null,
        provenance: bh.provenance,
      },
    });
  }

  for (const fp of site.footprints ?? []) {
    const poly = footprintSitePolygon(fp);
    if (poly.length < 3) continue;
    const ring = poly.map(p => toLonLat(p.x, p.y));
    ring.push(ring[0]!);
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { kind: 'footprint', id: fp.id, rotationDeg: fp.rotationDeg },
    });
  }

  return { type: 'FeatureCollection', features };
}

/**
 * (d) Field levelling sheet PDF via jsPDF with blank BS/IS/FS/RL columns,
 * project/CRS/date header, and provenance warning.
 */
export function exportLevellingSheetPdf(
  site: SiteModel,
  meta?: Partial<ProjectMeta>,
  stations: ReadonlyArray<SiteStation> = site.stations,
): Uint8Array {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const dateStr = meta?.date || new Date().toISOString().slice(0, 10);

  doc.setFontSize(14);
  doc.text('FIELD LEVELLING SHEET', 14, 16);
  doc.setFontSize(9);
  doc.text(`Project: ${meta?.name || 'Untitled Project'}`, 14, 23);
  doc.text(`CRS: EPSG:${site.crs.horizontalEpsg} | Vertical Datum: ${site.crs.verticalDatum}`, 14, 28);
  doc.text(`Date: ${dateStr}`, 14, 33);

  const hasMapDerived =
    site.plot?.provenance === 'map-derived' ||
    site.stations.some(s => s.provenance === 'map-derived');
  if (hasMapDerived) {
    doc.setTextColor(180, 83, 9);
    doc.text('WARNING: PRELIMINARY – contains map-derived coordinates, not a verified survey', 14, 39);
    doc.setTextColor(0, 0, 0);
  }

  // Table header
  let y = 46;
  const cols = [
    { label: 'Station', x: 14, w: 28 },
    { label: 'BS', x: 42, w: 18 },
    { label: 'IS', x: 60, w: 18 },
    { label: 'FS', x: 78, w: 18 },
    { label: 'Rise', x: 96, w: 18 },
    { label: 'Fall', x: 114, w: 18 },
    { label: 'RL', x: 132, w: 22 },
    { label: 'Remarks', x: 154, w: 42 },
  ];
  doc.setFontSize(8);
  for (const c of cols) {
    doc.rect(c.x, y, c.w, 7);
    doc.text(c.label, c.x + 2, y + 5);
  }
  y += 7;

  const rows = stations.length ? stations : [{ id: 'BM1', name: 'BM1', e: 0, n: 0, kind: 'benchmark' as const, provenance: 'imported' as const }];
  const maxRows = Math.max(rows.length, 15);
  for (let i = 0; i < maxRows && y < 275; i++) {
    const st = rows[i];
    for (const c of cols) {
      doc.rect(c.x, y, c.w, 7);
    }
    if (st) {
      doc.text(String(st.name || st.id).slice(0, 14), cols[0]!.x + 2, y + 5);
    }
    y += 7;
  }

  return new Uint8Array(doc.output('arraybuffer'));
}

/**
 * (e) Export plot boundary + grid/station points as ASCII DXF ($INSUNITS=6 meters)
 * compatible with `parseDxf()` in `src/bim/engine/dxf-reader.ts`.
 */
export function exportGridAndBoundaryDxf(
  site: SiteModel,
  stations: ReadonlyArray<SiteStation> = site.stations,
): string {
  const out: string[] = [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$INSUNITS',
    '70', '6',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
  ];

  let handle = 100;
  const nextHandle = () => (handle++).toString(16).toUpperCase();

  if (site.plot && site.plot.vertices.length >= 3) {
    out.push(
      '0', 'LWPOLYLINE',
      '5', nextHandle(),
      '8', 'BOUNDARY',
      '70', '1',
      '90', String(site.plot.vertices.length),
    );
    for (const v of site.plot.vertices) {
      out.push('10', v.e.toFixed(4), '20', v.n.toFixed(4));
    }
  }

  for (const st of stations) {
    const z = typeof st.rl === 'number' && Number.isFinite(st.rl) ? st.rl : 0;
    const layer = st.kind === 'grid' ? 'SURVEY_GRID' : 'SPOT_LEVELS';
    out.push(
      '0', 'POINT',
      '5', nextHandle(),
      '8', layer,
      '10', st.e.toFixed(4),
      '20', st.n.toFixed(4),
      '30', z.toFixed(3),
    );
    out.push(
      '0', 'TEXT',
      '5', nextHandle(),
      '8', `${layer}_LABELS`,
      '10', st.e.toFixed(4),
      '20', st.n.toFixed(4),
      '40', '0.5',
      '1', st.name || st.id,
    );
  }

  out.push('0', 'ENDSEC', '0', 'EOF');
  return out.join('\n');
}
