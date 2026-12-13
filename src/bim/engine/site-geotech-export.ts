import { jsPDF } from 'jspdf';
import type { Id, ProjectMeta, SiteModel } from './bim-contract';
import { getBoreholeProfile } from './site-geotech';

function escCsv(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const USCS_RGB: Record<string, [number, number, number]> = {
  GW: [234, 179, 8],
  GP: [250, 204, 21],
  GM: [217, 119, 6],
  GC: [180, 83, 9],
  SW: [245, 158, 11],
  SP: [251, 191, 36],
  SM: [202, 138, 4],
  SC: [161, 98, 7],
  ML: [148, 163, 184],
  CL: [139, 115, 85],
  OL: [101, 163, 13],
  MH: [100, 116, 139],
  CH: [120, 80, 60],
  OH: [77, 124, 15],
  PT: [68, 64, 60],
};

function layerRgb(uscs?: string): [number, number, number] {
  if (!uscs) return [180, 160, 140];
  const base = uscs.split('-')[0]!;
  return USCS_RGB[base] ?? [180, 160, 140];
}

/**
 * Generate a borehole strip log PDF (jsPDF) with project/CRS/coordinates/RL/date header,
 * per-class coloured strip log, SPT N column, GW line, and provenance note.
 */
export function exportBoreholeLogPdf(
  site: SiteModel,
  boreholeId: Id,
  meta?: Partial<ProjectMeta>,
): Uint8Array {
  const prof = getBoreholeProfile(site, boreholeId);
  if (!prof) throw new Error(`Borehole "${boreholeId}" not found`);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const { borehole: bh, log, layers, spt, gwObs } = prof;
  const dateStr = log?.date || meta?.date || new Date().toISOString().slice(0, 10);

  doc.setFontSize(14);
  doc.text(`BOREHOLE LOG — ${bh.id}`, 14, 15);
  doc.setFontSize(9);
  doc.text(`Project: ${meta?.name || 'Untitled Project'} | CRS: EPSG:${site.crs.horizontalEpsg}`, 14, 21);
  doc.text(
    `E: ${bh.e.toFixed(3)} m | N: ${bh.n.toFixed(3)} m | RL: ${bh.rl !== undefined ? bh.rl.toFixed(3) : 'N/A'} m | Depth: ${bh.depth ?? log?.termDepth ?? 0} m`,
    14,
    26,
  );
  doc.text(`Method: ${log?.method || bh.kind} | Logged By: ${log?.loggedBy || 'N/A'} | Date: ${dateStr}`, 14, 31);
  doc.text(`Provenance: ${log?.provenance ?? bh.provenance}`, 14, 36);

  if ((log?.provenance ?? bh.provenance) === 'map-derived') {
    doc.setTextColor(180, 83, 9);
    doc.text('PRELIMINARY – map-derived location, not a verified survey', 14, 41);
    doc.setTextColor(0, 0, 0);
  }

  const topY = 48;
  const maxDepth = Math.max(1, log?.termDepth || bh.depth || layers.reduce((m, l) => Math.max(m, l.toM), 1));
  const scaleMmPerM = Math.min(18, 210 / maxDepth);

  // Header
  doc.setFontSize(8);
  doc.text('Depth', 14, topY - 2);
  doc.text('USCS', 32, topY - 2);
  doc.text('SPT N', 52, topY - 2);
  doc.text('Soil Description', 70, topY - 2);

  for (const lay of layers) {
    const y0 = topY + lay.fromM * scaleMmPerM;
    const h = Math.max(4, (lay.toM - lay.fromM) * scaleMmPerM);
    const [r, g, b] = layerRgb(lay.uscs);
    doc.setFillColor(r, g, b);
    doc.rect(32, y0, 16, h, 'F');
    doc.rect(32, y0, 16, h, 'S');
    doc.text(`${lay.fromM.toFixed(1)}-${lay.toM.toFixed(1)}m`, 14, y0 + 4);
    if (lay.uscs) doc.text(lay.uscs, 33, y0 + 4);
    doc.text(lay.description.slice(0, 65), 70, y0 + 4);
  }

  for (const s of spt) {
    const ys = topY + s.depthM * scaleMmPerM;
    doc.text(`N=${s.N}`, 52, ys + 2);
  }

  const gwt = gwObs[0]?.depthM ?? bh.gwtDepth;
  if (typeof gwt === 'number' && Number.isFinite(gwt)) {
    const yg = topY + gwt * scaleMmPerM;
    doc.setDrawColor(37, 99, 235);
    doc.line(14, yg, 190, yg);
    doc.setTextColor(37, 99, 235);
    doc.text(`GWT ${gwt.toFixed(2)} m`, 160, yg - 1);
    doc.setTextColor(0, 0, 0);
  }

  return new Uint8Array(doc.output('arraybuffer'));
}

/** Export borehole schedule CSV: id,e,n,rl,depth,gwt */
export function exportBoreholeScheduleCsv(site: SiteModel): string {
  const rows = ['id,e,n,rl,depth,gwt'];
  for (const bh of site.boreholes) {
    const log = site.geotech?.logs.find(l => l.boreholeId === bh.id);
    const gwt = log?.gwObs?.[0]?.depthM ?? bh.gwtDepth;
    rows.push(
      [
        escCsv(bh.id),
        bh.e.toFixed(4),
        bh.n.toFixed(4),
        bh.rl !== undefined ? bh.rl.toFixed(3) : '',
        bh.depth !== undefined ? bh.depth.toFixed(2) : '',
        gwt !== undefined ? gwt.toFixed(2) : '',
      ].join(','),
    );
  }
  return rows.join('\n');
}

/** Export all lab test results across borehole logs as CSV. */
export function exportLabResultsCsv(site: SiteModel): string {
  const rows = ['boreholeId,sampleId,depthM,testId,type,standard,values'];
  for (const log of site.geotech?.logs ?? []) {
    for (const lt of log.labTests) {
      const smp = log.samples.find(s => s.id === lt.sampleId);
      rows.push(
        [
          escCsv(log.boreholeId),
          escCsv(lt.sampleId),
          smp ? smp.depthM.toFixed(2) : '',
          escCsv(lt.id),
          escCsv(lt.type),
          escCsv(lt.standard ?? ''),
          escCsv(JSON.stringify(lt.values)),
        ].join(','),
      );
    }
  }
  return rows.join('\n');
}
