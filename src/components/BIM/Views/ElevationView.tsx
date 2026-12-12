import * as React from 'react';
import { useEffect, useState } from 'react';
import { ElevationTitleBlock } from './ElevationTitleBlock';
import {
  CadViewport, ElevationResponse, layerName, openingLabels, storeyDimensions,
} from './elevationDrawing';

export interface ElevationViewProps {
  projectId: string;
  projectName: string;
  elevationId: string;
  directionDeg: number;
  /** null until the MLightCAD canvas is ready. Keep the reference stable. */
  viewport: CadViewport | null;
  scale?: number;
}

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; key: string; data: ElevationResponse };

export default function ElevationView({
  projectId, projectName, elevationId, directionDeg, viewport, scale = 100,
}: ElevationViewProps) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [showDims, setShowDims] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const layer = layerName(directionDeg);
  const dimsLayer = `${layer}_OPENING_DIMS`;
  const requestKey = `${projectId}|${elevationId}|${directionDeg}`;

  useEffect(() => {
    const abort = new AbortController();
    setState({ status: 'loading' });
    (async () => {
      try {
        const res = await fetch('/api/bim/generate-elevation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project_id: projectId, elevation_id: elevationId, direction_deg: directionDeg,
          }),
          signal: abort.signal,
        });
        if (!res.ok) throw new Error(`Server returned ${res.status}`);
        const data = (await res.json()) as ElevationResponse;
        if (!abort.signal.aborted) setState({ status: 'ready', key: requestKey, data });
      } catch (err) {
        if (!abort.signal.aborted) {
          setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
        }
      }
    })();
    return () => abort.abort();
  }, [projectId, elevationId, directionDeg, requestKey, attempt]);

  // Ignore data left over from the previous props during the first render after a change.
  const data = state.status === 'ready' && state.key === requestKey ? state.data : null;

  useEffect(() => {
    if (!viewport || !data) return;
    viewport.resetLayer(layer);
    viewport.addEntities(layer, [
      ...data.elevation_entities,
      ...storeyDimensions(data.storey_lines, layer),
    ]);
    return () => viewport.resetLayer(layer);
  }, [viewport, data, layer]);

  useEffect(() => {
    if (!viewport || !data || !showDims) return;
    viewport.resetLayer(dimsLayer);
    viewport.addEntities(dimsLayer, openingLabels(data.openings, dimsLayer));
    return () => viewport.resetLayer(dimsLayer);
  }, [viewport, data, dimsLayer, showDims]);

  return (
    <section aria-busy={state.status === 'loading'}>
      <label>
        <input type="checkbox" checked={showDims} onChange={(e) => setShowDims(e.target.checked)} />
        {' '}Show opening dimensions
      </label>
      {state.status === 'loading' && <p role="status">Generating elevation…</p>}
      {state.status === 'error' && (
        <p role="alert">
          Could not generate the elevation: {state.message}{' '}
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      <ElevationTitleBlock projectName={projectName} directionDeg={directionDeg} scale={scale} />
    </section>
  );
}
