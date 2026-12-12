import { useEffect, useState, type PointerEvent } from 'react';
import { createDetail, detailFailed, detailSynced, useDetails } from '../Details/detailsStore';
import { normaliseBox } from '../Details/geometry';
import { DETAIL_SCALES, type DetailScale, type Point, type ViewType } from '../Details/types';

/** originX/originY: model point at the overlay's top-left corner. */
export interface Viewport { originX: number; originY: number; pxPerMm: number }

interface Props {
  sourceViewId: string;
  viewType: ViewType;
  viewport: Viewport;
  width: number;
  height: number;
}

const MIN_DRAG_PX = 8; // ignore taps and finger jitter

/** Transparent overlay. Mount it over the parent view only while the tool is active. */
export function CreateDetailTool({ sourceViewId, viewType, viewport, width, height }: Props) {
  const { store, api, projectId } = useDetails();
  const [scale, setScale] = useState<DetailScale>(10);
  const [drag, setDrag] = useState<{ pointerId: number; a: Point; b: Point } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrag(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const local = (e: PointerEvent<SVGSVGElement>): Point => {
    const box = e.currentTarget.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const toModel = ([x, y]: Point): Point =>
    [viewport.originX + x / viewport.pxPerMm, viewport.originY - y / viewport.pxPerMm];

  function onDown(e: PointerEvent<SVGSVGElement>) {
    if (drag || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = local(e);
    setDrag({ pointerId: e.pointerId, a: p, b: p });
  }

  function onMove(e: PointerEvent<SVGSVGElement>) {
    if (drag?.pointerId === e.pointerId) setDrag({ ...drag, b: local(e) });
  }

  function onUp(e: PointerEvent<SVGSVGElement>) {
    if (drag?.pointerId !== e.pointerId) return;
    const b = local(e);
    setDrag(null);
    if (Math.abs(b[0] - drag.a[0]) < MIN_DRAG_PX || Math.abs(b[1] - drag.a[1]) < MIN_DRAG_PX) return;

    const region = normaliseBox(toModel(drag.a), toModel(b));
    const action = createDetail(sourceViewId, region, scale);
    store.dispatch(action);
    api?.createDetail({ project_id: projectId, source_view_id: sourceViewId, region, scale })
      .then((server) => store.dispatch(detailSynced(action.id, server)))
      .catch((err: Error) => store.dispatch(detailFailed(action.id, err.message)));
  }

  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width, height }}>
      <svg
        data-testid="create-detail-surface"
        aria-label={`Draw a detail region on this ${viewType}`}
        width={width}
        height={height}
        style={{ cursor: 'crosshair', touchAction: 'none', display: 'block' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => setDrag(null)}
      >
        {drag && (
          <rect
            x={Math.min(drag.a[0], drag.b[0])} y={Math.min(drag.a[1], drag.b[1])}
            width={Math.abs(drag.b[0] - drag.a[0])} height={Math.abs(drag.b[1] - drag.a[1])}
            fill="rgba(37,99,235,0.08)" stroke="#2563eb" strokeDasharray="6 4"
          />
        )}
      </svg>
      <label style={{ position: 'absolute', top: 8, right: 8, background: '#fff', padding: 4 }}>
        Detail scale{' '}
        <select value={scale} onChange={(e) => setScale(Number(e.target.value) as DetailScale)}>
          {DETAIL_SCALES.map((s) => <option key={s} value={s}>1:{s}</option>)}
        </select>
      </label>
    </div>
  );
}
