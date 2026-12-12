import { openDetail, useDetails, useDetailsSelector } from '../Details/detailsStore';
import type { Viewport } from '../Tools/CreateDetailTool';

/** Reference boxes and "DETAIL n" bubbles over the parent view. */
export function DetailBubbles({ sourceViewId, viewport, width, height }:
  { sourceViewId: string; viewport: Viewport; width: number; height: number }) {
  const { store } = useDetails();
  const order = useDetailsSelector((s) => s.order);
  const byId = useDetailsSelector((s) => s.byId);
  const sx = (x: number) => (x - viewport.originX) * viewport.pxPerMm;
  const sy = (y: number) => (viewport.originY - y) * viewport.pxPerMm;

  return (
    <svg width={width} height={height}
      style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}>
      {order.map((id) => byId[id]).filter((d) => d.sourceViewId === sourceViewId).map((d) => {
        const { minX, minY, maxX, maxY } = d.region;
        const x = sx(maxX), y = sy(maxY);
        return (
          <g key={d.id}>
            <rect x={sx(minX)} y={y} width={x - sx(minX)} height={sy(minY) - y}
              fill="none" stroke="#b91c1c" strokeDasharray="8 4" />
            <g role="button" aria-label={`Open detail ${d.number}`} style={{ pointerEvents: 'auto', cursor: 'pointer' }}
              onClick={() => store.dispatch(openDetail(d.id))}>
              <line x1={x} y1={y} x2={x + 16} y2={y - 16} stroke="#b91c1c" />
              <rect x={x + 16} y={y - 28} width={78} height={22} rx={11} fill="#fff" stroke="#b91c1c" />
              <text x={x + 55} y={y - 13} textAnchor="middle" fontSize={11} fill="#b91c1c">DETAIL {d.number}</text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}
