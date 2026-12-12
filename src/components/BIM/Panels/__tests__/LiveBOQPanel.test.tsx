// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LiveBOQPanel, { FLASH_MS } from '../LiveBOQPanel';
import type { BoqRow, QsEvent, QsSyncClient } from '../qsSyncClient';

const row = (extra: Partial<BoqRow> = {}): BoqRow => ({
  item_code: 'L.PLASTER.WALL', section: 'L', section_title: 'Finishes', description: 'wall_plaster',
  quantity: 15, unit: 'm2', rate_KES: 100, amount_KES: 1500, informational: false, ...extra,
});

function fakeClient() {
  let listener: (e: QsEvent) => void = () => {};
  const client: QsSyncClient = {
    projectId: 'p',
    push: async () => {},
    refresh: async () => {},
    exportBoq: async () => new Blob(),
    subscribe: (l) => { listener = l; return () => {}; },
  };
  const send = (rows: BoqRow[], total = 1500) =>
    act(() => listener({ kind: 'delta', rows, total_KES: total, unrated_count: 0 }));
  return { client, send };
}

const tr = () => document.querySelector('[data-item="L.PLASTER.WALL"]');

describe('LiveBOQPanel', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('applies the green flash class within 100ms', () => {
    const { client, send } = fakeClient();
    render(<LiveBOQPanel client={client} />);
    send([row({ change: 'added', flash: 'add' })]);
    act(() => { vi.advanceTimersByTime(99); });
    expect(tr()?.classList.contains('boq-row--flash-add')).toBe(true);
    expect(screen.getByTestId('boq-total').textContent).toBe('1,500.00');
    act(() => { vi.advanceTimersByTime(FLASH_MS); });
    expect(tr()?.classList.contains('boq-row--flash-add')).toBe(false);
  });

  it('flashes a removed row red, then drops it', () => {
    const { client, send } = fakeClient();
    render(<LiveBOQPanel client={client} />);
    send([row({ change: 'added', flash: 'add' })]);
    send([row({ change: 'removed', flash: 'delete', quantity: 0, amount_KES: 0 })], 0);
    expect(tr()?.classList.contains('boq-row--flash-delete')).toBe(true);
    act(() => { vi.advanceTimersByTime(FLASH_MS); });
    expect(tr()).toBeNull();
  });

  it('keeps a row that is re-added while its delete flash is running', () => {
    const { client, send } = fakeClient();
    render(<LiveBOQPanel client={client} />);
    send([row({ change: 'removed', flash: 'delete', quantity: 0 })], 0);
    act(() => { vi.advanceTimersByTime(400); });
    send([row({ change: 'added', flash: 'add' })]);
    act(() => { vi.advanceTimersByTime(FLASH_MS); });
    expect(tr()).not.toBeNull();
  });
});
