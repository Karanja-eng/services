// /src/bim/library/BIMLibraryPanel.jsx
// ArchiCAD-style object library panel for the Cad_Generator BIM families.
//
// Props:
//   bimCore         BIMCore instance (passed to DXFImporter.import)
//   getInsertPoint  () => {x, y}   last canvas click position (defaults to 0,0)
//   library         optional BIMLibrary instance (defaults to the shared one)
//   onPlaced        optional callback(familyId, result) after a successful placement
//   floating        optional boolean, renders as a floating panel instead of a docked one

import React, { useMemo, useState, useEffect, useCallback } from 'react'
import { bimLibrary } from './BIMLibrary'
import { DXFImporter } from '../import/DXFImporter' // adjust if your importer lives elsewhere

const C = {
  bg: '#1a1d23',
  bg2: '#22262e',
  bg3: '#2a2f38',
  border: '#343a46',
  text: '#d8dce4',
  dim: '#8a92a0',
  accent: '#f59e0b',
  accentDim: '#b57508',
  danger: '#ef4444',
}

// ---------- SVG icons ----------

const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }

const CATEGORY_ICONS = {
  Structural: (
    <g {...STROKE}>
      <path d="M3 20h18M6 20V8M18 20V8M3 8h18M3 4h18v4" />
      <path d="M6 14l12-6" opacity="0.5" />
    </g>
  ),
  Roofs: (
    <g {...STROKE}>
      <path d="M2 13L12 4l10 9M5 11v9h14v-9" />
      <path d="M10 20v-5h4v5" />
    </g>
  ),
  Sanitation: (
    <g {...STROKE}>
      <path d="M5 4h14M7 4v14a2 2 0 002 2h6a2 2 0 002-2V4" />
      <path d="M7 11q2.5-2 5 0t5 0" />
      <path d="M12 4v3" />
    </g>
  ),
  Water: (
    <g {...STROKE}>
      <path d="M4 7h16v13H4zM2 7h20" />
      <path d="M4 14q2-2 4 0t4 0 4 0 4 0" />
    </g>
  ),
  Civil: (
    <g {...STROKE}>
      <path d="M2 18l7-12M22 18L15 6M2 18h20" />
      <path d="M12 6v12" strokeDasharray="2 2.5" />
    </g>
  ),
}

