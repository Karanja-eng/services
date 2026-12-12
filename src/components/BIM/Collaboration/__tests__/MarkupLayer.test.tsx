import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkupLayer } from '../MarkupLayer';
import { cloudPath, parseAnchor } from '../geometry';
import type { Markup } from '../types';

// jsdom has no PointerEvent
class PE extends MouseEvent {
  pointerId: number; pointerType: string;
  constructor(type: string, init: any = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; this.pointerType = init.pointerType ?? 'mouse'; }
}
(globalThis as any).PointerEvent = PE;

class MockWS {
  static instances: MockWS[] = [];
  static autoOpen = true;
  onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: () => void; onerror?: () => void;
  constructor(public url: string) {
    MockWS.instances.push(this);
    setTimeout(() => (MockWS.autoOpen ? this.onopen?.() : this.onclose?.()), 0);
  }
  close() { this.onclose?.(); }
}

const VB = { x: 0, y: 0, w: 1000, h: 1000 };
const mk = (id: string, over: Partial<Markup> = {}): Markup => ({
  id, project_id: 'p1', view_id: 'v1', type: 'pin', geometry: 'M50 60', text: 'Check cover',
  colour: '#1E88E5', author: 'Wanjiru', timestamp: '2026-12-08T08:00:00Z', resolved: false, ...over,
});

let serverList: Markup[];
let failPost: boolean;
let fetchMock: ReturnType<typeof vi.fn>;
const calls = (method: string) => fetchMock.mock.calls.filter(([, i]) => (i?.method ?? 'GET') === method);

