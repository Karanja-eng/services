import React, { useState, useRef, useMemo } from 'react';
import { Stage, Layer, Line, Circle, Text, Group } from 'react-konva';
import UnifiedViewportMount from '../../../bim/UnifiedViewportMount';
import { OrbitControls, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import { Upload, Download, Settings, Mountain, Map, Ruler, Printer, Plus, Trash2, AlertTriangle, CheckCircle } from 'lucide-react';

import { API_BASE } from '../../../config/runtime';
import { useProjectContext, useSite, useSiteDiagnostics } from '../../../bim/ProjectContext';
import { Commands, newId } from '../../../bim/engine/bim-store';
import { buildSiteTerrain } from '../../../bim/engine/site-terrain';
import { commitSiteImport, importSiteFromCsv, importSiteFromDxf } from '../../../bim/engine/site-import';

const useThree = () => ({});
const useFrame = () => {};
const R3FViewport = (props) => <UnifiedViewportMount mode="3d" {...props} />;

// Configuration
const API_URL = process.env.REACT_APP_API_URL || API_BASE;

const PAPER_SIZES = {
    A4: { width: 210, height: 297, name: 'A4' },
    A3: { width: 297, height: 420, name: 'A3' },
    A2: { width: 420, height: 594, name: 'A2' }
};

const TerrainModeler = ({ isDark }) => {
    const { store, scheduler } = useProjectContext();
    const site = useSite();
    const siteDiagnostics = useSiteDiagnostics();

    const [useLegacyRbf, setUseLegacyRbf] = useState(false);
    const [legacyContourLines, setLegacyContourLines] = useState([]);
    const [legacyTerrainVertices, setLegacyTerrainVertices] = useState(null);
    const [legacyMinRl, setLegacyMinRl] = useState(null);
    const [legacyMaxRl, setLegacyMaxRl] = useState(null);
    const [pendingImport, setPendingImport] = useState(null);
    const [importEpsg, setImportEpsg] = useState(32737);
    const [contourInterval, setContourInterval] = useState(1);
    const [mapDimensions, setMapDimensions] = useState({ width: 100, height: 100 });
    const [gridResolution, setGridResolution] = useState(50);
    const [activeView, setActiveView] = useState('2d');
    const [loading, setLoading] = useState(false);
    const [selectedPoints, setSelectedPoints] = useState([]);
    const [slopeResult, setSlopeResult] = useState(null);
    const [paperSize, setPaperSize] = useState('A4');
    const [printScale, setPrintScale] = useState(1000);
    const [error, setError] = useState(null);
    const [manualPoint, setManualPoint] = useState({ x: '', y: '', rl: '' });
    const canvasRef = useRef(null);

    const rlData = useMemo(
        () =>
            (site?.stations ?? [])
                .filter((s) => typeof s.rl === 'number' && Number.isFinite(s.rl))
                .map((s) => ({ id: s.id, x: s.e, y: s.n, rl: s.rl })),
        [site],
    );

    const tinResult = useMemo(() => {
        if (useLegacyRbf || !site || rlData.length < 3) return null;
        const egId = site.terrain?.egSurfaceId;
        if (egId) {
            const cached = scheduler.getTerrain(egId);
            if (cached && cached.triangleCount > 0) return cached;
        }
        return buildSiteTerrain(
            site.stations,
            {
                id: egId ?? 'eg_preview',
                name: 'Existing Ground (EG)',
                kind: 'EG',
                stationIds: rlData.map((p) => p.id),
                ...(site.plot ? { boundaryPlotId: site.plot.id } : {}),
                provenance: site.stations[0]?.provenance ?? 'imported',
                contourIntervalM: contourInterval,
            },
            site.plot,
        );
    }, [useLegacyRbf, site, rlData, scheduler, contourInterval]);

    const contourLines = useMemo(() => {
        if (useLegacyRbf) return legacyContourLines;
        if (!tinResult) return [];
        return tinResult.contours.map((c) => ({
            rl: c.rl,
            isIndex: c.isIndex,
            points: c.points.map((p) => [p.e - tinResult.origin.e + mapDimensions.width / 2, p.n - tinResult.origin.n + mapDimensions.height / 2]),
        }));
    }, [useLegacyRbf, legacyContourLines, tinResult, mapDimensions]);

    const terrainVertices = useLegacyRbf ? legacyTerrainVertices : null;
    const minRl = useLegacyRbf
        ? legacyMinRl
        : tinResult
          ? tinResult.stats.minRl
          : rlData.length
            ? Math.min(...rlData.map((d) => d.rl))
            : null;
    const maxRl = useLegacyRbf
        ? legacyMaxRl
        : tinResult
          ? tinResult.stats.maxRl
          : rlData.length
            ? Math.max(...rlData.map((d) => d.rl))
            : null;

    // Calculate scale for printing
    const calculatePrintScale = () => {
        const paper = PAPER_SIZES[paperSize];
        const mapWidthMm = (mapDimensions.width * 1000) / printScale;
        const mapHeightMm = (mapDimensions.height * 1000) / printScale;

        return {
            fitsWidth: mapWidthMm <= paper.width,
            fitsHeight: mapHeightMm <= paper.height,
            mapWidthMm,
            mapHeightMm,
            paperWidthMm: paper.width,
            paperHeightMm: paper.height
        };
    };

    // Handle CSV/TXT/DXF file upload -> verification report before commit
    const handleFileUpload = (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const text = String(event.target.result || '');
                const targetEpsg = site?.crs?.horizontalEpsg ?? importEpsg;
                const parsed = file.name.toLowerCase().endsWith('.dxf')
                    ? importSiteFromDxf(text, { targetEpsg })
                    : importSiteFromCsv(text, { sourceEpsg: importEpsg, targetEpsg, plot: site?.plot });

                if (parsed.stations.length < 3 && !parsed.plot) {
                    setError('File must contain at least 3 valid survey points or a plot boundary');
                    return;
                }
                setPendingImport(parsed);
                setError(null);
            } catch (err) {
                setError('Failed to parse survey file. Check CSV/DXF format.');
                console.error(err);
            }
        };
        reader.readAsText(file);
    };

    const handleCommitImport = () => {
        if (!pendingImport) return;
        commitSiteImport(store, pendingImport, { createEgSurface: true, contourIntervalM: contourInterval });
        setPendingImport(null);
    };

    // Add point manually into SiteModel
    const handleAddPoint = () => {
        const x = parseFloat(manualPoint.x);
        const y = parseFloat(manualPoint.y);
        const rl = parseFloat(manualPoint.rl);

        if (isNaN(x) || isNaN(y) || isNaN(rl)) {
            setError('Please enter valid numeric values for X, Y, and RL');
            return;
        }

        store.execute(
            Commands.addStation({
                id: newId('st'),
                name: `PT_${(site?.stations?.length ?? 0) + 1}`,
                e: x,
                n: y,
                rl,
                kind: 'spot',
                provenance: 'imported',
            }),
        );
        setManualPoint({ x: '', y: '', rl: '' });
        setError(null);
    };

    // Delete a point from SiteModel
    const handleDeletePoint = (index) => {
        const pt = rlData[index];
        if (pt?.id) store.execute(Commands.removeStation(pt.id));
    };

    // Generate terrain (TIN by default; legacy FastAPI RBF behind useLegacyRbf flag)
    const generateTerrain = async () => {
        if (rlData.length < 3) {
            setError('Please add or import at least 3 survey points first');
            return;
        }

        if (!useLegacyRbf) {
            const egId = site?.terrain?.egSurfaceId ?? newId('surf_eg');
            const stationIds = (site?.stations ?? []).filter((s) => typeof s.rl === 'number').map((s) => s.id);
            store.execute(
                Commands.setSiteTerrain({
                    ...(site?.terrain ?? {}),
                    egSurfaceId: egId,
                    surfaces: [
                        ...(site?.terrain?.surfaces ?? []).filter((s) => s.id !== egId),
                        {
                            id: egId,
                            name: 'Existing Ground (EG)',
                            kind: 'EG',
                            stationIds,
                            ...(site?.plot ? { boundaryPlotId: site.plot.id } : {}),
                            provenance: site?.stations[0]?.provenance ?? 'imported',
                            contourIntervalM: contourInterval,
                        },
                    ],
                }),
            );
            setError(null);
            return;
        }

        setLoading(true);
        setError(null);

        try {
            const response = await fetch(`${API_URL}/surveying_terrain/generate-terrain`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    rl_data: rlData,
                    grid_dimensions: mapDimensions,
                    contour_interval: contourInterval,
                    grid_resolution: gridResolution
                })
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.detail || 'Failed to generate terrain');
            }

            const data = await response.json();

            setLegacyContourLines(data.contour_lines || []);
            setLegacyTerrainVertices(data.terrain_vertices || []);
            setLegacyMinRl(data.min_rl);
            setLegacyMaxRl(data.max_rl);

        } catch (err) {
            setError(err.message);
            console.error('Terrain generation error:', err);
        } finally {
            setLoading(false);
        }
    };

    // Calculate slope using FastAPI backend
    const calculateSlope = async () => {
        if (selectedPoints.length !== 2) {
            setError('Please select exactly 2 points for slope calculation');
            return;
        }

        setError(null);
        try {
            const response = await fetch(`${API_URL}/surveying_terrain/calculate-slope`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    point1: selectedPoints[0],
                    point2: selectedPoints[1]
                })
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.detail || 'Failed to calculate slope');
            }

            const data = await response.json();
            setSlopeResult(data);
        } catch (err) {
            setError(err.message);
            console.error('Slope calculation error:', err);
        }
    };

    // Handle point selection on 2D map
    const handlePointClick = (point) => {
        if (selectedPoints.length >= 2) {
            setSelectedPoints([point]);
            setSlopeResult(null);
        } else {
            setSelectedPoints([...selectedPoints, point]);
        }
    };

    // Get color for elevation
    const getElevationColor = (rl) => {
        if (minRl === null || maxRl === null) return '#666';
        const normalized = (rl - minRl) / (maxRl - minRl);
        const r = Math.floor(255 * (1 - normalized));
        const g = Math.floor(150 * normalized);
        const b = Math.floor(255 * normalized);
        return `rgb(${r}, ${g}, ${b})`;
    };

    // Export for printing
    const exportForPrint = () => {
        const scaleInfo = calculatePrintScale();
        const printData = {
            paperSize: PAPER_SIZES[paperSize],
            scale: `1:${printScale}`,
            mapDimensions,
            scaleInfo,
            contourLines,
            rlData,
            minRl,
            maxRl,
            contourInterval,
            gridResolution
        };

        const blob = new Blob([JSON.stringify(printData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `terrain_${paperSize}_1-${printScale}.json`;
        a.click();
        URL.revokeObjectURL(url);
    };

    // Download sample CSV
    const downloadSampleCSV = () => {
        const csv = `x,y,rl
0,0,1230.5
5,0,1231.2
10,0,1232.0
15,0,1232.8
20,0,1233.5
0,5,1230.8
5,5,1231.5
10,5,1232.2
15,5,1233.0
20,5,1233.8
0,10,1231.0
5,10,1231.8
10,10,1232.5
15,10,1233.3
20,10,1234.0`;

        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'sample_survey_data.csv';
        a.click();
        URL.revokeObjectURL(url);
    };

    const scaleInfo = calculatePrintScale();
    const canvasScale = 4;

    return (
        <div className={`min-h-screen p-6 transition-colors duration-300 ${isDark ? 'bg-gray-900 text-white' : 'bg-gray-50 text-gray-900'}`}>
            <div className="max-w-7xl mx-auto">
                <header className="mb-8">
                    <h1 className="text-4xl font-bold mb-2 flex items-center gap-3">
                        <Mountain className={`w-10 h-10 ${isDark ? 'text-amber-400' : 'text-amber-500'}`} />
                        Automated Terrain Modeler
                    </h1>
                    <p className={`${isDark ? 'text-gray-400' : 'text-gray-600'}`}>Generate contours and visualize terrain from survey data</p>
                </header>

                {siteDiagnostics.hasPreliminaryGeometry && (
                    <div className="mb-6 bg-amber-500/15 border border-amber-500 rounded-lg p-4 flex items-center gap-3">
                        <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
                        <p className="text-sm font-medium text-amber-700 dark:text-amber-300">
                            {siteDiagnostics.warnings.join(' | ')}
                        </p>
                    </div>
                )}

                {pendingImport && (
                    <div className={`mb-6 rounded-lg border p-4 ${isDark ? 'bg-gray-800 border-blue-500/40' : 'bg-blue-50 border-blue-200'}`}>
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                            <div className="flex items-center gap-2 font-semibold text-sm">
                                <CheckCircle className="w-4 h-4 text-blue-500" />
                                Import Verification Report ({pendingImport.verification.summary.stationCount} stations, {pendingImport.verification.summary.plotVertexCount} plot vertices)
                            </div>
                            <div className="flex gap-2">
                                <button
                                    onClick={handleCommitImport}
                                    className="px-3 py-1.5 text-xs font-semibold rounded bg-blue-600 hover:bg-blue-700 text-white"
                                >
                                    Commit to Site Model
                                </button>
                                <button
                                    onClick={() => setPendingImport(null)}
                                    className="px-3 py-1.5 text-xs font-semibold rounded bg-gray-200 dark:bg-gray-700"
                                >
                                    Discard
                                </button>
                            </div>
                        </div>
                        <div className="text-xs space-y-1 opacity-90">
                            <div>Duplicates: {pendingImport.verification.summary.duplicateCount} | RL Outliers: {pendingImport.verification.summary.outlierCount} | Outside Plot: {pendingImport.verification.summary.outsidePlotCount} | CRS Plausible: {String(pendingImport.verification.crsPlausible)}</div>
                            {pendingImport.verification.warnings.map((w, i) => (
                                <div key={i} className="text-amber-600 dark:text-amber-400">• {w}</div>
                            ))}
                        </div>
                    </div>
                )}

                {error && (
                    <div className="mb-6 bg-red-900/50 border border-red-500 rounded-lg p-4">
                        <p className="text-red-200">{error}</p>
                    </div>
                )}

                {/* Control Panel */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
                    {/* Data Input */}
                    <div className={`${isDark ? 'bg-gray-800' : 'bg-white shadow-sm border border-gray-200'} rounded-lg p-6`}>
                        <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
                            <Upload className={`w-5 h-5 ${isDark ? 'text-amber-400' : 'text-amber-500'}`} />
                            Data Input
                        </h2>

                        <button
                            onClick={downloadSampleCSV}
                            className={`w-full mb-3 ${isDark ? 'bg-gray-700 hover:bg-gray-600' : 'bg-gray-100 hover:bg-gray-200 text-gray-700'} py-2 rounded text-sm flex items-center justify-center gap-2 transition-colors`}
                        >
                            <Download className="w-4 h-4" />
                            Download Sample CSV
                        </button>

                        <input
                            type="file"
                            accept=".csv,.txt,.dxf"
                            onChange={handleFileUpload}
                            className={`mb-3 w-full text-sm ${isDark ? 'text-gray-400' : 'text-gray-500'} file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:bg-amber-500 file:text-white hover:file:bg-blue-700 cursor-pointer`}
                        />

                        <label className="flex items-center gap-2 text-xs mb-6 cursor-pointer opacity-80">
                            <input
                                type="checkbox"
                                checked={useLegacyRbf}
                                onChange={(e) => setUseLegacyRbf(e.target.checked)}
                            />
                            Legacy backend RBF interpolation (instead of client TIN)
                        </label>

                        {/* Manual Entry Form */}
                        <div className={`border-t ${isDark ? 'border-gray-700' : 'border-gray-100'} pt-4 mb-6`}>
                            <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
                                <Plus className={`w-4 h-4 ${isDark ? 'text-amber-400' : 'text-amber-500'}`} />
                                Manual Point Entry
                            </h3>
                            <div className="grid grid-cols-3 gap-2 mb-3">
                                <div>
                                    <label className={`block text-[10px] uppercase ${isDark ? 'text-gray-500' : 'text-gray-400'} mb-1`}>X (East)</label>
                                    <input
                                        type="number"
                                        placeholder="0.0"
                                        value={manualPoint.x}
                                        onChange={(e) => setManualPoint({ ...manualPoint, x: e.target.value })}
                                        className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-2 py-1 text-sm outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                    />
                                </div>
                                <div>
                                    <label className={`block text-[10px] uppercase ${isDark ? 'text-gray-500' : 'text-gray-400'} mb-1`}>Y (North)</label>
                                    <input
                                        type="number"
                                        placeholder="0.0"
                                        value={manualPoint.y}
                                        onChange={(e) => setManualPoint({ ...manualPoint, y: e.target.value })}
                                        className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-2 py-1 text-sm outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                    />
                                </div>
                                <div>
                                    <label className={`block text-[10px] uppercase ${isDark ? 'text-gray-500' : 'text-gray-400'} mb-1`}>RL (Level)</label>
                                    <input
                                        type="number"
                                        placeholder="0.0"
                                        value={manualPoint.rl}
                                        onChange={(e) => setManualPoint({ ...manualPoint, rl: e.target.value })}
                                        className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-2 py-1 text-sm outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                    />
                                </div>
                            </div>
                            <button
                                onClick={handleAddPoint}
                                className={`w-full ${isDark ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-400' : 'bg-amber-500/10 hover:bg-blue-100 text-amber-500'} text-xs py-2 rounded border ${isDark ? 'border-amber-500/30' : 'border-amber-500/20'} transition-all flex items-center justify-center gap-1 font-medium`}
                            >
                                <Plus className="w-3 h-3" />
                                Add Point
                            </button>
                        </div>

                        <div className="space-y-3">
                            <div>
                                <label className="block text-sm mb-1 font-medium">Map Width (m)</label>
                                <input
                                    type="number"
                                    value={mapDimensions.width}
                                    onChange={(e) => setMapDimensions({ ...mapDimensions, width: parseFloat(e.target.value) })}
                                    className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-3 py-2 outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                />
                            </div>
                            <div>
                                <label className="block text-sm mb-1 font-medium">Map Height (m)</label>
                                <input
                                    type="number"
                                    value={mapDimensions.height}
                                    onChange={(e) => setMapDimensions({ ...mapDimensions, height: parseFloat(e.target.value) })}
                                    className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-3 py-2 outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                />
                            </div>
                            <div>
                                <label className="block text-sm mb-1 font-medium">Contour Interval (m)</label>
                                <input
                                    type="number"
                                    step="0.1"
                                    value={contourInterval}
                                    onChange={(e) => setContourInterval(parseFloat(e.target.value))}
                                    className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-3 py-2 outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                />
                            </div>
                            <div>
                                <label className="block text-sm mb-1 font-medium">Grid Resolution</label>
                                <input
                                    type="number"
                                    value={gridResolution}
                                    onChange={(e) => setGridResolution(parseInt(e.target.value))}
                                    className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-3 py-2 outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                />
                                <p className={`text-xs ${isDark ? 'text-gray-500' : 'text-gray-400'} mt-1`}>Higher = smoother (20-100)</p>
                            </div>
                        </div>

                        {rlData.length > 0 && (
                            <div className="mt-4">
                                <div className="flex justify-between items-center mb-2">
                                    <h3 className="text-sm font-semibold">Survey Points ({rlData.length})</h3>
                                    <button
                                        onClick={() => rlData.forEach((pt) => pt?.id && store.execute(Commands.removeStation(pt.id)))}
                                        className={`text-[10px] ${isDark ? 'text-red-400 hover:text-red-300' : 'text-red-600 hover:text-red-700'} font-medium transition-colors`}
                                    >
                                        Clear All
                                    </button>
                                </div>
                                <div className={`max-h-40 overflow-y-auto custom-scrollbar ${isDark ? 'bg-gray-900/50' : 'bg-gray-50 border border-gray-200'} rounded p-1`}>
                                    <table className="w-full text-[11px]">
                                        <thead className={`${isDark ? 'text-gray-500 border-gray-700' : 'text-gray-400 border-gray-200'} border-b`}>
                                            <tr>
                                                <th className="text-left py-1">X</th>
                                                <th className="text-left py-1">Y</th>
                                                <th className="text-left py-1">RL</th>
                                                <th className="w-8"></th>
                                            </tr>
                                        </thead>
                                        <tbody className={`divide-y ${isDark ? 'divide-gray-800' : 'divide-gray-100'}`}>
                                            {rlData.map((pt, i) => (
                                                <tr key={i} className={`hover:${isDark ? 'bg-white/5' : 'bg-black/5'} transition-colors`}>
                                                    <td className="py-1">{pt.x.toFixed(1)}</td>
                                                    <td className="py-1">{pt.y.toFixed(1)}</td>
                                                    <td className="py-1">{pt.rl.toFixed(2)}</td>
                                                    <td className="text-right">
                                                        <button
                                                            onClick={() => handleDeletePoint(i)}
                                                            className={`${isDark ? 'text-gray-600 hover:text-red-400' : 'text-gray-400 hover:text-red-600'} transition-colors`}
                                                        >
                                                            <Trash2 className="w-3 h-3" />
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                <div className={`mt-2 p-2 ${isDark ? 'bg-blue-900/20 border-blue-900/30 text-blue-300' : 'bg-amber-500/10 border-blue-100 text-amber-500'} border rounded text-[11px] font-medium`}>
                                    Elev: {minRl?.toFixed(2)}m to {maxRl?.toFixed(2)}m (Range: {(maxRl - minRl)?.toFixed(2)}m)
                                </div>
                            </div>
                        )}

                        <button
                            onClick={generateTerrain}
                            disabled={loading || rlData.length === 0}
                            className="w-full mt-4 bg-amber-500 hover:bg-amber-600 disabled:bg-gray-600 text-white py-3 rounded font-semibold transition shadow-md"
                        >
                            {loading ? 'Generating Terrain...' : 'Generate Terrain'}
                        </button>
                    </div>

                    {/* Print Settings */}
                    <div className={`${isDark ? 'bg-gray-800' : 'bg-white shadow-sm border border-gray-200'} rounded-lg p-6`}>
                        <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
                            <Printer className={`w-5 h-5 ${isDark ? 'text-amber-400' : 'text-amber-500'}`} />
                            Print Settings
                        </h2>

                        <div className="space-y-3">
                            <div>
                                <label className="block text-sm mb-1 font-medium">Paper Size</label>
                                <select
                                    value={paperSize}
                                    onChange={(e) => setPaperSize(e.target.value)}
                                    className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-3 py-2 outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                >
                                    <option value="A4">A4 (210 × 297 mm)</option>
                                    <option value="A3">A3 (297 × 420 mm)</option>
                                    <option value="A2">A2 (420 × 594 mm)</option>
                                </select>
                            </div>

                            <div>
                                <label className="block text-sm mb-1 font-medium">Scale (1:X)</label>
                                <input
                                    type="number"
                                    value={printScale}
                                    onChange={(e) => setPrintScale(parseInt(e.target.value))}
                                    className={`w-full ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded px-3 py-2 outline-none focus:ring-1 ring-blue-500 transition-colors`}
                                />
                                <p className={`text-xs ${isDark ? 'text-gray-500' : 'text-gray-400'} mt-1`}>Common: 500, 1000, 2000, 5000</p>
                            </div>

                            <div className={`p-3 ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-100'} rounded text-sm space-y-1`}>
                                <p className="font-semibold mb-2">Scale Calculation:</p>
                                <p>Map on paper: {scaleInfo.mapWidthMm.toFixed(0)} × {scaleInfo.mapHeightMm.toFixed(0)} mm</p>
                                <p>Paper size: {scaleInfo.paperWidthMm} × {scaleInfo.paperHeightMm} mm</p>
                                <p className={`font-semibold ${scaleInfo.fitsWidth && scaleInfo.fitsHeight ? (isDark ? 'text-green-400' : 'text-green-600') : (isDark ? 'text-red-400' : 'text-red-600')}`}>
                                    {scaleInfo.fitsWidth && scaleInfo.fitsHeight ? '✓ Map fits on paper' : '✗ Map does not fit'}
                                </p>
                                {!(scaleInfo.fitsWidth && scaleInfo.fitsHeight) && (
                                    <p className={`${isDark ? 'text-yellow-400' : 'text-amber-600'} text-xs mt-2`}>
                                        Try scale: 1:{Math.ceil((Math.max(mapDimensions.width, mapDimensions.height) * 1000) / Math.min(scaleInfo.paperWidthMm, scaleInfo.paperHeightMm))}
                                    </p>
                                )}
                            </div>

                            <button
                                onClick={exportForPrint}
                                disabled={contourLines.length === 0}
                                className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-400 text-white py-2 rounded transition shadow-sm font-medium"
                            >
                                Export for Print
                            </button>
                        </div>
                    </div>

                    {/* Slope Analysis */}
                    <div className={`${isDark ? 'bg-gray-800' : 'bg-white shadow-sm border border-gray-200'} rounded-lg p-6`}>
                        <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
                            <Ruler className={`w-5 h-5 ${isDark ? 'text-amber-400' : 'text-amber-500'}`} />
                            Slope Analysis
                        </h2>

                        <p className={`text-sm ${isDark ? 'text-gray-400' : 'text-gray-500'} mb-3`}>
                            Click 2 points on the map to calculate slope
                        </p>

                        <div className="space-y-2 mb-4">
                            {selectedPoints.length === 0 && (
                                <p className={`text-sm ${isDark ? 'text-gray-500' : 'text-gray-400'} italic`}>No points selected</p>
                            )}
                            {selectedPoints.map((pt, i) => (
                                <div key={i} className={`p-2 ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-100'} rounded text-sm`}>
                                    <span className="font-semibold">Point {i + 1}:</span> ({pt.x.toFixed(1)}, {pt.y.toFixed(1)}) RL: {pt.rl.toFixed(2)}m
                                </div>
                            ))}
                        </div>

                        <button
                            onClick={calculateSlope}
                            disabled={selectedPoints.length !== 2}
                            className="w-full bg-purple-600 hover:bg-purple-700 disabled:bg-gray-400 text-white py-2 rounded mb-4 transition shadow-sm font-medium"
                        >
                            Calculate Slope
                        </button>

                        {slopeResult && (
                            <div className={`p-3 ${isDark ? 'bg-gray-700' : 'bg-gray-50 border border-gray-200'} rounded space-y-2 text-sm shadow-inner`}>
                                <p className="font-semibold mb-2">Results:</p>
                                <p>Slope: <span className={`${isDark ? 'text-yellow-400' : 'text-amber-500'} font-bold`}>{slopeResult.slope_percent}%</span></p>
                                <p>Angle: <span className={`${isDark ? 'text-yellow-400' : 'text-amber-500'} font-bold`}>{slopeResult.slope_degrees}°</span></p>
                                <p>Ratio: <span className="font-medium text-gray-500 dark:text-gray-300">{slopeResult.slope_ratio}</span></p>
                                <p>H. Distance: <span className="font-medium text-gray-500 dark:text-gray-300">{slopeResult.horizontal_distance}m</span></p>
                                <p>V. Distance: <span className="font-medium text-gray-500 dark:text-gray-300">{slopeResult.vertical_distance}m</span></p>
                                <p>Elev. Change: <span className="font-medium text-gray-500 dark:text-gray-300">{slopeResult.elevation_change > 0 ? '+' : ''}{slopeResult.elevation_change}m</span></p>
                            </div>
                        )}

                        {selectedPoints.length > 0 && (
                            <button
                                onClick={() => { setSelectedPoints([]); setSlopeResult(null); }}
                                className={`w-full mt-3 ${isDark ? 'bg-gray-700 hover:bg-gray-600 text-white' : 'bg-gray-100 hover:bg-gray-200 text-gray-700'} py-2 rounded text-sm transition font-medium`}
                            >
                                Clear Selection
                            </button>
                        )}
                    </div>
                </div>

                {/* View Toggle */}
                <div className="flex gap-4 mb-4">
                    <button
                        onClick={() => setActiveView('2d')}
                        className={`flex items-center gap-2 px-6 py-3 rounded transition-all shadow-sm font-semibold ${activeView === '2d' ? 'bg-amber-500 text-slate-950 font-semibold shadow-blue-500/20' : (isDark ? 'bg-gray-800 hover:bg-gray-700 text-gray-300' : 'bg-white hover:bg-gray-50 text-gray-600 border border-gray-200')}`}
                    >
                        <Map className="w-5 h-5" />
                        2D Contour Map
                    </button>
                    <button
                        onClick={() => setActiveView('3d')}
                        className={`flex items-center gap-2 px-6 py-3 rounded transition-all shadow-sm font-semibold ${activeView === '3d' ? 'bg-amber-500 text-slate-950 font-semibold shadow-blue-500/20' : (isDark ? 'bg-gray-800 hover:bg-gray-700 text-gray-300' : 'bg-white hover:bg-gray-50 text-gray-600 border border-gray-200')}`}
                    >
                        <Mountain className="w-5 h-5" />
                        3D Terrain
                    </button>
                </div>

                {/* Visualization Area */}
                <div className={`${isDark ? 'bg-gray-800' : 'bg-white shadow-lg border border-gray-200'} rounded-lg p-6 relative overflow-hidden`} style={{ height: '600px' }}>
                    {contourLines.length === 0 && rlData.length === 0 ? (
                        <div className="flex items-center justify-center h-full text-gray-400">
                            <div className="text-center">
                                <div className={`w-20 h-20 mx-auto mb-4 rounded-full flex items-center justify-center ${isDark ? 'bg-gray-700/50' : 'bg-gray-100'}`}>
                                    <Mountain className={`w-10 h-10 ${isDark ? 'text-gray-600' : 'text-gray-300'}`} />
                                </div>
                                <p className="font-medium">Upload survey data to begin visualization</p>
                                <p className="text-xs mt-1 text-gray-500">Your terrain model will appear here</p>
                            </div>
                        </div>
                    ) : activeView === '2d' ? (
                        <Stage width={800} height={550} ref={canvasRef} className="mx-auto border border-gray-100 dark:border-[#1E305C] rounded bg-white dark:bg-[#0B132B] shadow-inner">
                            <Layer>
                                {/* Contour Lines */}
                                {contourLines.map((contour, i) => (
                                    <Group key={i}>
                                        <Line
                                            points={contour.points.flatMap(p => [p[0] * canvasScale, p[1] * canvasScale])}
                                            stroke={getElevationColor(contour.rl)}
                                            strokeWidth={contour.rl % 5 === 0 ? 2.5 : 1.2}
                                            opacity={0.9}
                                        />
                                        {contour.points.length > 2 && i % 3 === 0 && (
                                            <Text
                                                x={contour.points[Math.floor(contour.points.length / 2)][0] * canvasScale}
                                                y={contour.points[Math.floor(contour.points.length / 2)][1] * canvasScale}
                                                text={`${contour.rl.toFixed(1)}m`}
                                                fontSize={11}
                                                fill={isDark ? "#fff" : "#000"}
                                                padding={2}
                                            />
                                        )}
                                    </Group>
                                ))}

                                {/* Survey Points */}
                                {rlData.map((point, i) => (
                                    <Circle
                                        key={i}
                                        x={point.x * canvasScale}
                                        y={point.y * canvasScale}
                                        radius={selectedPoints.includes(point) ? 6 : 4}
                                        fill={selectedPoints.includes(point) ? '#ffff00' : getElevationColor(point.rl)}
                                        stroke={selectedPoints.includes(point) ? '#ff0' : '#fff'}
                                        strokeWidth={selectedPoints.includes(point) ? 2 : 1}
                                        onClick={() => handlePointClick(point)}
                                        onTap={() => handlePointClick(point)}
                                        onMouseEnter={(e) => {
                                            const container = e.target.getStage().container();
                                            container.style.cursor = 'pointer';
                                        }}
                                        onMouseLeave={(e) => {
                                            const container = e.target.getStage().container();
                                            container.style.cursor = 'default';
                                        }}
                                    />
                                ))}
                            </Layer>
                        </Stage>
                    ) : (
                        <R3FViewport>
                            <PerspectiveCamera makeDefault position={[0, 80, 120]} />
                            <OrbitControls enableDamping dampingFactor={0.05} />
                            <ambientLight intensity={0.6} />
                            <directionalLight position={[50, 50, 25]} intensity={1.2} castShadow />
                            <directionalLight position={[-50, 20, -25]} intensity={0.4} />

                            {(useLegacyRbf && terrainVertices && terrainVertices.length > 0) ? (
                                <TerrainMesh
                                    vertices={terrainVertices}
                                    minRl={minRl}
                                    maxRl={maxRl}
                                    resolution={gridResolution}
                                />
                            ) : tinResult && tinResult.triangleCount > 0 ? (
                                <TinTerrainMesh tin={tinResult} />
                            ) : null}

                            <gridHelper args={[mapDimensions.width, 20, '#444', '#222']} />
                        </R3FViewport>
                    )}
                </div>

                {/* Legend */}
                {(contourLines.length > 0 || rlData.length > 0) && (
                    <div className={`${isDark ? 'bg-gray-800 border border-gray-700' : 'bg-white shadow border border-gray-200'} rounded-lg p-4 mt-4 transition-all shadow-sm`}>
                        <h3 className={`text-sm font-semibold mb-2 ${isDark ? 'text-white' : 'text-gray-900'}`}>Elevation Legend</h3>
                        <div className="flex items-center gap-4">
                            <div className="flex-1 h-6 rounded" style={{
                                background: `linear-gradient(to right, 
                  rgb(255, 0, 0), 
                  rgb(200, 75, 120), 
                  rgb(150, 150, 200), 
                  rgb(0, 150, 255))`
                            }}></div>
                            <div className={`flex justify-between w-full text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'} font-medium`}>
                                <span>{minRl?.toFixed(1)}m (Low)</span>
                                <span>{maxRl?.toFixed(1)}m (High)</span>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

// 3D Terrain Mesh Component
const TerrainMesh = ({ vertices, minRl, maxRl, resolution }) => {
    const meshRef = useRef();

    const geometry = useMemo(() => {
        const geo = new THREE.BufferGeometry();

        // Create positions array
        const positions = new Float32Array(vertices.flatMap(v => [v[0], v[2], v[1]]));

        // Create colors based on elevation
        const colors = new Float32Array(vertices.flatMap(v => {
            const normalized = (v[2] - minRl) / (maxRl - minRl);
            return [
                1 - normalized,           // R: high at low elevation
                0.5 * normalized,         // G: medium
                normalized               // B: high at high elevation
            ];
        }));

        // Create indices for triangles
        const indices = [];
        for (let i = 0; i < resolution - 1; i++) {
            for (let j = 0; j < resolution - 1; j++) {
                const a = i * resolution + j;
                const b = i * resolution + j + 1;
                const c = (i + 1) * resolution + j;
                const d = (i + 1) * resolution + j + 1;

                indices.push(a, b, d);
                indices.push(a, d, c);
            }
        }

        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();

        return geo;
    }, [vertices, minRl, maxRl, resolution]);

    return (
        <mesh ref={meshRef} geometry={geometry} castShadow receiveShadow>
            <meshStandardMaterial
                vertexColors
                side={THREE.DoubleSide}
                roughness={0.8}
                metalness={0.2}
            />
        </mesh>
    );
};

const TinTerrainMesh = ({ tin }) => {
    const geometry = useMemo(() => {
        const geo = new THREE.BufferGeometry();
        const positions = new Float32Array(tin.vertices.length * 3);
        const colors = new Float32Array(tin.vertices.length * 3);
        const span = Math.max(1e-6, tin.stats.maxRl - tin.stats.minRl);
        for (let i = 0; i < tin.vertices.length; i++) {
            const v = tin.vertices[i];
            positions[i * 3] = v.localE;
            positions[i * 3 + 1] = v.rl;
            positions[i * 3 + 2] = -v.localN;
            const t = (v.rl - tin.stats.minRl) / span;
            colors[i * 3] = 1 - t;
            colors[i * 3 + 1] = 0.5 * t;
            colors[i * 3 + 2] = t;
        }
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geo.setIndex(new THREE.BufferAttribute(tin.triangles, 1));
        geo.computeVertexNormals();
        return geo;
    }, [tin]);

    return (
        <mesh geometry={geometry} castShadow receiveShadow>
            <meshStandardMaterial vertexColors side={THREE.DoubleSide} roughness={0.8} metalness={0.2} />
        </mesh>
    );
};

export default TerrainModeler;