// Family-specific schematics (24x24 viewBox). Anything not listed falls back to its category icon.
const FAMILY_ICONS = {
  rc_beam: (
    <g {...STROKE}>
      <rect x="2" y="8" width="20" height="7" />
      <path d="M2 18l2-3M22 18l-2-3M5 11.5h14" strokeDasharray="2 1.5" />
    </g>
  ),
  rc_column: (
    <g {...STROKE}>
      <rect x="8" y="3" width="8" height="18" />
      <path d="M10.5 3v18M13.5 3v18" strokeDasharray="2 2" />
      <path d="M5 21h14" />
    </g>
  ),
  slab_plan: (
    <g {...STROKE}>
      <rect x="3" y="5" width="18" height="14" />
      <path d="M3 5l18 14M21 5L3 19" opacity="0.5" />
    </g>
  ),
  strip_footing: (
    <g {...STROKE}>
      <path d="M9 3v9M15 3v9M3 12h18v6H3zM3 21h18" />
    </g>
  ),
  pad_footing: (
    <g {...STROKE}>
      <rect x="3" y="14" width="18" height="6" />
      <rect x="9" y="4" width="6" height="10" />
      <path d="M6 17h12" strokeDasharray="2 1.5" />
    </g>
  ),
  stair: (
    <g {...STROKE}>
      <path d="M3 20h4v-4h4v-4h4V8h6" />
      <path d="M3 20h18" opacity="0.4" />
    </g>
  ),
  roof_hip: (
    <g {...STROKE}>
      <path d="M2 18L7 8h10l5 10zM7 8l-5 10M17 8l5 10M7 8L12 18l5-10" opacity="0.9" />
    </g>
  ),
  roof_gable: (
    <g {...STROKE}>
      <path d="M2 18L12 6l10 12zM12 6v12" />
    </g>
  ),
  roof_flat: (
    <g {...STROKE}>
      <rect x="3" y="9" width="18" height="6" />
      <path d="M3 18h18M6 9V7h12v2" />
    </g>
  ),
  roof_mansard: (
    <g {...STROKE}>
      <path d="M3 19l3-8 3-5h6l3 5 3 8zM6 11h12" />
    </g>
  ),
  manhole_ic: (
    <g {...STROKE}>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <path d="M2 12h20" opacity="0.4" />
    </g>
  ),
  manhole_box: (
    <g {...STROKE}>
      <rect x="4" y="4" width="16" height="16" />
      <rect x="8" y="8" width="8" height="8" />
      <path d="M12 8v8" opacity="0.5" />
    </g>
  ),
  septic_2chamber: (
    <g {...STROKE}>
      <rect x="2" y="6" width="20" height="12" />
      <path d="M13 6v12M5 11q1.5-1.5 3 0t3 0M15 11q1.5-1.5 3 0t3 0" />
    </g>
  ),
  abr: (
    <g {...STROKE}>
      <rect x="2" y="5" width="20" height="14" />
      <path d="M7 5v10M12 9v10M17 5v10" />
    </g>
  ),
  soak_pit: (
    <g {...STROKE}>
      <path d="M5 4h14M7 4v14a5 5 0 0010 0V4" />
      <path d="M9 12h.01M12 14h.01M15 12h.01M11 17h.01M14 17h.01" strokeWidth="2.4" />
    </g>
  ),
  biodigester_fd: (
    <g {...STROKE}>
      <path d="M4 13a8 8 0 0116 0v6H4zM4 13h16" />
      <path d="M12 5V2" />
    </g>
  ),
  biodigester_tb: (
    <g {...STROKE}>
      <ellipse cx="12" cy="12" rx="10" ry="5" />
      <path d="M2 12v3a10 5 0 0020 0v-3" />
      <path d="M12 7V3" />
    </g>
  ),
  leach_trench: (
    <g {...STROKE}>
      <path d="M2 8h20M2 8l3 10h14l3-10" />
      <circle cx="12" cy="14" r="2.5" />
    </g>
  ),
  water_tank: (
    <g {...STROKE}>
      <rect x="4" y="5" width="16" height="15" />
      <path d="M4 12q2-2 4 0t4 0 4 0 4 0M2 5h20" />
    </g>
  ),
  paving_road: (
    <g {...STROKE}>
      <path d="M2 8h20M2 12h20M2 16h20M2 20h20" opacity="0.5" />
      <path d="M2 4h20v16H2z" />
    </g>
  ),
  paving_footpath: (
    <g {...STROKE}>
      <path d="M3 9h18M3 14h18M3 19h18" />
      <path d="M8 9v5M14 14v5M18 9v5" opacity="0.6" />
    </g>
  ),
  v_drain: (
    <g {...STROKE}>
      <path d="M2 6h6l4 12 4-12h6" />
      <path d="M9 10h6" opacity="0.5" />
    </g>
  ),
}

function FamilyIcon({ familyId, category, size = 48, color }) {
  const content = FAMILY_ICONS[familyId] || CATEGORY_ICONS[category] || CATEGORY_ICONS.Structural
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ color: color || C.text }} aria-hidden="true">
      {content}
    </svg>
  )
}

function Chevron({ open }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms' }}>
      <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// ---------- Params dialog ----------

function ParamsDialog({ family, onCancel, onPlace, busy, error }) {
  const schema = family.params_schema || {}
  const [values, setValues] = useState(() => {
    const init = {}
    for (const [k, spec] of Object.entries(schema)) init[k] = spec.default
    return init
  })

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !busy) onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  const setValue = (key, v) => setValues(prev => ({ ...prev, [key]: v }))

  // Numeric fields held as strings while editing; empty/invalid blocks Place.
  const invalid = Object.entries(schema).some(([k, spec]) => {
    if (spec.type !== 'number') return false
    const v = values[k]
    return v === '' || v === null || v === undefined || Number.isNaN(Number(v))
  })

  const submit = e => {
    e.preventDefault()
    if (busy || invalid) return
    const params = {}
    for (const [k, spec] of Object.entries(schema)) {
      params[k] = spec.type === 'number' ? Number(values[k]) : values[k]
    }
    onPlace(params)
  }

  return (
    <div
      style={styles.overlay}
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onCancel() }}
      role="dialog"
      aria-modal="true"
      aria-label={family.label}
    >
      <form style={styles.dialog} onSubmit={submit}>
        <div style={styles.dialogHeader}>
          <span style={{ fontSize: 14, fontWeight: 600, color: C.text }}>{family.label}</span>
          <span style={{ fontSize: 11, color: C.dim }}>{family.category}</span>
        </div>

        <div style={styles.preview}>
          <FamilyIcon familyId={family.id} category={family.category} size={72} color={C.dim} />
          <div style={{ fontSize: 11, color: C.dim, marginTop: 6 }}>Preview available after placement</div>
        </div>

        <div style={styles.fields}>
          {Object.entries(schema).map(([key, spec]) => (
            <label key={key} style={styles.fieldRow}>
              <span style={styles.fieldLabel}>{key.replace(/_/g, ' ')}</span>
              {spec.type === 'select' ? (
                <select
                  value={values[key]}
                  onChange={e => setValue(key, e.target.value)}
                  style={styles.input}
                  disabled={busy}
                >
                  {(spec.options || []).map(opt => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
                  <input
                    type="number"
                    value={values[key]}
                    onChange={e => setValue(key, e.target.value)}
                    style={styles.input}
                    disabled={busy}
                    step="any"
                  />
                  <span style={styles.unit}>{spec.unit || ''}</span>
                </div>
              )}
            </label>
          ))}
        </div>

        {error && <div style={styles.error}>{error}</div>}

        <div style={styles.dialogFooter}>
          <button type="button" onClick={onCancel} disabled={busy} style={styles.btnSecondary}>Cancel</button>
          <button type="submit" disabled={busy || invalid} style={{ ...styles.btnPrimary, opacity: busy || invalid ? 0.6 : 1 }}>
            {busy ? 'Placing…' : 'Place'}
          </button>
        </div>
      </form>
    </div>
  )
}

