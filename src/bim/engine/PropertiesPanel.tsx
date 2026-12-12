import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { BIMElement, BIMModel, BIMStoreAPI, PropValue } from './bim-contract';
import { getMaterialDef } from './materials';
import { ELEMENT_KINDS, commonFields, createEditSession, fieldState, fromDisplay, moveToStorey, parsePropValue, setCustomProp, toDisplay, unitLabel } from './property-schema';
import type { DisplayUnits, EditSession, PropertyField } from './property-schema';
import { elementQuantities, projectSummary } from './quantities';
import type { Quantity } from './quantities';

const CSS = `.fbp{--bg:#fff;--fg:#1b1f24;--mut:#667085;--bd:#d0d5dd;--ac:#2563eb;--er:#d92d20;--in:#f9fafb;font:13px/1.4 system-ui,sans-serif;background:var(--bg);color:var(--fg);border-left:1px solid var(--bd);width:320px;height:100%;overflow:auto;box-sizing:border-box;padding:8px 12px}
@media(prefers-color-scheme:dark){.fbp:not([data-theme=light]){--bg:#16181d;--fg:#e6e8eb;--mut:#98a2b3;--bd:#344054;--in:#1f2329;--ac:#60a5fa;--er:#f97066}}
.fbp[data-theme=dark]{--bg:#16181d;--fg:#e6e8eb;--mut:#98a2b3;--bd:#344054;--in:#1f2329;--ac:#60a5fa;--er:#f97066}
@media(max-width:767px){.fbp{position:fixed;left:0;right:0;bottom:0;width:auto;height:auto;max-height:55vh;border-left:0;border-top:1px solid var(--bd);border-radius:12px 12px 0 0;box-shadow:0 -4px 16px #0003;z-index:20}}
.fbp .h{display:flex;gap:8px;align-items:center;justify-content:space-between;margin:4px 0}.fbp .m{color:var(--mut)}
.fbp fieldset{border:0;border-top:1px solid var(--bd);margin:8px 0 0;padding:6px 0}.fbp legend{font-weight:600;color:var(--mut);padding:0 4px 0 0}
.fbp .r{display:grid;grid-template-columns:40% 1fr;gap:6px;align-items:center;margin:4px 0}
.fbp input,.fbp select,.fbp button{font:inherit;color:inherit;background:var(--in);border:1px solid var(--bd);border-radius:4px;padding:3px 6px;min-width:0}
.fbp :focus-visible{outline:2px solid var(--ac);outline-offset:1px}.fbp .u{display:flex;gap:4px;align-items:center}.fbp .u>input,.fbp .u>select{flex:1}
.fbp .e{color:var(--er);grid-column:1/-1;font-size:12px}.fbp .sw{display:flex;flex-wrap:wrap;gap:4px}.fbp .sw button{display:flex;gap:4px;align-items:center}
.fbp .sw button[aria-checked=true]{border-color:var(--ac);box-shadow:0 0 0 1px var(--ac)}.fbp .sw i{width:12px;height:12px;border-radius:2px;border:1px solid var(--bd);display:inline-block}
.fbp table{width:100%;border-collapse:collapse}.fbp th,.fbp td{padding:2px 0;border-bottom:1px solid var(--bd);font-weight:400;text-align:left}.fbp td{text-align:right}`;
const injectCss = (doc: Document) => {
  if (doc.getElementById('fbp-css')) return;
  const s = doc.createElement('style'); s.id = 'fbp-css'; s.textContent = CSS; doc.head.appendChild(s);
};
const fmtQ = (x: Quantity, u: DisplayUnits) => (x.unit === '' ? String(Math.round(x.value * 1000) / 1000) : `${toDisplay(x.value, x.unit, u)} ${unitLabel(x.unit, u)}`.trim());

