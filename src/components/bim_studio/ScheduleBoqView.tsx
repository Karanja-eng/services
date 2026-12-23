import React, { useMemo } from 'react';
import { Download } from 'lucide-react';
import { useBIMModel, useProjectContext, useSelection } from '../../bim/ProjectContext';

const money = (n?: number) =>
  (typeof n === 'number' && Number.isFinite(n) ? n : 0).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export default function ScheduleBoqView({ mode = 'boq' }: { mode?: 'boq' | 'schedule' }) {
  const { scheduler } = useProjectContext();
  const model = useBIMModel();
  const [selectedIds, setSelectedIds] = useSelection();

  const report = useMemo(() => scheduler.getQuantities(), [model, scheduler]);

  const exportCsv = () => {
    const header = ['Ref', 'Bill', 'Description', 'Unit', 'Quantity', 'Rate (KES)', 'Amount (KES)'];
    const rows = report.lines.map((l) => [
      l.ref,
      l.bill,
      `"${l.description.replace(/"/g, '""')}"`,
      l.unit,
      l.quantity.toFixed(3),
      l.rateKES.toFixed(2),
      l.amountKES.toFixed(2),
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${model.meta.name || 'fundi'}-${mode}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (mode === 'schedule') {
    return (
      <div className="flex h-full w-full flex-col bg-slate-950 text-slate-200 p-3 overflow-auto" data-testid="schedule-view">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            BIM Element Schedule ({model.elements.length} elements)
          </h2>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700"
          >
            <Download size={12} /> Export CSV
          </button>
        </div>
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              <th className="py-1.5 px-2">ID</th>
              <th className="py-1.5 px-2">Name</th>
              <th className="py-1.5 px-2">Category</th>
              <th className="py-1.5 px-2">IFC Class</th>
              <th className="py-1.5 px-2">Material</th>
              <th className="py-1.5 px-2">Design Status</th>
            </tr>
          </thead>
          <tbody>
            {model.elements.map((el) => {
              const sel = selectedIds.includes(el.id);
              const design = el.props?.design as { utilization?: number; status?: string } | undefined;
              return (
                <tr
                  key={el.id}
                  onClick={() => setSelectedIds([el.id])}
                  className={`cursor-pointer border-b border-slate-900 hover:bg-slate-900 ${sel ? 'bg-sky-950/60 text-sky-300' : ''}`}
                >
                  <td className="py-1 px-2 font-mono text-[11px]">{el.id}</td>
                  <td className="py-1 px-2">{el.name}</td>
                  <td className="py-1 px-2 capitalize">{el.kind}</td>
                  <td className="py-1 px-2 font-mono text-[11px]">{el.ifcClass}</td>
                  <td className="py-1 px-2">{el.material}</td>
                  <td className="py-1 px-2">
                    {design?.status ? `${design.status.toUpperCase()} (${((design.utilization ?? 0) * 100).toFixed(0)}%)` : '—'}
                  </td>
                </tr>
              );
            })}
            {model.elements.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-slate-500">
                  No BIM elements yet. Draw walls, columns, beams, or slabs in Plan or Structure Builder.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col bg-slate-950 text-slate-200 p-3 overflow-auto" data-testid="boq-view">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Live Kenyan CSMM Bill of Quantities (KES)
          </h2>
          <p className="text-[11px] text-slate-400">
            Click any BOQ row to highlight source elements in 3D &amp; Plan.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs font-bold text-emerald-400">
            Total: KES {money(report.boq?.grandTotal ?? report.lines.reduce((s, l) => s + (l.amountKES || 0), 0))}
          </span>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700"
          >
            <Download size={12} /> Export CSV
          </button>
        </div>
      </div>

      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-slate-800 text-slate-400">
            <th className="py-1.5 px-2">Ref</th>
            <th className="py-1.5 px-2">Bill</th>
            <th className="py-1.5 px-2">Description</th>
            <th className="py-1.5 px-2 text-right">Qty</th>
            <th className="py-1.5 px-2">Unit</th>
            <th className="py-1.5 px-2 text-right">Rate (KES)</th>
            <th className="py-1.5 px-2 text-right">Amount (KES)</th>
          </tr>
        </thead>
        <tbody>
          {report.lines.map((line) => {
            const isSel = line.sourceElementIds.some((id) => selectedIds.includes(id));
            return (
              <tr
                key={`${line.ref}-${line.ruleId}-${line.storeyId}`}
                onClick={() => setSelectedIds(line.sourceElementIds)}
                className={`cursor-pointer border-b border-slate-900 hover:bg-slate-900 ${isSel ? 'bg-sky-950/60 text-sky-300' : ''}`}
                data-testid="boq-line-row"
              >
                <td className="py-1 px-2 font-mono text-[11px]">{line.ref}</td>
                <td className="py-1 px-2">{line.bill}</td>
                <td className="py-1 px-2">{line.description}</td>
                <td className="py-1 px-2 text-right font-mono">{line.quantity.toFixed(2)}</td>
                <td className="py-1 px-2">{line.unit}</td>
                <td className="py-1 px-2 text-right font-mono">{money(line.rateKES)}</td>
                <td className="py-1 px-2 text-right font-mono font-semibold">{money(line.amountKES)}</td>
              </tr>
            );
          })}
          {report.lines.length === 0 && (
            <tr>
              <td colSpan={7} className="py-6 text-center text-slate-500">
                No quantified elements yet. Draw a wall, slab, column, or door to see live KES quantities.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
