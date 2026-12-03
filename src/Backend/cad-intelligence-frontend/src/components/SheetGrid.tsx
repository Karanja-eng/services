// src/components/SheetGrid.tsx
import { SheetType, type SheetSummary } from '../types/cadIntelligence';

export interface SheetGridProps {
  sheets: SheetSummary[];
}

const STYLES: Record<SheetType, { badge: string; icon: string }> = {
  [SheetType.ARCHITECTURAL]: { badge: 'bg-blue-100 text-blue-800', icon: 'M3 11l9-8 9 8M5 10v11h14V10M10 21v-6h4v6' },
  [SheetType.STRUCTURAL]: { badge: 'bg-orange-100 text-orange-800', icon: 'M5 3h14M5 21h14M12 3v18' },
  [SheetType.ELECTRICAL]: { badge: 'bg-yellow-100 text-yellow-800', icon: 'M13 2L4 14h7l-1 8 9-12h-7z' },
  [SheetType.PLUMBING]: { badge: 'bg-cyan-100 text-cyan-800', icon: 'M12 3s6 7 6 11a6 6 0 11-12 0c0-4 6-11 6-11z' },
  [SheetType.MECHANICAL]: { badge: 'bg-green-100 text-green-800', icon: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v4m0 12v4M2 12h4m12 0h4M5 5l3 3m8 8l3 3M19 5l-3 3M8 16l-3 3' },
  [SheetType.FIRE]: { badge: 'bg-red-100 text-red-800', icon: 'M12 2c1 5 7 7 7 13a7 7 0 11-14 0c0-3 2-5 3-6 0 2 1 3 2 3 2-3 0-6 2-10z' },
  [SheetType.CIVIL]: { badge: 'bg-purple-100 text-purple-800', icon: 'M2 20h20M4 20l6-12 4 7 2-3 4 8' },
  [SheetType.UNKNOWN]: { badge: 'bg-gray-100 text-gray-700', icon: 'M9 9a3 3 0 115 2c-1 1-2 1.5-2 3M12 18v1' },
};

const barColor = (c: number): string => (c >= 0.8 ? 'bg-green-500' : c >= 0.5 ? 'bg-amber-500' : 'bg-red-500');

export function SheetGrid({ sheets }: SheetGridProps) {
  if (sheets.length === 0) return <p className="p-8 text-center text-gray-500">No sheets found</p>;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {sheets.map((sheet) => {
        const style = STYLES[sheet.sheet_type] ?? STYLES[SheetType.UNKNOWN];
        const percent = Math.round(sheet.confidence * 100);
        return (
          <article key={sheet.sheet_id} className="rounded-lg border p-3">
            <svg viewBox="0 0 24 24" className="h-8 w-8 text-gray-600" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d={style.icon} />
            </svg>
            <p className="mt-2 truncate text-sm" title={sheet.filename}>{sheet.filename}</p>
            <span className={`mt-1 inline-block rounded px-2 py-0.5 text-xs font-medium uppercase ${style.badge}`}>
              {sheet.sheet_type}
            </span>
            <div role="meter" aria-label="Confidence" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-1.5 rounded bg-gray-200">
              <div className={`h-full rounded ${barColor(sheet.confidence)}`} style={{ width: `${percent}%` }} />
            </div>
            <div className="mt-2 flex justify-between text-xs text-gray-500">
              <span className="rounded-full bg-gray-100 px-2 py-0.5">{sheet.storey_label ?? 'No storey'}</span>
              <span>{percent}%</span>
            </div>
          </article>
        );
      })}
    </div>
  );
}

export default SheetGrid;