export interface PropertiesPanelProps { store: BIMStoreAPI; units?: DisplayUnits; theme?: 'light' | 'dark' }
export function PropertiesPanel({ store, units = 'm', theme }: PropertiesPanelProps) {
  const subscribe = useCallback((cb: () => void) => store.subscribe(() => cb()), [store]);
  const snap = useSyncExternalStore(subscribe, () => `${store.getVersion()}|${store.getSelection().join(',')}`, () => '');
  useEffect(() => { if (typeof document !== 'undefined') injectCss(document); }, []);
  const selKey = snap.slice(snap.indexOf('|') + 1), model = store.getModel();
  const els = useMemo(() => store.getSelection().map(id => store.getElement(id)).filter((e): e is BIMElement => !!e), [store, snap]);
  const session = useMemo(() => createEditSession(store, selKey ? selKey.split(',') : []), [store, selKey]);
  useEffect(() => () => session.commit(), [session]);
  const groups = useMemo(() => {
    const g = new Map<string, PropertyField[]>();
    for (const f of commonFields(els)) if (f.key !== 'locked') { const a = g.get(f.group); if (a) a.push(f); else g.set(f.group, [f]); }
    return [...g];
  }, [els]);
  const lockAll = els.length > 0 && els.every(e => e.locked === true);
  const toggleLock = () => { session.preview(() => ({ locked: !lockAll }), true); session.commit(); };
  return (
    <aside className="fbp" data-theme={theme} aria-label="Properties">
      {els.length === 0 ? <Summary model={model} u={units} /> : <>
        <header className="h">
          <strong>{els.length === 1 ? els[0].name || els[0].kind : `${els.length} elements`}</strong>
          <span className="m">{[...new Set(els.map(e => e.kind.replace('_', ' ')))].join(', ')}</span>
          <button type="button" aria-pressed={lockAll} onClick={toggleLock}>{lockAll ? 'Unlock' : 'Lock'}</button>
        </header>
        {groups.map(([g, fs]) => <fieldset key={g}><legend>{g}</legend>{fs.map(f => <Row key={f.key} f={f} els={els} s={session} u={units} model={model} />)}</fieldset>)}
        <PropsEditor els={els} s={session} />
        {els.length === 1 && <QTable title="Quantities" qs={elementQuantities(els[0], model)} u={units} />}
      </>}
    </aside>
  );
}
function Row({ f, els, s, u, model }: { f: PropertyField; els: BIMElement[]; s: EditSession; u: DisplayUnits; model: BIMModel }) {
  const id = useId(), st = fieldState(f, els);
  const [draft, setDraft] = useState<string | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  const [keepAbs, setKeepAbs] = useState(true);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null), d = useRef<string | null>(null);
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);
  const dis = els.every(e => e.locked === true), ul = unitLabel(f.unit, u);
  const run = (v: unknown) => setErrs(s.preview(el => (f.key === 'storeyId' ? moveToStorey(el, String(v), model, keepAbs) : f.set(el, v))));
  const pushText = (raw: string) => {
    if (f.type !== 'number') { run(raw); return; }
    const n = fromDisplay(raw, f.unit, u);
    if (n === null) setErrs([`${f.label}: enter a valid ${ul || 'number'}`]); else run(n);
  };
  const stop = () => { if (t.current) { clearTimeout(t.current); t.current = null; return true; } return false; };
  const commit = () => { if (stop() && d.current !== null) pushText(d.current); s.commit(); d.current = null; setDraft(null); };
  const change = (v: string) => { d.current = v; setDraft(v); stop(); t.current = setTimeout(() => { t.current = null; if (d.current !== null) pushText(d.current); }, 150); };
  const now = (v: unknown) => { run(v); s.commit(); };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { stop(); s.cancel(); d.current = null; setDraft(null); setErrs([]); }
  };
  const shown = st.mixed || st.value === null ? '' : f.type === 'number' && typeof st.value === 'number' ? toDisplay(st.value, f.unit, u) : String(st.value);
  let ctl: ReactNode;
  if (f.type === 'readonly') ctl = <output id={id}>{st.mixed ? '—' : `${shown}${shown && ul ? ` ${ul}` : ''}`}</output>;
  else if (f.type === 'bool') ctl = <Check id={id} checked={st.value === true} mixed={st.mixed} disabled={dis} onChange={now} />;
  else if (f.key === 'storeyId') ctl = (
    <span className="u">
      <select id={id} value={st.mixed ? '' : shown} disabled={dis} onChange={e => now(e.target.value)}>
        {(st.mixed || !model.storeys.some(x => x.id === shown)) && <option value="">—</option>}
        {model.storeys.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <label><input type="checkbox" checked={keepAbs} onChange={e => setKeepAbs(e.target.checked)} /> keep level</label>
    </span>);
  else if (f.type === 'select') {
    const opts = f.options ?? [];
    ctl = <select id={id} value={st.mixed ? '' : shown} disabled={dis} onChange={e => now(e.target.value)}>
      {(st.mixed || !shown) && <option value="">—</option>}
      {(shown && !opts.includes(shown) ? [shown, ...opts] : opts).map(x => <option key={x} value={x}>{x}</option>)}
    </select>;
  } else if (f.type === 'material') ctl = <MatPicker labelId={`${id}l`} model={model} value={st.mixed ? null : shown} optional={f.optional === true} disabled={dis} onPick={now} />;
  else if (f.type === 'color') ctl = (
    <span className="u">
      <input id={id} type="color" value={/^#[0-9a-f]{6}$/i.test(draft ?? shown) ? draft ?? shown : '#808080'} disabled={dis} onChange={e => change(e.target.value)} onBlur={commit} />
      {shown && <button type="button" aria-label={`Clear ${f.label}`} onClick={() => now('')}>×</button>}
    </span>);
  else ctl = (
    <span className="u">
      <input id={id} type="text" inputMode={f.type === 'number' ? 'decimal' : undefined} value={draft ?? shown} placeholder={st.mixed ? '—' : undefined} disabled={dis}
        aria-invalid={errs.length > 0} aria-describedby={errs.length ? `${id}e` : undefined} onChange={e => change(e.target.value)} onBlur={commit} onKeyDown={key} />
      {ul && <span aria-hidden="true">{ul}</span>}
    </span>);
  return (
    <div className="r">
      <label id={`${id}l`} htmlFor={id}>{f.label}</label>{ctl}
      {errs.length > 0 && <div className="e" id={`${id}e`} role="alert">{errs.join('; ')}</div>}
    </div>
  );
}
function Check({ id, checked, mixed, disabled, onChange }: { id: string; checked: boolean; mixed: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  const r = useRef<HTMLInputElement>(null);
  useEffect(() => { if (r.current) r.current.indeterminate = mixed; }, [mixed]);
  return <input ref={r} id={id} type="checkbox" checked={checked && !mixed} disabled={disabled} aria-checked={mixed ? 'mixed' : checked} onChange={e => onChange(e.target.checked)} />;
}
function MatPicker({ labelId, model, value, optional, disabled, onPick }: { labelId: string; model: BIMModel; value: string | null; optional: boolean; disabled: boolean; onPick: (m: string) => void }) {
  const ids = Object.keys(model.materials).sort();
  if (value && !ids.includes(value)) ids.unshift(value);
  if (optional) ids.unshift('');
  return (
    <div className="sw" role="radiogroup" aria-labelledby={labelId}>
      {ids.map(m => (
        <button key={m || '_none'} type="button" role="radio" aria-checked={value === m} disabled={disabled} onClick={() => onPick(m)}>
          <i style={{ background: m ? getMaterialDef(model, m).color : 'transparent' }} />{m ? model.materials[m]?.name ?? m : 'None'}
        </button>))}
    </div>
  );
}
function PropsEditor({ els, s }: { els: BIMElement[]; s: EditSession }) {
  const [k, setK] = useState(''), [v, setV] = useState(''), [err, setErr] = useState<string[]>([]);
  const keys = [...new Set(els.flatMap(e => Object.keys(e.props)))].sort();
  const apply = (key: string, val: PropValue | undefined) => { const r = s.preview(el => setCustomProp(el, key, val)); s.commit(); setErr(r); return r.length === 0; };
  const add = () => { if (apply(k, parsePropValue(v))) { setK(''); setV(''); } };
  return (
    <fieldset><legend>Custom properties</legend>
      {keys.map(key => <PropRow key={key} k={key} els={els} onSet={val => apply(key, val)} />)}
      <div className="r">
        <input aria-label="New property name" placeholder="name" value={k} onChange={e => setK(e.target.value)} />
        <span className="u">
          <input aria-label="New property value" placeholder="value" value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add(); }} />
          <button type="button" onClick={add}>Add</button>
        </span>
      </div>
      {err.length > 0 && <div className="e" role="alert">{err.join('; ')}</div>}
    </fieldset>
  );
}
function PropRow({ k, els, onSet }: { k: string; els: BIMElement[]; onSet: (v: PropValue | undefined) => boolean }) {
  const id = useId(), vals = els.map(e => e.props[k]), mixed = vals.some(x => x !== vals[0]);
  const cur = mixed || vals[0] === undefined || vals[0] === null ? '' : String(vals[0]);
  const [d, setD] = useState<string | null>(null);
  const done = () => { if (d !== null && d !== cur) onSet(parsePropValue(d)); setD(null); };
  return (
    <div className="r">
      <label htmlFor={id}>{k}</label>
      <span className="u">
        <input id={id} value={d ?? cur} placeholder={mixed ? '—' : undefined} onChange={e => setD(e.target.value)} onBlur={done}
          onKeyDown={e => { if (e.key === 'Enter') done(); else if (e.key === 'Escape') setD(null); }} />
        <button type="button" aria-label={`Remove ${k}`} onClick={() => onSet(undefined)}>×</button>
      </span>
    </div>
  );
}
function QTable({ title, qs, u }: { title: string; qs: Quantity[]; u: DisplayUnits }) {
  return <fieldset><legend>{title}</legend><table><tbody>{qs.map((x, i) => <tr key={`${i}${x.label}`}><th scope="row">{x.label}</th><td>{fmtQ(x, u)}</td></tr>)}</tbody></table></fieldset>;
}
function Summary({ model, u }: { model: BIMModel; u: DisplayUnits }) {
  const s = useMemo(() => projectSummary(model), [model]);
  const counts: Quantity[] = ELEMENT_KINDS.filter(k => s.counts[k]).map(k => ({ label: k.replace('_', ' '), value: s.counts[k] ?? 0, unit: '' }));
  return <>
    <header className="h"><strong>{model.meta.name || 'Project'}</strong><span className="m">No selection</span></header>
    <QTable title="Elements" qs={counts.length ? counts : [{ label: 'Elements', value: 0, unit: '' }]} u={u} />
    <QTable title="Totals" qs={s.totals} u={u} />
  </>;
}
