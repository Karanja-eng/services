import { Fragment, useEffect, useRef, useState } from 'react';
import type { BoqRow, QsSyncClient } from './qsSyncClient';
import './LiveBOQPanel.css';

export const FLASH_MS = 800;

type ViewRow = BoqRow & { seq: number };

const money = (v: number) => v.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const bySection = (a: BoqRow, b: BoqRow) =>
  a.section.localeCompare(b.section) || a.item_code.localeCompare(b.item_code);

/** Create `client` once per project (useMemo) and share it with the BIM store. */
export default function LiveBOQPanel({ client }: { client: QsSyncClient }) {
  const [rows, setRows] = useState<Record<string, ViewRow>>({});
  const [totals, setTotals] = useState({ total_KES: 0, unrated_count: 0 });
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const seq = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    setRows({});
    setTotals({ total_KES: 0, unrated_count: 0 });
    setError('');
    const unsubscribe = client.subscribe((event) => {
      if (event.kind === 'error') return setError(event.message);
      setError('');
      setTotals({ total_KES: event.total_KES, unrated_count: event.unrated_count });
      if (event.kind === 'snapshot') {
        return setRows(Object.fromEntries(event.rows.map((r) => [r.item_code, { ...r, flash: undefined, seq: 0 }])));
      }
      const mark = ++seq.current;
      setRows((prev) => {
        const next = { ...prev };
        event.rows.forEach((r) => { next[r.item_code] = { ...r, seq: mark }; });
        return next;
      });
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        setRows((prev) => {
          const next = { ...prev };
          for (const [code, row] of Object.entries(next)) {
            if (row.seq !== mark) continue; // updated again since: leave it
            if (row.change === 'removed') delete next[code];
            else next[code] = { ...row, flash: undefined };
          }
          return next;
        });
      }, FLASH_MS);
      timers.current.add(timer);
    });
    void client.refresh();
    return () => {
      unsubscribe();
      timers.current.forEach(clearTimeout);
      timers.current.clear();
    };
  }, [client]);

  async function onExport() {
    setExporting(true);
    try {
      const url = URL.createObjectURL(await client.exportBoq());
      const a = document.createElement('a');
      a.href = url;
      a.download = `BOQ-${client.projectId}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }

  const sorted = Object.values(rows).sort(bySection);

  return (
    <aside className="boq-panel" aria-label="Live bill of quantities">
      <header className="boq-header">
        <h2>Live BOQ</h2>
        <button type="button" onClick={onExport} disabled={exporting || !sorted.length}>
          {exporting ? 'Exporting…' : 'Export'}
        </button>
      </header>
      {error && <p className="boq-error" role="alert">{error}</p>}
      <div className="boq-scroll">
        <table>
          <thead>
            <tr><th>Item</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Amount KES</th></tr>
          </thead>
          <tbody>
            {sorted.map((r, i) => (
              <Fragment key={r.item_code}>
                {r.section !== sorted[i - 1]?.section && (
                  <tr className="boq-section"><th colSpan={5}>{r.section} · {r.section_title}</th></tr>
                )}
                {/* key includes seq so a repeat update restarts the animation */}
                <tr
                  key={`${r.item_code}:${r.seq}`}
                  data-item={r.item_code}
                  className={r.flash ? `boq-row boq-row--flash-${r.flash}` : 'boq-row'}
                >
                  <td title={r.item_code}>{r.description}</td>
                  <td className="boq-num">{r.quantity.toFixed(2)}</td>
                  <td>{r.unit}</td>
                  <td className="boq-num">
                    {r.rate_KES !== null ? money(r.rate_KES) : r.informational ? '' : 'No rate'}
                  </td>
                  <td className="boq-num">{r.amount_KES !== null ? money(r.amount_KES) : ''}</td>
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
        {!sorted.length && <p className="boq-empty">Place an element to start the takeoff.</p>}
      </div>
      <footer className="boq-total">
        <span>Total KES</span>
        <strong data-testid="boq-total">{money(totals.total_KES)}</strong>
        {totals.unrated_count > 0 && <small>Incomplete: {totals.unrated_count} item(s) without a rate</small>}
      </footer>
    </aside>
  );
}
