import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';

const viewportListeners: Array<(v: unknown) => void> = [];
let currentViewport = { minX: 0, minY: 0, maxX: 10000, maxY: 5000, widthPx: 1000, heightPx: 500 };

vi.mock('../../../lib/mlightcad', () => ({
  default: {
    setLayerFilter: vi.fn(),
    setLayerVisible: vi.fn(),
    clearEntities: vi.fn(),
    addEntities: vi.fn(),
    animateCameraTo: vi.fn(),
    setGrid: vi.fn(),
    getViewport: vi.fn(() => currentViewport),
    onViewportChange: vi.fn((cb: (v: unknown) => void) => {
      viewportListeners.push(cb);
      return () => {
        const i = viewportListeners.indexOf(cb);
        if (i >= 0) viewportListeners.splice(i, 1);
      };
    }),
  },
}));

import MLightCAD from '../../../lib/mlightcad';
import FloorPlanView from './FloorPlanView';

const mock = MLightCAD as unknown as Record<string, ReturnType<typeof vi.fn>>;

const makeStore = (extraEntities: unknown[] = []) =>
  configureStore({
    reducer: {
      engineeringModel: (
        s = {
          storeys: [
            { id: 'S0', name: 'Ground Floor' },
            { id: 'S1', name: 'First Floor' },
          ],
          entities: [
            { id: 'a', storey_id: 'S0', layer: 'WALLS_G', bbox: [0, 0, 10000, 200] },
            { id: 'b', storey_id: 'S0', layer: 'COLS_G', bbox: [0, 0, 400, 400] },
            { id: 'c', storey_id: 'S0', layer: 'OTHER', bbox: [0, 0, 1, 1] },
            { id: 'd', storey_id: 'S1', layer: 'WALLS_1', bbox: [0, 0, 8000, 200] },
            ...extraEntities,
          ],
        },
      ) => s,
      bim: (
        s = {
          manifest: {
            layers: [
              { name: 'WALLS_G', storey_ids: ['S0'] },
              { name: 'COLS_G', storey_ids: ['S0'] },
              { name: 'WALLS_1', storey_ids: ['S1'] },
            ],
          },
        },
      ) => s,
    },
  });

const renderView = (store: ReturnType<typeof makeStore>, props: { storeyId: string; elevation_mm: number }) =>
  render(
    <Provider store={store}>
      <FloorPlanView {...props} />
    </Provider>,
  );

let roCallback: (() => void) | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  viewportListeners.length = 0;
  currentViewport = { minX: 0, minY: 0, maxX: 10000, maxY: 5000, widthPx: 1000, heightPx: 500 };
  roCallback = undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        roCallback = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('FloorPlanView', () => {
  it('renders storey label "Ground Floor +0.000" when elevation_mm=0', () => {
    renderView(makeStore(), { storeyId: 'S0', elevation_mm: 0 });
    expect(screen.getByTestId('storey-label').textContent).toBe('Ground Floor +0.000');
  });

  it('calls MLightCAD.setLayerFilter with correct layers on storeyId change', () => {
    const store = makeStore();
    const { rerender } = renderView(store, { storeyId: 'S0', elevation_mm: 0 });
    expect(mock.setLayerFilter).toHaveBeenLastCalledWith(['WALLS_G', 'COLS_G']);

    rerender(
      <Provider store={store}>
        <FloorPlanView storeyId="S1" elevation_mm={3200} />
      </Provider>,
    );
    expect(mock.setLayerFilter).toHaveBeenLastCalledWith(['WALLS_1']);
    expect(screen.getByTestId('storey-label').textContent).toBe('First Floor +3.200');
  });

  it('scale bar updates on viewport resize', () => {
    renderView(makeStore(), { storeyId: 'S0', elevation_mm: 0 });
    // 10000 mm / 1000 px = 10 mm/px -> 1000 mm raw target -> "1 m"
    expect(screen.getByTestId('scale-bar-label').textContent).toBe('1 m');

    currentViewport = { minX: 0, minY: 0, maxX: 10000, maxY: 5000, widthPx: 100, heightPx: 50 };
    act(() => roCallback?.());
    // 100 mm/px -> 10 m
    expect(screen.getByTestId('scale-bar-label').textContent).toBe('10 m');

    act(() => {
      viewportListeners.forEach((cb) =>
        cb({ minX: 0, minY: 0, maxX: 1000, maxY: 500, widthPx: 1000, heightPx: 500 }),
      );
    });
    expect(screen.getByTestId('scale-bar-label').textContent).toBe('100 mm');
  });

  it('only loads entities on the storey and in its layers', () => {
    renderView(makeStore(), { storeyId: 'S0', elevation_mm: 0 });
    const loaded = mock.addEntities.mock.calls.flatMap((c) => c[0] as Array<{ id: string }>);
    expect(loaded.map((e) => e.id).sort()).toEqual(['a', 'b']);
  });

  it('animates camera 300ms on storey change, instant on first mount', () => {
    const store = makeStore();
    const { rerender } = renderView(store, { storeyId: 'S0', elevation_mm: 0 });
    expect(mock.animateCameraTo.mock.calls[0][1]).toEqual({ duration_ms: 0, easing: 'ease' });
    rerender(
      <Provider store={store}>
        <FloorPlanView storeyId="S1" elevation_mm={3200} />
      </Provider>,
    );
    expect(mock.animateCameraTo.mock.calls.at(-1)?.[1]).toEqual({ duration_ms: 300, easing: 'ease' });
  });

  it('toggles grid with 1 m dashed spacing at 0.2 opacity', () => {
    renderView(makeStore(), { storeyId: 'S0', elevation_mm: 0 });
    act(() => screen.getByTestId('grid-toggle').click());
    expect(mock.setGrid).toHaveBeenLastCalledWith({
      visible: true,
      spacing_mm: 1000,
      dashed: true,
      opacity: 0.2,
    });
  });

  it('lazy-loads tiles when entity count exceeds 500', () => {
    vi.useFakeTimers();
    const many = Array.from({ length: 600 }, (_, i) => ({
      id: `m${i}`,
      storey_id: 'S0',
      layer: 'WALLS_G',
      bbox: [i * 100, 0, i * 100 + 50, 50],
    }));
    renderView(makeStore(many), { storeyId: 'S0', elevation_mm: 0 });
    // viewport covers x 0..10000 only; entities beyond are not loaded until viewport moves
    act(() => {
      vi.advanceTimersByTime(100);
    });
    const first = mock.addEntities.mock.calls.flatMap((c) => c[0] as unknown[]).length;
    expect(first).toBeLessThan(602);

    act(() => {
      viewportListeners.forEach((cb) =>
        cb({ minX: 0, minY: -1000, maxX: 100000, maxY: 1000, widthPx: 1000, heightPx: 500 }),
      );
      vi.advanceTimersByTime(100);
    });
    const total = mock.addEntities.mock.calls.flatMap((c) => c[0] as unknown[]).length;
    expect(total).toBe(602);
    vi.useRealTimers();
  });
});
