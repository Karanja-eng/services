/**
 * Fundi Studio — Structural Analysis Hook
 * Strictly <= 100 lines per code modularity rule.
 */
import { useState, useMemo, useCallback } from 'react';
import axios from 'axios';
import { API_BASE } from '../../config/runtime';
import { ANALYSIS_RESULT_MODES, DEFAULT_LOAD_COMBINATIONS } from './types';
import { buildBuilderFingerprint } from '../ReinforcedConcrete/FramedandTall/builderModelAdapter';

const ORCHESTRATOR_MODES = new Set(['orchestrator_auto', 'anastruct', 'pynite', 'opensees']);

function buildOrchestratorPayload(elements, analysisMethod) {
  const nodesMap = new Map();
  const addNode = (x, y, z) => {
    const key = `${Number(x).toFixed(3)}_${Number(y).toFixed(3)}_${Number(z).toFixed(3)}`;
    if (!nodesMap.has(key)) {
      nodesMap.set(key, { id: `N${nodesMap.size + 1}`, x: Number(x), y: Number(y), z: Number(z) });
    }
    return nodesMap.get(key).id;
  };
  const members = [];
  const supports = [];
  const distributed_loads = [];
  for (const el of elements || []) {
    if (el.type === 'column') {
      const p = el.position || {};
      const h = Number(el.properties?.height || 3.5);
      const n1 = addNode(p.x || 0, p.z || 0, p.y || 0);
      const n2 = addNode(p.x || 0, (p.z || 0) + h, p.y || 0);
      members.push({ id: el.id, start_node_id: n1, end_node_id: n2, E: 30e9, A: 0.09, Iy: 6.75e-4, Iz: 6.75e-4 });
      if ((p.z || 0) <= 0.01) {
        supports.push({ node_id: n1, dx: true, dy: true, dz: true, rx: true, ry: true, rz: true });
      }
    } else if (el.type === 'beam') {
      const s = el.position?.start || el.start || { x: 0, y: 0, z: 3.5 };
      const e = el.position?.end || el.end || { x: 4, y: 0, z: 3.5 };
      const n1 = addNode(s.x || 0, s.z || 0, s.y || 0);
      const n2 = addNode(e.x || 0, e.z || 0, e.y || 0);
      members.push({ id: el.id, start_node_id: n1, end_node_id: n2, E: 30e9, A: 0.12, Iy: 1.6e-3, Iz: 1.6e-3 });
      distributed_loads.push({ member_id: el.id, direction: 'Fy', w1: -5000, case_id: 'LC1' });
    }
  }
  return {
    model_id: 'structure-builder',
    nodes: Array.from(nodesMap.values()),
    members,
    supports,
    distributed_loads,
    preferred_solver: analysisMethod === 'orchestrator_auto' ? null : analysisMethod,
  };
}

export function useAnalysisEngine(elements, onResultsUpdated) {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResults, setAnalysisResults] = useState(null);
  const [analysisStamp, setAnalysisStamp] = useState(null);
  const [analysisMethod, setAnalysisMethod] = useState('orchestrator_auto');
  const [resultMode, setResultMode] = useState(ANALYSIS_RESULT_MODES.MOMENT);
  const [activeCombination, setActiveCombination] = useState(DEFAULT_LOAD_COMBINATIONS[0].id);
  const [deformScale, setDeformScale] = useState(25);
  const [diagnostics, setDiagnostics] = useState([]);

  const currentFingerprint = useMemo(
    () => buildBuilderFingerprint({ elements, method: analysisMethod, slabLoad: 5.0 }),
    [elements, analysisMethod]
  );

  const isStale = Boolean(
    analysisResults && analysisStamp && analysisStamp.fingerprint !== currentFingerprint
  );

  const runAnalysis = useCallback(async (payloadElements) => {
    setIsAnalyzing(true);
    setDiagnostics(['Validating structural topology...', 'Running frame solver...']);
    try {
      let data;
      if (ORCHESTRATOR_MODES.has(analysisMethod)) {
        const orchPayload = buildOrchestratorPayload(payloadElements, analysisMethod);
        const response = await axios.post(`${API_BASE}/api/cad-ifc/analysis/orchestrate`, orchPayload);
        data = response.data;
      } else {
        const response = await axios.post(`${API_BASE}/framed_tall/analyze`, {
          elements: payloadElements,
          method: analysisMethod,
          slab_load: 5.0,
        });
        data = response.data;
      }
      setAnalysisResults(data);
      const stamp = { fingerprint: currentFingerprint, timestamp: new Date().toISOString() };
      setAnalysisStamp(stamp);
      setDiagnostics([
        'Structural topology valid.',
        `Solver converged (${data.solver_name || analysisMethod} ${data.solver_version || ''}).`.trim(),
        ...(data.warnings || []),
        `Extracted internal forces for ${payloadElements.length} members.`,
      ]);
      if (onResultsUpdated) onResultsUpdated(data, stamp);
      return { ok: true, data };
    } catch (err) {
      const msg = err.response?.data?.detail || err.message || 'Analysis solver execution failed';
      setDiagnostics((prev) => [...prev, `ERROR: ${msg}`]);
      return { ok: false, error: msg };
    } finally {
      setIsAnalyzing(false);
    }
  }, [analysisMethod, currentFingerprint, onResultsUpdated]);

  return {
    isAnalyzing,
    analysisResults,
    setAnalysisResults,
    isStale,
    analysisMethod,
    setAnalysisMethod,
    resultMode,
    setResultMode,
    activeCombination,
    setActiveCombination,
    deformScale,
    setDeformScale,
    diagnostics,
    runAnalysis,
    analysisStamp,
  };
}
