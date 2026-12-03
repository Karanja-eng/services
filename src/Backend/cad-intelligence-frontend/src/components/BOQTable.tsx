// src/components/BOQTable.tsx
import { useMemo, useState } from 'react';
import type { BOQItem } from '../types/cadIntelligence';

export interface BOQTableProps {
  items: BOQItem[];
  onExport?: () => void;
}

type SortKey = 'nrm2_code' | 'description' | 'unit' | 'quantity' | 'rate_kes' | 'amount_kes';

const COLUMNS: { key: SortKey; label: string; numeric: boolean }[] = [
  { key: 'nrm2_code', label: 'NRM2 Code', numeric: false },
  { key: 'description', label: 'Description', numeric: false },
  { key: 'unit', label: 'Unit', numeric: false },
  { key: 'quantity', label: 'Qty', numeric: true },
  { key: 'rate_kes', label: 'Rate (KES)', numeric: true },
  { key: 'amount_kes', label: 'Amount (KES)', numeric: true },
];

const PAGE_SIZE = 25;
const money = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatMoney = (value: number | null): string => (value === null ? '—' : money.format(value));

export function BOQTable({ items, onExport }: BOQTableProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean } | null>(null);
  const [page, setPage] = useState(0);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = items.filter((item) => item.description.toLowerCase().includes(needle));
    if (!sort) return filtered;
    return [...filtered].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      const order =
        typeof x === 'string' && typeof y === 'string'
          ? x.localeCompare(y, undefined, { numeric: true })
          : Number(x ?? 0) - Number(y ?? 0);
      return sort.asc ? order : -order;
    });
  }, [items, query, sort]);

  const total = items.reduce((sum, item) => sum + (item.amount_kes ?? 0), 0);

  if (items.length === 0) {
    return <p className="p-8 text-center text-gray-500">No BOQ items generated</p>;
  }

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <input
          type="search"
          aria-label="Filter by description"
          placeholder="Search description..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
          className="w-64 rounded border border-gray-300 px-3 py-1.5 text-sm"
        />
        <button type="button" onClick={onExport} disabled={!onExport} className="rounded bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">
          Export
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b">
              {COLUMNS.map((col) => (
                <th
                  key={col.key}
                  aria-sort={sort?.key === col.key ? (sort.asc ? 'ascending' : 'descending') : 'none'}
                  className={`p-2 ${col.numeric ? 'text-right' : 'text-left'}`}
                >
                  <button
                    type="button"
                    className="font-semibold"
                    onClick={() => setSort({ key: col.key, asc: sort?.key === col.key ? !sort.asc : true })}
                  >
                    {col.label}
                    {sort?.key === col.key ? (sort.asc ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((item) => (
              <tr key={item.item_id} className="odd:bg-white even:bg-gray-50">
                <td className="p-2 font-mono">{item.nrm2_code}</td>
                <td className="p-2">{item.description}</td>
                <td className="p-2">{item.unit}</td>
                <td className="p-2 text-right">{item.quantity.toLocaleString('en-KE')}</td>
                <td className="p-2 text-right">{formatMoney(item.rate_kes)}</td>
                <td className="p-2 text-right">{formatMoney(item.amount_kes)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t font-semibold">
              <td className="p-2" colSpan={5}>Total KES</td>
              <td className="p-2 text-right">{formatMoney(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="mt-3 flex items-center justify-end gap-3 text-sm">
        <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className="rounded border px-3 py-1 disabled:opacity-40">Prev</button>
        <span>Page {current + 1} of {pageCount}</span>
        <button type="button" disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)} className="rounded border px-3 py-1 disabled:opacity-40">Next</button>
      </div>
    </div>
  );
}

export default BOQTable;
