/**
 * Fundi Studio — Structural Analysis Hook
 * Strictly <= 100 lines per code modularity rule.
 */
import { useState, useMemo, useCallback } from 'react';
import axios from 'axios';
import { API_BASE } from '../../config/runtime';
import { ANALYSIS_RESULT_MODES, DEFAULT_LOAD_COMBINATIONS } from './types';
import { buildBuilderFingerprint } from '../ReinforcedConcrete/FramedandTall/builderModelAdapter';

export function useAnalysisEngine(elements, onResultsUpdated) {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResults, setAnalysisResults] = useState(null);
  const [analysisStamp, setAnalysisStamp] = useState(null);
  const [analysisMethod, setAnalysisMethod] = useState('moment_distribution');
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
      const response = await axios.post(`${API_BASE}/framed_tall/analyze`, {
        elements: payloadElements,
        method: analysisMethod,
        slab_load: 5.0,
      });
      const data = response.data;
      setAnalysisResults(data);
      const stamp = { fingerprint: currentFingerprint, timestamp: new Date().toISOString() };
      setAnalysisStamp(stamp);
      setDiagnostics([
        'Structural topology valid.',
        `Solver converged successfully (${analysisMethod}).`,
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
