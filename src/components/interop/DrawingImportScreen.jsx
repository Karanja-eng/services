/**
 * Fundi Studio — Shared Deterministic Drawing Import & Review Modal
 * Connects to /api/drawing/{upload,ingest,review,structural-proposals,qs-measurements}
 * and /api/electrical/place-devices. No AI/ML.
 */
import React, { useState } from 'react';
import axios from 'axios';
import { Upload, CheckCircle2, AlertTriangle, Loader2, X, Layers, Cpu } from 'lucide-react';
import { API_BASE } from '../../config/runtime';
import { getAcceptForContext } from '../../utils/uploadConfig';

export default function DrawingImportScreen({
  isOpen,
  onClose,
  mode = 'structural', // 'structural' | 'electrical' | 'qs'
  onImport,
}) {
  const [step, setStep] = useState('upload'); // upload | review | proposals
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fileId, setFileId] = useState(null);
  const [filename, setFilename] = useState('');
  const [ingestData, setIngestData] = useState(null);
  const [reviewData, setReviewData] = useState(null);
  const [resultData, setResultData] = useState(null);
  const [rejectedIds, setRejectedIds] = useState({});

  if (!isOpen) return null;

  const toggleProposal = (id) => {
    setRejectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const up = await axios.post(`${API_BASE}/api/drawing/upload`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const id = up.data.file_id;
      setFileId(id);
      setFilename(up.data.filename || file.name);

      const [ingRes, revRes] = await Promise.all([
        axios.post(`${API_BASE}/api/drawing/ingest/${id}`),
        axios.get(`${API_BASE}/api/drawing/review/${id}`),
      ]);
      setIngestData(ingRes.data);
      setReviewData(revRes.data);
      setStep('review');
    } catch (err) {
      setError(err.response?.data?.detail || err.message || 'Drawing upload/ingestion failed');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = async () => {
    if (!fileId) return;
    setBusy(true);
    setError('');
    try {
      let res;
      if (mode === 'electrical') {
        res = await axios.post(`${API_BASE}/api/electrical/place-devices`, { file_id: fileId });
      } else if (mode === 'qs') {
        res = await axios.post(`${API_BASE}/api/drawing/qs-measurements/${fileId}`);
      } else {
        res = await axios.post(`${API_BASE}/api/drawing/structural-proposals/${fileId}`);
      }
      setResultData(res.data);
      setStep('proposals');
    } catch (err) {
      setError(err.response?.data?.detail || err.message || 'Pipeline execution failed');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmImport = () => {
    if (onImport && resultData) {
      const filteredResult =
        mode === 'structural'
          ? {
              ...resultData,
              columns: (resultData.columns || []).filter((c) => !rejectedIds[c.id]),
              beams: (resultData.beams || []).filter((b) => !rejectedIds[b.id]),
              slabs: (resultData.slabs || []).filter((s) => !rejectedIds[s.id]),
            }
          : resultData;
      onImport({ mode, fileId, filename, ingest: ingestData, review: reviewData, result: filteredResult });
    }
    onClose();
  };

  const units = ingestData?.units;
  const firstSheet = reviewData?.sheets?.[0];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-xl bg-white dark:bg-[#0D1730] border border-gray-200 dark:border-[#1E305C] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-200 dark:border-[#1E305C]">
          <div className="flex items-center gap-2.5">
            <Layers size={18} className="text-blue-500" />
            <div>
              <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                Deterministic Drawing Import ({mode.toUpperCase()})
              </h2>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                DXF · Vector PDF · Raster Plan — Rule-based geometry &amp; unit detection
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-white">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs text-gray-700 dark:text-gray-200">
          {error && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-500">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}

          {step === 'upload' && (
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-gray-300 dark:border-[#2A3F73] rounded-xl p-10 cursor-pointer hover:border-blue-500 transition">
              {busy ? <Loader2 size={28} className="animate-spin text-blue-500 mb-2" /> : <Upload size={28} className="text-blue-500 mb-2" />}
              <span className="font-semibold text-sm">{busy ? 'Ingesting drawing…' : 'Select DXF, PDF, or Plan Image'}</span>
              <span className="text-[11px] text-gray-400 mt-1">Supported: .dxf, .pdf, .png, .jpg, .tif</span>
              <input type="file" accept={getAcceptForContext('plan_import')} className="hidden" onChange={handleFileChange} disabled={busy} />
            </label>
          )}

          {step === 'review' && ingestData && (
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-gray-50 dark:bg-[#111C38] border border-gray-200 dark:border-[#1E305C]">
                <div className="font-semibold mb-1">File: {filename} ({ingestData.file_format})</div>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  <span>Declared: <b>{units?.declared}</b></span>
                  <span>Detected: <b>{units?.detected}</b></span>
                  <span>Scale → m: <b>{units?.to_m}</b></span>
                  <span>Confidence: <b>{Math.round((units?.confidence || 0) * 100)}%</b></span>
                </div>
                {units?.needs_calibration && (
                  <div className="mt-2 flex items-center gap-1.5 text-amber-500">
                    <AlertTriangle size={14} />
                    <span>{units.note || 'Unit signals conflict — verify scale before proceeding.'}</span>
                  </div>
                )}
              </div>

              {firstSheet && (
                <div className="p-3 rounded-lg bg-gray-50 dark:bg-[#111C38] border border-gray-200 dark:border-[#1E305C]">
                  <div className="font-semibold mb-2">Classified Entities ({firstSheet.name})</div>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(firstSheet.summary || {}).map(([k, v]) => (
                      <span key={k} className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-400 font-mono">
                        {k}: {v}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 'proposals' && resultData && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-emerald-500 font-semibold">
                <CheckCircle2 size={16} />
                <span>Deterministic {mode} extraction complete</span>
              </div>

              {mode === 'structural' && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Columns: <b>{(resultData.columns || []).filter((c) => !rejectedIds[c.id]).length}/{resultData.columns?.length || 0}</b></div>
                    <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Beams: <b>{(resultData.beams || []).filter((b) => !rejectedIds[b.id]).length}/{resultData.beams?.length || 0}</b></div>
                    <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Slabs: <b>{(resultData.slabs || []).filter((s) => !rejectedIds[s.id]).length}/{resultData.slabs?.length || 0}</b></div>
                    <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Supports: <b>{resultData.supports?.length || 0}</b></div>
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-gray-200 dark:border-[#1E305C] p-2 space-y-1">
                    <div className="text-[11px] font-semibold text-gray-500 dark:text-slate-400">
                      Review &amp; Accept/Reject Proposed Elements
                    </div>
                    {[
                      ...(resultData.columns || []).map((c) => ({ id: c.id, kind: 'Column', detail: `${c.source} (${c.position?.[0]?.toFixed(2)}, ${c.position?.[1]?.toFixed(2)})` })),
                      ...(resultData.beams || []).map((b) => ({ id: b.id, kind: 'Beam', detail: `${b.source}` })),
                      ...(resultData.slabs || []).map((s) => ({ id: s.id, kind: 'Slab', detail: `${s.area} m²` })),
                    ].slice(0, 40).map((item) => (
                      <label key={item.id} className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-gray-100 dark:hover:bg-[#162344] cursor-pointer">
                        <span className="flex items-center gap-2">
                          <input type="checkbox" checked={!rejectedIds[item.id]} onChange={() => toggleProposal(item.id)} className="accent-blue-600" />
                          <span className="font-mono font-semibold">{item.id}</span>
                          <span className="text-blue-500">{item.kind}</span>
                        </span>
                        <span className="text-[11px] text-gray-400 truncate">{item.detail}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}

              {mode === 'electrical' && (
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Rooms: <b>{resultData.summary?.room_count || 0}</b></div>
                  <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Devices: <b>{resultData.summary?.device_count || 0}</b></div>
                  <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Circuits: <b>{resultData.summary?.circuit_count || 0}</b></div>
                </div>
              )}

              {mode === 'qs' && (
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Total GFA: <b>{resultData.total_gfa_m2} m²</b></div>
                  <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Wall Length: <b>{resultData.total_wall_length_m} m</b></div>
                  <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#111C38]">Struct. Walls: <b>{resultData.total_structural_wall_length_m} m</b></div>
                </div>
              )}

              {Array.isArray(resultData.assumptions) && resultData.assumptions.length > 0 && (
                <div className="p-3 rounded-lg bg-gray-50 dark:bg-[#111C38] border border-gray-200 dark:border-[#1E305C]">
                  <div className="font-semibold mb-1">Engineering Assumptions</div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-gray-400">
                    {resultData.assumptions.map((a, i) => <li key={i}>{a}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-200 dark:border-[#1E305C] bg-gray-50 dark:bg-[#0B132B]">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-gray-500 hover:bg-gray-200 dark:hover:bg-[#111C38]">
            Cancel
          </button>
          {step === 'review' && (
            <button onClick={handleGenerate} disabled={busy} className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Cpu size={14} />}
              <span>Generate {mode === 'electrical' ? 'Layout' : mode === 'qs' ? 'Takeoff' : 'Structural Scheme'}</span>
            </button>
          )}
          {step === 'proposals' && (
            <button onClick={handleConfirmImport} className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold">
              Import into Workspace
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
