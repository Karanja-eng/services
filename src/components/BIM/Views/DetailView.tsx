import { useId, useMemo, useState, type PointerEvent } from 'react';
import {
  addMarkup, detailFailed, newId, rulesApplied, undoMarkup, useDetails, useDetailsSelector,
} from '../Details/detailsStore';
import { toPaper, trueLength } from '../Details/geometry';
import type { BoundingBox, Markup, Note, Point, ViewEntity } from '../Details/types';

interface Props { detailId: string; sourceViewId: string; region: BoundingBox }
type Mode = 'text' | 'annotation' | 'dimension' | 'hatch';

const MARGIN = 20;       // paper mm around the drawing
const NOTE_COLUMN = 80;  // paper mm reserved for leader notes
const TITLE = 18;
const FONT = 2.5;        // paper mm

export function DetailView({ detailId, sourceViewId, region }: Props) {
  const { store, api } = useDetails();
  const detail = useDetailsSelector((s) => s.byId[detailId]);
  const view = useDetailsSelector((s) => s.views[sourceViewId]);
  const projectName = useDetailsSelector((s) => s.projectName);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [mode, setMode] = useState<Mode>('text');
  const [text, setText] = useState('');
  const [first, setFirst] = useState<Point | null>(null);

  const scale = detail?.scale ?? 10;
  const server = detail?.server;
  const entities: ViewEntity[] = useMemo(
    () => server?.entities ?? toPaper(view?.entities ?? [], region, scale),
    [server, view, region, scale],
  );

  if (!detail) return <p role="alert">Detail not found.</p>;
  if (!view) return <p role="alert">Source view is not loaded.</p>;

  const w = (region.maxX - region.minX) / scale;
  const h = (region.maxY - region.minY) / scale;
  const notes: Note[] = [...(server?.leader_notes ?? []), ...detail.ruleNotes];
  const bodyH = Math.max(h, notes.length * 6);
  const sheetW = MARGIN * 2 + w + NOTE_COLUMN;
  const sheetH = MARGIN * 2 + bodyH + TITLE;
  const Y = (y: number) => h - y; // paper y-up to SVG y-down

  function paperPoint(e: PointerEvent<SVGSVGElement>): Point {
    const svg = e.currentTarget;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return [p.x, h - p.y];
  }

  function onPointerUp(e: PointerEvent<SVGSVGElement>) {
    const p = paperPoint(e);
    const add = (m: Markup) => { store.dispatch(addMarkup(detailId, m)); setFirst(null); };
    const id = newId('mk');
    if (mode === 'text') { if (text.trim()) add({ id, type: 'text', at: p, text: text.trim() }); return; }
    if (mode === 'annotation' && !text.trim()) return;
    if (!first) { setFirst(p); return; }
    if (mode === 'annotation') add({ id, type: 'annotation', at: first, labelAt: p, text: text.trim() });
    else add({ id, type: mode, from: first, to: p });
  }

  function autoAnnotate() {
    if (!api || !server) return;
    api.annotateDetail({ detail_id: server.detail_id, entities: server.entities })
      .then((r) => store.dispatch(rulesApplied(detailId, r.annotations, r.warnings)))
      .catch((err: Error) => store.dispatch(detailFailed(detailId, err.message)));
  }

  const dimension = (key: string, a: Point, b: Point, label: string) => (
    <g key={key} className="dimension" stroke="#111" strokeWidth={0.18}>
      <line x1={a[0]} y1={Y(a[1])} x2={b[0]} y2={Y(b[1])} />
      {[a, b].map((p, i) => <line key={i} x1={p[0] - 1} y1={Y(p[1]) + 1} x2={p[0] + 1} y2={Y(p[1]) - 1} />)}
      <text x={(a[0] + b[0]) / 2} y={Y((a[1] + b[1]) / 2) - 1} textAnchor="middle" fontSize={FONT} stroke="none">
        {label}
      </text>
    </g>
  );

  const leader = (key: string, at: Point, label: Point, content: string) => (
    <g key={key}>
      <circle cx={at[0]} cy={Y(at[1])} r={0.5} />
      <line x1={at[0]} y1={Y(at[1])} x2={label[0]} y2={Y(label[1])} stroke="#111" strokeWidth={0.18} />
      <text x={label[0] + 1} y={Y(label[1]) + 0.9} fontSize={FONT}>{content}</text>
    </g>
  );

  return (
    <section aria-label={`Detail ${detail.number}`}>
      <div role="toolbar" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {(['text', 'annotation', 'dimension', 'hatch'] as Mode[]).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); setFirst(null); }}>{m}</button>
        ))}
        <input aria-label="Note text" placeholder="Note text" value={text} onChange={(e) => setText(e.target.value)} />
        <button disabled={!detail.markup.length} onClick={() => store.dispatch(undoMarkup(detailId))}>Undo</button>
        <button disabled={!api || !server} onClick={autoAnnotate}>Auto-annotate</button>
      </div>
      {detail.error && <p role="alert">Server error: {detail.error}</p>}
      {detail.warnings.length > 0 && (
        <ul aria-label="Annotation warnings">{detail.warnings.map((x) => <li key={x}>{x}</li>)}</ul>
      )}

      <svg
        data-testid="detail-sheet"
        viewBox={`${-MARGIN} ${-MARGIN - (bodyH - h)} ${sheetW} ${sheetH}`}
        style={{ width: '100%', maxWidth: `${sheetW * 2}mm`, background: '#fff', touchAction: 'none' }}
        onPointerUp={onPointerUp}
      >
        <defs>
          <clipPath id={`${uid}-clip`}><rect x={-0.4} y={-0.4} width={w + 0.8} height={h + 0.8} /></clipPath>
          <pattern id={`${uid}-hatch`} width={2} height={2} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1={0} y1={0} x2={0} y2={2} stroke="#555" strokeWidth={0.18} />
          </pattern>
        </defs>

        <g clipPath={`url(#${uid}-clip)`} fill="none" stroke="#111" strokeWidth={0.35}>
          {entities.map((en, i) => {
            if (en.kind === 'circle') {
              return <circle key={`${en.id}-${i}`} data-entity={en.id} cx={en.points[0][0]} cy={Y(en.points[0][1])}
                r={en.radius} fill={en.category === 'rebar' ? '#111' : 'none'} />;
            }
            const pts = en.points.map(([x, y]) => `${x},${Y(y)}`).join(' ');
            return en.closed
              ? <polygon key={`${en.id}-${i}`} data-entity={en.id} points={pts} />
              : <polyline key={`${en.id}-${i}`} data-entity={en.id} points={pts} />;
          })}
        </g>

        {server?.dimensions.map((d, i) => {
          const horizontal = d.start[1] === d.end[1];
          const off = (p: Point): Point => horizontal ? [p[0], p[1] - 8] : [p[0] - 8, p[1]];
          return dimension(`auto-${i}`, off(d.start), off(d.end), `${d.value_mm}${d.cut_by_region ? ' (CROP)' : ''}`);
        })}

        {/* Server notes sit in a column on the right so they do not overlap. */}
        {[...notes].sort((a, b) => b.point[1] - a.point[1]).map((n, i) =>
          leader(`note-${i}`, n.point, [w + 8, bodyH - 3 - i * 6], n.text))}

        {detail.markup.map((m) => {
          if (m.type === 'text') return <text key={m.id} x={m.at[0]} y={Y(m.at[1])} fontSize={FONT}>{m.text}</text>;
          if (m.type === 'annotation') return leader(m.id, m.at, m.labelAt, m.text);
          if (m.type === 'dimension') return dimension(m.id, m.from, m.to, String(trueLength(m.from, m.to, scale)));
          return <rect key={m.id} className="hatch" fill={`url(#${uid}-hatch)`}
            x={Math.min(m.from[0], m.to[0])} y={Y(Math.max(m.from[1], m.to[1]))}
            width={Math.abs(m.to[0] - m.from[0])} height={Math.abs(m.to[1] - m.from[1])} />;
        })}
        {first && <circle cx={first[0]} cy={Y(first[1])} r={0.8} fill="#2563eb" />}

        <g transform={`translate(0 ${h + MARGIN - 4})`}>
          <line x1={0} y1={0} x2={w + NOTE_COLUMN} y2={0} stroke="#111" strokeWidth={0.5} />
          <text x={0} y={6} fontSize={4} fontWeight="bold">DETAIL REF-{detail.number}</text>
          <text x={0} y={11} fontSize={FONT}>SCALE 1:{scale} · {view.name}</text>
          <text x={0} y={15} fontSize={FONT}>{projectName}</text>
        </g>
      </svg>
    </section>
  );
}
