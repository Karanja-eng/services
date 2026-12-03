// src/pages/CadIntelligencePage.tsx
import { useRef, useState } from 'react';
import { BOQTable } from '../components/BOQTable';
import { CadUploader } from '../components/CadUploader';
import { RoomSummaryPanel } from '../components/RoomSummaryPanel';
import { SheetGrid } from '../components/SheetGrid';
import { useCadIntelligence } from '../hooks/useCadIntelligence';

const TABS = ['Sheets', 'Rooms', 'BOQ', 'MEP', 'Structural'] as const;
type Tab = (typeof TABS)[number];

export function CadIntelligencePage() {
  const { isComplete, jobId, sheets, rooms, boq, mep, structural, exportBOQ } = useCadIntelligence();
  const [tab, setTab] = useState<Tab>('Sheets');
  const resultsRef = useRef<HTMLElement>(null);
  const storeys = [...new Set(rooms.map((room) => room.storey_label))].sort((a, b) =>
    a === 'G' ? -1 : b === 'G' ? 1 : a.localeCompare(b, undefined, { numeric: true }),
  );

  return (
    <main className="min-h-screen p-4">
      <header className="mb-4">
        <h1 className="text-2xl font-bold">Fundi Pulse — Drawing Intelligence</h1>
      </header>
      <div className="flex flex-col gap-4 lg:flex-row">
        <section className="lg:w-2/5">
          <CadUploader onViewResults={() => resultsRef.current?.scrollIntoView({ behavior: 'smooth' })} />
        </section>
        {isComplete && (
          <section ref={resultsRef} key={jobId} className="min-w-0 lg:w-3/5">
            <div role="tablist" aria-label="Results" className="mb-4 flex gap-1 border-b">
              {TABS.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={name === tab}
                  onClick={() => setTab(name)}
                  className={`px-4 py-2 text-sm ${name === tab ? 'border-b-2 border-blue-600 font-semibold' : 'text-gray-500'}`}
                >
                  {name}
                </button>
              ))}
            </div>
            {tab === 'Sheets' && <SheetGrid sheets={sheets} />}
            {tab === 'Rooms' && <RoomSummaryPanel rooms={rooms} storeys={storeys} />}
            {tab === 'BOQ' && <BOQTable items={boq} onExport={exportBOQ} />}
            {tab === 'MEP' && (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {mep?.disciplines.map((d) => (
                  <div key={d.discipline} className="rounded-lg border p-4 text-center">
                    <p className="text-3xl font-bold">{d.element_count}</p>
                    <p className="text-sm uppercase text-gray-500">{d.discipline}</p>
                  </div>
                ))}
              </div>
            )}
            {tab === 'Structural' && structural && (
              <div>
                <div className="grid grid-cols-2 gap-3">
                  <p className="rounded-lg border p-4">Members: <strong>{structural.member_count}</strong></p>
                  <p className="rounded-lg border p-4">Nodes: <strong>{structural.node_count}</strong></p>
                </div>
                <h2 className="mt-4 font-semibold">Warnings</h2>
                {structural.warnings.length === 0 ? (
                  <p className="text-sm text-gray-500">No warnings</p>
                ) : (
                  <ul className="list-disc pl-5 text-sm text-amber-700">
                    {structural.warnings.map((warning, i) => <li key={i}>{warning}</li>)}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

export default CadIntelligencePage;