// ---------- Panel ----------

export default function BIMLibraryPanel({ bimCore, getInsertPoint, library = bimLibrary, onPlaced, floating = false }) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(() => new Set(['Structural']))
  const [activeFamily, setActiveFamily] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const searching = query.trim().length > 0

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    return library.getCategories()
      .map(cat => ({
        category: cat,
        families: library.getFamilies(cat).filter(f => !q || f.label.toLowerCase().includes(q)),
      }))
      .filter(g => g.families.length > 0)
  }, [library, query])

  const toggleCategory = cat => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
  }

  const closeDialog = useCallback(() => {
    setActiveFamily(null)
    setError(null)
    setBusy(false)
  }, [])

  const handlePlace = useCallback(async params => {
    if (!activeFamily) return
    setBusy(true)
    setError(null)
    try {
      // 1. generate DXF from the Cad_Generator engine
      const dxfBlob = await library.generateDXF(activeFamily.id, params)

      // 2. parse the DXF server-side
      const form = new FormData()
      form.append('file', dxfBlob, `${activeFamily.id}.dxf`)
      const parseRes = await fetch('/api/bim/import-dxf', { method: 'POST', body: form })
      if (!parseRes.ok) {
        let detail = parseRes.statusText
        try { const b = await parseRes.json(); if (b && b.detail) detail = typeof b.detail === 'string' ? b.detail : JSON.stringify(b.detail) } catch (_) { /* not JSON */ }
        throw new Error(`DXF import failed: ${detail}`)
      }
      const parsed = await parseRes.json()

      // 3. import into the BIM model at the last canvas click
      const insertPoint = (typeof getInsertPoint === 'function' && getInsertPoint()) || { x: 0, y: 0 }
      const result = await DXFImporter.import(parsed, bimCore, { insertPoint, familyId: activeFamily.id, params })

      if (onPlaced) onPlaced(activeFamily.id, result)
      closeDialog()
    } catch (e) {
      setError(e && e.message ? e.message : String(e))
      setBusy(false)
    }
  }, [activeFamily, library, getInsertPoint, bimCore, onPlaced, closeDialog])

  return (
    <div style={{ ...styles.panel, ...(floating ? styles.panelFloating : null) }}>
      <div style={styles.header}>Object Library</div>

      <div style={styles.searchWrap}>
        <svg width="14" height="14" viewBox="0 0 24 24" style={{ color: C.dim, flexShrink: 0 }}>
          <g {...STROKE}><circle cx="10" cy="10" r="6" /><path d="M15 15l6 6" /></g>
        </svg>
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search families…"
          style={styles.search}
          aria-label="Search families"
        />
        {query && (
          <button onClick={() => setQuery('')} style={styles.clearBtn} aria-label="Clear search">×</button>
        )}
      </div>

      <div style={styles.list}>
        {grouped.length === 0 && (
          <div style={{ padding: 16, fontSize: 12, color: C.dim, textAlign: 'center' }}>No families match “{query}”.</div>
        )}

        {grouped.map(({ category, families }) => {
          const open = searching || expanded.has(category)
          return (
            <div key={category}>
              <button
                onClick={() => !searching && toggleCategory(category)}
                style={styles.catHeader}
                aria-expanded={open}
              >
                <Chevron open={open} />
                <svg width="18" height="18" viewBox="0 0 24 24" style={{ color: C.accent }}>{CATEGORY_ICONS[category]}</svg>
                <span style={{ flex: 1, textAlign: 'left' }}>{category}</span>
                <span style={{ fontSize: 11, color: C.dim }}>{families.length}</span>
              </button>

              {open && (
                <div style={styles.grid}>
                  {families.map(f => (
                    <button
                      key={f.id}
                      style={styles.tile}
                      onClick={() => { setError(null); setActiveFamily(f) }}
                      title={f.label}
                      onMouseEnter={e => { e.currentTarget.style.borderColor = C.accent }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor = C.border }}
                    >
                      <FamilyIcon familyId={f.id} category={f.category} size={48} />
                      <span style={styles.tileLabel}>{f.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {activeFamily && (
        <ParamsDialog
          key={activeFamily.id}
          family={activeFamily}
          busy={busy}
          error={error}
          onCancel={closeDialog}
          onPlace={handlePlace}
        />
      )}
    </div>
  )
}

// ---------- Styles ----------

const styles = {
  panel: {
    width: 280,
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    background: C.bg,
    color: C.text,
    borderRight: `1px solid ${C.border}`,
    fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
    fontSize: 13,
    boxSizing: 'border-box',
  },
  panelFloating: {
    position: 'fixed',
    top: 80,
    left: 16,
    height: 'calc(100vh - 120px)',
    border: `1px solid ${C.border}`,
    borderRadius: 6,
    boxShadow: '0 8px 28px rgba(0,0,0,0.5)',
    zIndex: 900,
  },
  header: {
    padding: '10px 12px',
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: C.dim,
    borderBottom: `1px solid ${C.border}`,
  },
  searchWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    margin: 10,
    padding: '6px 8px',
    background: C.bg2,
    border: `1px solid ${C.border}`,
    borderRadius: 4,
  },
  search: {
    flex: 1,
    minWidth: 0,
    background: 'transparent',
    border: 'none',
    outline: 'none',
    color: C.text,
    fontSize: 13,
  },
  clearBtn: {
    background: 'none',
    border: 'none',
    color: C.dim,
    cursor: 'pointer',
    fontSize: 16,
    lineHeight: 1,
    padding: 0,
  },
  list: { flex: 1, overflowY: 'auto', paddingBottom: 12 },
  catHeader: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 12px',
    background: C.bg2,
    border: 'none',
    borderTop: `1px solid ${C.border}`,
    borderBottom: `1px solid ${C.border}`,
    color: C.text,
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 8,
    padding: 10,
  },
  tile: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 6,
    padding: '8px 4px',
    background: C.bg2,
    border: `1px solid ${C.border}`,
    borderRadius: 4,
    color: C.text,
    cursor: 'pointer',
    transition: 'border-color 100ms',
  },
  tileLabel: {
    fontSize: 11,
    lineHeight: 1.25,
    textAlign: 'center',
    color: C.text,
    wordBreak: 'break-word',
  },
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0,0,0,0.6)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2000,
  },
  dialog: {
    width: 380,
    maxWidth: '92vw',
    maxHeight: '90vh',
    overflowY: 'auto',
    background: C.bg,
    border: `1px solid ${C.border}`,
    borderRadius: 6,
    boxShadow: '0 16px 48px rgba(0,0,0,0.6)',
    color: C.text,
  },
  dialogHeader: {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    padding: '12px 16px',
    borderBottom: `1px solid ${C.border}`,
  },
  preview: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    height: 130,
    margin: 16,
    background: C.bg3,
    border: `1px dashed ${C.border}`,
    borderRadius: 4,
  },
  fields: { padding: '0 16px', display: 'flex', flexDirection: 'column', gap: 10 },
  fieldRow: { display: 'flex', alignItems: 'center', gap: 10 },
  fieldLabel: { width: 100, fontSize: 12, color: C.dim, textTransform: 'capitalize' },
  input: {
    flex: 1,
    minWidth: 0,
    padding: '6px 8px',
    background: C.bg2,
    border: `1px solid ${C.border}`,
    borderRadius: 4,
    color: C.text,
    fontSize: 13,
    outline: 'none',
  },
  unit: { width: 24, fontSize: 11, color: C.dim },
  error: {
    margin: '12px 16px 0',
    padding: '8px 10px',
    background: 'rgba(239,68,68,0.12)',
    border: `1px solid ${C.danger}`,
    borderRadius: 4,
    color: '#fca5a5',
    fontSize: 12,
  },
  dialogFooter: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 8,
    padding: 16,
  },
  btnSecondary: {
    padding: '6px 16px',
    background: 'transparent',
    border: `1px solid ${C.border}`,
    borderRadius: 4,
    color: C.text,
    cursor: 'pointer',
    fontSize: 13,
  },
  btnPrimary: {
    padding: '6px 18px',
    background: C.accent,
    border: `1px solid ${C.accentDim}`,
    borderRadius: 4,
    color: '#1a1d23',
    fontWeight: 600,
    cursor: 'pointer',
    fontSize: 13,
  },
}
