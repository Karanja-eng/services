import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import bimAuthorReducer from '../../../../store/bimAuthorSlice';
import BIMAuthorToolbar from '../BIMAuthorToolbar';

function setup(onDrawModeChange?: (m: string) => void) {
  const store = configureStore({ reducer: { bimAuthor: bimAuthorReducer } });
  render(
    <Provider store={store}>
      <BIMAuthorToolbar onDrawModeChange={onDrawModeChange} />
    </Provider>
  );
  return store;
}

describe('BIMAuthorToolbar', () => {
  afterEach(cleanup);

  it('sets activeTool to wall when W is pressed', () => {
    const store = setup();
    fireEvent.keyDown(window, { key: 'w' });
    expect(store.getState().bimAuthor.activeTool).toBe('wall');
  });

  it.each([
    ['d', 'door'],
    ['n', 'window'],
    ['c', 'column'],
    ['b', 'beam'],
    ['s', 'slab'],
    ['r', 'room'],
  ])('maps %s to %s', (key, tool) => {
    const store = setup();
    fireEvent.keyDown(window, { key });
    expect(store.getState().bimAuthor.activeTool).toBe(tool);
  });

  it('returns to Select on Escape', () => {
    const store = setup();
    fireEvent.keyDown(window, { key: 'b' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(store.getState().bimAuthor.activeTool).toBe('select');
  });

  it('ignores shortcuts while typing in a text field and with modifier keys', () => {
    const store = setup();
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'w' });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(store.getState().bimAuthor.activeTool).toBe('select');
    input.remove();
  });

  it('reports the MLightCAD draw mode string and responds to clicks', () => {
    const onMode = vi.fn();
    const store = setup(onMode);
    expect(onMode).toHaveBeenLastCalledWith('select');
    fireEvent.click(screen.getByRole('button', { name: /^Door/ }));
    expect(store.getState().bimAuthor.activeTool).toBe('door');
    expect(onMode).toHaveBeenLastCalledWith('opening_door');
    expect(screen.getByRole('button', { name: /^Door/ })).toHaveAttribute('aria-pressed', 'true');
  });
});
