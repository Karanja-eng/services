import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import bimNavigatorReducer, {
  formatElevationMm,
  setNavigatorData,
} from '../../../../store/bimNavigatorSlice';
import type { BIMView, Storey } from '../../../../types/bim';
import { ProjectNavigator } from '../ProjectNavigator';

const storeys: Storey[] = [
  { id: 'st-b1', label: 'B1', elevation_mm: -3000 },
  { id: 'st-gf', label: 'GF', elevation_mm: 0 },
  { id: 'st-1f', label: '1F', elevation_mm: 3150 },
];

const views: BIMView[] = [
  { id: 'fp-b1', type: 'floor_plan', label: 'B1', storeyId: 'st-b1' },
  { id: 'fp-gf', type: 'floor_plan', label: 'GF', storeyId: 'st-gf' },
  { id: 'fp-1f', type: 'floor_plan', label: '1F', storeyId: 'st-1f' },
  { id: 'sec-aa', type: 'section', label: 'Section A-A' },
  { id: 'elev-n', type: 'elevation', label: 'North', elevation: 'north' },
  { id: 'ie-1', type: 'interior_elevation', label: 'Interior Elevation 1', storeyId: 'st-gf' },
  { id: '3d-persp', type: '3d', label: 'Perspective' },
  { id: 'det-1', type: 'detail', label: 'Detail 1' },
  { id: 'lay-1', type: 'layout', label: 'Sheet A-101', sheetId: 'sheet-a101' },
];

const setup = () => {
  const actions: Array<{ type: string; payload?: unknown }> = [];
  const store = configureStore({
    reducer: { bimNavigator: bimNavigatorReducer },
    middleware: (getDefault) =>
      getDefault().concat(() => (next) => (action: any) => {
        actions.push(action);
        return next(action);
      }),
  });
  store.dispatch(setNavigatorData({ storeys, views }));
  actions.length = 0;
  render(
    <Provider store={store}>
      <ProjectNavigator />
    </Provider>,
  );
  return { store, actions };
};

describe('ProjectNavigator', () => {
  it('renders all 7 groups', () => {
    setup();
    const groups = [
      ['floor_plan', 'Floors'],
      ['section', 'Sections'],
      ['elevation', 'Elevations'],
      ['interior_elevation', 'Interior Elevations'],
      ['3d', '3D Views'],
      ['detail', 'Details'],
      ['layout', 'Layouts'],
    ];
    expect(screen.getAllByTestId(/^nav-group-/)).toHaveLength(7);
    groups.forEach(([type, label]) => {
      const el = screen.getByTestId(`nav-group-${type}`);
      expect(el.textContent).toContain(label);
    });
  });

  it('click dispatches setActiveView', () => {
    const { store, actions } = setup();
    fireEvent.click(screen.getByText('Section A-A'));

    const dispatched = actions.find((a) => a.type === 'bimNavigator/setActiveView');
    expect(dispatched?.payload).toEqual({ type: 'section', id: 'sec-aa', storeyId: null });
    expect(store.getState().bimNavigator.activeView).toEqual({
      type: 'section',
      id: 'sec-aa',
      storeyId: null,
    });
  });

  it('rename via F2 updates label', () => {
    const { store } = setup();
    const row = screen.getByTestId('nav-view-det-1');
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: 'F2' });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('Detail 1');
    fireEvent.change(input, { target: { value: 'Stair Detail' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(store.getState().bimNavigator.views.find((v) => v.id === 'det-1')?.label).toBe(
      'Stair Detail',
    );
    expect(screen.getByText('Stair Detail')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('storey elevation label formatted correctly', () => {
    setup();
    expect(screen.getByText('B1 -3.000')).toBeTruthy();
    expect(screen.getByText('GF +0.000')).toBeTruthy();
    expect(screen.getByText('1F +3.150')).toBeTruthy();

    expect(formatElevationMm(0)).toBe('+0.000');
    expect(formatElevationMm(-3000)).toBe('-3.000');
    expect(formatElevationMm(3150)).toBe('+3.150');
    expect(formatElevationMm(-450)).toBe('-0.450');
  });
});
