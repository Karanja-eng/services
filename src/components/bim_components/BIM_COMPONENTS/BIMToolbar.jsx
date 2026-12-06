// /src/bim/BIMToolbar.jsx
// ArchiCAD-style vertical tool palette wired to MLightCAD + BIMCore.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MousePointer2, Square, LayoutGrid, Columns, Minus, DoorOpen, Maximize2,
  ArrowUp, Home, Scissors, ArrowRight, Ruler, Type
} from 'lucide-react';

const GEOMETRIC_TOOLS = [
  { id: 'select', label: 'Select',   icon: MousePointer2, cursor: 'default' },
  { id: 'wall',   label: 'Wall',     icon: Square,        layer: 'WALL',   type: 'wall' },
  { id: 'slab',   label: 'Slab/Floor', icon: LayoutGrid,  layer: 'SLAB',   type: 'slab' },
  { id: 'column', label: 'Column',   icon: Columns,       layer: 'COLUMN', type: 'column' },
  { id: 'beam',   label: 'Beam',     icon: Minus,         layer: 'BEAM',   type: 'beam' },
  { id: 'door',   label: 'Door',     icon: DoorOpen,      layer: 'DOOR',   type: 'door' },
  { id: 'window', label: 'Window',   icon: Maximize2,     layer: 'WINDOW', type: 'window' },
  { id: 'stair',  label: 'Stair',    icon: ArrowUp,       layer: 'STAIR',  type: 'stair' },
  { id: 'roof',   label: 'Roof',     icon: Home,          layer: 'ROOF',   type: 'roof' }
];

const ANNOTATION_TOOLS = [
  { id: 'section',   label: 'Section Marker',   icon: Scissors },
  { id: 'elevation', label: 'Elevation Marker', icon: ArrowRight },
  { id: 'dimension', label: 'Dimension',        icon: Ruler },
  { id: 'text',      label: 'Text',             icon: Type }
];

const STYLES = {
  bar: {
    width: 48, background: '#111318', display: 'flex', flexDirection: 'column',
    alignItems: 'center', padding: '6px 0', gap: 2, height: '100%',
    boxSizing: 'border-box', userSelect: 'none', flexShrink: 0
  },
  select: {
    width: 42, fontSize: 10, background: '#1c1f27', color: '#e5e7eb',
    border: '1px solid #2a2e38', borderRadius: 4, padding: '3px 1px',
    marginBottom: 6, outline: 'none'
  },
  btn: (active) => ({
    width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: active ? '#3b82f6' : 'transparent', color: active ? '#fff' : '#9ca3af',
    border: 'none', borderRadius: 6, cursor: 'pointer', padding: 0, transition: 'background 0.12s'
  }),
  separator: { width: 28, height: 1, background: '#2a2e38', margin: '6px 0' },
  spacer: { flex: 1 }
};

function listStoreys(bimCore) {
  const s = bimCore?.storeys;
  if (!s) return [];
  if (s instanceof Map) return [...s.values()];
  return Array.isArray(s) ? s : Object.values(s);
}

export default function BIMToolbar({ mlight, bimCore, onSectionCreated, onElevationCreated }) {
  const [activeTool, setActiveTool] = useState('select');
  const [storeys, setStoreys] = useState(() => listStoreys(bimCore));
  const [activeStorey, setActiveStorey] = useState(() => bimCore?.getActiveStorey?.() ?? '');
  const pendingMarker = useRef(null); // 'section' | 'elevation' | null

  // Keep storey list / active storey in sync with BIMCore
  useEffect(() => {
    if (!bimCore) return undefined;
    const refresh = () => {
      setStoreys(listStoreys(bimCore));
      setActiveStorey(bimCore.getActiveStorey?.() ?? '');
    };
    const events = ['storey:added', 'storey:updated', 'storey:removed', 'storey:changed'];
    events.forEach(e => bimCore.on?.(e, refresh));
    refresh();
    return () => events.forEach(e => bimCore.off?.(e, refresh));
  }, [bimCore]);

  // Section / elevation markers: finalise when the user finishes drawing the marker entity
  useEffect(() => {
    if (!mlight) return undefined;
    const handler = (entity) => {
      const kind = pendingMarker.current;
      if (!kind || entity?._fromBIMCore) return;

      const view = {
        id: crypto.randomUUID(),
        type: kind,
        name: `${kind === 'section' ? 'Section' : 'Elevation'} ${Date.now().toString(36).slice(-4).toUpperCase()}`,
        storey: bimCore?.getActiveStorey?.(),
        entityId: entity.id,
        geometry: entity.vertices ?? (entity.start && entity.end ? [entity.start, entity.end] : [])
      };

      // Prefer a dedicated BIMCore API if present, then notify the host app (ProjectNavigator)
      if (bimCore?.addView) bimCore.addView(view);
      else bimCore?.emit?.('view:added', view);

      if (kind === 'section') onSectionCreated?.(view);
      else onElevationCreated?.(view);

      pendingMarker.current = null;
      setActiveTool('select');
      mlight.setTool('select');
    };
    mlight.on('entity:created', handler);
    return () => mlight.off('entity:created', handler);
  }, [mlight, bimCore, onSectionCreated, onElevationCreated]);

  const selectTool = useCallback((tool) => {
    if (!mlight) return;
    setActiveTool(tool.id);
    pendingMarker.current = null;

    switch (tool.id) {
      case 'select':
        mlight.setTool('select');
        break;
      case 'column':
        mlight.setLayer('COLUMN');
        mlight.setTool('rectangle');
        break;
      case 'section':
        mlight.setLayer('SECTION-MARK');
        pendingMarker.current = 'section';
        mlight.setTool('line');
        break;
      case 'elevation':
        mlight.setLayer('ELEVATION-MARK');
        pendingMarker.current = 'elevation';
        mlight.setTool('arrow');
        break;
      case 'dimension':
        mlight.setLayer('DIMENSION');
        mlight.setTool('dimension');
        break;
      case 'text':
        mlight.setLayer('TEXT');
        mlight.setTool('text');
        break;
      default:
        // wall, slab, beam, door, window, stair, roof
        if (tool.layer) mlight.setLayer(tool.layer);
        mlight.setTool('polyline');
    }
  }, [mlight]);

  const onStoreyChange = (e) => {
    const id = e.target.value;
    setActiveStorey(id);
    bimCore?.setActiveStorey?.(id);
  };

  const renderTool = (tool) => {
    const Icon = tool.icon;
    const active = activeTool === tool.id;
    return (
      <button
        key={tool.id}
        type="button"
        title={tool.label}
        aria-label={tool.label}
        aria-pressed={active}
        style={STYLES.btn(active)}
        onClick={() => selectTool(tool)}
        onMouseEnter={(e) => { if (!active) e.currentTarget.style.background = '#1f2330'; }}
        onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = 'transparent'; }}
      >
        <Icon size={20} strokeWidth={1.8} />
      </button>
    );
  };

  return (
    <div style={STYLES.bar} role="toolbar" aria-orientation="vertical" aria-label="BIM tools">
      <select
        style={STYLES.select}
        value={activeStorey}
        onChange={onStoreyChange}
        title="Active storey"
        aria-label="Active storey"
      >
        {storeys.length === 0 && <option value="">--</option>}
        {storeys.map(s => (
          <option key={s.id ?? s.name} value={s.id ?? s.name}>{s.name ?? s.id}</option>
        ))}
      </select>

      {GEOMETRIC_TOOLS.map(renderTool)}
      <div style={STYLES.separator} />
      {ANNOTATION_TOOLS.map(renderTool)}
      <div style={STYLES.spacer} />
    </div>
  );
}
