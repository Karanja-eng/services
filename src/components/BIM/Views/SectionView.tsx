import { useCallback, useEffect, useState } from 'react';
import { useCadHost } from './cadHost';
import type { DxfEntity } from './cadHost';
import { SECTION_MARKER_LAYER, sectionLayerName } from './sectionTypes';
import type { CutSectionResponse, Section } from './sectionTypes';
import { buildSectionMarker, buildSectionTitle } from './sectionMarker';

// ---------------------------------------------------------------------------
// SectionView: loads one section's elevation into MLightCAD as a temporary
// layer "SECTION_CUT_{section_id}" and removes it again on unmount.
// ---------------------------------------------------------------------------

interface SectionViewProps {
  projectId: string;
  section: Section;
  apiBase?: string;
}

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; warnings: string[] }
  | { kind: 'error'; message: string };

export function SectionView({ projectId, section, apiBase = '' }: SectionViewProps) {
  const host = useCadHost();
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // Primitive deps only: an inline `section` object must not cause refetch loops.
  const { axis, offset_mm, direction = 1, extent_mm } = section.cut_plane;
  const e0 = extent_mm?.[0];
  const e1 = extent_mm?.[1];

  useEffect(() => {
    const layer = sectionLayerName(section.id);
    const ctrl = new AbortController();
    setStatus({ kind: 'loading' });
    host.createTemporaryLayer(layer);

    const cut_plane = {
      axis, offset_mm, direction,
      ...(e0 !== undefined && e1 !== undefined ? { extent_mm: [e0, e1] } : {}),
    };

    (async () => {
      try {
        const res = await fetch(`${apiBase}/api/bim/cut-section`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project_id: projectId, section_id: section.id, cut_plane }),
          signal: ctrl.signal,
        });
        if (!res.ok) {
          let detail = `${res.status}`;
          try { detail = (await res.json())?.detail ?? detail; } catch { /* body was not JSON */ }
          throw new Error(`Section could not be cut (${detail}).`);
        }
        const data = (await res.json()) as CutSectionResponse;
        if (ctrl.signal.aborted) return;

        host.clearLayer(layer);
        host.addEntities(layer, [
          ...(data.elevation_entities as DxfEntity[]),  // beyond first so cut draws on top
          ...(data.cut_entities as DxfEntity[]),
          ...buildSectionTitle({ ...section, cut_plane: { axis, offset_mm, direction } }, data.bounds, layer),
        ]);

        const warnings = [
          ...(data.warnings ?? []),
          ...(data.skipped ?? []).map((s) => `${String(s.id ?? 'entity')}: ${s.reason}`),
        ];
        setStatus({ kind: 'ready', warnings });
      } catch (err) {
        if (ctrl.signal.aborted) return;
        setStatus({ kind: 'error', message: err instanceof Error ? err.message : 'Section could not be cut.' });
      }
    })();

    return () => {
      ctrl.abort();
      host.removeLayer(layer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `section` is read for id/label only; cut-plane fields are listed individually
  }, [host, projectId, apiBase, section.id, section.label, axis, offset_mm, direction, e0, e1, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (status.kind === 'ready' && status.warnings.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'absolute', top: 8, left: 8, maxWidth: 360, padding: '6px 10px', fontSize: 12,
        background: 'rgba(30,30,30,0.88)', color: '#f2f2f2', borderRadius: 4,
      }}
    >
      {status.kind === 'loading' && <span>Cutting section {section.label}…</span>}
      {status.kind === 'error' && (
        <span>
          {status.message}{' '}
          <button type="button" onClick={retry} style={{ marginLeft: 6 }}>Retry</button>
        </span>
      )}
      {status.kind === 'ready' && (
        <span title={status.warnings.join('\n')}>
          Section {section.label}: {status.warnings.length} item{status.warnings.length === 1 ? '' : 's'} not drawn (hover for details)
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// SectionPlanMarkers: draws every section's cut line into the plan views.
// Mount once next to the plan viewport; pass the live list of sections so a
// newly created section appears immediately.
// ---------------------------------------------------------------------------

export function SectionPlanMarkers({ sections, scale = 1 }: { sections: Section[]; scale?: number }) {
  const host = useCadHost();

  useEffect(() => {
    host.createTemporaryLayer(SECTION_MARKER_LAYER);
    host.clearLayer(SECTION_MARKER_LAYER);
    const bounds = host.getModelBounds();
    host.addEntities(
      SECTION_MARKER_LAYER,
      sections.flatMap((s) => buildSectionMarker(s, bounds, scale)),
    );
    return () => host.removeLayer(SECTION_MARKER_LAYER);
  }, [host, sections, scale]);

  return null;
}

export default SectionView;
