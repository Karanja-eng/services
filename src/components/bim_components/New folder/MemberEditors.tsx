import { Fragment, useCallback, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { BIMStoreAPI, BIMModel, BIMElement, WallElement, BeamElement, ColumnElement, SlabElement, FinishLayer, Vec2 } from './bim-contract';
import { getMaterialDef } from './materials';
import {
  type Result, type Member, type MemberWarning, type OpeningSpec, analyzeWall, analyzeBeam, analyzeColumn, analyzeSlab, isMember,
  setWallThickness, setWallHeight, setWallFunction, setWallJustification, setWallCoreMaterial, addFinish, removeFinish, moveFinish, updateFinish,
  applyWallPreset, WALL_PRESETS, editBeam, editColumn, editSlab, setSlabSpanDirection, addSlabOpening, removeSlabOpening, resizeSlabOpening,
  openingSpecOf, beamProfile, columnProfile, getMemberTypes, saveMemberType, renameMemberType, deleteMemberType, applyMemberType, wallTotalThickness,
} from './member-model';

const CSS = `.me{--me-bg:#fff;--me-fg:#1b1f24;--me-mut:#5b6470;--me-bd:#d0d6de;--me-acc:#1769e0;--me-warn:#a65400;--me-err:#c62828;font:13px/1.4 system-ui,sans-serif;color:var(--me-fg);background:var(--me-bg);display:grid;gap:10px;padding:10px;max-width:560px}
@media (prefers-color-scheme:dark){.me{--me-bg:#16191d;--me-fg:#e6e9ee;--me-mut:#9aa3ad;--me-bd:#3a424b;--me-acc:#5aa2ff;--me-warn:#ffb454;--me-err:#ff6b6b}}
.me h3,.me h4{margin:0;font-size:14px}.me h4{font-size:12px;color:var(--me-mut)}.me-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px}
.me-f{display:grid;gap:2px;font-size:12px;color:var(--me-mut)}.me-num{display:flex;align-items:center;gap:2px}.me-num input{width:100%;min-width:0}.me-num em{font-style:normal;font-size:11px}
.me input,.me select,.me button{font:inherit;color:var(--me-fg);background:var(--me-bg);border:1px solid var(--me-bd);border-radius:4px;padding:4px 6px;min-height:32px}
.me button{cursor:pointer;min-width:32px}.me button:disabled{opacity:.4;cursor:default}.me :focus-visible{outline:2px solid var(--me-acc);outline-offset:1px}
.me-svg{width:100%;max-height:180px;border:1px solid var(--me-bd);border-radius:4px}.me-svg text{font-size:9px;fill:var(--me-fg)}
.me-row{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:4px;border:1px solid var(--me-bd);border-radius:4px}.me-row.drag{opacity:.4}.me-row .me-f{flex:1 1 110px}
.me ul{margin:0;padding-left:16px}.me .warning{color:var(--me-warn)}.me .info{color:var(--me-mut)}.me-err{color:var(--me-err)}
.me dl{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;margin:0;font-size:12px}.me dt{color:var(--me-mut)}.me dd{margin:0}`;
const FN: WallElement['function'][] = ['load_bearing', 'partition', 'external', 'retaining', 'parapet'];
const UNIT = { mm: 1000, m: 1, '°': 180 / Math.PI } as const;
type Unit = keyof typeof UNIT;
export interface EditorProps<E> { store: BIMStoreAPI; el: E }

function useModel(store: BIMStoreAPI): BIMModel {
  const sub = useCallback((cb: () => void) => store.subscribe(() => cb()), [store]);
  const snap = () => `${store.getVersion()}|${store.getSelection().join(',')}`; useSyncExternalStore(sub, snap, snap);
  return store.getModel();
}
function useCur<E extends BIMElement>(store: BIMStoreAPI, el: E): E { const e = store.getElement(el.id); return e && e.kind === el.kind ? (e as E) : el; }
function useRun(store: BIMStoreAPI): { err: string | null; run: (r: Result) => void } {
  const [err, setErr] = useState<string | null>(null);
  const run = useCallback((r: Result) => { if (r.ok) { store.execute(r.command); setErr(null); } else setErr(r.error); }, [store]);
  return { err, run };
}
const col = (m: BIMModel, id: string): string => getMaterialDef(m, id)?.color ?? '#999';
const r4 = (v: number): string => String(Math.round(v * 1e4) / 1e4);

function Num({ label, value, onSet, unit = 'mm', step }: { label: string; value: number; onSet: (v: number) => void; unit?: Unit; step?: number }) {
  const k = UNIT[unit], st = step ?? (unit === 'mm' ? 0.005 : unit === 'm' ? 0.05 : Math.PI / 36), v = Number.isFinite(value) ? value : 0;
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => { if (draft === null) return; const n = Number(draft.replace(',', '.')); setDraft(null); if (draft.trim() && Number.isFinite(n)) onSet(n / k); };
  return (
    <label className="me-f"><span>{label}</span><span className="me-num">
      <button type="button" aria-label={`Decrease ${label}`} onClick={() => onSet(v - st)}>−</button>
      <input inputMode="decimal" aria-label={`${label} (${unit})`} value={draft ?? r4(v * k)} onChange={e => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setDraft(null); else if (e.key === 'ArrowUp') onSet(v + st); else if (e.key === 'ArrowDown') onSet(v - st); }} />
      <button type="button" aria-label={`Increase ${label}`} onClick={() => onSet(v + st)}>+</button><em>{unit}</em></span></label>);
}
function Sel<T extends string>({ label, value, options, onSet }: { label: string; value: T; options: readonly T[]; onSet: (v: T) => void }) {
  return (<label className="me-f"><span>{label}</span><select value={value} onChange={e => { const o = options.find(x => x === e.target.value); if (o !== undefined) onSet(o); }}>
    {options.map(o => <option key={o} value={o}>{o.replace(/_/g, ' ')}</option>)}</select></label>);
}
function Shell({ title, err, a, svg, children }: { title: string; err: string | null; a: { warnings: MemberWarning[]; derived: Record<string, number> }; svg: ReactNode; children: ReactNode }) {
  return (<section className="me" aria-label={title}><style>{CSS}</style><h3>{title}</h3>{svg}{children}
    {err && <p className="me-err" role="alert">{err}</p>}
    {a.warnings.length > 0 && <ul aria-live="polite" aria-label="Warnings">{a.warnings.map((w, i) => <li key={i} className={w.severity}>{w.message}</li>)}</ul>}
    <dl>{Object.entries(a.derived).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{r4(v)}</dd></Fragment>)}</dl></section>);
}
function fit(pts: Vec2[], W: number, H: number, flipY: boolean): (p: Vec2) => Vec2 {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
  const s = Math.min((W - 20) / Math.max(x1 - x0, 1e-6), (H - 20) / Math.max(y1 - y0, 1e-6)), ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2;
  return p => ({ x: ox + (p.x - x0) * s, y: flipY ? H - oy - (p.y - y0) * s : oy + (p.y - y0) * s });
}
const ring = (pts: Vec2[], f: (p: Vec2) => Vec2): string => pts.map((p, i) => { const q = f(p); return `${i ? 'L' : 'M'}${q.x.toFixed(2)} ${q.y.toFixed(2)}`; }).join('') + 'Z';
function Profile({ pts, fill, label, flipY, dims }: { pts: Vec2[]; fill: string; label: string; flipY: boolean; dims: string }) {
  if (pts.length < 3 || !pts.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  const f = fit(pts, 200, 140, flipY);
  return <svg className="me-svg" viewBox="0 0 200 160" role="img" aria-label={label}><path d={ring(pts, f)} fill={fill} stroke="currentColor" /><text x={100} y={155} textAnchor="middle">{dims}</text></svg>;
}

function WallSection({ w, m }: { w: WallElement; m: BIMModel }) {
  const L = w.finishes.filter(f => f.side === 'left').reverse(), R = w.finishes.filter(f => f.side === 'right');
  const layers = [...L.map(f => ({ mat: f.material, t: f.thickness, core: false })), { mat: w.material, t: w.thickness, core: true }, ...R.map(f => ({ mat: f.material, t: f.thickness, core: false }))];
  const tot = wallTotalThickness(w) || 1, k = 180 / tot; let x = 10;
  return (<svg className="me-svg" viewBox="0 0 200 95" role="img" aria-label={`Wall section, total ${Math.round(tot * 1000)} mm`}>
    <text x={10} y={9}>L</text><text x={190} y={9} textAnchor="end">R</text>
    {layers.map((l, i) => { const wd = Math.max(0, l.t * k), g = (<g key={i}><rect x={x} y={14} width={wd} height={60} fill={col(m, l.mat)} stroke="currentColor" strokeWidth={l.core ? 1.2 : 0.4}><title>{`${l.mat} ${Math.round(l.t * 1000)} mm`}</title></rect>
      {wd > 14 && <text x={x + wd / 2} y={86} textAnchor="middle">{Math.round(l.t * 1000)}</text>}</g>); x += wd; return g; })}</svg>);
}

export function WallEditor(p: EditorProps<WallElement>) {
  const m = useModel(p.store), w = useCur(p.store, p.el), { err, run } = useRun(p.store), mats = Object.keys(m.materials).sort();
  const [drag, setDrag] = useState<number | null>(null);
  const layer = (f: FinishLayer, i: number) => (
    <div key={i} className={`me-row${drag === i ? ' drag' : ''}`} draggable onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)} onDragOver={e => e.preventDefault()}
      onDrop={e => { e.preventDefault(); if (drag !== null && drag !== i) run(moveFinish(w, drag, i)); setDrag(null); }} aria-label={`Layer ${i + 1}`}>
      <span aria-hidden>⠿</span>
      <Sel label="Side" value={f.side} options={['left', 'right'] as const} onSet={v => run(updateFinish(w, i, { side: v }))} />
      <Sel label="Material" value={f.material} options={mats.includes(f.material) ? mats : [f.material, ...mats]} onSet={v => run(updateFinish(w, i, { material: v }))} />
      <Num label="Thickness" value={f.thickness} step={0.001} onSet={v => run(updateFinish(w, i, { thickness: v }))} />
      <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => run(moveFinish(w, i, i - 1))}>↑</button>
      <button type="button" aria-label="Move down" disabled={i === w.finishes.length - 1} onClick={() => run(moveFinish(w, i, i + 1))}>↓</button>
      <button type="button" aria-label="Remove layer" onClick={() => run(removeFinish(w, i))}>✕</button></div>);
  return (<Shell title={`Wall ${w.name}`} err={err} a={analyzeWall(w, m)} svg={<WallSection w={w} m={m} />}>
    <label className="me-f"><span>Preset</span><select value="" onChange={e => e.target.value && run(applyWallPreset(w, e.target.value))}>
      <option value="">Apply preset…</option>{WALL_PRESETS.map(x => <option key={x.name}>{x.name}</option>)}</select></label>
    <div className="me-grid">
      <Num label="Core thickness" value={w.thickness} onSet={v => run(setWallThickness(w, v))} />
      <Num label="Height" value={w.height} step={0.05} onSet={v => run(setWallHeight(w, v))} />
      <Sel label="Function" value={w.function} options={FN} onSet={v => run(setWallFunction(w, v))} />
      <Sel label="Justification" value={w.justification} options={['center', 'left', 'right'] as const} onSet={v => run(setWallJustification(w, v))} />
      <Sel label="Core material" value={w.material} options={mats.includes(w.material) ? mats : [w.material, ...mats]} onSet={v => run(setWallCoreMaterial(w, v))} />
    </div>
    <h4>Finish layers (core → outward) · total {Math.round(wallTotalThickness(w) * 1000)} mm</h4>
    {w.finishes.map(layer)}
    <div className="me-row"><button type="button" onClick={() => run(addFinish(w, { side: 'left', material: 'plaster', thickness: 0.015 }))}>+ Left layer</button>
      <button type="button" onClick={() => run(addFinish(w, { side: 'right', material: 'plaster', thickness: 0.015 }))}>+ Right layer</button></div>
    <TypeLibrary store={p.store} el={w} run={run} />
  </Shell>);
}

