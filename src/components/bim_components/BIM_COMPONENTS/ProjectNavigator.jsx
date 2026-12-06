import React, { useEffect, useState } from 'react';
import { useBIMEvent, DEFAULT_STOREY_HEIGHT } from './BIMCore';

const ACCENT = '#3b82f6';

const NAV_EVENTS = [
  'view:added', 'view:removed', 'view:updated', 'view:activated',
  'view:opened', 'view:closed', 'element:added', 'element:removed',
  'storey:added', 'storey:removed', 'project:reset',
];

const GROUPS = [
  { key: 'floors', icon: '📐', label: 'Floors' },
  { key: 'sections', icon: '✂️', label: 'Sections', types: ['section'] },
  { key: 'elevations', icon: '↗️', label: 'Elevations', types: ['elevation', 'interior_elevation'] },
  { key: '3d', icon: '🧊', label: '3D Views', types: ['3d'] },
  { key: 'details', icon: '🔍', label: 'Details', types: ['detail'] },
  { key: 'layouts', icon: '📋', label: 'Layouts', types: [] },
];

const DELETABLE = ['section', 'elevation', 'interior_elevation', 'detail'];
const FACES = { N: 'North', S: 'South', E: 'East', W: 'West' };
const ORIENTATIONS = {
  'Looking North': { x: 0, y: 1, z: 0 },
  'Looking South': { x: 0, y: -1, z: 0 },
  'Looking East': { x: 1, y: 0, z: 0 },
  'Looking West': { x: -1, y: 0, z: 0 },
};

const css = `
.pn-root { width:240px; min-width:240px; height:100%; background:#1a1d23; color:#d1d5db;
  font:13px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; display:flex; flex-direction:column;
  border-right:1px solid #262b34; user-select:none; box-sizing:border-box; }
.pn-head { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px 12px;
  border-bottom:1px solid #262b34; }
.pn-title { font-weight:600; color:#f3f4f6; font-size:13px; }
.pn-new { background:${ACCENT}; color:#fff; border:0; border-radius:5px; padding:5px 9px; font:inherit;
  font-weight:600; cursor:pointer; }
.pn-new:hover { background:#2563eb; }
.pn-tree { flex:1; overflow-y:auto; padding:6px 0 16px; }
.pn-row { display:flex; align-items:center; gap:6px; height:26px; padding-right:10px; cursor:pointer;
  border-left:2px solid transparent; white-space:nowrap; }
.pn-row:hover { background:#232832; }
.pn-row.pn-active { background:${ACCENT}26; border-left-color:${ACCENT}; color:#fff; }
.pn-row.pn-group { font-weight:600; color:#e5e7eb; }
.pn-caret { width:10px; color:#6b7280; font-size:9px; flex:none; text-align:center; }
.pn-label { overflow:hidden; text-overflow:ellipsis; flex:1; min-width:0; }
.pn-badge { color:#6b7280; font-size:11px; }
.pn-empty { color:#4b5563; font-style:italic; padding:2px 0 2px 38px; font-size:12px; }
.pn-input { flex:1; min-width:0; background:#0f1115; color:#fff; border:1px solid ${ACCENT};
  border-radius:3px; padding:1px 5px; font:inherit; outline:none; }
.pn-menu { position:fixed; z-index:1000; min-width:170px; background:#20242c; border:1px solid #333a47;
  border-radius:6px; padding:4px; box-shadow:0 8px 24px rgba(0,0,0,.45); }
.pn-menu button { display:block; width:100%; text-align:left; background:none; border:0; color:#e5e7eb;
  padding:6px 10px; border-radius:4px; font:inherit; cursor:pointer; }
.pn-menu button:hover { background:${ACCENT}; color:#fff; }
.pn-menu button.pn-danger:hover { background:#dc2626; }
.pn-overlay { position:fixed; inset:0; z-index:1100; background:rgba(0,0,0,.55); display:flex;
  align-items:center; justify-content:center; }
.pn-modal { width:360px; max-width:calc(100vw - 32px); background:#1f232b; color:#e5e7eb; border:1px solid #333a47;
  border-radius:10px; padding:18px; box-shadow:0 20px 50px rgba(0,0,0,.5); font:13px/1.4 system-ui,sans-serif; }
.pn-modal h3 { margin:0 0 14px; font-size:15px; color:#fff; }
.pn-types { display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-bottom:14px; }
.pn-type { background:#161920; color:#9ca3af; border:1px solid #2d333f; border-radius:6px; padding:8px;
  cursor:pointer; font:inherit; }
.pn-type.pn-on { border-color:${ACCENT}; color:#fff; background:${ACCENT}22; }
.pn-field { display:block; margin-bottom:10px; }
.pn-field span { display:block; color:#9ca3af; margin-bottom:4px; font-size:12px; }
.pn-field input, .pn-field select { width:100%; box-sizing:border-box; background:#0f1115; color:#fff;
  border:1px solid #2d333f; border-radius:5px; padding:7px 8px; font:inherit; outline:none; }
.pn-field input:focus, .pn-field select:focus { border-color:${ACCENT}; }
.pn-actions { display:flex; justify-content:flex-end; gap:8px; margin-top:16px; }
.pn-actions button { border-radius:6px; padding:7px 14px; font:inherit; cursor:pointer; border:1px solid #2d333f;
  background:#161920; color:#d1d5db; }
.pn-actions button.pn-primary { background:${ACCENT}; border-color:${ACCENT}; color:#fff; font-weight:600; }
`;

