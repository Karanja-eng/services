// src/components/RoomSummaryPanel.tsx
import { useState } from 'react';
import type { RoomSummary } from '../types/cadIntelligence';

export interface RoomSummaryPanelProps {
  rooms: RoomSummary[];
  storeys: string[];
}

export function RoomSummaryPanel({ rooms, storeys }: RoomSummaryPanelProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const active = selected !== null && storeys.includes(selected) ? selected : storeys[0];

  if (active === undefined) return <p className="p-8 text-center text-gray-500">No rooms detected</p>;

  const visible = rooms.filter((room) => room.storey_label === active);
  const total = visible.reduce((sum, room) => sum + room.area_m2, 0);
  const average = visible.length ? total / visible.length : 0;

  return (
    <div>
      <div role="tablist" aria-label="Storeys" className="mb-3 flex gap-1 overflow-x-auto border-b">
        {storeys.map((storey) => (
          <button
            key={storey}
            type="button"
            role="tab"
            aria-selected={storey === active}
            onClick={() => setSelected(storey)}
            className={`px-3 py-2 text-sm ${storey === active ? 'border-b-2 border-blue-600 font-semibold' : 'text-gray-500'}`}
          >
            {storey}
          </button>
        ))}
      </div>
      <p className="mb-3 rounded bg-gray-100 p-2 text-sm">
        Total area: {total.toFixed(1)}m² | Room count: {visible.length} | Avg size: {average.toFixed(1)}m²
      </p>
      <div role="tabpanel" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {visible.map((room) => (
          <article key={room.room_id} className="rounded-lg border p-3">
            <h3 className="truncate text-sm font-semibold">{room.label}</h3>
            <span className="inline-block rounded bg-blue-50 px-2 py-0.5 text-xs uppercase text-blue-700">{room.room_type}</span>
            <p className="mt-2 text-sm">{room.area_m2.toFixed(1)} m²</p>
            <p className="text-xs text-gray-500">{room.aperture_count} apertures</p>
          </article>
        ))}
      </div>
    </div>
  );
}

export default RoomSummaryPanel;