export function BeamEditor(p: EditorProps<BeamElement>) {
  const m = useModel(p.store), b = useCur(p.store, p.el), { err, run } = useRun(p.store), a = analyzeBeam(b, m), mats = Object.keys(m.materials).sort();
  const set = (q: Partial<BeamElement>) => run(editBeam(b, q));
  return (<Shell title={`Beam ${b.name}`} err={err} a={a} svg={<Profile pts={beamProfile(b)} fill={col(m, b.material)} flipY={false} label={`Beam ${b.profile} profile`} dims={`${Math.round(b.width * 1000)} × ${Math.round(b.depth * 1000)} · span ${a.derived.span.toFixed(2)} m @ ${Math.round((a.derived.spanDirection * 180) / Math.PI)}°`} />}>
    <div className="me-grid">
      <Sel label="Profile" value={b.profile} options={['rect', 'T', 'I'] as const} onSet={v => set({ profile: v })} />
      <Num label="Width" value={b.width} onSet={v => set({ width: v })} /><Num label="Depth" value={b.depth} onSet={v => set({ depth: v })} />
      {b.profile !== 'rect' && <><Num label="Flange width" value={b.flangeWidth} onSet={v => set({ flangeWidth: v })} /><Num label="Flange thk" value={b.flangeThickness} onSet={v => set({ flangeThickness: v })} /><Num label="Web thk" value={b.webThickness} onSet={v => set({ webThickness: v })} /></>}
      <Sel label="Material" value={b.material} options={mats.includes(b.material) ? mats : [b.material, ...mats]} onSet={v => set({ material: v })} />
      <Num label="Top Z" unit="m" value={b.topZ} onSet={v => set({ topZ: v })} />
    </div><TypeLibrary store={p.store} el={b} run={run} /></Shell>);
}

