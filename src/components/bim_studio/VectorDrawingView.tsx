import React, { useMemo } from 'react';
import { useActiveStorey, useBIMModel, useProjectContext } from '../../bim/ProjectContext';

export interface VectorDrawingViewProps {
  mode: 'section' | 'elevation';
  direction?: 'N' | 'S' | 'E' | 'W';
  isDark?: boolean;
}

export default function VectorDrawingView({
  mode,
  direction = 'N',
  isDark = true,
}: VectorDrawingViewProps) {
  const { scheduler, views } = useProjectContext();
  const model = useBIMModel();
  const [activeStoreyId] = useActiveStorey();

  const doc = useMemo(() => {
    try {
      if (mode === 'section') {
        const def = views.sections[0] ?? {
          id: 'sec-default',
          name: 'Section A-A',
          a: { x: -10, y: 2 },
          b: { x: 20, y: 2 },
          depth: 15,
        };
        return scheduler.getSection(def);
      }
      const def = views.elevations[0] ?? {
        id: 'elev-default',
        name: `${direction} Elevation`,
        direction,
      };
      return scheduler.getElevation(def);
    } catch {
      return null;
    }
  }, [direction, mode, model, activeStoreyId, scheduler, views.elevations, views.sections]);

  if (!doc || !doc.entities.length) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-slate-400">
        <p className="font-semibold text-slate-300">
          {mode === 'section' ? 'Section View' : `${direction} Elevation View`}
        </p>
        <p>Draw elements in Plan or Structure Builder to generate live {mode} linework.</p>
      </div>
    );
  }

  const bw = Math.max(1, doc.bounds.max.x - doc.bounds.min.x);
  const bh = Math.max(1, doc.bounds.max.y - doc.bounds.min.y);
  const pad = Math.max(bw, bh) * 0.1;
  const vb = `${doc.bounds.min.x - pad} ${-(doc.bounds.max.y + pad)} ${bw + pad * 2} ${bh + pad * 2}`;

  return (
    <div className={`relative h-full w-full overflow-hidden ${isDark ? 'bg-[#0b1120]' : 'bg-white'}`} data-testid={`view-${mode}`}>
      <div className="absolute left-2 top-2 z-10 rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-200">
        {doc.title} · 1:{doc.scale || 100} ({doc.entities.length} entities)
      </div>
      <svg viewBox={vb} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
        {doc.entities.map((ent) => {
          const stroke = isDark ? '#e2e8f0' : '#0f172a';
          if (ent.type === 'line') {
            return (
              <line
                key={ent.id}
                x1={ent.a.x}
                y1={-ent.a.y}
                x2={ent.b.x}
                y2={-ent.b.y}
                stroke={stroke}
                strokeWidth={Math.max(0.02, (ent.style?.lineweight ?? 0.25) * 0.08)}
              />
            );
          }
          if (ent.type === 'polyline' && ent.points.length >= 2) {
            const pts = ent.points.map((p) => `${p.x},${-p.y}`).join(' ');
            return ent.closed ? (
              <polygon
                key={ent.id}
                points={pts}
                fill={ent.style?.layer === 'S-CUT' ? '#33415555' : 'none'}
                stroke={stroke}
                strokeWidth={0.03}
              />
            ) : (
              <polyline key={ent.id} points={pts} fill="none" stroke={stroke} strokeWidth={0.03} />
            );
          }
          if (ent.type === 'text') {
            return (
              <text
                key={ent.id}
                x={ent.position.x}
                y={-ent.position.y}
                fill="#38bdf8"
                fontSize={Math.max(0.25, ent.height)}
              >
                {ent.content}
              </text>
            );
          }
          return null;
        })}
      </svg>
    </div>
  );
}
