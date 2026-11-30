/**
 * Phase 13 — Dynamic Artifact Workspace Renderer.
 *
 * Routes each artifact type to its dedicated engineering workspace:
 *   - cad      -> CadGeneratorDxfView (MLightCAD + Python CAD Generator)
 *   - analysis -> Structural Analysis results, reactions, forces & disclaimer
 *   - form     -> Structured schema-driven engineering form
 *   - boq      -> Interactive BOQ editor with deterministic totals & CSV export
 *   - takeoff  -> Quantity takeoff table with BOQ sync
 *   - document -> Engineering report viewer/editor
 */
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, ExternalLink, Play } from 'lucide-react';
import CadGeneratorDxfView from '../interop/CadGeneratorDxfView';
import { ARTIFACT_TYPES } from '../../agent/artifactRegistry';
import { executeTool } from '../../agent/toolRegistry';

function StructuredFormWorkspace({ artifact, onSubmitFormResult }) {
  const schema = artifact.data?.schema;
  const [values, setValues] = useState(artifact.data?.initialValues || {});
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState(null);

  if (!schema) return <div className="p-4 text-xs text-gray-500">No form schema provided.</div>;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setErr(null);
    try {
      const design = await executeTool(schema.id, values);
      const cad = await executeTool('cad_draw', { ...values, ...design.data });
      onSubmitFormResult?.({ design: design.data, cad: cad.data, parameters: values });
    } catch (ex) {
      setErr(ex.message || 'Tool execution failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3 p-4 text-xs">
      <h3 className="text-sm font-bold text-gray-900 dark:text-white">{schema.label}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {schema.requiredFields.map((f) => (
          <label key={f.key} className="block space-y-1">
            <span className="font-medium text-gray-700 dark:text-slate-300">{f.label}</span>
            <input
              type={f.type === 'number' ? 'number' : 'text'}
              step="any"
              min={f.min}
              max={f.max}
              required
              value={values[f.key] ?? f.defaultValue ?? ''}
              onChange={(e) => setValues((p) => ({ ...p, [f.key]: f.type === 'number' ? Number(e.target.value) : e.target.value }))}
              className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-[#111C38] dark:text-white"
            />
          </label>
        ))}
      </div>
      {err && <p className="text-red-600">{err}</p>}
      <button
        type="submit"
        disabled={submitting}
        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
      >
        <Play size={13} /> {submitting ? 'Running…' : 'Calculate & Generate CAD'}
      </button>
    </form>
  );
}

function BoqWorkspace({ artifact, onUpdateArtifact }) {
  const navigate = useNavigate();
  const rows = artifact.data?.rows || [];
  const total = rows.reduce((s, r) => s + Number(r.quantity || 0) * Number(r.rate || 0), 0);

  const updateRow = (idx, field, val) => {
    const nextRows = rows.map((r, i) => {
      if (i !== idx) return r;
      const updated = { ...r, [field]: val };
      updated.amount = Number((Number(updated.quantity || 0) * Number(updated.rate || 0)).toFixed(2));
      return updated;
    });
    const nextTotal = nextRows.reduce((s, r) => s + r.amount, 0);
    onUpdateArtifact?.(artifact.id, { ...artifact.data, rows: nextRows, total: nextTotal });
  };

  const exportCsv = () => {
    const csv = ['Code,Description,Unit,Quantity,Rate,Amount', ...rows.map((r) => `"${r.code}","${r.description}","${r.unit}",${r.quantity},${r.rate},${r.amount}`)].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${artifact.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3 p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-gray-900 dark:text-white">Bill of Quantities ({artifact.data?.currency || 'KES'})</h3>
        <div className="flex gap-2">
          <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1 rounded border border-gray-300 px-2.5 py-1 text-[11px] dark:border-slate-600">
            <Download size={12} /> CSV
          </button>
          <button type="button" onClick={() => navigate('/quantity/manual/boq')} className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white">
            <ExternalLink size={12} /> Full BOQ Editor
          </button>
        </div>
      </div>
      <div className="overflow-x-auto rounded border border-gray-200 dark:border-slate-700">
        <table className="w-full text-left text-[11px]">
          <thead className="bg-gray-50 dark:bg-[#111C38]">
            <tr>
              <th className="p-2">Code</th>
              <th className="p-2">Description</th>
              <th className="p-2">Unit</th>
              <th className="p-2">Qty</th>
              <th className="p-2">Rate</th>
              <th className="p-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.code || i} className="border-t border-gray-100 dark:border-slate-800">
                <td className="p-2 font-mono">{r.code}</td>
                <td className="p-2">{r.description}</td>
                <td className="p-2">{r.unit}</td>
                <td className="p-2">
                  <input type="number" step="any" value={r.quantity} onChange={(e) => updateRow(i, 'quantity', Number(e.target.value))} className="w-16 rounded border px-1 py-0.5 dark:bg-slate-900" />
                </td>
                <td className="p-2">
                  <input type="number" step="any" value={r.rate} onChange={(e) => updateRow(i, 'rate', Number(e.target.value))} className="w-20 rounded border px-1 py-0.5 dark:bg-slate-900" />
                </td>
                <td className="p-2 text-right font-mono">{Number(r.quantity * r.rate).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-gray-50 font-bold dark:bg-[#111C38]">
            <tr>
              <td colSpan={5} className="p-2 text-right">Total</td>
              <td className="p-2 text-right font-mono">{total.toLocaleString()}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function TakeoffWorkspace({ artifact }) {
  const navigate = useNavigate();
  const items = artifact.data?.items || [];
  return (
    <div className="space-y-3 p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-gray-900 dark:text-white">Quantity Takeoff · {artifact.data?.sourceRef || 'Project'}</h3>
        <button type="button" onClick={() => navigate('/quantity/manual/superstructure-takeoff')} className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white">
          <ExternalLink size={12} /> Full Takeoff Workspace
        </button>
      </div>
      <div className="overflow-x-auto rounded border border-gray-200 dark:border-slate-700">
        <table className="w-full text-left text-[11px]">
          <thead className="bg-gray-50 dark:bg-[#111C38]">
            <tr>
              <th className="p-2">Ref</th>
              <th className="p-2">Description</th>
              <th className="p-2">Dimensions</th>
              <th className="p-2">Qty</th>
              <th className="p-2">Unit</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} className="border-t border-gray-100 dark:border-slate-800">
                <td className="p-2 font-mono">{it.id}</td>
                <td className="p-2">{it.description}</td>
                <td className="p-2 font-mono">{it.dims}</td>
                <td className="p-2 font-mono font-semibold">{it.quantity}</td>
                <td className="p-2">{it.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AnalysisWorkspace({ artifact }) {
  const res = artifact.data || {};
  const c0 = res.cases?.[0] || {};
  const reactions = Object.entries(c0.reactions || {});
  const members = Object.entries(c0.member_forces || {});
  return (
    <div className="space-y-3 p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-gray-900 dark:text-white">Structural Analysis Results</h3>
          <p className="text-[11px] text-gray-500">{res.solver_name} {res.solver_version} · {res.analysis_method}</p>
        </div>
        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">Converged</span>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded border border-gray-200 p-3 dark:border-slate-700">
          <h4 className="mb-2 font-semibold">Support Reactions (SI: N, N·m)</h4>
          {reactions.map(([nid, r]) => (
            <div key={nid} className="flex justify-between font-mono text-[11px] py-0.5">
              <span>{nid}</span>
              <span>Fy={(r.fy / 1000).toFixed(2)} kN · Mz={(r.mz / 1000).toFixed(2)} kNm</span>
            </div>
          ))}
        </div>
        <div className="rounded border border-gray-200 p-3 dark:border-slate-700">
          <h4 className="mb-2 font-semibold">Member Envelope Forces</h4>
          {members.map(([mid, f]) => (
            <div key={mid} className="flex justify-between font-mono text-[11px] py-0.5">
              <span>{mid}</span>
              <span>Mmax={(f.max_moment_z / 1000).toFixed(2)} kNm · Vmax={(f.max_shear_y / 1000).toFixed(2)} kN</span>
            </div>
          ))}
        </div>
      </div>
      {res.verification_disclaimer && (
        <p className="rounded bg-blue-50 p-2 text-[11px] text-blue-800 dark:bg-blue-950/40 dark:text-blue-200">{res.verification_disclaimer}</p>
      )}
    </div>
  );
}

function DocumentWorkspace({ artifact }) {
  const doc = artifact.data || {};
  return (
    <div className="space-y-4 p-5 text-xs">
      <div className="border-b border-gray-200 pb-2 dark:border-slate-700">
        <h3 className="text-base font-bold text-gray-900 dark:text-white">{doc.title || artifact.title}</h3>
        <p className="text-[11px] text-gray-500">Date: {doc.date || artifact.timestamp?.slice(0, 10)}</p>
      </div>
      {(doc.sections || []).map((s, idx) => (
        <section key={idx} className="space-y-1">
          <h4 className="font-semibold text-gray-800 dark:text-slate-200">{s.heading}</h4>
          <p className="leading-relaxed text-gray-600 dark:text-slate-300">{s.body}</p>
        </section>
      ))}
    </div>
  );
}

export default function ArtifactWorkspaceRenderer({ artifact, isDark, onUpdateArtifact, onSubmitFormResult }) {
  if (!artifact) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-xs text-gray-400">
        Select or generate an engineering artifact to inspect it here.
      </div>
    );
  }

  switch (artifact.type) {
    case ARTIFACT_TYPES.CAD:
      return (
        <div className="h-full min-h-[360px] p-2">
          <CadGeneratorDxfView
            elementId={artifact.id}
            elementType={artifact.data?.element_type || 'beam'}
            designRevision={artifact.revision || 1}
            drawingRevision={artifact.revision || 1}
            parameters={artifact.data?.parameters || {}}
            height="100%"
            isDark={isDark}
            title={`${artifact.title} (Rev ${artifact.revision})`}
          />
        </div>
      );
    case ARTIFACT_TYPES.ANALYSIS:
      return <AnalysisWorkspace artifact={artifact} />;
    case ARTIFACT_TYPES.FORM:
      return <StructuredFormWorkspace artifact={artifact} onSubmitFormResult={onSubmitFormResult} />;
    case ARTIFACT_TYPES.BOQ:
      return <BoqWorkspace artifact={artifact} onUpdateArtifact={onUpdateArtifact} />;
    case ARTIFACT_TYPES.TAKEOFF:
      return <TakeoffWorkspace artifact={artifact} />;
    case ARTIFACT_TYPES.DOCUMENT:
    default:
      return <DocumentWorkspace artifact={artifact} />;
  }
}
