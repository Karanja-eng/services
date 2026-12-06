
import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
    Plus, Trash2, Grid3x3, Move, Copy, Layers as LayersIcon, Eye, EyeOff, Settings, Save, FolderOpen, Play,
    MousePointer, Square, Minus, RotateCw, Maximize2, Minimize2, Box, Download, Upload, Zap, TrendingUp, Grid, Home, Columns, Hammer,
    Edit2, Layout, Library, Calculator, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, X
} from 'lucide-react';

import { exportStructureToCAD } from './builderCADExporter';
import CadDrawingApp from '../../Drawings/cad_drawing';
import Complete3DStructureView from './Multi_storey_structure';
import StructuralVisualizationComponent from '../../Drawings/visualise_component';
import { COMPONENT_TYPES } from '../../Drawings/componentRegistry';
import { BuildingLibraryBrowser, LoadAssignmentPanel } from './Building_library';
import SteelBIM from '../../SteelDesign/SteelBIM';
import { STRUCTURE_REGISTRY } from '../../SteelDesign/SteelBIM_Generators';

import { StructuralGrid, StructuralElement } from './StructuralClasses';
import { StructuralCanvas } from './StructuralCanvas';
import { PropertiesPanel, LayerControlPanel } from './StructuralUIComponents';
import StructureBuilderToolbar from './StructureBuilderToolbar';
import DesignDashboard from './DesignDashboard';
import WireframeAnalysisView from './wireframe';
import { AnalysisResultsViewer, DesignResultsViewer } from './StructuralResultViewers';
import AdvancedSteelDesignResults from '../../SteelDesign/AdvancedSteelDesignResults';
import axios from 'axios';
import { API_BASE } from '../../../config/runtime';
import { useOptionalEngineeringModel } from '../../../state/engineeringModel/EngineeringModelContext';
import {
    BUILDER_MODEL_ID,
    BUILDER_RESULT_KIND,
    BUILDER_RESULT_SCHEMA,
    buildBuilderFingerprint,
    builderToCanonicalModel,
} from './builderModelAdapter';
import { builderToAnalysis3D } from './builderToAnalysis3D';
import { syncStructuralElementToMLight } from '../../../bim/mlightSync';

const DxfStructureImportModal = React.lazy(() => import('./DxfStructureImportModal'));
const Structure3DView = React.lazy(() => import('../../interop/Structure3DView'));

// ============================================================================
// MAIN APPLICATION
// ============================================================================