beforeEach(() => {
  localStorage.clear();
  serverList = []; failPost = false; MockWS.instances = []; MockWS.autoOpen = true;
  vi.stubGlobal('WebSocket', MockWS);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    { left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON() {} } as DOMRect);
  fetchMock = vi.fn(async (url: string, init: any = {}) => {
    const method = init.method ?? 'GET';
    if (method === 'GET') return new Response(JSON.stringify(serverList), { status: 200 });
    if (failPost) throw new TypeError('network down');
    if (method === 'POST') return new Response(init.body, { status: 201 });
    if (method === 'PATCH') {
      const id = url.split('/').slice(-2)[0];
      return new Response(JSON.stringify({ ...(serverList.find(m => m.id === id) ?? mk(id)), resolved: true }), { status: 200 });
    }
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const setup = (tool: any = 'pin') =>
  render(<MarkupLayer projectId="p1" viewId="v1" viewBox={VB} author="Joseph" initialTool={tool} wsBaseUrl="ws://test" />);
const queued = () => JSON.parse(localStorage.getItem('fundi.bim.markup.queue.v1') ?? '[]');

describe('MarkupLayer', () => {
  it('pin comment at (100,200) is stored with correct view_id and SVG point', async () => {
    const { container } = setup('pin');
    const svg = container.querySelector('svg')!;
    fireEvent.pointerDown(svg, { clientX: 100, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(svg, { clientX: 100, clientY: 200, pointerId: 1 });
    fireEvent.change(await screen.findByLabelText('Comment'), { target: { value: 'Lap length?' } });
    fireEvent.click(screen.getByText('Save'));

    await waitFor(() => expect(calls('POST')).toHaveLength(1));
    const body = JSON.parse(calls('POST')[0][1].body);
    expect(body).toMatchObject({ project_id: 'p1', view_id: 'v1', type: 'pin', geometry: 'M100 200', text: 'Lap length?' });
    expect(parseAnchor(body.geometry)).toEqual({ x: 100, y: 200 });
    expect(container.querySelector(`[data-testid="markup-${body.id}"]`)).not.toBeNull(); // optimistic render
  });

  it('resolve sets resolved=true and hides the markup in the view', async () => {
    serverList = [mk('m1')];
    setup('none');
    fireEvent.click(await screen.findByTestId('markup-m1'));
    fireEvent.click(screen.getByText('Resolve'));

    await waitFor(() => expect(calls('PATCH')[0][0]).toBe('/api/bim/markup/m1/resolve'));
    await waitFor(() => expect(screen.queryByTestId('markup-m1')).toBeNull());
    fireEvent.click(screen.getByLabelText('Show resolved'));
    expect(screen.getByTestId('markup-m1').getAttribute('data-resolved')).toBe('true');
  });

  it('WebSocket markup_added updates the layer within 200ms (other views ignored)', async () => {
    setup('none');
    await waitFor(() => expect(screen.getByTestId('sync-status').textContent).toBe('Live'));
    const ws = MockWS.instances.at(-1)!;
    expect(ws.url).toBe('ws://test/ws/bim/p1');

    const t0 = performance.now();
    act(() => ws.onmessage!({ data: JSON.stringify({ event: 'markup_added', markup: mk('m2') }) }));
    expect(screen.getByTestId('markup-m2')).toBeTruthy();
    expect(performance.now() - t0).toBeLessThan(200);

    act(() => ws.onmessage!({ data: JSON.stringify({ event: 'markup_added', markup: mk('m3', { view_id: 'v2' }) }) }));
    expect(screen.queryByTestId('markup-m3')).toBeNull();

    act(() => ws.onmessage!({ data: JSON.stringify({ event: 'markup_resolved', markup: mk('m2', { resolved: true }) }) }));
    expect(screen.queryByTestId('markup-m2')).toBeNull();
  });

  it('queues offline in localStorage and syncs on reconnect', async () => {
    failPost = true;
    const { container } = setup('pin');
    const svg = container.querySelector('svg')!;
    fireEvent.pointerDown(svg, { clientX: 10, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(svg, { clientX: 10, clientY: 20, pointerId: 1 });
    fireEvent.change(await screen.findByLabelText('Comment'), { target: { value: 'No signal on site' } });
    fireEvent.click(screen.getByText('Save'));

    await waitFor(() => expect(queued()).toHaveLength(1));
    expect(screen.getByTestId('sync-status').textContent).toContain('1 queued');
    expect(container.querySelectorAll('[data-testid^="markup-m"], [data-resolved]')).toHaveLength(1); // still visible

    failPost = false;
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(queued()).toHaveLength(0));
  });

  it('falls back to 10s polling when the socket is unavailable', async () => {
    MockWS.autoOpen = false;
    vi.useFakeTimers();
    setup('none');
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const before = calls('GET').length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(calls('GET').length).toBeGreaterThan(before);
    expect(screen.getByTestId('sync-status').textContent).toBe('Syncing');
  });

  it('touch: two-finger drag draws a cloud, long-press opens the stamp picker', async () => {
    const { container } = setup('auto');
    const svg = container.querySelector('svg')!;
    const t = (id: number, x: number, y: number) => ({ pointerId: id, pointerType: 'touch', clientX: x, clientY: y });
    fireEvent.pointerDown(svg, t(1, 100, 100)); fireEvent.pointerDown(svg, t(2, 110, 100));
    for (const [x, y] of [[200, 100], [300, 120], [320, 220], [300, 320], [200, 340], [100, 320], [80, 220], [90, 120]]) {
      fireEvent.pointerMove(svg, t(1, x, y)); fireEvent.pointerMove(svg, t(2, x + 10, y));
    }
    fireEvent.pointerUp(svg, t(1, 90, 120));
    expect(await screen.findByLabelText('Add markup')).toBeTruthy();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(JSON.parse(calls('POST')[0][1].body).type).toBe('cloud'));
    fireEvent.pointerUp(svg, t(2, 100, 120));

    fireEvent.pointerDown(svg, t(3, 500, 500));
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy(), { timeout: 1500 });
    fireEvent.click(screen.getByText('APPROVED'));
    await waitFor(() => expect(calls('POST').map(c => JSON.parse(c[1].body).type)).toContain('stamp'));
  });
});

describe('cloudPath', () => {
  it('turns a freehand loop into a closed scalloped path; ignores tiny strokes', () => {
    const ring = Array.from({ length: 40 }, (_, i) => ({ x: 200 + 100 * Math.cos((i / 40) * 2 * Math.PI), y: 200 + 100 * Math.sin((i / 40) * 2 * Math.PI) }));
    const d = cloudPath(ring, 24)!;
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    expect((d.match(/A/g) ?? []).length).toBeGreaterThanOrEqual(20);
    expect(cloudPath([{ x: 0, y: 0 }, { x: 5, y: 5 }], 24)).toBeNull();
  });
});
