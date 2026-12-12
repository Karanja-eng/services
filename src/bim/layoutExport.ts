import { jsPDF } from 'jspdf';
import type { BIMModel, DrawingDoc } from './engine/bim-contract';

export interface LayoutSheetSpec {
  sheetNumber: string;
  title: string;
  paperSize?: 'a1' | 'a2' | 'a3' | 'a4';
  views: DrawingDoc[];
}

/**
 * Export a layout sheet with NCA Title Block to PDF bytes using jsPDF.
 */
export function exportLayoutPdfBytes(model: BIMModel, sheet: LayoutSheetSpec): Uint8Array {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: sheet.paperSize ?? 'a3' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();

  // Outer border
  doc.setLineWidth(0.5);
  doc.rect(10, 10, W - 20, H - 20);

  // NCA Title Block (bottom-right)
  const tbW = 120;
  const tbH = 38;
  const tbX = W - 10 - tbW;
  const tbY = H - 10 - tbH;
  doc.rect(tbX, tbY, tbW, tbH);
  doc.setFontSize(10);
  doc.text('FUNDI STUDIO — NCA SUBMISSION SHEET', tbX + 4, tbY + 7);
  doc.setFontSize(8);
  doc.text(`Project: ${model.meta.name || 'Untitled'}`, tbX + 4, tbY + 14);
  doc.text(`NCA Reg: ${model.meta.ncaProjectNumber || 'PENDING'}`, tbX + 4, tbY + 20);
  doc.text(`Client: ${model.meta.client || 'N/A'}`, tbX + 4, tbY + 26);
  doc.text(`Sheet: ${sheet.sheetNumber} — ${sheet.title}`, tbX + 4, tbY + 32);
  doc.text(`Rev: ${model.meta.revision || 'A'}  |  Date: ${model.meta.date}`, tbX + 68, tbY + 32);

  // Render view frames & vector linework
  const n = Math.max(1, sheet.views.length);
  const slotW = (W - 30) / n;
  const slotH = H - 65;

  sheet.views.forEach((v, idx) => {
    const vx = 15 + idx * slotW;
    const vy = 15;
    doc.setLineWidth(0.2);
    doc.rect(vx, vy, slotW - 5, slotH);
    doc.setFontSize(9);
    doc.text(`${v.title || v.name || v.id} (1:${v.scale || 100})`, vx + 3, vy + 6);

    const bw = Math.max(1e-3, v.bounds.max.x - v.bounds.min.x);
    const bh = Math.max(1e-3, v.bounds.max.y - v.bounds.min.y);
    const scale = Math.min((slotW - 15) / bw, (slotH - 18) / bh);
    const ox = vx + 5 - v.bounds.min.x * scale;
    const oy = vy + slotH - 6 + v.bounds.min.y * scale;

    for (const ent of v.entities.slice(0, 500)) {
      if (ent.type === 'line') {
        doc.line(ox + ent.a.x * scale, oy - ent.a.y * scale, ox + ent.b.x * scale, oy - ent.b.y * scale);
      }
    }
  });

  const buf = doc.output('arraybuffer');
  return new Uint8Array(buf);
}