export function ColumnEditor(p: EditorProps<ColumnElement>) {
  const m = useModel(p.store), c = useCur(p.store, p.el), { err, run } = useRun(p.store), mats = Object.keys(m.materials).sort();
  const set = (q: Partial<ColumnElement>) => run(editColumn(c, q)), circ = c.shape === 'circle';
  return (<Shell title={`Column ${c.name}`} err={err} a={analyzeColumn(c, m)} svg={<Profile pts={columnProfile(c)} fill={col(m, c.material)} flipY label={`Column ${c.shape} plan`} dims={circ ? `Ø${Math.round(c.width * 1000)}` : `${Math.round(c.width * 1000)} × ${Math.round(c.depth * 1000)}`} />}>
    <div className="me-grid">
      <Sel label="Shape" value={c.shape} options={['rect', 'circle', 'L', 'T'] as const} onSet={v => set({ shape: v })} />
      <Num label={circ ? 'Diameter' : 'Width'} value={c.width} onSet={v => set({ width: v })} />
      {!circ && <Num label="Depth" value={c.depth} onSet={v => set({ depth: v })} />}
      {(c.shape === 'L' || c.shape === 'T') && <><Num label="Web thk" value={c.webThickness} onSet={v => set({ webThickness: v })} /><Num label="Flange thk" value={c.flangeThickness} onSet={v => set({ flangeThickness: v })} /></>}
      <Num label="Height" value={c.height} step={0.05} onSet={v => set({ height: v })} />
      <Num label="Rotation" unit="°" value={c.rotation} onSet={v => set({ rotation: v })} />
      <Sel label="Material" value={c.material} options={mats.includes(c.material) ? mats : [c.material, ...mats]} onSet={v => set({ material: v })} />
    </div><TypeLibrary store={p.store} el={c} run={run} /></Shell>);
}

