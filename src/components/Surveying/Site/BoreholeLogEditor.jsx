import React, { useState } from 'react';
import { Download, Layers, Plus, Trash2 } from 'lucide-react';
import { useProjectContext, useSite } from '../../../bim/ProjectContext';
import { Commands, newId } from '../../../bim/engine/bim-store';
import { getDesignSoilParams } from '../../../bim/engine/site-geotech';
import { exportBoreholeLogPdf, exportBoreholeScheduleCsv, exportLabResultsCsv } from '../../../bim/engine/site-geotech-export';
import { classifyAASHTO, classifyUSCS } from '../../../bim/engine/soil-classify';

export default function BoreholeLogEditor({ isDark = false }) {
  const { store } = useProjectContext();
  const site = useSite();
  const boreholes = site?.boreholes ?? [];
  const logs = site?.geotech?.logs ?? [];

  const [selectedBhId, setSelectedBhId] = useState(boreholes[0]?.id ?? '');
  const activeBhId = boreholes.some((b) => b.id === selectedBhId) ? selectedBhId : (boreholes[0]?.id ?? '');
  const activeLog = logs.find((l) => l.boreholeId === activeBhId);

  const [newLayer, setNewLayer] = useState({ fromM: '0', toM: '2', description: 'Silty Clay', ll: '42', pl: '18', f200: '65' });
  const [newSpt, setNewSpt] = useState({ depthM: '1.5', N: '12' });
  const [newGw, setNewGw] = useState({ depthM: '3.5', note: 'Stabilised' });
  const [paramName, setParamName] = useState('Design Soil Set 1');

  const downloadBlob = (content, filename, type) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleInitLog = () => {
    if (!activeBhId) return;
    store.execute(
      Commands.addBoreholeLog({
        boreholeId: activeBhId,
        method: 'Rotary / SPT',
        date: new Date().toISOString().slice(0, 10),
        loggedBy: 'Site Engineer',
        termDepth: 15,
        layers: [],
        spt: [],
        samples: [],
        labTests: [],
        gwObs: [],
        provenance: 'field-verified',
      }),
    );
  };

  const handleAddLayer = () => {
    if (!activeBhId || !activeLog) return;
    const f200 = parseFloat(newLayer.f200);
    const ll = parseFloat(newLayer.ll);
    const pl = parseFloat(newLayer.pl);
    const uscs = Number.isFinite(f200)
      ? classifyUSCS({ passingNo200Pct: f200, liquidLimit: ll, plasticLimit: pl }).symbol
      : undefined;
    const aashto = Number.isFinite(f200)
      ? classifyAASHTO({ passingNo200Pct: f200, liquidLimit: ll, plasticLimit: pl }).label
      : undefined;

    store.execute(
      Commands.addBoreholeLayer(activeBhId, {
        id: newId('lay'),
        fromM: parseFloat(newLayer.fromM) || 0,
        toM: parseFloat(newLayer.toM) || 1,
        description: newLayer.description,
        ...(uscs ? { uscs } : {}),
        ...(aashto ? { aashto } : {}),
        params: { gamma: 18.5, gammaSat: 20.5, cPrime: 10, phiPrime: 28, cu: 45, E: 15000 },
      }),
    );
  };

  const handleCreateParamSet = () => {
    if (!site || !activeBhId) return;
    const derived = getDesignSoilParams(site, { boreholeId: activeBhId, depthM: 1.5 });
    if (!derived) return;
    store.execute(
      Commands.createSoilParamSet({
        id: newId('ps'),
        name: paramName || `Soil (${activeBhId})`,
        source: { boreholeIds: derived.boreholeIds, layerIds: derived.layerIds, manual: false },
        gamma: derived.gamma,
        gammaSat: derived.gammaSat,
        cPrime: derived.cPrime,
        phiPrime: derived.phiPrime,
        cu: derived.cu,
        gwtDepthM: derived.gwtDepthM ?? 5.0,
        assumptions: derived.assumptions,
        verifyByEngineer: true,
      }),
    );
  };

  return (
    <div className={`rounded-lg border p-6 space-y-4 ${isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold text-lg">
          <Layers className="w-5 h-5 text-blue-500" />
          Geotechnical Investigation & Borehole Logs
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={activeBhId}
            onChange={(e) => setSelectedBhId(e.target.value)}
            className="px-2 py-1.5 rounded border text-xs bg-transparent"
          >
            {boreholes.map((b) => (
              <option key={b.id} value={b.id}>{b.id} ({b.kind})</option>
            ))}
          </select>
          {site && (
            <>
              <button onClick={() => downloadBlob(exportBoreholeScheduleCsv(site), 'boreholes.csv', 'text/csv')} className="px-2.5 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs flex items-center gap-1">
                <Download className="w-3.5 h-3.5" /> BH CSV
              </button>
              <button onClick={() => downloadBlob(exportLabResultsCsv(site), 'lab_results.csv', 'text/csv')} className="px-2.5 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs flex items-center gap-1">
                <Download className="w-3.5 h-3.5" /> Lab CSV
              </button>
              {activeBhId && (
                <button onClick={() => downloadBlob(exportBoreholeLogPdf(site, activeBhId), `${activeBhId}_log.pdf`, 'application/pdf')} className="px-2.5 py-1.5 rounded bg-blue-600 text-white text-xs flex items-center gap-1">
                  <Download className="w-3.5 h-3.5" /> Log PDF
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {!activeBhId ? (
        <div className="text-xs opacity-75">Add a borehole on the Map tab first to record strata, SPT, and lab tests.</div>
      ) : !activeLog ? (
        <button onClick={handleInitLog} className="px-3 py-2 rounded bg-blue-600 text-white text-xs font-semibold">
          Create Borehole Log for {activeBhId}
        </button>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
            <input type="number" value={newLayer.fromM} onChange={(e) => setNewLayer({ ...newLayer, fromM: e.target.value })} placeholder="From (m)" className="px-2 py-1 border rounded bg-transparent" />
            <input type="number" value={newLayer.toM} onChange={(e) => setNewLayer({ ...newLayer, toM: e.target.value })} placeholder="To (m)" className="px-2 py-1 border rounded bg-transparent" />
            <input type="text" value={newLayer.description} onChange={(e) => setNewLayer({ ...newLayer, description: e.target.value })} placeholder="Description" className="px-2 py-1 border rounded bg-transparent sm:col-span-2" />
            <input type="number" value={newLayer.f200} onChange={(e) => setNewLayer({ ...newLayer, f200: e.target.value })} placeholder="% <#200" className="px-2 py-1 border rounded bg-transparent" />
            <button onClick={handleAddLayer} className="px-2 py-1 rounded bg-blue-600 text-white font-semibold flex items-center justify-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Add Layer
            </button>
          </div>

          <div className="space-y-1 text-xs">
            {activeLog.layers.map((l) => (
              <div key={l.id} className="flex items-center justify-between border rounded px-3 py-1.5">
                <span>{l.fromM}–{l.toM} m: <strong>{l.description}</strong> {l.uscs ? `[${l.uscs}]` : ''} {l.aashto ? `(${l.aashto})` : ''}</span>
                <button onClick={() => store.execute(Commands.removeBoreholeLayer(activeBhId, l.id))} className="text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="border rounded p-3 space-y-2">
              <div className="font-semibold">SPT Readings ({activeLog.spt.length})</div>
              <div className="flex gap-2">
                <input type="number" value={newSpt.depthM} onChange={(e) => setNewSpt({ ...newSpt, depthM: e.target.value })} placeholder="Depth (m)" className="px-2 py-1 border rounded bg-transparent w-24" />
                <input type="number" value={newSpt.N} onChange={(e) => setNewSpt({ ...newSpt, N: e.target.value })} placeholder="N" className="px-2 py-1 border rounded bg-transparent w-20" />
                <button onClick={() => store.execute(Commands.addSptReading(activeBhId, { depthM: parseFloat(newSpt.depthM) || 0, N: parseFloat(newSpt.N) || 0 }))} className="px-2 py-1 rounded bg-gray-200 dark:bg-gray-700 font-semibold">Add SPT</button>
              </div>
            </div>

            <div className="border rounded p-3 space-y-2">
              <div className="font-semibold">Groundwater Obs ({activeLog.gwObs.length})</div>
              <div className="flex gap-2">
                <input type="number" value={newGw.depthM} onChange={(e) => setNewGw({ ...newGw, depthM: e.target.value })} placeholder="GWT (m)" className="px-2 py-1 border rounded bg-transparent w-24" />
                <input type="text" value={newGw.note} onChange={(e) => setNewGw({ ...newGw, note: e.target.value })} placeholder="Note" className="px-2 py-1 border rounded bg-transparent flex-1" />
                <button onClick={() => store.execute(Commands.addGwObs(activeBhId, { date: new Date().toISOString().slice(0, 10), depthM: parseFloat(newGw.depthM) || 0, note: newGw.note }))} className="px-2 py-1 rounded bg-gray-200 dark:bg-gray-700 font-semibold">Add GW</button>
              </div>
            </div>
          </div>

          <div className="border-t pt-3 flex flex-wrap items-center gap-2 text-xs">
            <input type="text" value={paramName} onChange={(e) => setParamName(e.target.value)} className="px-2 py-1.5 border rounded bg-transparent" />
            <button onClick={handleCreateParamSet} className="px-3 py-1.5 rounded bg-green-600 text-white font-semibold">
              Publish SoilParamSet from {activeBhId}
            </button>
            <span className="opacity-70">Active sets: {(site?.geotech?.paramSets ?? []).length}</span>
          </div>
        </div>
      )}
    </div>
  );
}
