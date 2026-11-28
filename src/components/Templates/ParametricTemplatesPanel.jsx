import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, FolderOpen, Layers, Loader2, Play, Save } from 'lucide-react';
import { fetchGenerators } from '../interop/cadIfcApi';
import UnifiedCadBimPanel from '../interop/UnifiedCadBimPanel';

const STORAGE_KEY = 'fundi_template_instances_v1';
const CATALOGUE_CACHE_KEY = 'fundi_template_catalogue_v1';

const LOCAL_FALLBACK_TEMPLATES = [
  {
    key: 'beam',
    label: 'RC Rectangular Beam',
    description: 'Simply supported or continuous reinforced concrete beam with shear links.',
    parameters: [
      { name: 'span_m', label: 'Span (m)', type: 'float', default: 6.0, required: true },
      { name: 'width_mm', label: 'Width (mm)', type: 'int', default: 300, required: true },
      { name: 'depth_mm', label: 'Depth (mm)', type: 'int', default: 500, required: true },
    ],
  },
  {
    key: 'column',
    label: 'RC Square Column',
    description: 'Braced reinforced concrete column with starter bars and base plate.',
    parameters: [
      { name: 'height_m', label: 'Height (m)', type: 'float', default: 3.5, required: true },
      { name: 'width_mm', label: 'Width (mm)', type: 'int', default: 350, required: true },
      { name: 'depth_mm', label: 'Depth (mm)', type: 'int', default: 350, required: true },
    ],
  },
  {
    key: 'slab',
    label: 'RC Two-Way Slab Panel',
    description: 'Parametric reinforced concrete floor slab with top & bottom mesh.',
    parameters: [
      { name: 'lx_m', label: 'Lx (m)', type: 'float', default: 5.0, required: true },
      { name: 'ly_m', label: 'Ly (m)', type: 'float', default: 4.5, required: true },
      { name: 'thickness_mm', label: 'Thickness (mm)', type: 'int', default: 175, required: true },
    ],
  },
  {
    key: 'pad_footing',
    label: 'Isolated Pad Footing',
    description: 'Square/rectangular RC pad foundation with pedestal.',
    parameters: [
      { name: 'length_m', label: 'Length (m)', type: 'float', default: 2.0, required: true },
      { name: 'width_m', label: 'Width (m)', type: 'float', default: 2.0, required: true },
      { name: 'depth_mm', label: 'Depth (mm)', type: 'int', default: 450, required: true },
    ],
  },
];