/* ───────────────────────────── helpers ───────────────────────────── */

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function addStoreyRelative(core, refName, dir) {
  const infos = core.storeys.map((n) => core.storeyData.get(n));
  if (!infos.length) return;
  const H = DEFAULT_STOREY_HEIGHT;
  const top = Math.max(...infos.map((i) => i.ceilingZ));
  const bottom = Math.min(...infos.map((i) => i.floorZ));
  const ref = refName ? core.storeyData.get(refName) : null;
  const clash = (z) => infos.some((i) => i.floorZ === z);

  let floorZ;
  let name;
  if (dir === 'above') {
    floorZ = ref ? ref.ceilingZ : top;
    if (clash(floorZ)) floorZ = top;
    name = `${ordinal(infos.filter((i) => i.floorZ > 0).length + 1)} Floor`;
  } else {
    floorZ = (ref ? ref.floorZ : bottom) - H;
    if (clash(floorZ)) floorZ = bottom - H;
    name = `Basement ${infos.filter((i) => i.floorZ < 0).length + 1}`;
  }
  const base = name;
  let i = 2;
  while (core.storeyData.has(name)) name = `${base} (${i++})`;
  core.addStorey(name, floorZ, floorZ + H);
}

function nextSectionLabel(core) {
  const taken = new Set(core.getViewsByType('section').map((v) => v.label));
  for (let i = 0; i < 26; i++) {
    const L = String.fromCharCode(65 + i);
    const label = `Section ${L}-${L}`;
    if (!taken.has(label)) return label;
  }
  return `Section ${taken.size + 1}`;
}

/* ───────────────────────────── row ───────────────────────────── */

