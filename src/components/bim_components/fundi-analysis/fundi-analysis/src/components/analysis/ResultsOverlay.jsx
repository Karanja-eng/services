import React, { useMemo, useState } from 'react';

export const UTILISATION_THRESHOLDS = Object.freeze({ AMBER: 0.7, RED: 1.0 });

export function utilisationColour(u) {
  if (!Number.isFinite(u)) return '#98a2b3';
  if (u > UTILISATION_THRESHOLDS.RED) return '#d92d20';
  if (u >= UTILISATION_THRESHOLDS.AMBER) return '#f79009';
  return '#12b76a';
}

function getMemberEndpoints(member, element, nodeById) {
  const startId = member.startNodeId ?? element?.startNodeId ?? element?.nodeI ?? element?.n1;
  const endId = member.endNodeId ?? element?.endNodeId ?? element?.nodeJ ?? element?.n2;
  const a = startId != null ? nodeById.get(startId) : null;
  const b = endId != null ? nodeById.get(endId) : null;
  if (a && b) return [a, b];

  const s = element?.start ?? (element?.x1 != null ? { x: element.x1, y: element.y1 } : null);
  const e = element?.end ?? (element?.x2 != null ? { x: element.x2, y: element.y2 } : null);
  if (s && e && [s.x, s.y, e.x, e.y].every(Number.isFinite)) return [s, e];
  return null;
}

function Legend({ colour, label }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span style={{ width: 10, height: 10, borderRadius: 2, background: colour, display: 'inline-block' }} />
      {label}
    </span>
  );
}

export default function ResultsOverlay({
  results,
  elements,
  viewTransform,
  width,
  height,
  deformationScale: initialScale = 50,
  initialVisible = true,
  showControls = true,
}) {
  const [visible, setVisible] = useState(initialVisible);
  const [showDeformed, setShowDeformed] = useState(true);
  const [scale, setScale] = useState(initialScale);

  const { zoom = 1, panX = 0, panY = 0, flipY = true } = viewTransform || {};

  const toScreen = useMemo(
    () => (p) => ({
      x: p.x * zoom + panX,
      y: flipY ? height - (p.y * zoom + panY) : p.y * zoom + panY,
    }),
    [zoom, panX, panY, flipY, height]
  );

  const geometry = useMemo(() => {
    if (!results) return { members: [], deformed: [] };
    const nodeById = new Map((results.nodes || []).map((n) => [n.id, n]));
    const elementById = new Map((elements || []).map((el) => [el.id, el]));

    const memberLines = [];
    const deformedLines = [];

    for (const m of results.members || []) {
      const ends = getMemberEndpoints(m, elementById.get(m.id), nodeById);
      if (!ends) continue;
      const [a, b] = ends;
      const pa = toScreen(a);
      const pb = toScreen(b);
      memberLines.push({ id: m.id, x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, utilisation: m.utilisation });

      const da = nodeById.get(a.id)?.deformation ?? a.deformation;
      const db = nodeById.get(b.id)?.deformation ?? b.deformation;
      if (da && db) {
        const d = (v) => (Number.isFinite(v) ? v : 0) * scale;
        const qa = toScreen({ x: a.x + d(da.dx), y: a.y + d(da.dy) });
        const qb = toScreen({ x: b.x + d(db.dx), y: b.y + d(db.dy) });
        deformedLines.push({ id: m.id, x1: qa.x, y1: qa.y, x2: qb.x, y2: qb.y });
      }
    }
    return { members: memberLines, deformed: deformedLines };
  }, [results, elements, toScreen, scale]);

  const hasResults = Boolean(results && results.members && results.members.length);

  return (
    <>
      {showControls && (
        <div
          style={{
            position: 'absolute', top: 8, right: 8, zIndex: 5, display: 'flex', flexDirection: 'column', gap: 6,
            padding: 8, background: 'rgba(255,255,255,0.95)', border: '1px solid #d0d5dd', borderRadius: 6, fontSize: 12,
          }}
        >
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} disabled={!hasResults} />
            Show results
          </label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={showDeformed} onChange={(e) => setShowDeformed(e.target.checked)} disabled={!visible || !hasResults} />
            Deformed shape
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            Deformation scale ×{scale}
            <input
              type="range"
              min="1"
              max="500"
              step="1"
              value={scale}
              onChange={(e) => setScale(Number(e.target.value))}
              disabled={!visible || !showDeformed || !hasResults}
            />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <Legend colour="#12b76a" label="< 0.7" />
            <Legend colour="#f79009" label="0.7–1.0" />
            <Legend colour="#d92d20" label="> 1.0" />
          </div>
        </div>
      )}

      {visible && hasResults && (
        <svg
          width={width}
          height={height}
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
          role="img"
          aria-label="Analysis results overlay"
        >
          <g strokeLinecap="round" fill="none">
            {geometry.members.map((l) => (
              <line key={`m-${l.id}`} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={utilisationColour(l.utilisation)} strokeWidth={5} opacity={0.85}>
                <title>{`Member ${l.id}: utilisation ${Number.isFinite(l.utilisation) ? l.utilisation.toFixed(2) : 'n/a'}`}</title>
              </line>
            ))}
          </g>
          {showDeformed && (
            <g strokeLinecap="round" fill="none" stroke="#344054" strokeWidth={1.5} strokeDasharray="6 4">
              {geometry.deformed.map((l) => (
                <line key={`d-${l.id}`} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
              ))}
            </g>
          )}
          <g fontSize={11} fontFamily="sans-serif" textAnchor="middle" fill="#101828">
            {geometry.members.map((l) =>
              Number.isFinite(l.utilisation) ? (
                <text
                  key={`t-${l.id}`}
                  x={(l.x1 + l.x2) / 2}
                  y={(l.y1 + l.y2) / 2 - 8}
                  paintOrder="stroke"
                  stroke="#fff"
                  strokeWidth={3}
                >
                  {l.utilisation.toFixed(2)}
                </text>
              ) : null
            )}
          </g>
        </svg>
      )}
    </>
  );
}
