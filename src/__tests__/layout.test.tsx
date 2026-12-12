// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { LayoutView, VIEW_MIME } from '../components/BIM/Views/LayoutView';
import layout, { addSheet, moveFrame, placeView, resizeFrame } from '../store/layoutSlice';
import type { ViewRef } from '../components/BIM/Layout/layoutGeometry';

afterEach(cleanup);
const plan: ViewRef = { viewId: 'gf', viewType: 'floorPlan', name: 'Ground Floor Plan', extent: { width: 20000, height: 12000 } };
const project = { id: 'p1', name: 'Kileleshwa Apartments', client: 'Acme Ltd', location: 'Nairobi' };
const makeStore = () => configureStore({ reducer: { layout, project: (s = project) => s } });
const setup = () => {
  const store = makeStore();
  store.dispatch(addSheet({ id: 's1', size: 'A1', date: '2026-12-08' }));
  render(<Provider store={store}><LayoutView /></Provider>);
  return store;
};
const drop = () => fireEvent.drop(screen.getByTestId('sheet'), {
  dataTransfer: { getData: (t: string) => (t === VIEW_MIME ? JSON.stringify(plan) : '') },
});
const frameOf = (s: ReturnType<typeof makeStore>) => s.getState().layout.sheets[0].frames[0];

describe('Layout sheets', () => {
  it('drop Floor Plan on A1 renders a ViewFrame at 1:100', () => {
    const store = setup();
    drop();
    expect(screen.getByTestId('view-frame').dataset.scale).toBe('100');
    expect(screen.getByText('GROUND FLOOR PLAN 1:100')).toBeTruthy();
    expect(frameOf(store)).toMatchObject({ x: 30, y: 10, w: 210, h: 140 });
  });
  it('title block takes the project name from Redux and leaves sign-offs blank', () => {
    setup();
    const tb = within(screen.getByTestId('title-block'));
    expect(tb.getByText('Project Title:').parentElement!.textContent).toContain('Kileleshwa Apartments');
    expect(tb.getByText('Approved By:').parentElement!.textContent!.trim()).toBe('Approved By:');
  });
  it('context menu sets scale and removes the view', () => {
    setup();
    drop();
    fireEvent.contextMenu(screen.getByTestId('view-frame'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: '1:200' }));
    expect(screen.getByText('GROUND FLOOR PLAN 1:200')).toBeTruthy();
    fireEvent.contextMenu(screen.getByTestId('view-frame'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove View' }));
    expect(screen.queryByTestId('view-frame')).toBeNull();
  });
  it('resizing picks the scale that fits, and snaps to 10 mm', () => {
    const s = makeStore();
    s.dispatch(addSheet({ id: 's1', size: 'A1', date: '2026-12-08' }));
    s.dispatch(placeView({ sheetId: 's1', frameId: 'f', view: plan, x: 47, y: 53 }));
    expect(frameOf(s)).toMatchObject({ x: 50, y: 50 });
    s.dispatch(resizeFrame({ sheetId: 's1', frameId: 'f', w: 413, h: 268 }));
    expect(frameOf(s)).toMatchObject({ w: 410, h: 270, scale: 50 });
    s.dispatch(resizeFrame({ sheetId: 's1', frameId: 'f', w: 120, h: 90 }));
    expect(frameOf(s).scale).toBe(200);
  });
  it('keeps frames off the title block and numbers sheets 1, 2, 3', () => {
    const s = makeStore();
    ['a', 'b', 'c'].forEach((id) => s.dispatch(addSheet({ id, size: 'A1', date: '2026-12-08' })));
    expect(s.getState().layout.sheets.map((x) => x.number)).toEqual([1, 2, 3]);
    s.dispatch(placeView({ sheetId: 'a', frameId: 'f', view: plan, x: 0, y: 0 }));
    s.dispatch(moveFrame({ sheetId: 'a', frameId: 'f', x: 5000, y: 5000 }));
    const f = frameOf(s);
    expect(f.y + f.h).toBeLessThanOrEqual(594 - 10 - 50);
    expect(f.x + f.w).toBeLessThanOrEqual(841 - 10);
  });
});