function SlabSvg({ s, m }: { s: SlabElement; m: BIMModel }) {
  if (s.boundary.length < 3) return null;
  const f = fit(s.boundary, 200, 120, true), xs = s.boundary.map(f), cx = xs.reduce((a, q) => a + q.x, 0) / xs.length, cy = xs.reduce((a, q) => a + q.y, 0) / xs.length;
  const dx = Math.cos(s.spanDirection) * 30, dy = -Math.sin(s.spanDirection) * 30, th = Math.max(2, Math.min(30, s.thickness * 100));
  return (<svg className="me-svg" viewBox="0 0 200 170" role="img" aria-label={`Slab plan and ${Math.round(s.thickness * 1000)} mm section`}>
    <path d={ring(s.boundary, f) + s.holes.map(h => ring(h, f)).join('')} fillRule="evenodd" fill={col(m, s.material)} stroke="currentColor" />
    <line x1={cx - dx} y1={cy - dy} x2={cx + dx} y2={cy + dy} stroke="currentColor" strokeWidth={2} markerEnd="url(#me-ar)" />
    <defs><marker id="me-ar" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L6 3L0 6Z" fill="currentColor" /></marker></defs>
    <rect x={10} y={135} width={180} height={th} fill={col(m, s.material)} stroke="currentColor" /><text x={100} y={168} textAnchor="middle">{`${Math.round(s.thickness * 1000)} mm ${s.slabType}`}</text></svg>);
}
function OpeningRow({ s, i, run }: { s: SlabElement; i: number; run: (r: Result) => void }) {
  const o = openingSpecOf(s.holes[i]), set = (q: Partial<OpeningSpec>) => run(resizeSlabOpening(s, i, { ...o, ...q, center: { ...o.center, ...q.center } }));
  return (<div className="me-row" aria-label={`Opening ${i + 1}`}><span>{o.shape} {i + 1}</span>
    <Num label="X" unit="m" value={o.center.x} onSet={x => set({ center: { x, y: o.center.y } })} /><Num label="Y" unit="m" value={o.center.y} onSet={y => set({ center: { x: o.center.x, y } })} />
    <Num label={o.shape === 'circle' ? 'Diameter' : 'Width'} value={o.width} step={0.05} onSet={v => set(o.shape === 'circle' ? { width: v, height: v } : { width: v })} />
    {o.shape === 'rect' && <Num label="Height" value={o.height} step={0.05} onSet={v => set({ height: v })} />}
    <button type="button" aria-label={`Remove opening ${i + 1}`} onClick={() => run(removeSlabOpening(s, i))}>✕</button></div>);
}
export function SlabEditor(p: EditorProps<SlabElement>) {
  const m = useModel(p.store), s = useCur(p.store, p.el), { err, run } = useRun(p.store), a = analyzeSlab(s, m), mats = Object.keys(m.materials).sort();
  const auto = s.props.spanAuto !== false, c = s.boundary.length ? openingSpecOf(s.boundary).center : { x: 0, y: 0 };
  const [nw, setNw] = useState<OpeningSpec>({ shape: 'rect', center: c, width: 0.6, height: 0.6 });
  return (<Shell title={`Slab ${s.name}`} err={err} a={a} svg={<SlabSvg s={s} m={m} />}>
    <div className="me-grid">
      <Num label="Thickness" value={s.thickness} onSet={v => run(editSlab(s, { thickness: v }))} />
      <Sel label="Type" value={s.slabType} options={['floor', 'roof', 'foundation', 'landing'] as const} onSet={v => run(editSlab(s, { slabType: v }))} />
      <Sel label="Material" value={s.material} options={mats.includes(s.material) ? mats : [s.material, ...mats]} onSet={v => run(editSlab(s, { material: v }))} />
      <label className="me-f"><span>Span direction</span><span><input type="checkbox" checked={auto} onChange={e => run(setSlabSpanDirection(s, e.target.checked ? null : s.spanDirection))} /> auto (short span)</span></label>
      {!auto && <Num label="Span angle" unit="°" value={s.spanDirection} onSet={v => run(setSlabSpanDirection(s, v))} />}
    </div>
    <h4>Openings</h4>{s.holes.map((_, i) => <OpeningRow key={i} s={s} i={i} run={run} />)}
    <div className="me-row"><Sel label="Shape" value={nw.shape} options={['rect', 'circle'] as const} onSet={v => setNw({ ...nw, shape: v })} />
      <Num label="X" unit="m" value={nw.center.x} onSet={x => setNw({ ...nw, center: { ...nw.center, x } })} /><Num label="Y" unit="m" value={nw.center.y} onSet={y => setNw({ ...nw, center: { ...nw.center, y } })} />
      <Num label="Size" value={nw.width} step={0.05} onSet={v => setNw({ ...nw, width: v, height: v })} />
      <button type="button" onClick={() => run(addSlabOpening(s, nw))}>+ Opening</button></div>
    <TypeLibrary store={p.store} el={s} run={run} /></Shell>);
}

