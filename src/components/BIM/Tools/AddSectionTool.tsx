import { useEffect, useRef, useState } from 'react';
import { useCadHost } from '../Views/cadHost';
import type { PlanPoint } from '../Views/cadHost';
import { SECTION_PREVIEW_LAYER, nextSectionLabel } from '../Views/sectionTypes';
import type { CutPlane } from '../Views/sectionTypes';
import { buildSectionMarker } from '../Views/sectionMarker';

export const MIN_SECTION_LENGTH_MM = 500;

/**
 * Two clicks -> section plane. The line is snapped to the nearer plan axis
 * (a section plane is always x = c or y = c). The view direction is the LEFT
 * of the drawing direction; `flip` reverses it.
 */
export function cutPlaneFromPoints(p1: PlanPoint, p2: PlanPoint, flip = false): CutPlane | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  if (Math.hypot(dx, dy) < MIN_SECTION_LENGTH_MM) return null;

  let plane: CutPlane;
  if (Math.abs(dx) >= Math.abs(dy)) {
    // drawn along x  -> plane y = const; left of +x heading is +y
    plane = {
      axis: 'y', offset_mm: p1.y, direction: dx >= 0 ? 1 : -1,
      extent_mm: [Math.min(p1.x, p2.x), Math.max(p1.x, p2.x)],
    };
  } else {
    // drawn along y  -> plane x = const; left of +y heading is -x
    plane = {
      axis: 'x', offset_mm: p1.x, direction: dy >= 0 ? -1 : 1,
      extent_mm: [Math.min(p1.y, p2.y), Math.max(p1.y, p2.y)],
    };
  }
  if (flip) plane.direction = plane.direction === 1 ? -1 : 1;
  return plane;
}

interface AddSectionToolProps {
  /** Labels already in use (Navigator), e.g. ["A-A","B-B"]. */
  existingLabels: string[];
  /** Persist the section (Redux addSection -> DB). */
  onAddSection: (label: string, cutPlane: CutPlane) => void;
  /** Called after a section is placed or the tool is cancelled with Esc. */
  onDone?: () => void;
  markerScale?: number;
}

export function AddSectionTool({ existingLabels, onAddSection, onDone, markerScale = 1 }: AddSectionToolProps) {
  const host = useCadHost();
  const [stage, setStage] = useState<'first' | 'second'>('first');

  // latest props without re-subscribing to CAD events on every render
  const labelsRef = useRef(existingLabels);
  const addRef = useRef(onAddSection);
  const doneRef = useRef(onDone);
  labelsRef.current = existingLabels;
  addRef.current = onAddSection;
  doneRef.current = onDone;

  const firstRef = useRef<PlanPoint | null>(null);
  const cursorRef = useRef<PlanPoint | null>(null);
  const flipRef = useRef(false);

  useEffect(() => {
    host.createTemporaryLayer(SECTION_PREVIEW_LAYER);

    const redraw = () => {
      host.clearLayer(SECTION_PREVIEW_LAYER);
      const a = firstRef.current;
      const b = cursorRef.current;
      if (!a || !b) return;
      const plane = cutPlaneFromPoints(a, b, flipRef.current);
      if (!plane) return;
      host.addEntities(
        SECTION_PREVIEW_LAYER,
        buildSectionMarker(
          { id: 'preview', label: nextSectionLabel(labelsRef.current), cut_plane: plane },
          host.getModelBounds(), markerScale, SECTION_PREVIEW_LAYER,
        ),
      );
    };

    const reset = () => {
      firstRef.current = null;
      cursorRef.current = null;
      flipRef.current = false;
      host.clearLayer(SECTION_PREVIEW_LAYER);
      setStage('first');
    };

    const offDown = host.onPlanPointerDown((p) => {
      if (!firstRef.current) {
        firstRef.current = p;
        cursorRef.current = p;
        setStage('second');
        return;
      }
      const plane = cutPlaneFromPoints(firstRef.current, p, flipRef.current);
      if (!plane) return; // too short: keep waiting for a real second point
      addRef.current(nextSectionLabel(labelsRef.current), plane);
      reset();
      doneRef.current?.();
    });

    const offMove = host.onPlanPointerMove((p) => {
      if (!firstRef.current) return;
      cursorRef.current = p;
      redraw();
    });

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (firstRef.current) reset();
        else doneRef.current?.();
      } else if (ev.key === 'f' || ev.key === 'F') {
        flipRef.current = !flipRef.current;
        redraw();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      offDown();
      offMove();
      window.removeEventListener('keydown', onKey);
      host.removeLayer(SECTION_PREVIEW_LAYER);
    };
  }, [host, markerScale]);

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'absolute', bottom: 12, left: '50%', transform: 'translateX(-50%)', padding: '6px 12px',
        fontSize: 12, background: 'rgba(30,30,30,0.88)', color: '#f2f2f2', borderRadius: 4,
      }}
    >
      {stage === 'first'
        ? 'Add section: click the first point of the section line'
        : 'Click the second point. F flips the view direction. Esc cancels.'}
    </div>
  );
}

export default AddSectionTool;