function loadCachedCatalogue() {
  try {
    const raw = localStorage.getItem(CATALOGUE_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    /* ignore */
  }
  return LOCAL_FALLBACK_TEMPLATES;
}

const CATEGORY_MAP = {
  beam: 'RC Beams',
  column: 'RC Columns',
  slab: 'RC Slabs',
  pad_footing: 'Foundations',
  wall: 'Walls',
  retaining_wall: 'Retaining Walls',
  stair: 'Stairs',
  stair_mst2: 'Stairs',
};

function loadSavedInstances() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export default function ParametricTemplatesPanel() {
  const [generators, setGenerators] = useState(loadCachedCatalogue);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [selectedKey, setSelectedKey] = useState('beam');
  const [params, setParams] = useState({});
  const [validationError, setValidationError] = useState(null);
  const [generatedKey, setGeneratedKey] = useState(0);
  const [lastResult, setLastResult] = useState(null);
  const [savedInstances, setSavedInstances] = useState(loadSavedInstances);
  const [saveNotice, setSaveNotice] = useState('');

  const loadCatalogue = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchGenerators();
      const list = data?.generators || [];
      if (list.length > 0) {
        setGenerators(list);
        try { localStorage.setItem(CATALOGUE_CACHE_KEY, JSON.stringify(list)); } catch { /* ignore */ }
      }
      if (list.length > 0 && !list.some((g) => g.key === selectedKey)) {
        setSelectedKey(list[0].key);
      }
    } catch (err) {
      setLoadError(err?.message || 'Offline: showing locally cached structural templates.');
    } finally {
      setLoading(false);
    }
  }, [selectedKey]);

  useEffect(() => {
    loadCatalogue();
  }, [loadCatalogue]);

  const activeTemplate = useMemo(
    () => generators.find((g) => g.key === selectedKey) || null,
    [generators, selectedKey]
  );

  useEffect(() => {
    if (!activeTemplate) return;
    const defaults = {};
    for (const field of activeTemplate.parameters || []) {
      if (field.default !== undefined && field.default !== null) {
        defaults[field.name] = field.default;
      }
    }
    setParams(defaults);
    setValidationError(null);
  }, [activeTemplate]);

  const handleParamChange = (name, value, type) => {
    const parsed = type === 'int' || type === 'float' ? (value === '' ? '' : Number(value)) : value;
    setParams((prev) => ({ ...prev, [name]: parsed }));
    setValidationError(null);
  };

  const handleGenerate = () => {
    if (!activeTemplate) return;
    for (const field of activeTemplate.parameters || []) {
      const val = params[field.name];
      if ((field.type === 'int' || field.type === 'float') && (val === '' || val === undefined || !Number.isFinite(Number(val)) || Number(val) <= 0)) {
        if (field.required) {
          setValidationError(`${field.name} must be a positive number.`);
          return;
        }
      }
    }
    setValidationError(null);
    setGeneratedKey((k) => k + 1);
  };

  const handleSaveInstance = () => {
    if (!activeTemplate || !lastResult) return;
    const entry = {
      id: `${activeTemplate.key}-${Date.now()}`,
      templateKey: activeTemplate.key,
      title: activeTemplate.label || activeTemplate.key,
      params: { ...params },
      dxfUrl: lastResult.dxf_url,
      ifcUrl: lastResult.ifc_url,
      drawingId: lastResult.drawing_id,
      modelId: lastResult.model_id,
      savedAt: new Date().toISOString(),
    };
    const next = [entry, ...savedInstances].slice(0, 20);
    setSavedInstances(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setSaveNotice('Saved template instance');
      setTimeout(() => setSaveNotice(''), 2500);
    } catch {
      setSaveNotice('Could not persist to localStorage');
    }
  };

  const handleLoadInstance = (inst) => {
    setSelectedKey(inst.templateKey);
    setTimeout(() => {
      setParams(inst.params || {});
      setGeneratedKey((k) => k + 1);
    }, 0);
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 p-8 text-sm text-slate-400">
        <Loader2 size={18} className="animate-spin text-blue-400" />
        <span>Loading parametric engineering templates…</span>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <AlertTriangle size={28} className="text-amber-400" />
        <p className="max-w-md text-xs text-slate-300 whitespace-pre-line">{loadError}</p>
        <button
          type="button"
          onClick={loadCatalogue}
          className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Left: Catalogue & Parameters */}
      <div className="w-full lg:w-96 shrink-0 overflow-y-auto border-b lg:border-b-0 lg:border-r border-gray-200 dark:border-slate-800 bg-white dark:bg-[#0B132B] p-4 space-y-4">
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Engineering Template
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {generators.map((g) => (
              <button
                key={g.key}
                type="button"
                onClick={() => setSelectedKey(g.key)}
                className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors ${
                  selectedKey === g.key
                    ? 'border-blue-500 bg-blue-600/15 text-blue-300'
                    : 'border-gray-200 dark:border-slate-800 hover:bg-gray-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="text-xs font-semibold truncate w-full">{g.label || g.key}</span>
                <span className="text-[10px] text-slate-400">{CATEGORY_MAP[g.key] || 'Structural'}</span>
              </button>
            ))}
          </div>
        </div>

        {activeTemplate && (
          <div className="space-y-3 border-t border-gray-200 dark:border-slate-800 pt-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">Parameters</h2>
              <span className="text-[10px] font-mono text-slate-400">Units: mm / MPa</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
              {(activeTemplate.parameters || []).slice(0, 14).map((field) => (
                <label key={field.name} className="block">
                  <span className="block text-[11px] text-slate-400 truncate" title={field.name}>
                    {field.name}
                  </span>
                  <input
                    type={field.type === 'int' || field.type === 'float' ? 'number' : 'text'}
                    step={field.type === 'float' ? 'any' : '1'}
                    value={params[field.name] ?? ''}
                    onChange={(e) => handleParamChange(field.name, e.target.value, field.type)}
                    className="mt-1 w-full rounded-md border border-gray-300 dark:border-slate-700 bg-gray-50 dark:bg-[#162344] px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                  />
                </label>
              ))}
            </div>

            {validationError && (
              <div className="rounded-md bg-red-950/60 border border-red-800/60 px-2.5 py-1.5 text-[11px] text-red-200">
                {validationError}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleGenerate}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Play size={13} />
                <span>Generate 2D &amp; 3D</span>
              </button>
              <button
                type="button"
                onClick={handleSaveInstance}
                disabled={!lastResult}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#162344] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-[#1E305C] disabled:opacity-40"
              >
                <Save size={13} />
                <span>Save</span>
              </button>
            </div>
            {saveNotice && (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                <CheckCircle2 size={12} /> <span>{saveNotice}</span>
              </div>
            )}
          </div>
        )}

        {savedInstances.length > 0 && (
          <div className="border-t border-gray-200 dark:border-slate-800 pt-3 space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Saved Instances ({savedInstances.length})
            </h3>
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {savedInstances.map((inst) => (
                <button
                  key={inst.id}
                  type="button"
                  onClick={() => handleLoadInstance(inst)}
                  className="flex w-full items-center justify-between rounded-md border border-slate-800 bg-[#111C38] px-2.5 py-1.5 text-left text-xs hover:border-blue-500"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <FolderOpen size={12} className="text-blue-400 shrink-0" />
                    <span className="truncate font-medium">{inst.title}</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 ml-2 shrink-0">
                    {inst.drawingId || inst.templateKey}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right: Unified MLightCAD + Open + Structure3DView */}
      <div className="flex-1 min-w-0 min-h-[400px] p-2 sm:p-3 flex flex-col">
        <UnifiedCadBimPanel
          key={`${selectedKey}-${generatedKey}`}
          generator={selectedKey}
          params={params}
          autoGenerate={generatedKey > 0}
          title={activeTemplate ? `${activeTemplate.label || activeTemplate.key} — Live CAD & BIM` : 'Template Preview'}
          onGenerated={(res) => setLastResult(res)}
          className="flex-1"
        />
      </div>
    </div>
  );
}
