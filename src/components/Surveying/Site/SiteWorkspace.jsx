import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Compass, Download, Grid3x3, Layers, Map as MapIcon, Mountain, Upload } from 'lucide-react';
import TerrainModeler from '../Contouring/Contouring_terrain';
import BoreholeLogEditor from './BoreholeLogEditor';
import { useProjectContext, useSite } from '../../../bim/ProjectContext';
import { Commands } from '../../../bim/engine/bim-store';
import { solveHelmert2D, solveVerticalCalibration } from '../../../bim/engine/site-calibration';
import {
  exportCoordinateScheduleCsv,
  exportGeoJsonWgs84,
  exportGridAndBoundaryDxf,
  exportLevellingSheetPdf,
  exportTotalStationCsv,
} from '../../../bim/engine/site-export';
import { generateSurveyGrid, importMeasuredRls } from '../../../bim/engine/survey-grid';

const SiteMapSurface = lazy(() => import('./SiteMapSurface'));

export default function SiteWorkspace({ isDark = false }) {
  const [activeTab, setActiveTab] = useState('map');
  const { store, exportFundiBytes, importFundiBytes, flushAutosave, recoverAutosave } = useProjectContext();
  const site = useSite();
  const projectFileRef = useRef(null);
  const autosaveTimer = useRef(null);
  const [persistenceMessage, setPersistenceMessage] = useState('');

  const [spacingE, setSpacingE] = useState(10);
  const [spacingN, setSpacingN] = useState(10);
  const [rotDeg, setRotDeg] = useState(0);
  const [calText, setCalText] = useState('CP1,0,0,257500,9857350\nCP2,100,0,257600,9857350\nCP3,0,50,257500,9857400');
  const [calMsg, setCalMsg] = useState('');
  const [vCalText, setVCalText] = useState('BM1,0,0,100.0,1650.0');
  const [vCalMsg, setVCalMsg] = useState('');
  const [rlImportMsg, setRlImportMsg] = useState('');

  useEffect(() => {
    const calibration = site?.crs?.calibration;
    if (calibration?.horizontal) {
      setCalMsg(`Saved horizontal calibration: RMS=${calibration.horizontal.rms.toFixed(4)} m`);
    }
    if (calibration?.vertical) {
      setVCalMsg(`Saved vertical calibration (${calibration.vertical.params.mode}): RMS=${calibration.vertical.rms.toFixed(4)} m`);
    }
  }, [site?.crs?.calibration]);

  useEffect(() => {
    let active = true;
    recoverAutosave()
      .then((recovered) => {
        if (active && recovered) setPersistenceMessage('Recovered the latest autosaved site project.');
      })
      .catch((error) => {
        if (active) setPersistenceMessage(`Autosave recovery failed: ${error.message}`);
      });

    const unsubscribe = store.subscribe((_changes, source) => {
      if (source === 'selection') return;
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = setTimeout(() => {
        flushAutosave()
          .then((saved) => {
            if (active) setPersistenceMessage(saved ? 'Site project autosaved.' : 'Site autosave failed.');
          })
          .catch((error) => {
            if (active) setPersistenceMessage(`Site autosave failed: ${error.message}`);
          });
      }, 750);
    });

    return () => {
      active = false;
      clearTimeout(autosaveTimer.current);
      unsubscribe();
      flushAutosave().catch((error) => {
        console.error('Final site autosave failed:', error);
      });
    };
  }, [store, flushAutosave, recoverAutosave]);

  const handleGenerateGrid = () => {
    if (!site?.plot) return;
    const grid = generateSurveyGrid({
      plot: site.plot,
      spacingE: Number(spacingE) || 10,
      spacingN: Number(spacingN) || 10,
      rotationDeg: Number(rotDeg) || 0,
      clipToPlot: true,
    });
    const cmds = grid.map((st) => Commands.addStation(st));
    if (cmds.length) store.execute(Commands.composite(cmds, 'Generate survey grid'));
  };

  const downloadBlob = (content, filename, type) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSaveProject = async () => {
    try {
      const bytes = await exportFundiBytes();
      downloadBlob(bytes, `${store.getModel().meta.name || 'site-project'}.fundi`, 'application/octet-stream');
      setPersistenceMessage('Site project exported as .fundi.');
    } catch (error) {
      setPersistenceMessage(`Project export failed: ${error.message}`);
    }
  };

  const handleImportProject = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const report = await importFundiBytes(new Uint8Array(await file.arrayBuffer()));
      if (!report.ok) throw new Error(report.error?.message || 'Invalid .fundi project file');
      setPersistenceMessage(`Loaded site project: ${file.name}`);
    } catch (error) {
      setPersistenceMessage(`Project import failed: ${error.message}`);
    }
  };

  const handleRunCalibration = () => {
    try {
      const pairs = calText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [id, se, sn, te, tn] = l.split(',').map((s) => s.trim());
          return {
            id,
            source: { e: parseFloat(se), n: parseFloat(sn) },
            target: { e: parseFloat(te), n: parseFloat(tn) },
          };
        });
      const res = solveHelmert2D(pairs);
      store.execute(
        Commands.setSiteCalibration({
          ...(site?.crs?.calibration ?? {}),
          horizontal: {
            params: res.params,
            residuals: res.residuals,
            rms: res.rms,
            controlIds: res.controlIds,
          },
        }),
      );
      setCalMsg(`Calibrated: scale=${res.params.scale.toFixed(6)}, rot=${res.params.rotationDeg.toFixed(4)}°, RMS=${res.rms.toFixed(4)} m`);
    } catch (err) {
      setCalMsg(err.message);
    }
  };

  const handleRunVerticalCalibration = () => {
    try {
      const bms = vCalText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [id, e, n, srcRl, tgtRl] = l.split(',').map((s) => s.trim());
          return { id, e: parseFloat(e), n: parseFloat(n), sourceRl: parseFloat(srcRl), targetRl: parseFloat(tgtRl) };
        });
      const res = solveVerticalCalibration(bms);
      store.execute(
        Commands.setSiteCalibration({
          ...(site?.crs?.calibration ?? {}),
          vertical: { params: res.params, residuals: res.residuals, rms: res.rms, controlIds: res.controlIds },
        }),
      );
      setVCalMsg(`Vertical (${res.params.mode}): shift=${res.params.shift.toFixed(4)} m, RMS=${res.rms.toFixed(4)} m`);
    } catch (err) {
      setVCalMsg(err.message);
    }
  };

  const handleImportMeasuredRls = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const res = importMeasuredRls(store, String(ev.target?.result || ''));
        setRlImportMsg(`Updated ${res.updatedCount} station RLs, added ${res.addedCount} new stations.`);
      } catch (err) {
        setRlImportMsg(err.message);
      }
    };
    reader.readAsText(file);
  };

  const tabs = [
    { id: 'map', label: 'Map', icon: MapIcon },
    { id: 'terrain', label: 'Terrain', icon: Mountain },
    { id: 'investigation', label: 'Investigation', icon: Layers },
    { id: 'grid', label: 'Survey Grid & Exports', icon: Grid3x3 },
    { id: 'calibration', label: 'Calibration', icon: Compass },
  ];

  return (
    <div className={`min-h-screen p-4 sm:p-6 ${isDark ? 'bg-gray-900 text-white' : 'bg-gray-50 text-gray-900'}`}>
      <div className="max-w-7xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">Site &amp; Surveying</h1>
            <p className="text-xs opacity-70">Shared project site model, terrain, survey grid, and calibration</p>
            {persistenceMessage && <p role="status" className="mt-1 text-[11px] text-blue-600 dark:text-blue-400">{persistenceMessage}</p>}
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={handleSaveProject} className="inline-flex items-center gap-1.5 rounded bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white">
              <Download className="h-3.5 w-3.5" /> Save .fundi
            </button>
            <button type="button" onClick={() => projectFileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-gray-700 dark:bg-gray-800">
              <Upload className="h-3.5 w-3.5" /> Import .fundi
            </button>
            <input ref={projectFileRef} type="file" accept=".fundi" className="hidden" onChange={handleImportProject} />
            <button type="button" onClick={() => recoverAutosave().then((restored) => setPersistenceMessage(restored ? 'Recovered the latest autosaved project.' : 'No autosaved project was found.')).catch((error) => setPersistenceMessage(`Autosave recovery failed: ${error.message}`))} className="rounded border border-gray-300 px-2.5 py-1.5 text-xs dark:border-gray-700">
              Recover draft
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-700 pb-2">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 ${
                activeTab === id ? 'bg-blue-600 text-white' : 'bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>

        {activeTab === 'map' && (
          <Suspense fallback={<div className="p-8 text-sm opacity-70">Loading map module...</div>}>
            <SiteMapSurface isDark={isDark} />
          </Suspense>
        )}

        {activeTab === 'terrain' && <TerrainModeler isDark={isDark} />}

        {activeTab === 'investigation' && <BoreholeLogEditor isDark={isDark} />}

        {activeTab === 'grid' && (
          <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-6 space-y-4">
            <h2 className="text-lg font-semibold">Survey Grid & Field Exports</h2>
            <div className="flex flex-wrap gap-3 items-end">
              <label className="text-xs">
                Spacing E (m)
                <input type="number" value={spacingE} onChange={(e) => setSpacingE(e.target.value)} className="block mt-1 px-2 py-1 border rounded bg-transparent w-28" />
              </label>
              <label className="text-xs">
                Spacing N (m)
                <input type="number" value={spacingN} onChange={(e) => setSpacingN(e.target.value)} className="block mt-1 px-2 py-1 border rounded bg-transparent w-28" />
              </label>
              <label className="text-xs">
                Rotation (deg)
                <input type="number" value={rotDeg} onChange={(e) => setRotDeg(e.target.value)} className="block mt-1 px-2 py-1 border rounded bg-transparent w-28" />
              </label>
              <button onClick={handleGenerateGrid} disabled={!site?.plot} className="px-4 py-2 rounded bg-blue-600 disabled:bg-gray-400 text-white text-xs font-semibold">
                Generate Grid ({site?.stations?.filter((s) => s.kind === 'grid').length ?? 0} pts)
              </button>
            </div>
            {site && (
              <div className="flex flex-wrap gap-2 pt-2">
                <button onClick={() => downloadBlob(exportCoordinateScheduleCsv(site), 'coordinate_schedule.csv', 'text/csv')} className="px-3 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs">Coordinate CSV</button>
                <button onClick={() => downloadBlob(exportTotalStationCsv(site), 'total_station.csv', 'text/csv')} className="px-3 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs">Total Station CSV</button>
                <button onClick={() => downloadBlob(JSON.stringify(exportGeoJsonWgs84(site), null, 2), 'site_wgs84.geojson', 'application/geo+json')} className="px-3 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs">GeoJSON (WGS84)</button>
                <button onClick={() => downloadBlob(exportLevellingSheetPdf(site), 'levelling_sheet.pdf', 'application/pdf')} className="px-3 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs">Levelling Sheet PDF</button>
                <button onClick={() => downloadBlob(exportGridAndBoundaryDxf(site), 'site_grid.dxf', 'application/dxf')} className="px-3 py-1.5 rounded bg-gray-200 dark:bg-gray-700 text-xs">DXF Grid + Boundary</button>
              </div>
            )}
            <div className="border-t pt-3 space-y-2">
              <div className="text-xs font-semibold">Import Measured RLs back (CSV: name, e, n, rl)</div>
              <input type="file" accept=".csv,.txt" onChange={handleImportMeasuredRls} className="text-xs" />
              {rlImportMsg && <div className="text-xs text-green-600">{rlImportMsg}</div>}
            </div>
          </div>
        )}

        {activeTab === 'calibration' && (
          <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-6 space-y-6">
            <div className="space-y-3">
              <h2 className="text-lg font-semibold">2D Helmert Site Calibration</h2>
              <p className="text-xs opacity-75">Format per line: id, sourceE, sourceN, targetE, targetN</p>
              <textarea
                rows={4}
                value={calText}
                onChange={(e) => setCalText(e.target.value)}
                className="w-full p-2 rounded border text-xs font-mono bg-transparent"
              />
              <div className="flex gap-2">
                <button onClick={handleRunCalibration} className="px-4 py-2 rounded bg-blue-600 text-white text-xs font-semibold">Solve & Save Calibration</button>
                <button onClick={() => { store.execute(Commands.clearSiteCalibration()); setCalMsg('Calibration cleared'); }} className="px-4 py-2 rounded bg-gray-200 dark:bg-gray-700 text-xs">Clear</button>
              </div>
              {calMsg && <div className="text-xs font-medium text-blue-500">{calMsg}</div>}
            </div>

            <div className="border-t pt-4 space-y-3">
              <h3 className="text-base font-semibold">Vertical Benchmark Calibration (Shift / Plane)</h3>
              <p className="text-xs opacity-75">Format per line: id, e, n, sourceRl, targetRl (1-2 BMs = shift; &gt;=3 non-colinear BMs = plane)</p>
              <textarea
                rows={3}
                value={vCalText}
                onChange={(e) => setVCalText(e.target.value)}
                className="w-full p-2 rounded border text-xs font-mono bg-transparent"
              />
              <button onClick={handleRunVerticalCalibration} className="px-4 py-2 rounded bg-blue-600 text-white text-xs font-semibold">Solve Vertical Calibration</button>
              {vCalMsg && <div className="text-xs font-medium text-blue-500">{vCalMsg}</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
