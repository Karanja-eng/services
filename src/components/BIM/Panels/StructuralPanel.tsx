import React, { useCallback, useEffect, useState } from 'react';
import {
  buildStructureBuilderUrl,
  fetchStructuralMember,
  StructuralLoadError,
  type StructuralKind,
  type StructuralMemberDetail,
} from '../../StructureBuilder/StructureBuilderLoader';

export interface StructuralPanelProps {
  projectId: string;
  /** BIM element id of the current selection. */
  entityId: string | null;
  /** BIM element type of the current selection; the panel renders nothing unless it is structural. */
  entityType: string | null;
  /** Pass your router's navigate, e.g. `const navigate = useNavigate()`. Defaults to a full page navigation. */
  navigate?: (to: string) => void;
  fetchImpl?: typeof fetch;
  /** Bump this after a structural-sync POST so the panel refetches. */
  refreshKey?: number | string;
}

const STRUCTURAL: ReadonlyArray<string> = ['column', 'beam', 'slab'];
const fmt = (v: number | undefined | null, d = 2) => (typeof v === 'number' ? v.toFixed(d) : '—');

type State =
  | { status: 'loading' }
  | { status: 'ready'; data: StructuralMemberDetail }
  | { status: 'not_synced' }
  | { status: 'error'; message: string };

function sectionLabel(d: StructuralMemberDetail): string {
  if (d.kind === 'slab') return `${fmt(d.section.thickness_mm, 0)} mm slab`;
  return `${fmt(d.section.b_mm, 0)} × ${fmt(d.section.h_mm, 0)} mm${d.concrete ? `, ${d.concrete.grade}` : ''}`;
}

function loadRows(d: StructuralMemberDetail): Array<[string, string]> {
  const L = d.loads;
  if (d.kind === 'column')
    return [
      ['Self-weight', `${fmt(L.self_weight_kN)} kN`],
      ['Gk (incl. beam reactions)', `${fmt(L.Gk_kN)} kN`],
      ['Axial, ULS (1.4Gk)', `${fmt(L.Axial_kN)} kN`],
    ];
  if (d.kind === 'beam')
    return [
      ['Self-weight', `${fmt(L.self_weight_kN_per_m)} kN/m`],
      ['From slabs', `${fmt(L.slab_DL_kN_per_m)} kN/m`],
      ['Dead load, Gk', `${fmt(L.DL_kN_per_m)} kN/m`],
      ['Dead load, ULS', `${fmt(L.DL_ULS_kN_per_m)} kN/m`],
    ];
  return [
    ['Dead load, Gk', `${fmt(L.DL_kPa)} kPa`],
    ['Dead load, ULS', `${fmt(L.DL_ULS_kPa)} kPa`],
  ];
}

export default function StructuralPanel({
  projectId,
  entityId,
  entityType,
  navigate,
  fetchImpl,
  refreshKey,
}: StructuralPanelProps) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const visible = !!entityId && !!entityType && STRUCTURAL.includes(entityType);

  useEffect(() => {
    if (!visible || !entityId) return;
    const ctl = new AbortController();
    setState({ status: 'loading' });
    fetchStructuralMember(entityId, projectId, { fetchImpl, signal: ctl.signal })
      .then((data) => setState({ status: 'ready', data }))
      .catch((e: unknown) => {
        if (ctl.signal.aborted) return;
        if (e instanceof StructuralLoadError && e.status === 404) setState({ status: 'not_synced' });
        else setState({ status: 'error', message: e instanceof Error ? e.message : 'Could not load structural data' });
      });
    return () => ctl.abort();
  }, [visible, entityId, projectId, fetchImpl, refreshKey, attempt]);

  const designNow = useCallback(() => {
    if (!entityId) return;
    const url = buildStructureBuilderUrl(entityId, projectId);
    if (navigate) navigate(url);
    else window.location.assign(url);
  }, [entityId, projectId, navigate]);

  if (!visible) return null;

  return (
    <section aria-label="Structural member" data-testid="structural-panel" style={{ padding: 12 }}>
      <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>Structural member</h3>

      {state.status === 'loading' && <p role="status">Loading structural data…</p>}

      {state.status === 'not_synced' && (
        <p role="status">This element has not been added to the structural model yet.</p>
      )}

      {state.status === 'error' && (
        <div role="alert">
          <p>{state.message}</p>
          <button type="button" onClick={() => setAttempt((a) => a + 1)}>
            Retry
          </button>
        </div>
      )}

      {state.status === 'ready' && (
        <>
          <dl style={{ margin: 0 }}>
            <dt>Type</dt>
            <dd data-testid="sp-type" style={{ textTransform: 'capitalize' }}>
              {state.data.kind} · {state.data.structural_member_id}
            </dd>
            <dt>Section</dt>
            <dd data-testid="sp-section">{sectionLabel(state.data)}</dd>
            {state.data.kind !== 'slab' && (
              <>
                <dt>{state.data.kind === 'beam' ? 'Span' : 'Height'}</dt>
                <dd>{fmt(state.data.geometry.length_m)} m</dd>
              </>
            )}
            {state.data.kind === 'slab' && (
              <>
                <dt>Area</dt>
                <dd>{fmt(state.data.geometry.area_m2)} m²</dd>
              </>
            )}
            <dt>Code</dt>
            <dd>
              {state.data.code} · main bars {state.data.reinforcement.main_grade} (fy {state.data.reinforcement.fy_main}), links{' '}
              {state.data.reinforcement.link_grade} (fy {state.data.reinforcement.fy_link})
            </dd>
          </dl>

          <h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Estimated loads</h4>
          <dl data-testid="sp-loads" style={{ margin: 0 }}>
            {loadRows(state.data).map(([k, v]) => (
              <React.Fragment key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </React.Fragment>
            ))}
          </dl>
          {state.data.loads.basis && <p style={{ fontSize: 12, opacity: 0.75 }}>{String(state.data.loads.basis)}</p>}

          {state.data.requires_design && <p style={{ fontSize: 12 }}>Preliminary — design required.</p>}

          <button type="button" onClick={designNow}>
            Design Now
          </button>
        </>
      )}
    </section>
  );
}

export type { StructuralKind };
