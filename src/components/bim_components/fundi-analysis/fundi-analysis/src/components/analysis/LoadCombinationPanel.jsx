import React, { useCallback, useMemo, useState } from 'react';

export const EN_1990_PRESETS = Object.freeze([
  { name: 'ULS 1: 1.35 DL + 1.5 LL', factors: { DL: 1.35, LL: 1.5, WL: 0 } },
  { name: 'ULS 2: 1.35 DL + 1.5 WL', factors: { DL: 1.35, LL: 0, WL: 1.5 } },
  { name: 'ULS 3: 1.35 DL + 1.5 LL + 0.9 WL', factors: { DL: 1.35, LL: 1.5, WL: 0.9 } },
  { name: 'ULS 4: 1.35 DL + 1.05 LL + 1.5 WL', factors: { DL: 1.35, LL: 1.05, WL: 1.5 } },
  { name: 'ULS 5: 1.0 DL + 1.5 WL (uplift)', factors: { DL: 1.0, LL: 0, WL: 1.5 } },
  { name: 'SLS Characteristic: 1.0 DL + 1.0 LL + 1.0 WL', factors: { DL: 1.0, LL: 1.0, WL: 1.0 } },
  { name: 'SLS Quasi-permanent: 1.0 DL + 0.3 LL', factors: { DL: 1.0, LL: 0.3, WL: 0 } },
]);

const FACTOR_KEYS = ['DL', 'LL', 'WL'];

const styles = {
  panel: { display: 'flex', flexDirection: 'column', gap: 12, padding: 12, fontSize: 13 },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  title: { margin: 0, fontSize: 15, fontWeight: 600 },
  row: { display: 'flex', gap: 8, alignItems: 'center' },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 },
  item: { border: '1px solid #d0d5dd', borderRadius: 6, padding: 8, background: '#fff' },
  nameInput: { flex: 1, minWidth: 0, padding: '4px 6px', border: '1px solid #d0d5dd', borderRadius: 4 },
  factorInput: { width: 64, padding: '4px 6px', border: '1px solid #d0d5dd', borderRadius: 4 },
  label: { display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, color: '#475467' },
  btn: { padding: '4px 10px', border: '1px solid #d0d5dd', borderRadius: 4, background: '#f9fafb', cursor: 'pointer' },
  btnPrimary: { padding: '6px 12px', border: 'none', borderRadius: 4, background: '#1d4ed8', color: '#fff', cursor: 'pointer', fontWeight: 600 },
  btnDanger: { padding: '4px 10px', border: '1px solid #fda29b', borderRadius: 4, background: '#fff', color: '#b42318', cursor: 'pointer' },
  error: { color: '#b42318', fontSize: 12, margin: 0 },
  progressTrack: { height: 6, borderRadius: 3, background: '#e4e7ec', overflow: 'hidden' },
};

