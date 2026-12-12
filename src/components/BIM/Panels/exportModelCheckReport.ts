import { jsPDF } from 'jspdf';
import type { CheckModelResponse } from './modelCheckerApi';

const MARGIN = 15;
const WIDTH = 180;
const BOTTOM = 282;

export function buildModelCheckReport(projectId: string, result: CheckModelResponse): jsPDF {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = MARGIN;

  const ensure = (height: number) => {
    if (y + height > BOTTOM) {
      pdf.addPage();
      y = MARGIN;
    }
  };
  const text = (value: string, size = 10) => {
    pdf.setFontSize(size);
    for (const line of pdf.splitTextToSize(value, WIDTH) as string[]) {
      ensure(size * 0.5);
      pdf.text(line, MARGIN, y + size * 0.35);
      y += size * 0.5;
    }
  };

  text('BIM Model Check Report', 16);
  text(`Project: ${projectId}    Generated: ${new Date().toISOString().slice(0, 10)}`);
  text(result.summary, 12);
  text('Automated screening only. It does not replace review by a registered engineer or architect.', 8);

  if (result.not_checked.length > 0) {
    y += 3;
    text('Not checked', 12);
    result.not_checked.forEach((item) => text(`- ${item}`));
  }

  for (const finding of [...result.errors, ...result.warnings]) {
    y += 4;
    ensure(55);
    text(`[${finding.severity.toUpperCase()}] ${finding.type}  ${finding.clash_id}`, 11);
    text(finding.message);
    if (finding.bbox) {
      ensure(34);
      pdf.setDrawColor(150);
      pdf.setFillColor(235, 235, 235);
      pdf.rect(MARGIN, y + 1, 60, 32, 'FD');
      pdf.setFontSize(8);
      pdf.text('Screenshot placeholder', MARGIN + 30, y + 18, { align: 'center' });
      y += 35;
    }
  }
  return pdf;
}

export function exportModelCheckReport(projectId: string, result: CheckModelResponse): void {
  buildModelCheckReport(projectId, result).save(`model-check-${projectId}.pdf`);
}
