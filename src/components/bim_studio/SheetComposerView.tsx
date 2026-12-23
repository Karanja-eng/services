import React, { useMemo, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { useActiveStorey, useBIMModel, useProjectContext } from '../../bim/ProjectContext';
import { exportLayoutPdfBytes } from '../../bim/layoutExport';

export default function SheetComposerView() {
  const { scheduler } = useProjectContext();
  const model = useBIMModel();
  const [activeStoreyId] = useActiveStorey();
  const [sheetNo, setSheetNo] = useState('A-101');
  const [sheetTitle, setSheetTitle] = useState('GROUND FLOOR PLAN & ELEVATIONS');
  const [paperSize, setPaperSize] = useState<'a1' | 'a2' | 'a3' | 'a4'>('a3');
  const [scaleDenom, setScaleDenom] = useState(100);
  const [status, setStatus] = useState('');

  const planDoc = useMemo(() => {
    try {
      return scheduler.getPlan(activeStoreyId, { scale: scaleDenom });
    } catch {
      return null;
    }
  }, [activeStoreyId, model, scaleDenom, scheduler]);

  const handleExportPdf = () => {
    const views = planDoc ? [{ ...planDoc, scale: scaleDenom }] : [];
    const bytes = exportLayoutPdfBytes(model, {
      sheetNumber: sheetNo,
      title: sheetTitle,
      paperSize,
      views,
    });
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sheetNo}-${model.meta.name || 'sheet'}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Exported ${sheetNo} (${bytes.byteLength} bytes PDF) at 1:${scaleDenom}.`);
  };

  return (
    <div className="flex h-full w-full flex-col bg-slate-950 text-slate-200 p-3 gap-3 overflow-auto" data-testid="sheet-composer">
      <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900 px-3 py-2 text-xs">
        <FileText size={14} className="text-sky-400" />
        <label className="flex items-center gap-1">
          <span className="text-slate-400">Sheet:</span>
          <input
            value={sheetNo}
            onChange={(e) => setSheetNo(e.target.value)}
            className="w-20 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-xs"
          />
        </label>
        <label className="flex items-center gap-1">
          <span className="text-slate-400">Title:</span>
          <input
            value={sheetTitle}
            onChange={(e) => setSheetTitle(e.target.value)}
            className="w-56 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-xs"
          />
        </label>
        <label className="flex items-center gap-1">
          <span className="text-slate-400">Paper:</span>
          <select
            value={paperSize}
            onChange={(e) => setPaperSize(e.target.value as 'a1' | 'a2' | 'a3' | 'a4')}
            className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-xs"
          >
            <option value="a1">A1</option>
            <option value="a2">A2</option>
            <option value="a3">A3</option>
            <option value="a4">A4</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          <span className="text-slate-400">Scale:</span>
          <select
            value={scaleDenom}
            onChange={(e) => setScaleDenom(Number(e.target.value))}
            className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-xs"
          >
            <option value={50}>1:50</option>
            <option value={100}>1:100</option>
            <option value={200}>1:200</option>
          </select>
        </label>
        <button
          type="button"
          onClick={handleExportPdf}
          className="ml-auto inline-flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-500"
        >
          <Download size={13} /> Export PDF
        </button>
      </div>

      {status && <div className="text-xs text-emerald-400">{status}</div>}

      {/* Sheet Preview Paper */}
      <div className="flex-1 flex items-center justify-center bg-slate-900/60 p-4 rounded border border-slate-800">
        <div className="relative w-full max-w-4xl aspect-[1.414/1] bg-white text-slate-900 shadow-xl border-2 border-slate-800 p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between border-b border-slate-300 pb-1 text-[11px]">
            <span className="font-bold">VIEWPORT 1: FLOOR PLAN (SCALE 1:{scaleDenom})</span>
            <span className="font-mono">N ↑ | 0──1──2──5m</span>
          </div>
          <div className="flex-1 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-300 my-2">
            {planDoc && planDoc.entities.length > 0
              ? `Live Plan Viewport (${planDoc.entities.length} vector entities ready for PDF)`
              : 'Draw elements in Plan tab to populate viewport'}
          </div>
          <div className="self-end w-72 border border-slate-900 p-2 text-[10px] leading-tight">
            <div className="font-bold text-xs">FUNDI STUDIO — NCA SUBMISSION</div>
            <div>Project: {model.meta.name || 'Untitled Project'}</div>
            <div>NCA Reg: {model.meta.ncaProjectNumber || 'PENDING'}</div>
            <div>Sheet: {sheetNo} — {sheetTitle}</div>
            <div>Scale: 1:{scaleDenom} · Paper: {paperSize.toUpperCase()}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