function makeId() {
  return `lc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function validate(combos) {
  const errors = {};
  const seen = new Map();
  combos.forEach((c) => {
    const name = c.name.trim();
    if (!name) errors[c.id] = 'Name is required';
    else if (seen.has(name)) {
      errors[c.id] = 'Duplicate name';
      errors[seen.get(name)] = errors[seen.get(name)] || 'Duplicate name';
    } else seen.set(name, c.id);
    FACTOR_KEYS.forEach((k) => {
      const v = c.factors[k];
      if (v === '' || !Number.isFinite(Number(v)) || Number(v) < 0) {
        errors[c.id] = errors[c.id] || `Factor ${k} must be a number ≥ 0`;
      }
    });
  });
  return errors;
}

export default function LoadCombinationPanel({ analysis, settings, initialCombinations, onChange }) {
  const [combos, setCombos] = useState(() =>
    (initialCombinations && initialCombinations.length ? initialCombinations : EN_1990_PRESETS.slice(0, 2)).map((c) => ({
      id: makeId(),
      name: c.name,
      factors: { DL: c.factors.DL, LL: c.factors.LL, WL: c.factors.WL },
    }))
  );
  const [presetIndex, setPresetIndex] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const errors = useMemo(() => validate(combos), [combos]);
  const hasErrors = Object.keys(errors).length > 0;

  const publish = useCallback(
    (next) => {
      setCombos(next);
      if (onChange) {
        onChange(next.map(({ name, factors }) => ({ name: name.trim(), factors: { ...factors } })));
      }
    },
    [onChange]
  );

  const addBlank = useCallback(() => {
    publish([...combos, { id: makeId(), name: `Combination ${combos.length + 1}`, factors: { DL: 1.35, LL: 1.5, WL: 0 } }]);
  }, [combos, publish]);

  const addPreset = useCallback(() => {
    if (presetIndex === '') return;
    const preset = EN_1990_PRESETS[Number(presetIndex)];
    if (!preset || combos.some((c) => c.name.trim() === preset.name)) return;
    publish([...combos, { id: makeId(), name: preset.name, factors: { ...preset.factors } }]);
    setPresetIndex('');
  }, [combos, presetIndex, publish]);

  const update = useCallback(
    (id, patch) => publish(combos.map((c) => (c.id === id ? { ...c, ...patch } : c))),
    [combos, publish]
  );

  const updateFactor = useCallback(
    (id, key, raw) =>
      publish(
        combos.map((c) =>
          c.id === id ? { ...c, factors: { ...c.factors, [key]: raw === '' ? '' : Number(raw) } } : c
        )
      ),
    [combos, publish]
  );

  const remove = useCallback((id) => publish(combos.filter((c) => c.id !== id)), [combos, publish]);

  const handleRun = useCallback(() => {
    setShowErrors(true);
    if (hasErrors || combos.length === 0 || !analysis) return;
    const payload = combos.map(({ name, factors }) => ({
      name: name.trim(),
      factors: { DL: Number(factors.DL), LL: Number(factors.LL), WL: Number(factors.WL) },
    }));
    analysis.runAnalysis(payload, settings);
  }, [analysis, combos, hasErrors, settings]);

  const isRunning = Boolean(analysis && analysis.isRunning);
  const progress = analysis && typeof analysis.progress === 'number' ? analysis.progress : 0;

  return (
    <section style={styles.panel} aria-label="Load combinations">
      <div style={styles.header}>
        <h3 style={styles.title}>Load Combinations</h3>
        <button type="button" style={styles.btn} onClick={addBlank} disabled={isRunning}>
          + Add
        </button>
      </div>

      <div style={styles.row}>
        <select
          aria-label="EN 1990 preset"
          value={presetIndex}
          onChange={(e) => setPresetIndex(e.target.value)}
          style={{ ...styles.nameInput, padding: 5 }}
          disabled={isRunning}
        >
          <option value="">EN 1990 / SANS 10160 presets…</option>
          {EN_1990_PRESETS.map((p, i) => (
            <option key={p.name} value={i} disabled={combos.some((c) => c.name.trim() === p.name)}>
              {p.name}
            </option>
          ))}
        </select>
        <button type="button" style={styles.btn} onClick={addPreset} disabled={presetIndex === '' || isRunning}>
          Add preset
        </button>
      </div>

      {combos.length === 0 && <p style={styles.error}>Add at least one load combination to run the analysis.</p>}

      <ul style={styles.list}>
        {combos.map((c) => (
          <li key={c.id} style={styles.item}>
            <div style={styles.row}>
              <input
                type="text"
                aria-label="Combination name"
                value={c.name}
                onChange={(e) => update(c.id, { name: e.target.value })}
                style={styles.nameInput}
                disabled={isRunning}
              />
              <button type="button" style={styles.btnDanger} onClick={() => remove(c.id)} disabled={isRunning} aria-label={`Delete ${c.name}`}>
                Delete
              </button>
            </div>
            <div style={{ ...styles.row, marginTop: 6 }}>
              {FACTOR_KEYS.map((k) => (
                <label key={k} style={styles.label}>
                  γ{k}
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    value={c.factors[k]}
                    onChange={(e) => updateFactor(c.id, k, e.target.value)}
                    style={styles.factorInput}
                    disabled={isRunning}
                  />
                </label>
              ))}
            </div>
            {showErrors && errors[c.id] && <p style={styles.error}>{errors[c.id]}</p>}
          </li>
        ))}
      </ul>

      {isRunning && (
        <div>
          <div style={styles.progressTrack} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
            <div style={{ width: `${progress}%`, height: '100%', background: '#1d4ed8', transition: 'width 0.3s' }} />
          </div>
          <div style={{ ...styles.row, justifyContent: 'space-between', marginTop: 4 }}>
            <span>Analysing… {Math.round(progress)}%</span>
            <button type="button" style={styles.btn} onClick={analysis.cancel}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {analysis && analysis.analysisError && (
        <p style={styles.error} role="alert">
          {analysis.analysisError}
        </p>
      )}

      <button
        type="button"
        style={{ ...styles.btnPrimary, opacity: isRunning || combos.length === 0 ? 0.6 : 1 }}
        onClick={handleRun}
        disabled={isRunning || combos.length === 0}
      >
        {isRunning ? 'Running…' : 'Run analysis'}
      </button>
    </section>
  );
}
