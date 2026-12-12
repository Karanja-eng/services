import React, { useEffect, useRef, useState } from 'react';
import { title, toDxf } from './interiorElevationDrawing';
import { cycleFace, FACES } from './faces';
import type { Face, InteriorElevation, RoomRef } from './interiorElevationTypes';
import type { CadRenderer } from './mlightcadRenderer';

export interface InteriorElevationViewProps {
  projectId: string;
  storeyId: string;
  rooms: RoomRef[];
  /** pass mlightcadRenderer in the app; tests pass a fake */
  renderer: CadRenderer;
  /** set by the navigator */
  roomId?: string;
  face?: Face;
  onSelectionChange?: (roomId: string, face: Face) => void;
  fetcher?: typeof fetch;
}

export function InteriorElevationView({
  projectId, storeyId, rooms, renderer, roomId, face, onSelectionChange, fetcher,
}: InteriorElevationViewProps) {
  const storeyRooms = rooms.filter((r) => r.storeyId === storeyId);
  const [selection, setSelection] = useState<{ roomId?: string; face: Face }>({
    roomId, face: face ?? 'N',
  });
  // follow navigator clicks
  useEffect(() => {
    setSelection((s) => ({ roomId: roomId ?? s.roomId, face: face ?? s.face }));
  }, [roomId, face]);

  const activeRoom = storeyRooms.find((r) => r.id === selection.roomId) ?? storeyRooms[0];
  const activeRoomId = activeRoom?.id;
  const activeFace = selection.face;
  const key = `${projectId}/${activeRoomId}/${activeFace}`;

  const [result, setResult] = useState<{ key: string; data?: InteriorElevation; error?: string }>();
  const current = result?.key === key ? result : undefined; // never show a stale face

  useEffect(() => {
    if (!activeRoomId) return;
    const abort = new AbortController();
    (async () => {
      try {
        const res = await (fetcher ?? fetch)('/api/bim/interior-elevation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project_id: projectId, room_id: activeRoomId, face_direction: activeFace,
          }),
          signal: abort.signal,
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(typeof body.detail === 'string' ? body.detail : `Request failed (${res.status})`);
        }
        const data = (await res.json()) as InteriorElevation;
        if (!abort.signal.aborted) setResult({ key, data });
      } catch (e) {
        if (!abort.signal.aborted) setResult({ key, error: (e as Error).message });
      }
    })();
    return () => abort.abort();
  }, [projectId, activeRoomId, activeFace, key, fetcher]);

  // Renders are queued so a slow earlier one cannot overwrite a newer face.
  const hostRef = useRef<HTMLDivElement>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(key);
  latest.current = key;
  const [drawn, setDrawn] = useState<{ key: string; error?: string }>();

  useEffect(() => {
    const data = result?.data;
    if (!data || result.key !== key) return;
    queue.current = queue.current.then(async () => {
      const host = hostRef.current;
      if (!host || latest.current !== key) return;
      try {
        await renderer.render(host, `${activeRoomId}-${activeFace}.dxf`, toDxf(data));
        setDrawn({ key });
      } catch (e) {
        setDrawn({ key, error: (e as Error).message });
      }
    });
  }, [result, key, renderer, activeRoomId, activeFace]);

  if (!activeRoom) return <p>No rooms on this storey.</p>;

  const select = (nextRoom: string, nextFace: Face) => {
    setSelection({ roomId: nextRoom, face: nextFace });
    onSelectionChange?.(nextRoom, nextFace);
  };
  const error = current?.error ?? (drawn?.key === key ? drawn.error : undefined);
  const ready = !!current?.data && drawn?.key === key && !drawn.error;

  return (
    <section aria-label="Interior elevation"
      style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 400 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8 }}>
        <label>
          Room{' '}
          <select value={activeRoom.id} onChange={(e) => select(e.target.value, activeFace)}>
            {storeyRooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <button type="button" aria-label="Previous face"
          onClick={() => select(activeRoom.id, cycleFace(activeFace, -1))}>←</button>
        <span>{FACES.map((f) => (
          <button key={f} type="button" aria-pressed={f === activeFace}
            onClick={() => select(activeRoom.id, f)}>{f}</button>
        ))}</span>
        <button type="button" aria-label="Next face"
          onClick={() => select(activeRoom.id, cycleFace(activeFace, 1))}>→</button>
        <h2 style={{ margin: 0, fontSize: 16 }}>
          {current?.data ? title(current.data) : activeRoom.name.toUpperCase()}
        </h2>
      </div>
      {error && <p role="alert">{error}</p>}
      {!error && !ready && <p role="status">Loading elevation…</p>}
      <div ref={hostRef} data-testid="cad-host"
        style={{ flex: 1, position: 'relative', visibility: ready ? 'visible' : 'hidden' }} />
    </section>
  );
}

export default InteriorElevationView;