function TypeLibrary({ store, el, run }: { store: BIMStoreAPI; el: Member; run: (r: Result) => void }) {
  const m = store.getModel(), types = getMemberTypes(m).filter(t => t.kind === el.kind), [name, setName] = useState(''), [edit, setEdit] = useState<Record<string, string>>({});
  return (<><h4>{el.kind} types</h4>
    {types.map(t => (<div key={t.id} className="me-row">
      <input aria-label={`Type name ${t.name}`} value={edit[t.id] ?? t.name} onChange={e => setEdit({ ...edit, [t.id]: e.target.value })}
        onBlur={() => { const n = edit[t.id]; if (n !== undefined && n !== t.name) run(renameMemberType(store.getModel(), t.id, n)); setEdit(({ [t.id]: _, ...r }) => r); }} />
      <button type="button" onClick={() => run(applyMemberType(store.getModel(), t.id, store.getSelection().length ? store.getSelection() : [el.id]))}>Apply to selection</button>
      <button type="button" aria-label={`Delete type ${t.name}`} onClick={() => run(deleteMemberType(store.getModel(), t.id))}>✕</button></div>))}
    <div className="me-row"><input aria-label="New type name" placeholder="Type name" value={name} onChange={e => setName(e.target.value)} />
      <button type="button" disabled={!name.trim()} onClick={() => { run(saveMemberType(store.getModel(), el, name)); setName(''); }}>Save as type</button></div></>);
}

export function MemberEditorPanel({ store }: { store: BIMStoreAPI }) {
  useModel(store);
  const sel = store.getSelection(), el = sel.map(id => store.getElement(id)).find(isMember);
  if (!el) return <section className="me" aria-label="Member editor"><style>{CSS}</style><p>Select a wall, beam, column or slab.</p></section>;
  const extra = sel.length > 1 ? <p className="info">{sel.length} selected — editing {el.name || el.id}; types apply to all matching.</p> : null;
  const ed = el.kind === 'wall' ? <WallEditor key={el.id} store={store} el={el} /> : el.kind === 'beam' ? <BeamEditor key={el.id} store={store} el={el} />
    : el.kind === 'column' ? <ColumnEditor key={el.id} store={store} el={el} /> : <SlabEditor key={el.id} store={store} el={el} />;
  return <div>{extra}{ed}</div>;
}