function Row({
  depth = 0, label, icon, active, group, collapsed, badge, editing,
  onClick, onDoubleClick, onContextMenu, onToggle, onCommitRename, onCancelRename,
}) {
  const pad = 8 + depth * 14;
  return (
    <div
      className={`pn-row${active ? ' pn-active' : ''}${group ? ' pn-group' : ''}`}
      style={{ paddingLeft: pad }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      title={editing ? undefined : label}
    >
      {group ? (
        <span
          className="pn-caret"
          onClick={(e) => { e.stopPropagation(); onToggle?.(); }}
        >
          {collapsed ? '▶' : '▼'}
        </span>
      ) : (
        <span className="pn-caret" />
      )}
      {icon && <span aria-hidden>{icon}</span>}
      {editing ? (
        <input
          className="pn-input"
          defaultValue={label}
          autoFocus
          onFocus={(e) => e.target.select()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onBlur={(e) => onCommitRename?.(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onCommitRename?.(e.currentTarget.value);
            if (e.key === 'Escape') onCancelRename?.();
          }}
        />
      ) : (
        <span className="pn-label">{label}</span>
      )}
      {badge != null && !editing && <span className="pn-badge">{badge}</span>}
    </div>
  );
}

/* ─────────────────────────── new-view modal ─────────────────────────── */

const NEW_VIEW_TYPES = [
  { type: 'section', label: 'Section' },
  { type: 'elevation', label: 'Elevation' },
  { type: 'interior_elevation', label: 'Interior Elevation' },
  { type: 'detail', label: 'Detail' },
];

function NewViewModal({ core, onClose }) {
  const [type, setType] = useState('section');
  const [name, setName] = useState('');
  const [face, setFace] = useState('N');
  const [orient, setOrient] = useState('Looking North');
  const [offset, setOffset] = useState(0);
  const [depth, setDepth] = useState(5000);
  const [roomId, setRoomId] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = () => {
    let label = name.trim();
    let config = {};
    if (type === 'section') {
      const n = ORIENTATIONS[orient];
      const off = Number(offset) || 0;
      label = label || nextSectionLabel(core);
      config = {
        plane: {
          point: { x: Math.abs(n.x) * off, y: Math.abs(n.y) * off, z: 0 },
          normal: n,
        },
        depth: Math.max(0, Number(depth) || 0),
        direction: 'forward',
      };
    } else if (type === 'elevation') {
      label = label || `${FACES[face]} Elevation`;
      config = { face, bounds: null };
    } else if (type === 'interior_elevation') {
      label = label || `Interior Elevation ${core.getViewsByType('interior_elevation').length + 1}`;
      config = { roomId: roomId.trim() || null, face };
    } else {
      label = label || `Detail ${core.getViewsByType('detail').length + 1}`;
    }
    core.addView(core.createViewDef(type, label, config), { open: true, activate: true });
    onClose();
  };

  return (
    <div className="pn-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pn-modal" role="dialog" aria-label="New view">
        <h3>New view</h3>
        <div className="pn-types">
          {NEW_VIEW_TYPES.map((t) => (
            <button
              key={t.type}
              type="button"
              className={`pn-type${type === t.type ? ' pn-on' : ''}`}
              onClick={() => setType(t.type)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <label className="pn-field">
          <span>Name (optional)</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Auto-named if left empty" />
        </label>

        {type === 'section' && (
          <>
            <label className="pn-field">
              <span>Viewing direction</span>
              <select value={orient} onChange={(e) => setOrient(e.target.value)}>
                {Object.keys(ORIENTATIONS).map((o) => <option key={o}>{o}</option>)}
              </select>
            </label>
            <label className="pn-field">
              <span>Cut position along that axis (mm)</span>
              <input type="number" value={offset} onChange={(e) => setOffset(e.target.value)} />
            </label>
            <label className="pn-field">
              <span>Depth beyond the cut (mm)</span>
              <input type="number" min="0" value={depth} onChange={(e) => setDepth(e.target.value)} />
            </label>
          </>
        )}

        {(type === 'elevation' || type === 'interior_elevation') && (
          <label className="pn-field">
            <span>{type === 'elevation' ? 'Face' : 'Wall faced'}</span>
            <select value={face} onChange={(e) => setFace(e.target.value)}>
              {Object.entries(FACES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        )}

        {type === 'interior_elevation' && (
          <label className="pn-field">
            <span>Room element ID (optional)</span>
            <input value={roomId} onChange={(e) => setRoomId(e.target.value)} />
          </label>
        )}

        <div className="pn-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="pn-primary" onClick={submit}>Create view</button>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── navigator ───────────────────────────── */

export function ProjectNavigator() {
  const core = useBIMEvent(NAV_EVENTS);
  const [collapsed, setCollapsed] = useState({});
  const [menu, setMenu] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const [showModal, setShowModal] = useState(false);

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  const openMenu = (e, payload) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      ...payload,
      x: Math.min(e.clientX, window.innerWidth - 190),
      y: Math.min(e.clientY, window.innerHeight - 110),
    });
  };

  const toggle = (key) => setCollapsed((c) => ({ ...c, [key]: !c[key] }));

  const counts = {};
  core.elements.forEach((el) => { counts[el.storey] = (counts[el.storey] || 0) + 1; });

  const viewRow = (view, depth, extra = {}) => {
    const deletable = DELETABLE.includes(view.type);
    return (
      <Row
        key={view.id}
        depth={depth}
        label={view.label}
        active={core.activeViewId === view.id}
        editing={renamingId === view.id}
        onClick={() => core.setActiveView(view.id)}
        onDoubleClick={() => core.openView(view.id)}
        onContextMenu={deletable ? (e) => openMenu(e, { kind: 'view', view }) : undefined}
        onCommitRename={(value) => { core.renameView(view.id, value); setRenamingId(null); }}
        onCancelRename={() => setRenamingId(null)}
        {...extra}
      />
    );
  };

  const renderFloors = () => {
    const plans = core.getViewsByType('plan');
    const ordered = [
      ...core.storeys.map((s) => plans.find((p) => p.config.storey === s)).filter(Boolean),
      ...plans.filter((p) => !core.storeys.includes(p.config.storey)),
    ];
    return ordered.map((view) => viewRow(view, 2, {
      badge: counts[view.config.storey] || null,
      onContextMenu: (e) => openMenu(e, { kind: 'storey', storey: view.config.storey }),
    }));
  };

  const renderMenu = () => {
    if (!menu) return null;
    const items = [];
    if (menu.kind === 'view') {
      items.push({ label: 'Rename', run: () => setRenamingId(menu.view.id) });
      items.push({
        label: 'Delete',
        danger: true,
        run: () => {
          if (window.confirm(`Delete "${menu.view.label}"?`)) core.removeView(menu.view.id);
        },
      });
    } else {
      const ref = menu.kind === 'storey' ? menu.storey : null;
      items.push({ label: 'Add storey above', run: () => addStoreyRelative(core, ref, 'above') });
      items.push({ label: 'Add storey below', run: () => addStoreyRelative(core, ref, 'below') });
    }
    return (
      <div className="pn-menu" style={{ left: menu.x, top: menu.y }} role="menu" onClick={(e) => e.stopPropagation()}>
        {items.map((it) => (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            className={it.danger ? 'pn-danger' : undefined}
            onClick={() => { setMenu(null); it.run(); }}
          >
            {it.label}
          </button>
        ))}
      </div>
    );
  };

  return (
    <aside className="pn-root" aria-label="Project navigator">
      <style>{css}</style>
      <div className="pn-head">
        <span className="pn-title">Project</span>
        <button type="button" className="pn-new" onClick={() => setShowModal(true)}>+ New View</button>
      </div>

      <div className="pn-tree" role="tree">
        {GROUPS.map((g) => {
          const isFloors = g.key === 'floors';
          const children = isFloors
            ? null
            : core.views.filter((v) => g.types.includes(v.type));
          const isCollapsed = !!collapsed[g.key];
          return (
            <div key={g.key}>
              <Row
                group
                icon={g.icon}
                label={g.label}
                collapsed={isCollapsed}
                onToggle={() => toggle(g.key)}
                onClick={() => toggle(g.key)}
                onContextMenu={isFloors ? (e) => openMenu(e, { kind: 'floors' }) : undefined}
              />
              {!isCollapsed && (isFloors ? renderFloors() : (
                children.length
                  ? children.map((v) => viewRow(v, 2))
                  : <div className="pn-empty">None yet</div>
              ))}
            </div>
          );
        })}
      </div>

      {renderMenu()}
      {showModal && <NewViewModal core={core} onClose={() => setShowModal(false)} />}
    </aside>
  );
}

export default ProjectNavigator;
