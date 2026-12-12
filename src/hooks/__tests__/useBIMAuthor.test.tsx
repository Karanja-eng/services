import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import bimAuthorReducer from '../../store/bimAuthorSlice';
import { engineeringModelSynced, manifestRefreshRequested } from '../../store/bimAuthorActions';
import { useBIMAuthor, coalesceDelta, type CadEntityEventSource, type CanvasEntity } from '../useBIMAuthor';

const wall = (id = 'w1', extra: Record<string, unknown> = {}): CanvasEntity => ({
  id,
  type: 'wall',
  geometry: { start: [0, 0], end: [5, 0] },
  ...extra,
});

function makeSource() {
  const l = { add: [] as Array<(e: CanvasEntity) => void>, mod: [] as Array<(e: CanvasEntity) => void>, del: [] as Array<(e: CanvasEntity) => void> };
  const reg = (arr: Array<(e: CanvasEntity) => void>) => (cb: (e: CanvasEntity) => void) => {
    arr.push(cb);
    return () => arr.splice(arr.indexOf(cb), 1);
  };
  const source: CadEntityEventSource = {
    onEntityAdded: reg(l.add),
    onEntityModified: reg(l.mod),
    onEntityDeleted: reg(l.del),
  };
  return {
    source,
    added: (e: CanvasEntity) => l.add.forEach((f) => f(e)),
    modified: (e: CanvasEntity) => l.mod.forEach((f) => f(e)),
    deleted: (e: CanvasEntity) => l.del.forEach((f) => f(e)),
  };
}

const okResponse = () => ({
  ok: true,
  status: 200,
  json: async () => ({ updated_views: ['plan:L1', '3d:main'], bom_delta: { wall: { count: 1, length_m: 5 } } }),
});

function setup(fetchImpl: typeof fetch) {
  const actions: string[] = [];
  const store = configureStore({
    reducer: {
      bimAuthor: bimAuthorReducer,
      log: (s: unknown[] = [], a: { type: string }) => {
        actions.push(a.type);
        return s;
      },
    },
  });
  const src = makeSource();
  const wrapper = ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>;
  const hook = renderHook(
    () => useBIMAuthor({ projectId: 'p1', storeyId: 'L1', source: src.source, fetchImpl }),
    { wrapper }
  );
  return { store, src, actions, hook };
}

describe('useBIMAuthor', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('POSTs an entity add within 600ms', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse());
    const { src } = setup(fetchMock as unknown as typeof fetch);

    src.added(wall());
    await vi.advanceTimersByTimeAsync(499);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(101); // 600ms total
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/bim/sync-canvas');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      project_id: 'p1',
      storey_id: 'L1',
      entities_delta: [{ op: 'add', entity: wall() }],
    });
  });

  it('coalesces a burst of events into one POST', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse());
    const { src } = setup(fetchMock as unknown as typeof fetch);

    src.added(wall('w1'));
    await vi.advanceTimersByTimeAsync(200);
    src.modified(wall('w1', { layer: 'A-WALL' }));
    src.added(wall('w2'));
    await vi.advanceTimersByTimeAsync(600);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.entities_delta).toHaveLength(2);
    expect(body.entities_delta[0]).toMatchObject({ op: 'add', entity: { id: 'w1', layer: 'A-WALL' } });
  });

  it('sends nothing when an entity is added then deleted inside one window', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse());
    const { src } = setup(fetchMock as unknown as typeof fetch);

    src.added(wall());
    src.deleted(wall());
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('updates the engineering model and requests a manifest refresh on success', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse());
    const { src, actions, store } = setup(fetchMock as unknown as typeof fetch);

    src.added(wall());
    await vi.advanceTimersByTimeAsync(600);

    expect(actions).toContain(engineeringModelSynced.type);
    expect(actions).toContain(manifestRefreshRequested.type);
    expect(store.getState().bimAuthor.syncStatus).toBe('idle');
  });

  it('keeps the batch and retries after a failed request', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({}) })
      .mockResolvedValue(okResponse());
    const { src, store } = setup(fetchMock as unknown as typeof fetch);

    src.added(wall());
    await vi.advanceTimersByTimeAsync(500);
    expect(store.getState().bimAuthor.syncStatus).toBe('error');
    await vi.advanceTimersByTimeAsync(2000);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).entities_delta[0].entity.id).toBe('w1');
    expect(store.getState().bimAuthor.syncStatus).toBe('idle');
  });
});

describe('coalesceDelta', () => {
  it('turns delete-then-add (undo) into a modify', () => {
    const m = new Map();
    coalesceDelta(m, 'delete', wall());
    coalesceDelta(m, 'add', wall());
    expect(m.get('w1').op).toBe('modify');
  });
});