const InteractiveStructureBuilder = ({
    isFullScreen: propFullScreen,
    onFullScreenChange,
    customAnalysisHandler,
    customDesignHandler,
    customTemplateHandler,
    materialType = 'concrete',
    /**
     * When true (the builder is embedded in the unified workbench), a completed
     * analysis also publishes the structure and its results into the shared
     * canonical model, stamped with the model revision. Standalone use
     * (`/structural/manual/eurocode_structural_app`) leaves this off.
     */
    publishToWorkspace = false,
    sectionDisplayType: propSectionDisplayType // Receive as prop but maybe override by default
}) => {
    // Determine the effective section display type based on material and prop
    const sectionDisplayType = propSectionDisplayType || (materialType === 'steel' ? 'I-section' : 'rectangle');

    const [localFullScreen, setLocalFullScreen] = useState(false);
    const isFullScreen = propFullScreen !== undefined ? propFullScreen : localFullScreen;
    const setIsFullScreen = onFullScreenChange || setLocalFullScreen;

    const [elements, setElements] = useState([]);
    const [selectedElement, setSelectedElement] = useState(null);
    const [tool, setTool] = useState('select');
    const [showGrid, setShowGrid] = useState(true);
    const [showDiagrams, setShowDiagrams] = useState({ moment: false, shear: false, deflection: false });
    const [showForces, setShowForces] = useState(false);
    const [slabOpacity, setSlabOpacity] = useState(0.4);
    const [beamOpacity, setBeamOpacity] = useState(1.0);
    const [groundOpacity, setGroundOpacity] = useState(1.0);
    const [scale, setScale] = useState(25);
    const [layers, setLayers] = useState({
        'Floor 1': { visible: true, elements: [] },
        'Floor 2': { visible: true, elements: [] },
        'Floor 3': { visible: true, elements: [] }
    });
    const [activeLayer, setActiveLayer] = useState('Floor 1');
    const [view, setView] = useState('2d'); // '2d', '3d', or 'cad'
    const [analysisMethod, setAnalysisMethod] = useState('moment_distribution'); // 'moment_distribution' or 'stiffness'
    const [analysisResults, setAnalysisResults] = useState(null);
    const [openSees3dResults, setOpenSees3dResults] = useState(null);
    const [openSeesCanonicalModel, setOpenSeesCanonicalModel] = useState(null);
    const [designResults, setDesignResults] = useState(null);
    const [isDesigning, setIsDesigning] = useState(false);
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [viewAnalysisResults, setViewAnalysisResults] = useState(false);
    const [viewDesignResults, setViewDesignResults] = useState(false);
    const [showDxfImportModal, setShowDxfImportModal] = useState(false);

    /**
     * Fingerprint stamps for the analysis/design results, so results can be shown
     * as STALE when the structure changes after they were computed. Before this,
     * results lived in plain state with no revision, and an edited structure kept
     * displaying old forces as if they were current.
     */
    const [analysisStamp, setAnalysisStamp] = useState(null);
    const [designStamp, setDesignStamp] = useState(null);
    const [publishNotice, setPublishNotice] = useState(null);

    // Optional bridge to the shared canonical model (present only when the builder
    // is embedded in the unified workbench).
    const modelBridge = useOptionalEngineeringModel();

    // Grid State
    const [grid, setGrid] = useState(new StructuralGrid(5));
    const [connections, setConnections] = useState([]); // BIM Connections
    const [showSteelBimPanel, setShowSteelBimPanel] = useState(false);
    const [libraryCategory, setLibraryCategory] = useState(null);

    const handleGridUpdate = useCallback((newGrid) => {
        // Create a new instance with the same properties to trigger re-render
        // Assuming newGrid is the modified instance from StructuralCanvas, we just need to force update if mutation happened
        // Or better, clone it:
        const updatedGrid = new StructuralGrid(newGrid.spacing);
        updatedGrid.xLines = [...newGrid.xLines];
        updatedGrid.yLines = [...newGrid.yLines];
        updatedGrid.idCounter = newGrid.idCounter;
        setGrid(updatedGrid);
    }, []);

    const handleAutoAlignGrid = useCallback((customElements = null) => {
        const targetElements = customElements || elements;
        const newGrid = new StructuralGrid(grid.spacing);
        newGrid.autoAlign(targetElements);
        setGrid(newGrid);

        // Auto-name columns based on new grid
        setElements(prev => prev.map(el => {
            if (el.type === 'column') {
                const newLabel = newGrid.getClosestIntersectionLabel(el.position.x, el.position.y);
                if (newLabel) {
                    return { ...el, id: newLabel };
                }
            }
            return el;
        }));
    }, [elements, grid.spacing]);

    // Override setTool to ensure we are in 2D mode when drawing
    const handleToolChange = (newTool) => {
        if (newTool !== 'select' && (view === '3d' || view === 'cad')) {
            setView('2d');
        }
        setTool(newTool);
    };

    const [showPropertiesPanel, setShowPropertiesPanel] = useState(true);
    const [showLibrary, setShowLibrary] = useState(false);
    // isFullScreen is now handled via props or local state above
    const [isSidebarVisible, setIsSidebarVisible] = useState(false);
    const [collapsedSections, setCollapsedSections] = useState({
        layers: false,
        display: false
    });

    // Layer Visibility State
    const [layerVisibility, setLayerVisibility] = useState({
        gridLines: true,
        columns: true,
        beams: true,
        slabs: true,
        walls: true,
        voids: true,
        labels: true,
        dimensions: true
    });

    const toggleLayer = (layerName) => {
        setLayerVisibility(prev => ({
            ...prev,
            [layerName]: !prev[layerName]
        }));
    };

    const handleElementClick = useCallback((element) => {
        if (tool !== 'select') return;

        setElements(prev => prev.map(el => ({
            ...el,
            selected: el.id === element?.id
        })));

        // Handle connection selection
        setConnections(prev => prev.map(cn => ({
            ...cn,
            selected: cn.id === element?.id
        })));

        setSelectedElement(element);
    }, [tool]);

    const preparePayload = useCallback(() => {
        const getZ = (layerName) => {
            const level = parseInt((layerName || 'Floor 1').replace('Floor ', '')) || 1;
            return (level - 1) * 3.5;
        };

        return {
            elements: elements.map(el => {
                const z = el.position?.z !== undefined ? el.position.z : getZ(el.layer || activeLayer);
                let start = null;
                let end = null;
                let position = null;

                if (el.type === 'beam' || el.type === 'wall') {
                    const s = el.position?.start || el.position || { x: 0, y: 0, z: 0 };
                    const e = el.position?.end || el.position || { x: 5, y: 0, z: 0 };
                    start = { x: Number(s.x) || 0, y: Number(s.y) || 0, z: Number(s.z) !== undefined && !isNaN(s.z) ? s.z : z };
                    end = { x: Number(e.x) || 0, y: Number(e.y) || 0, z: Number(e.z) !== undefined && !isNaN(e.z) ? e.z : z };
                } else if (el.type === 'column') {
                    const h = el.properties?.height || 3.5;
                    const pos = el.position || { x: 0, y: 0, z: 0 };
                    start = { x: Number(pos.x) || 0, y: Number(pos.y) || 0, z: Number(pos.z) !== undefined && !isNaN(pos.z) ? pos.z : z };
                    end = { x: Number(pos.x) || 0, y: Number(pos.y) || 0, z: (Number(pos.z) !== undefined && !isNaN(pos.z) ? pos.z : z) + h };
                } else {
                    const pos = el.position || { x: 0, y: 0, z: 0 };
                    position = { x: Number(pos.x) || 0, y: Number(pos.y) || 0, z: Number(pos.z) !== undefined && !isNaN(pos.z) ? pos.z : z };
                }

                return {
                    id: String(el.id),
                    type: el.type,
                    start,
                    end,
                    position,
                    properties: {
                        width: Number(el.properties?.width) || 0.3,
                        depth: Number(el.properties?.depth) || 0.3,
                        height: Number(el.properties?.height) || 3.5,
                        material_grade: el.properties?.material || "C30",
                        load_combined: Number(el.properties?.load) || 0
                    },
                    layer: String(el.layer || activeLayer)
                };
            }),
            method: analysisMethod,
            slab_load: 5.0
        };
    }, [elements, activeLayer, analysisMethod]);

    /**
     * Fingerprint of every input the analysis depends on (geometry, sections,
     * materials, loads, analysis method). Recomputed only when the structure
     * changes — selecting an element or switching view does not invalidate results.
     */
    const structureFingerprint = useMemo(
        () => buildBuilderFingerprint({ elements, method: analysisMethod, slabLoad: 5.0 }),
        [elements, analysisMethod]
    );
    const analysisStale = Boolean(
        analysisResults && analysisStamp && analysisStamp.fingerprint !== structureFingerprint
    );
    const designStale = Boolean(
        designResults && designStamp && designStamp.fingerprint !== structureFingerprint
    );

    /**
     * Publish the current structure (and the result document) into the shared
     * canonical model. Only called when `publishToWorkspace` is set, i.e. when the
     * builder is embedded in the workbench.
     */
    const publishToCanonicalModel = useCallback(
        (results) => {
            if (!publishToWorkspace || !modelBridge) return;
            const { model: canonical, warnings } = builderToCanonicalModel({
                elements,
                layers: Object.keys(layers),
                modelId: 'tall-frame',
                name: 'Framed & Tall building',
            });
            if (!canonical.members.length && !canonical.generatorElements.length) {
                setPublishNotice(
                    'Nothing was published to the unified model: the structure has no ' +
                        'publishable elements yet.'
                );
                return;
            }
            modelBridge.loadModel(canonical, { discardUnsaved: true });
            if (results) {
                modelBridge.recordAnalysisDocument(results, {
                    kind: BUILDER_RESULT_KIND,
                    schema: BUILDER_RESULT_SCHEMA,
                    caseId: 'framed-analysis',
                    engine: 'Fundi framed analysis',
                });
            }
            setPublishNotice(
                `Published ${canonical.members.length} member(s) and ` +
                    `${canonical.generatorElements.length} element(s) to the unified model ` +
                    `(revision ${canonical.revision.index})` +
                    (warnings.length ? ` — ${warnings.length} modelling note(s)` : '') +
                    (results ? ', with the analysis results stamped to that revision.' : '.')
            );
        },
        [publishToWorkspace, modelBridge, elements, layers]
    );

    const runAnalysis = useCallback(async () => {
        setIsAnalyzing(true);
        try {
            if (analysisMethod === 'opensees_3d') {
                const compiled = builderToAnalysis3D({
                    elements,
                    layers: Object.keys(layers),
                    slabLoad: 5.0,
                    floorHeight: 3.5,
                    caseId: 'gravity',
                });
                if (!compiled.ok) {
                    throw new Error(compiled.error || 'Failed to compile 3D analytical model.');
                }
                const openseesRes = await axios.post(`${API_BASE}/api/cad-ifc/analysis`, compiled.analyticalPayload);
                const resultsDoc = openseesRes.data?.results || openseesRes.data;

                setOpenSees3dResults(resultsDoc);
                setOpenSeesCanonicalModel(compiled.canonicalModel);
                setAnalysisResults(resultsDoc);

                const membersMap = resultsDoc.cases?.[0]?.members || {};
                const resultsCount = Object.keys(membersMap).length;

                setElements(prev => prev.map(el => {
                    const res = membersMap[el.id];
                    if (!res) return el;
                    const M_max = Math.max(
                        Math.abs(res.My_i || 0), Math.abs(res.My_j || 0),
                        Math.abs(res.Mz_i || 0), Math.abs(res.Mz_j || 0)
                    ) / 1000;
                    const V_max = Math.max(
                        Math.abs(res.Vy_i || 0), Math.abs(res.Vy_j || 0),
                        Math.abs(res.Vz_i || 0), Math.abs(res.Vz_j || 0)
                    ) / 1000;
                    const N_max = Math.max(Math.abs(res.N_i || 0), Math.abs(res.N_j || 0)) / 1000;
                    return {
                        ...el,
                        analysisResults: {
                            N_max,
                            M_max,
                            V_max,
                            utilization: Math.min(Math.abs(M_max / 200), 1.2),
                            openSeesForces: res,
                        }
                    };
                }));

                setShowDiagrams({ moment: true, shear: true });
                setShowForces(true);
                setAnalysisStamp({
                    fingerprint: structureFingerprint,
                    at: new Date().toISOString(),
                    elementCount: resultsCount,
                    method: 'opensees_3d',
                });
                publishToCanonicalModel(resultsDoc);
                setView('analysis_3d');
                return;
            }

            const payload = preparePayload();

            // Use custom handler if provided (for steel), otherwise use RC endpoint
            let response;
            if (customAnalysisHandler) {
                // Steel or custom analysis
                const results = await customAnalysisHandler(payload.elements, payload.method);
                response = { data: results };
            } else {
                // RC analysis
                response = await axios.post(`${API_BASE}/api/framed_full/analyze-full`, payload);
            }

            setAnalysisResults(response.data);

            // Normalize: RC backend returns a flat array; steel pipeline returns { success, analysis_results, ... }
            let resultsArray = [];
            if (Array.isArray(response.data)) {
                resultsArray = response.data;
            } else if (response.data?.analysis_results) {
                const ar = response.data.analysis_results;
                resultsArray = Array.isArray(ar) ? ar : Object.values(ar);
            }

            if (resultsArray.length > 0) {
                const resultMap = new Map(resultsArray.map(r => [r.element_id || r.id, r]));
                setElements(prev => prev.map(el => {
                    const res = resultMap.get(el.id);
                    if (!res) return el;
                    return {
                        ...el,
                        analysisResults: {
                            N_max: res.N_max,
                            M_max: res.M_max,
                            V_max: res.V_max,
                            utilization: Math.min(Math.abs((res.M_max || 0) / 200), 1.2),
                            sections: res.sections
                        }
                    };
                }));
            }

            setShowDiagrams({ moment: true, shear: true });
            setShowForces(true);
            // Stamp the results with the structure they were computed from, so a
            // later edit marks them stale instead of silently keeping them current.
            setAnalysisStamp({
                fingerprint: structureFingerprint,
                at: new Date().toISOString(),
                elementCount: resultsArray.length,
            });
            publishToCanonicalModel(response.data);
            // alert("Analysis completed successfully!");
        } catch (error) {
            console.error("Analysis failed:", error);
            alert("Analysis failed: " + (error.response?.data?.detail || error.message));
        } finally {
            setIsAnalyzing(false);
        }
    }, [
        analysisMethod,
        elements,
        layers,
        preparePayload,
        customAnalysisHandler,
        setAnalysisResults,
        setOpenSees3dResults,
        setOpenSeesCanonicalModel,
        setElements,
        setShowDiagrams,
        setShowForces,
        structureFingerprint,
        publishToCanonicalModel,
        setView,
    ]);

    const handleRunDesign = useCallback(async () => {
        setIsDesigning(true);
        try {
            const payload = preparePayload();

            // Use custom handler if provided (for steel), otherwise use RC endpoint
            let response;
            if (customDesignHandler) {
                // Steel or custom design
                const results = await customDesignHandler(elements);
                response = { data: results };
            } else {
                // RC design
                response = await axios.post(`${API_BASE}/api/automated_design/run-design`, payload);
            }

            setDesignResults(response.data);
            setDesignStamp({
                fingerprint: structureFingerprint,
                at: new Date().toISOString(),
            });
            setView('2d');
        } catch (error) {
            console.error("Design failed:", error);
            alert("Design failed: " + (error.response?.data?.detail || error.message));
        } finally {
            setIsDesigning(false);
        }
    }, [
        preparePayload,
        customDesignHandler,
        elements,
        setDesignResults,
        setView,
        structureFingerprint,
    ]);

    const handleExportCAD = async (item) => {
        try {
            const type = item.foundation_type ? 'foundation' : (item.span_id ? 'beam' : (item.wallType ? 'wall' : 'column'));
            let endpoint = '/api/export-dxf';
            if (type === 'foundation') endpoint = '/api/export-foundation-dxf';
            if (type === 'wall') endpoint = '/api/export-wall-dxf';

            const response = await axios.post(`${API_BASE}${endpoint}`, item, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `${type}_${item.id}.dxf`);
            document.body.appendChild(link);
            link.click();
        } catch (error) {
            console.error("CAD Export failed:", error);
            alert("CAD Export failed");
        }
    };

    const handleElementsAdd = useCallback((newElements, newConnections = []) => {
        setElements(prev => {
            const updated = [...prev, ...newElements];
            // Trigger grid update after adding elements
            setTimeout(() => handleAutoAlignGrid(updated), 0);
            return updated;
        });
        if (newConnections.length > 0) {
            setConnections(prev => [...prev, ...newConnections]);
        }
        (newElements || []).forEach(el => syncStructuralElementToMLight(el, 'create'));
        setTool('select');
    }, [handleAutoAlignGrid]);

    const handleElementDragEnd = useCallback((elementId, newPosition) => {
        setElements(prev => {
            const updated = prev.map(el => {
                if (el.id === elementId) {
                    const nextEl = {
                        ...el,
                        position: newPosition
                    };
                    syncStructuralElementToMLight(nextEl, 'modify');
                    return nextEl;
                }
                return el;
            });
            // Re-align grid after drag
            setTimeout(() => handleAutoAlignGrid(updated), 0);
            return updated;
        });
    }, [handleAutoAlignGrid]);

    const handlePropertyChange = useCallback((property, value) => {
        if (!selectedElement) return;

        // If changing ID, we need to update the element's ID directly, not in properties
        if (property === 'id') {
            setElements(prev => prev.map(el => {
                if (el.id === selectedElement.id) {
                    return { ...el, id: value };
                }
                return el;
            }));
            setSelectedElement(prev => ({ ...prev, id: value }));
            return;
        }

        setElements(prev => prev.map(el => {
            if (el.id === selectedElement.id) {
                return {
                    ...el,
                    properties: {
                        ...el.properties,
                        [property]: value
                    }
                };
            }
            return el;
        }));

        setSelectedElement(prev => ({
            ...prev,
            properties: {
                ...prev.properties,
                [property]: value
            }
        }));
    }, [selectedElement]);

    const handleSelectTemplate = useCallback(async (template) => {
        // Check for custom template handler (e.g. Steel BIM Pipeline)
        if (customTemplateHandler) {
            try {
                const results = await customTemplateHandler(template);
                if (results) {
                    setElements(results.elements);
                    if (results.analysis_results) setAnalysisResults(results.analysis_results);
                    if (results.design_results) setDesignResults(results.design_results);
                    setShowLibrary(false);
                    // Use the elements from results to align the grid
                    setTimeout(() => handleAutoAlignGrid(results.elements), 0);
                    return;
                }
            } catch (err) {
                console.error("Custom template selection failed:", err);
                alert("Failed to generate system: " + err.message);
            }
        }

        const { bay_config, floors } = template;
        const { x_bays, y_bays, x_spacing, y_spacing, floor_height } = bay_config;

        const newElements = [];
        const newLayers = {};

        // Create layers
        for (let i = 1; i <= floors; i++) {
            newLayers[`Floor ${i}`] = { visible: true, elements: [] };
        }

        // Generate elements for each floor
        for (let f = 1; f <= floors; f++) {
            const z = (f - 1) * floor_height;
            const floorName = `Floor ${f}`;

            // Columns
            for (let i = 0; i <= x_bays; i++) {
                for (let j = 0; j <= y_bays; j++) {
                    const x = i * x_spacing;
                    const y = j * y_spacing;
                    newElements.push(new StructuralElement(
                        'column',
                        `${String.fromCharCode(65 + j)}${i + 1}-F${f}`,
                        { x, y, z },
                        { width: 0.45, depth: 0.45, height: floor_height, layer: floorName }
                    ));
                }
            }

            // Beams (Horizontal - along X)
            for (let j = 0; j <= y_bays; j++) {
                for (let i = 0; i < x_bays; i++) {
                    newElements.push(new StructuralElement(
                        'beam',
                        `B-X-F${f}-${i}-${j}`,
                        {
                            start: { x: i * x_spacing, y: j * y_spacing, z: z + floor_height },
                            end: { x: (i + 1) * x_spacing, y: j * y_spacing, z: z + floor_height }
                        },
                        { layer: floorName }
                    ));
                }
            }

            // Beams (Vertical - along Y)
            for (let i = 0; i <= x_bays; i++) {
                for (let j = 0; j < y_bays; j++) {
                    newElements.push(new StructuralElement(
                        'beam',
                        `B-Y-F${f}-${i}-${j}`,
                        {
                            start: { x: i * x_spacing, y: j * y_spacing, z: z + floor_height },
                            end: { x: i * x_spacing, y: (j + 1) * y_spacing, z: z + floor_height }
                        },
                        { layer: floorName }
                    ));
                }
            }

            // Slabs
            for (let i = 0; i < x_bays; i++) {
                for (let j = 0; j < y_bays; j++) {
                    newElements.push(new StructuralElement(
                        'slab',
                        `S-F${f}-${i}-${j}`,
                        {
                            x: i * x_spacing,
                            y: j * y_spacing,
                            z: z + floor_height
                        },
                        {
                            width: x_spacing,
                            depth: y_spacing,
                            thickness: 0.2,
                            layer: floorName
                        }
                    ));
                }
            }
        }

        setElements(newElements);
        setLayers(newLayers);
        setActiveLayer(Object.keys(newLayers)[0]);
        setShowLibrary(false);

        // Auto-align grid to the new template
        setTimeout(() => handleAutoAlignGrid(newElements), 0);
    }, [handleAutoAlignGrid]);

    const handleGenerateBay = useCallback(() => {
        // Generate a standard bay with columns at corners
        const bayWidth = 6;
        const bayDepth = 6;

        // Find the maximum X coordinate of existing elements to place the new bay beside it
        let maxX = 0;
        if (elements.length > 0) {
            elements.forEach(el => {
                let elMaxX = 0;
                if (el.type === 'column' || el.type === 'slab') {
                    elMaxX = el.position.x + (el.properties.width || 0);
                } else if (el.type === 'beam') {
                    elMaxX = Math.max(el.position.start.x, el.position.end.x);
                }
                if (elMaxX > maxX) maxX = elMaxX;
            });
        }

        const spacing = elements.length > 0 ? 1 : 0; // 1m gap if there are existing elements
        const baseX = elements.length > 0 ? Math.ceil(maxX) + spacing : 5;
        const baseY = 5;

        const newElements = [];

        // Four columns
        const columnPositions = [
            { x: baseX, y: baseY },
            { x: baseX + bayWidth, y: baseY },
            { x: baseX, y: baseY + bayDepth },
            { x: baseX + bayWidth, y: baseY + bayDepth }
        ];

        const beamConnections = [
            [0, 1], [1, 3], [3, 2], [2, 0]
        ];

        // Generate elements for EACH layer (floor)
        Object.keys(layers).forEach((layerName, floorIdx) => {
            const z = floorIdx * 3.5;
            const floorNum = floorIdx + 1;

            // Four columns
            columnPositions.forEach((pos, i) => {
                newElements.push(new StructuralElement(
                    'column',
                    `C-F${floorNum}-${elements.length + i + 1}`,
                    { ...pos, z },
                    { layer: layerName }
                ));
            });

            // Four beams connecting columns
            beamConnections.forEach(([startIdx, endIdx], i) => {
                newElements.push(new StructuralElement(
                    'beam',
                    `B-F${floorNum}-${elements.length + columnPositions.length + i + 1}`,
                    {
                        start: { ...columnPositions[startIdx], z: z + 3.5 },
                        end: { ...columnPositions[endIdx], z: z + 3.5 }
                    },
                    { layer: layerName }
                ));
            });

            // Slab for this floor
            newElements.push(new StructuralElement(
                'slab',
                `S-F${floorNum}-${elements.length + columnPositions.length + beamConnections.length + 1}`,
                { x: baseX, y: baseY, z: z + 3.5 },
                { width: bayWidth, depth: bayDepth, thickness: 0.2, layer: layerName }
            ));
        });

        handleElementsAdd(newElements);
    }, [elements, handleElementsAdd, layers]);

    const handleAction = useCallback((action) => {
        switch (action) {
            case 'delete':
                setElements(prev => {
                    prev.filter(el => el.selected).forEach(el => syncStructuralElementToMLight(el, 'delete'));
                    return prev.filter(el => !el.selected);
                });
                setSelectedElement(null);
                break;

            case 'copy':
                const selected = elements.find(el => el.selected);
                if (selected) {
                    const copy = new StructuralElement(
                        selected.type,
                        `${selected.type[0].toUpperCase()}${elements.length + 1}`,
                        selected.type === 'beam'
                            ? {
                                start: { x: selected.position.start.x + 2, y: selected.position.start.y + 2 },
                                end: { x: selected.position.end.x + 2, y: selected.position.end.y + 2 }
                            }
                            : { x: selected.position.x + 2, y: selected.position.y + 2, z: selected.position.z || 0 },
                        { ...selected.properties }
                    );
                    handleElementsAdd([copy]);
                }
                break;

            case 'analyze':
                runAnalysis();
                break;

            case 'library':
                setLibraryCategory(materialType === 'steel' ? 'steel_systems' : null);
                setShowLibrary(true);
                break;

            case 'steel_catalog':
                setLibraryCategory('steel_systems');
                setShowLibrary(true);
                break;

            case 'steel_bim_panel':
                setView('steel_bim');
                break;

            case 'cad_view':
                setView('cad');
                break;

            case 'add_bay':
                handleGenerateBay();
                break;

            case 'import_cad':
                setShowDxfImportModal(true);
                break;

            default:
                break;
        }
    }, [elements, handleElementsAdd, runAnalysis, handleGenerateBay, materialType]);

    const generateNodesFromElements = (elements) => {
        const nodes = [];
        const nodeMap = new Map();

        const getOrAddNode = (x, y, z) => {
            const key = `${Number(x).toFixed(3)},${Number(y).toFixed(3)},${Number(z).toFixed(3)}`;
            if (nodeMap.has(key)) return nodeMap.get(key);

            const nodeId = nodes.length + 1;
            nodes.push({ id: nodeId, x, y, z });
            nodeMap.set(key, nodeId);
            return nodeId;
        };

        elements.forEach(el => {
            if (el.type === 'column') {
                getOrAddNode(el.position.x, el.position.y, el.position.z || 0);
                getOrAddNode(el.position.x, el.position.y, (el.position.z || 0) + el.properties.height);
            } else if (el.type === 'beam') {
                getOrAddNode(el.position.start.x, el.position.start.y, el.position.start.z || 0);
                getOrAddNode(el.position.end.x, el.position.end.y, el.position.end.z || 0);
            }
        });

        return { nodes, nodeMap };
    };

    const generateMembersFromElements = (elements, nodeMap) => {
        const members = [];
        elements.forEach((el) => {
            if (el.type === 'column') {
                const n1 = nodeMap.get(`${Number(el.position.x).toFixed(3)},${Number(el.position.y).toFixed(3)},${(Number(el.position.z) || 0).toFixed(3)}`);
                const n2 = nodeMap.get(`${Number(el.position.x).toFixed(3)},${Number(el.position.y).toFixed(3)},${((Number(el.position.z) || 0) + Number(el.properties.height)).toFixed(3)}`);
                members.push({
                    id: el.id,
                    type: 'column',
                    node1: n1,
                    node2: n2,
                    properties: el.properties
                });
            } else if (el.type === 'beam') {
                const n1 = nodeMap.get(`${Number(el.position.start.x).toFixed(3)},${Number(el.position.start.y).toFixed(3)},${(Number(el.position.start.z) || 0).toFixed(3)}`);
                const n2 = nodeMap.get(`${Number(el.position.end.x).toFixed(3)},${Number(el.position.end.y).toFixed(3)},${(Number(el.position.end.z) || 0).toFixed(3)}`);
                members.push({
                    id: el.id,
                    type: 'beam',
                    node1: n1,
                    node2: n2,
                    properties: el.properties
                });
            }
        });
        return members;
    };


    const handleSave = useCallback(() => {
        const data = {
            elements: elements.map(el => ({
                type: el.type,
                id: el.id,
                position: el.position,
                properties: el.properties,
                layer: el.layer
            })),
            layers,
            metadata: {
                created: new Date().toISOString(),
                version: '1.0'
            }
        };

        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `structure_${Date.now()}.json`;
        link.click();
        URL.revokeObjectURL(url);
    }, [elements, layers]);

    const handleLoad = useCallback((e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const data = JSON.parse(event.target.result);
                const loadedElements = data.elements.map(el =>
                    new StructuralElement(el.type, el.id, el.position, el.properties)
                );
                setElements(loadedElements);
                if (data.layers) setLayers(data.layers);
            } catch (error) {
                alert('Error loading file: ' + error.message);
            }
        };
        reader.readAsText(file);
    }, []);

    const handleViewAnalysisResults = () => setViewAnalysisResults(true);
    const handleViewDesignResults = () => setViewDesignResults(true);

    const handleDxfImport = useCallback((importedElements, targetLayer) => {
        if (!importedElements) return;
        const layerName = targetLayer || activeLayer;
        const level = parseInt(String(layerName).replace('Floor ', '')) || 1;
        const zDefault = (level - 1) * 3.5;

        let rawList = [];
        if (Array.isArray(importedElements)) {
            rawList = importedElements;
        } else if (typeof importedElements === 'object') {
            const { walls = [], columns = [], beams = [], slabs = [] } = importedElements;
            rawList = [...walls, ...columns, ...beams, ...slabs];
        }

        if (rawList.length === 0) return;

        const converted = rawList.map((item, idx) => {
            if (item instanceof StructuralElement) return item;
            const type = item.type || (item.start && item.end ? 'beam' : 'column');
            const id = item.id || `${type[0].toUpperCase()}${idx + 1}`;
            const z = item.elevation !== undefined ? item.elevation : zDefault;

            let position;
            if (type === 'column') {
                const pos = item.position || item.start || [0, 0, z];
                position = Array.isArray(pos)
                    ? { x: pos[0], y: pos[1], z: pos[2] !== undefined ? pos[2] : z }
                    : { x: Number(pos.x) || 0, y: Number(pos.y) || 0, z: Number(pos.z) !== undefined ? pos.z : z };
            } else if (type === 'beam' || type === 'wall') {
                const s = item.start || [0, 0, z];
                const e = item.end || [5, 0, z];
                const sObj = Array.isArray(s)
                    ? { x: s[0], y: s[1], z: s[2] !== undefined ? s[2] : z }
                    : { x: Number(s.x) || 0, y: Number(s.y) || 0, z: Number(s.z) !== undefined ? s.z : z };
                const eObj = Array.isArray(e)
                    ? { x: e[0], y: e[1], z: e[2] !== undefined ? e[2] : z }
                    : { x: Number(e.x) || 0, y: Number(e.y) || 0, z: Number(e.z) !== undefined ? e.z : z };
                position = { start: sObj, end: eObj };
            } else if (type === 'slab') {
                const s = item.start || (item.bbox ? [item.bbox.xmin, item.bbox.ymin, z] : [0, 0, z]);
                position = Array.isArray(s)
                    ? { x: s[0], y: s[1], z: s[2] !== undefined ? s[2] : z }
                    : { x: Number(s.x) || 0, y: Number(s.y) || 0, z: Number(s.z) !== undefined ? s.z : z };
            } else {
                position = item.position || { x: 0, y: 0, z };
            }

            const props = {
                width: Number(item.properties?.width ?? item.width) || 0.45,
                depth: Number(item.properties?.depth ?? item.depth) || 0.45,
                height: Number(item.properties?.height ?? item.height) || 3.5,
                thickness: Number(item.properties?.thickness ?? item.thickness) || 0.20,
                material: item.properties?.material || 'C30',
                load: Number(item.properties?.load_combined ?? item.properties?.load) || 0,
                layer: layerName,
                polygon: item.polygon || null,
            };

            return new StructuralElement(type, id, position, props);
        });

        setLayers(prev => {
            if (!prev[layerName]) {
                return { ...prev, [layerName]: { visible: true, elements: [] } };
            }
            return prev;
        });
        setActiveLayer(layerName);
        setElements(prev => {
            const updated = [...prev, ...converted];
            setTimeout(() => handleAutoAlignGrid(updated), 0);
            return updated;
        });
        setShowDxfImportModal(false);
        setView('2d');
    }, [activeLayer, handleAutoAlignGrid]);

    return (
        <div style={{
            width: isFullScreen ? '100vw' : '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            background: '#fff',
            borderRadius: isFullScreen ? '0' : '8px',
            boxShadow: isFullScreen ? 'none' : '0 4px 12px rgba(0,0,0,0.1)',
            border: isFullScreen ? 'none' : '1px solid #ddd',
            position: isFullScreen ? 'fixed' : 'relative',
            top: isFullScreen ? '96px' : 'auto',
            left: isFullScreen ? 0 : 'auto',
            height: isFullScreen ? 'calc(100vh - 96px)' : '800px',
            zIndex: isFullScreen ? 40 : 1
        }}>

            {/* Toolbar */}
            <StructureBuilderToolbar
                tool={tool}
                onToolChange={handleToolChange}
                onAction={handleAction}
                view={view}
                onViewChange={setView}
                isFullScreen={isFullScreen}
                onFullScreenChange={setIsFullScreen}
                onSidebarToggle={() => setIsSidebarVisible(!isSidebarVisible)}
                onSave={handleSave}
                onLoad={handleLoad}
                onRunAnalysis={runAnalysis}
                onRunDesign={handleRunDesign}
                analysisMethod={analysisMethod}
                onAnalysisMethodChange={setAnalysisMethod}
                materialType={materialType}
            />

            {/* Result freshness / workspace publication status. Results are never
                presented as current once the structure they came from has changed. */}
            {(analysisStale || designStale || publishNotice) && (
                <div
                    role="status"
                    className={`flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs ${
                        analysisStale || designStale
                            ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100'
                            : 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-100'
                    }`}
                >
                    {(analysisStale || designStale) && (
                        <span className="font-semibold">STALE RESULTS</span>
                    )}
                    <span className="min-w-0 flex-1">
                        {analysisStale || designStale
                            ? `The structure changed after the ${
                                  analysisStale ? 'analysis' : ''
                              }${analysisStale && designStale ? ' and design' : ''} ran, so the displayed forces/checks no longer describe this model. Re-run to refresh.`
                            : publishNotice}
                    </span>
                    {analysisStale && (
                        <button
                            type="button"
                            onClick={runAnalysis}
                            disabled={isAnalyzing}
                            className="shrink-0 rounded bg-amber-600 px-2 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                        >
                            Re-run analysis
                        </button>
                    )}
                </div>
            )}

            {showDxfImportModal && (
                <React.Suspense fallback={null}>
                    <DxfStructureImportModal
                        isOpen={showDxfImportModal}
                        onClose={() => setShowDxfImportModal(false)}
                        onImport={handleDxfImport}
                        activeLayer={activeLayer}
                        layers={layers}
                    />
                </React.Suspense>
            )}

            {/* Main content */}
            <div style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' }}>
                {/* Floating sidebar toggle button */}
                <button
                    type="button"
                    onClick={() => setIsSidebarVisible((v) => !v)}
                    aria-label={isSidebarVisible ? 'Hide sidebar' : 'Show sidebar'}
                    style={{
                        position: 'fixed',
                        left: 0,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        width: '16px',
                        height: '48px',
                        background: '#3b82f6',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '0 4px 4px 0',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '14px',
                        fontWeight: 'bold',
                        zIndex: 50,
                        boxShadow: '2px 0 6px rgba(0,0,0,0.18)',
                    }}
                >
                    {isSidebarVisible ? '‹' : '›'}
                </button>

                {/* Left sidebar - Layers (overlays canvas) */}
                <div style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: '220px',
                    maxWidth: '220px',
                    background: '#fff',
                    borderRight: '1px solid #ddd',
                    display: 'flex',
                    flexDirection: 'column',
                    zIndex: 40,
                    boxShadow: isSidebarVisible ? '4px 0 16px rgba(0,0,0,0.14)' : 'none',
                    transform: isSidebarVisible ? 'translateX(0)' : 'translateX(-100%)',
                    transition: 'transform 200ms ease',
                    pointerEvents: isSidebarVisible ? 'auto' : 'none',
                    overflowY: 'auto',
                }}>
                        <div
                            onClick={() => setCollapsedSections(prev => ({ ...prev, layers: !prev.layers }))}
                            style={{
                                padding: '16px',
                                borderBottom: '1px solid #ddd',
                                fontWeight: 'bold',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                background: '#f5f5f5',
                                cursor: 'pointer'
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <LayersIcon size={18} />
                                Layers & Floors
                            </div>
                            {collapsedSections.layers ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                        </div>


                        {!collapsedSections.layers && (
                            <>
                                <div style={{ flex: 1, overflowY: 'auto', padding: '12px' }}>
                                    {Object.keys(layers).map(layerName => (
                                        <div
                                            key={layerName}
                                            style={{
                                                padding: '12px',
                                                background: activeLayer === layerName ? '#e3f2fd' : '#fff',
                                                border: '1px solid #ddd',
                                                borderRadius: '6px',
                                                marginBottom: '8px',
                                                cursor: 'pointer'
                                            }}
                                            onClick={() => setActiveLayer(layerName)}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                                <div style={{
                                                    fontSize: '13px',
                                                    fontWeight: activeLayer === layerName ? 'bold' : 'normal'
                                                }}>
                                                    {layerName}
                                                </div>
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setLayers(prev => ({
                                                            ...prev,
                                                            [layerName]: {
                                                                ...prev[layerName],
                                                                visible: !prev[layerName].visible
                                                            }
                                                        }));
                                                    }}
                                                    style={{
                                                        background: 'transparent',
                                                        border: 'none',
                                                        cursor: 'pointer',
                                                        padding: '4px'
                                                    }}
                                                >
                                                    {layers[layerName].visible ?
                                                        <Eye size={16} color="#4CAF50" /> :
                                                        <EyeOff size={16} color="#999" />
                                                    }
                                                </button>
                                            </div>
                                            <div style={{ fontSize: '11px', color: '#888', marginTop: '4px' }}>
                                                {elements.filter(el => el.layer === layerName).length} elements
                                            </div>
                                        </div>
                                    ))}

                                    <div style={{ borderTop: '1px solid #eee', margin: '8px 0' }} />
                                </div>

                                <button
                                    onClick={() => {
                                        const newLayerName = `Floor ${Object.keys(layers).length + 1}`;
                                        setLayers(prev => ({
                                            ...prev,
                                            [newLayerName]: { visible: true, elements: [] }
                                        }));
                                        setActiveLayer(newLayerName);
                                    }}
                                    style={{
                                        margin: '0 12px 12px 12px',
                                        padding: '10px',
                                        background: '#f5f5f5',
                                        border: '1px dashed #ddd',
                                        borderRadius: '6px',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px',
                                        fontSize: '13px',
                                        color: '#666'
                                    }}
                                >
                                    <Plus size={16} />
                                    Add Floor
                                </button>
                            </>
                        )}


                        {/* Display options */}
                        <div
                            onClick={() => setCollapsedSections(prev => ({ ...prev, display: !prev.display }))}
                            style={{
                                padding: '16px',
                                borderTop: '1px solid #ddd',
                                background: '#f9f9f9',
                                fontWeight: 'bold',
                                fontSize: '12px',
                                color: '#666',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                cursor: 'pointer'
                            }}
                        >
                            DISPLAY OPTIONS
                            {collapsedSections.display ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                        </div>

                        {!collapsedSections.display && (
                            <div style={{
                                padding: '16px',
                                background: '#f9f9f9',
                                borderTop: '1px solid #eee'
                            }}>
                                {/* Layers Visibility Panel */}
                                <div style={{ marginBottom: '16px' }}>
                                    <div
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            marginBottom: '8px',
                                            cursor: 'pointer'
                                        }}
                                        onClick={() => setCollapsedSections(prev => ({ ...prev, visibility: !prev.visibility }))}
                                    >
                                        <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <LayersIcon size={16} /> Visibility Layers
                                        </h4>
                                        {collapsedSections.visibility ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                                    </div>

                                    {!collapsedSections.visibility && (
                                        <LayerControlPanel layers={layerVisibility} onToggleLayer={toggleLayer} />
                                    )}
                                </div>

                                <label style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    fontSize: '12px',
                                    marginBottom: '8px',
                                    cursor: 'pointer'
                                }}>
                                    <input
                                        type="checkbox"
                                        checked={showGrid}
                                        onChange={(e) => setShowGrid(e.target.checked)}
                                    />
                                    Show Grid
                                </label>

                                <button
                                    onClick={handleAutoAlignGrid}
                                    style={{
                                        width: '100%',
                                        padding: '8px',
                                        background: '#2196F3',
                                        color: '#fff',
                                        border: 'none',
                                        borderRadius: '4px',
                                        cursor: 'pointer',
                                        fontSize: '12px',
                                        marginBottom: '10px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px'
                                    }}
                                >
                                    <Grid3x3 size={14} />
                                    Auto-Align Grid to Columns
                                </button>



                                <label style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    fontSize: '12px',
                                    marginBottom: '8px',
                                    cursor: 'pointer'
                                }}>
                                    <input
                                        type="checkbox"
                                        checked={showDiagrams.moment}
                                        onChange={(e) => setShowDiagrams(prev => ({ ...prev, moment: e.target.checked }))}
                                    />
                                    Show BM Diagrams
                                </label>

                                <label style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    fontSize: '12px',
                                    marginBottom: '8px',
                                    cursor: 'pointer'
                                }}>
                                    <input
                                        type="checkbox"
                                        checked={showDiagrams.shear}
                                        onChange={(e) => setShowDiagrams(prev => ({ ...prev, shear: e.target.checked }))}
                                    />
                                    Show SF Diagrams
                                </label>

                                <div style={{ height: '1px', background: '#eee', margin: '12px 0' }} />

                                <div style={{ fontSize: '12px', fontWeight: 'bold', marginBottom: '8px', color: '#666' }}>
                                    VISIBILITY CONTROLS
                                </div>

                                <button
                                    onClick={() => setShowGrid(!showGrid)}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '8px',
                                        padding: '8px 12px',
                                        width: '100%',
                                        background: showGrid ? '#E3F2FD' : '#f5f5f5',
                                        border: `1px solid ${showGrid ? '#2196F3' : '#ddd'}`,
                                        borderRadius: '6px',
                                        fontSize: '12px',
                                        cursor: 'pointer',
                                        marginBottom: '8px',
                                        color: showGrid ? '#2196F3' : '#666'
                                    }}
                                >
                                    {showGrid ? <Eye size={14} /> : <EyeOff size={14} />}
                                    {showGrid ? 'Grid Visible' : 'Grid Hidden'}
                                </button>

                                <label style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    fontSize: '12px',
                                    cursor: 'pointer'
                                }}>
                                    <input
                                        type="checkbox"
                                        checked={showForces}
                                        onChange={(e) => setShowForces(e.target.checked)}
                                    />
                                    Show Forces
                                </label>

                                <label style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    fontSize: '12px',
                                    cursor: 'pointer',
                                    marginTop: '8px'
                                }}>
                                    <input
                                        type="checkbox"
                                        checked={showDiagrams.moment}
                                        onChange={(e) => setShowDiagrams(prev => ({ ...prev, moment: e.target.checked }))}
                                    />
                                    Show Moment
                                </label>

                                <label style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    fontSize: '12px',
                                    cursor: 'pointer',
                                    marginTop: '8px'
                                }}>
                                    <input
                                        type="checkbox"
                                        checked={showDiagrams.shear}
                                        onChange={(e) => setShowDiagrams(prev => ({ ...prev, shear: e.target.checked }))}
                                    />
                                    Show Shear
                                </label>

                                <label style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    fontSize: '12px',
                                    cursor: 'pointer',
                                    marginTop: '8px'
                                }}>
                                    <input
                                        type="checkbox"
                                        checked={showDiagrams.deflection}
                                        onChange={(e) => setShowDiagrams(prev => ({ ...prev, deflection: e.target.checked }))}
                                    />
                                    Show Deflection
                                </label>

                                <div style={{ marginTop: '16px' }}>
                                    <div style={{ fontSize: '11px', color: '#888', marginBottom: '4px' }}>
                                        Scale: {scale}x
                                    </div>
                                    <input
                                        type="range"
                                        min="5"
                                        max="50"
                                        value={scale}
                                        onChange={(e) => setScale(Number(e.target.value))}
                                        style={{ width: '100%' }}
                                    />
                                </div>

                                <div style={{ marginTop: '16px' }}>
                                    <div style={{ fontSize: '11px', color: '#888', marginBottom: '4px' }}>
                                        Beam Opacity: {(beamOpacity * 100).toFixed(0)}%
                                    </div>
                                    <input
                                        type="range"
                                        min="0"
                                        max="1"
                                        step="0.05"
                                        value={beamOpacity}
                                        onChange={(e) => setBeamOpacity(Number(e.target.value))}
                                        style={{ width: '100%' }}
                                    />
                                </div>

                                <div style={{ marginTop: '16px' }}>
                                    <div style={{ fontSize: '11px', color: '#888', marginBottom: '4px' }}>
                                        Slab Opacity: {(slabOpacity * 100).toFixed(0)}%
                                    </div>
                                    <input
                                        type="range"
                                        min="0"
                                        max="1"
                                        step="0.05"
                                        value={slabOpacity}
                                        onChange={(e) => setSlabOpacity(Number(e.target.value))}
                                        style={{ width: '100%' }}
                                    />
                                </div>

                                <div style={{ marginTop: '16px' }}>
                                    <div style={{ fontSize: '11px', color: '#888', marginBottom: '4px' }}>
                                        Ground Opacity: {(groundOpacity * 100).toFixed(0)}%
                                    </div>
                                    <input
                                        type="range"
                                        min="0"
                                        max="1"
                                        step="0.05"
                                        value={groundOpacity}
                                        onChange={(e) => setGroundOpacity(Number(e.target.value))}
                                        style={{ width: '100%' }}
                                    />
                                </div>
                            </div>
                        )}
                    </div>

                {/* Canvas */}
                <div
                    onClick={() => { if (isSidebarVisible) setIsSidebarVisible(false); }}
                    style={{ flex: 1, position: 'relative', overflow: 'hidden' }}
                >
                    {view === '2d' ? (
                        <StructuralCanvas
                            elements={elements}
                            connections={connections}
                            onElementClick={handleElementClick}
                            onElementDragEnd={handleElementDragEnd}
                            onElementsAdd={handleElementsAdd}
                            tool={tool}
                            showGrid={showGrid}
                            showDiagrams={showDiagrams}
                            showForces={showForces}
                            scale={scale}
                            activeLayer={activeLayer}
                            layerVisibility={layerVisibility}
                            grid={grid}
                            onGridUpdate={handleGridUpdate}
                            beamOpacity={beamOpacity}
                            sectionDisplayType={sectionDisplayType}
                        />
                    ) : view === 'cad' ? (
                        <div style={{ position: 'absolute', inset: 0, zIndex: 1000, background: '#fff' }}>
                            <CadDrawingApp
                                initialObjects={exportStructureToCAD(elements, grid)}
                                isFullScreen={isFullScreen}
                                onFullScreenToggle={() => setIsFullScreen(!isFullScreen)}
                            />
                        </div>
                    ) : view === '3d' ? (
                        <StructuralVisualizationComponent
                            componentType="tall_framed_analysis"
                            componentData={{
                                elements: elements,
                                floors: Object.keys(layers).length,
                                floorHeight: 3.5,
                                selectedElement: selectedElement,
                                onElementClick: handleElementClick,
                                showForces: showForces,
                                showDiagrams: showDiagrams,
                                diagramScale: scale,
                                floorVisibility: Object.entries(layers).reduce((acc, [name, data]) => {
                                    acc[name] = data.visible;
                                    return acc;
                                }, {}),
                                layerVisibility: layerVisibility,
                                sectionDisplayType: sectionDisplayType,
                                materialType: materialType
                            }}
                            slabOpacity={slabOpacity}
                            setSlabOpacity={setSlabOpacity}
                            groundOpacity={groundOpacity}
                            setGroundOpacity={setGroundOpacity}
                        />
                    ) : view === 'analysis_3d' ? (
                        openSees3dResults && openSeesCanonicalModel ? (
                            <React.Suspense fallback={<div className="flex h-full w-full items-center justify-center bg-[#141414] text-white">Loading 3D Finite Element View...</div>}>
                                <div className="relative h-full w-full">
                                    <Structure3DView
                                        model={openSeesCanonicalModel}
                                        analysis={openSees3dResults}
                                        analysisState={analysisStale ? 'stale' : 'current'}
                                        selectedId={selectedElement?.id}
                                        onSelect={(id) => {
                                            const found = elements.find(el => el.id === id);
                                            setSelectedElement(found || null);
                                        }}
                                    />
                                </div>
                            </React.Suspense>
                        ) : (
                            <StructuralVisualizationComponent
                                componentType="tall_framed_wireframe"
                                componentData={{
                                    elements: elements,
                                    showDiagrams: showDiagrams,
                                    showForces: showForces,
                                    floorHeight: 3.5,
                                    diagramScale: scale
                                }}
                                showGrid={showGrid}
                                setShowGrid={setShowGrid}
                                slabOpacity={slabOpacity}
                                setSlabOpacity={setSlabOpacity}
                                groundOpacity={groundOpacity}
                                setGroundOpacity={setGroundOpacity}
                            />
                        )
                    ) : view === 'steel_bim' ? (
                        <StructuralVisualizationComponent
                            componentType="steel_bim"
                        />
                    ) : null}

                    {view === '2d' && (
                        <>
                            {/* Properties Panel */}
                            {showPropertiesPanel && (
                                <div style={{
                                    position: 'absolute',
                                    right: 0,
                                    top: 0,
                                    bottom: 0,
                                    zIndex: 100
                                }}>
                                    <PropertiesPanel
                                        selectedElement={selectedElement}
                                        onPropertyChange={handlePropertyChange}
                                        onClose={() => setSelectedElement(null)}
                                        materialType={materialType}
                                    />
                                </div>
                            )}

                            {/* Library Modal */}
                            {showLibrary && (
                                <div style={{
                                    position: 'absolute',
                                    top: '50%',
                                    left: '50%',
                                    transform: 'translate(-50%, -50%)',
                                    width: '80%',
                                    height: '80%',
                                    background: '#fff',
                                    boxShadow: '0 4px 20px rgba(0,0,0,0.3)',
                                    borderRadius: '8px',
                                    zIndex: 2000,
                                    overflow: 'hidden'
                                }}>
                                    <div style={{
                                        padding: '16px',
                                        borderBottom: '1px solid #ddd',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center'
                                    }}>
                                        <h3>Structure Library</h3>
                                        <button onClick={() => setShowLibrary(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                                            <X size={24} />
                                        </button>
                                    </div>
                                    <div style={{ height: 'calc(100% - 60px)' }}>
                                        <BuildingLibraryBrowser
                                            onSelectTemplate={handleSelectTemplate}
                                            initialCategory={libraryCategory}
                                        />
                                    </div>
                                </div>
                            )}

                            {/* Steel BIM Panel Modal */}
                            {showSteelBimPanel && (
                                <div style={{
                                    position: 'absolute',
                                    top: '5%',
                                    left: '5%',
                                    width: '90%',
                                    height: '90%',
                                    background: '#fff',
                                    boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
                                    borderRadius: '12px',
                                    zIndex: 5000,
                                    overflow: 'hidden',
                                    display: 'flex',
                                    flexDirection: 'column'
                                }}>
                                    <div style={{
                                        padding: '12px 20px',
                                        background: '#2c3e50',
                                        color: '#ecf0f1',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                            <Box size={20} />
                                            <span style={{ fontWeight: '600' }}>Steel BIM Structural Engine</span>
                                        </div>
                                        <button
                                            onClick={() => setShowSteelBimPanel(false)}
                                            style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '20px' }}
                                        >
                                            <X size={20} />
                                        </button>
                                    </div>
                                    <div style={{ flex: 1, overflow: 'hidden' }}>
                                        <SteelBIM
                                            embedded={true}
                                            onElementsGenerated={(elems, conns) => {
                                                handleElementsAdd(elems, conns);
                                                setShowSteelBimPanel(false);
                                            }}
                                        />
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* Design Dashboard Overlay */}
            {designResults && (
                materialType === 'steel' ? (
                    <AdvancedSteelDesignResults
                        results={designResults}
                        onClose={() => setDesignResults(null)}
                    />
                ) : (
                    <DesignDashboard
                        results={designResults}
                        onClose={() => setDesignResults(null)}
                        onExportCAD={handleExportCAD}
                        onViewCrossSection={(item) => alert("Cross section view for " + item.id + " coming soon!")}
                    />
                )
            )}

            {/* Loading Overlay */}
            {(isDesigning || isAnalyzing) && (
                <div style={{
                    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(255,255,255,0.85)', backdropFilter: 'blur(4px)',
                    display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center', zIndex: 3000
                }}>
                    <div style={{ position: 'relative', marginBottom: '40px' }}>
                        <Hammer
                            className="animate-hit origin-top text-amber-500"
                            size={64}
                            style={{ filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.1))' }}
                        />
                        <div style={{
                            marginTop: '-10px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            background: '#fff',
                            padding: '8px 16px',
                            borderRadius: '12px',
                            boxShadow: '0 4px 15px rgba(0,0,0,0.1)',
                            border: '1px solid #eef2f6'
                        }}>
                            <Box size={20} className="text-amber-500" />
                            <h2 style={{
                                margin: 0,
                                fontSize: '24px',
                                fontWeight: 'bold',
                                color: '#1a73e8',
                                letterSpacing: '-0.5px'
                            }}>Fundi <span style={{ color: '#5f6368', fontWeight: '500' }}>Analysing</span></h2>
                        </div>
                    </div>

                    <h3 style={{ margin: '0 0 8px 0', color: '#1a73e8', fontSize: '18px' }}>
                        {isDesigning ? 'Automated Design Suite' : 'Full Building Analysis'}
                    </h3>
                    <p style={{ margin: 0, color: '#5f6368', fontSize: '14px' }}>
                        {isDesigning ? 'Optimizing reinforcement and sections...' : 'Calculating load distribution and frame matrices...'}
                    </p>

                    <div style={{
                        marginTop: '24px',
                        width: '200px',
                        height: '4px',
                        background: '#e8eaed',
                        borderRadius: '2px',
                        overflow: 'hidden'
                    }}>
                        <div className="animate-pulse" style={{
                            width: '100%',
                            height: '100%',
                            background: 'linear-gradient(90deg, #1a73e8, #8ab4f8, #1a73e8)',
                            backgroundSize: '200% 100%'
                        }} />
                    </div>
                </div>
            )}
        </div>
    );
};

export default InteractiveStructureBuilder;
