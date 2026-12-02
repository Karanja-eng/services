/**
 * Fundi Studio — Structural Analysis Hook
 */
import { useState, useMemo, useCallback } from 'react';
import axios from 'axios';
import { API_BASE } from '../../config/runtime';
import { ANALYSIS_RESULT_MODES, DEFAULT_LOAD_COMBINATIONS } from './types';
import { buildBuilderFingerprint } from '../ReinforcedConcrete/FramedandTall/builderModelAdapter';

function getSectionProps(element) {
  const props = element?.properties || {};
  const b = Number(props.width ?? (element?.b != null ? element.b / 1000 : 0.3));
  const h = Number(props.depth ?? (element?.h != null ? element.h / 1000 : (element?.type === 'beam' ? 0.5 : 0.3)));
  const A = b * h;
  const Iz = (b * Math.pow(h, 3)) / 12;
  const Iy = (h * Math.pow(b, 3)) / 12;
  const mat = String(props.material || element?.material || 'C30');
  const E = /^(S\d{3}|steel)/i.test(mat) ? 210e9 : 31e9;
  return { E, A, Iy, Iz };
}

function buildOrchestratorPayload(elements, analysisMethod, slabLoad = { dead: 5.0, live: 2.5 }, selfWeight = true) {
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

  const gk = Number(slabLoad?.dead ?? 5.0);
  const qk = Number(slabLoad?.live ?? 2.5);

  for (const el of elements || []) {
    const { E, A, Iy, Iz } = getSectionProps(el);
    if (el.type === 'column') {
      const p = el.position || {};
      const h = Number(el.properties?.height || 3.5);
      const n1 = addNode(p.x || 0, p.y || 0, p.z || 0);
      const n2 = addNode(p.x || 0, p.y || 0, (p.z || 0) + h);
      members.push({ id: el.id, start_node_id: n1, end_node_id: n2, E, A, Iy, Iz });
      if ((p.z || 0) <= 0.01) {
        supports.push({ node_id: n1, dx: true, dy: true, dz: true, rx: true, ry: true, rz: true });
      }
    } else if (el.type === 'beam') {
      const s = el.position?.start || el.start || { x: 0, y: 0, z: 3.5 };
      const e = el.position?.end || el.end || { x: 4, y: 0, z: 3.5 };
      const n1 = addNode(s.x || 0, s.y || 0, s.z || 0);
      const n2 = addNode(e.x || 0, e.y || 0, e.z || 0);
      members.push({ id: el.id, start_node_id: n1, end_node_id: n2, E, A, Iy, Iz });

      const tributaryWidth = el.tributaryWidth ?? el.properties?.tributaryWidth ?? 3.0;
      if (!el.tributaryWidth && !el.properties?.tributaryWidth) {
        console.warn('[Fundi] using fallback tributary width for', el.id);
      }
      const w_dead = -(gk * tributaryWidth);
      const w_live = -(qk * tributaryWidth);
      const w_uls_N_per_m = (1.35 * w_dead + 1.5 * w_live) * 1000;
      distributed_loads.push({ member_id: el.id, direction: 'Fz', w1: w_uls_N_per_m, case_id: 'LC1' });
    }
  }

  return {
    model_id: 'structure-builder',
    nodes: Array.from(nodesMap.values()),
    members,
    supports,
    distributed_loads,
    preferred_solver: analysisMethod === 'orchestrator_auto' ? null : analysisMethod,
    analysis_options: { self_weight: selfWeight ? 1.0 : 0.0 },
  };
}

export function useAnalysisEngine(elements, onResultsUpdated, slabLoad = { dead: 5.0, live: 2.5 }, selfWeight = true) {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResults, setAnalysisResults] = useState(null);
  const [analysisStamp, setAnalysisStamp] = useState(null);
  const [analysisMethod, setAnalysisMethod] = useState('orchestrator_auto');
  const [resultMode, setResultMode] = useState(ANALYSIS_RESULT_MODES.MOMENT);
  const [activeCombination, setActiveCombination] = useState(DEFAULT_LOAD_COMBINATIONS[0].id);
  const [deformScale, setDeformScale] = useState(25);
  const [diagnostics, setDiagnostics] = useState([]);

  const currentFingerprint = useMemo(
    () => buildBuilderFingerprint({ elements, method: analysisMethod, slabLoad, selfWeight }),
    [elements, analysisMethod, slabLoad, selfWeight]
  );

  const isStale = Boolean(
    analysisResults && analysisStamp && analysisStamp.fingerprint !== currentFingerprint
  );

  const runAnalysis = useCallback(async (payloadElements) => {
    setIsAnalyzing(true);
    setDiagnostics(['Validating structural topology...', 'Running frame solver...']);
    try {
      const orchPayload = buildOrchestratorPayload(payloadElements, analysisMethod, slabLoad, selfWeight);
      const response = await axios.post(`${API_BASE}/api/cad-ifc/analysis/orchestrate`, orchPayload);
      const data = response.data;
      setAnalysisResults(data);
      const stamp = { fingerprint: currentFingerprint, timestamp: new Date().toISOString() };
      setAnalysisStamp(stamp);
      setDiagnostics([
        'Structural topology valid.',
        `Solver converged (${data.solver_name || analysisMethod} ${data.solver_version || ''}).`.trim(),
        ...(data.warnings || []),
        `Extracted internal forces for ${(payloadElements || []).length} members.`,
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
  }, [analysisMethod, currentFingerprint, onResultsUpdated, slabLoad, selfWeight]);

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
    currentFingerprint,
  };
}
