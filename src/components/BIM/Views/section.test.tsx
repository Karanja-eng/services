// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import { CadHostContext } from './cadHost';
import type { CadHost, DxfEntity, PlanPoint } from './cadHost';
import { SectionView, SectionPlanMarkers } from './SectionView';
import { buildSectionMarker } from './sectionMarker';
import { nextSectionLabel, displayLabel } from './sectionTypes';
import type { Section } from './sectionTypes';
import { AddSectionTool, cutPlaneFromPoints } from '../Tools/AddSectionTool';

function makeHost() {
  const downs: ((p: PlanPoint) => void)[] = [];
  const moves: ((p: PlanPoint) => void)[] = [];
  const layers = new Map<string, DxfEntity[]>();
  const host: CadHost = {
    createTemporaryLayer: vi.fn((n: string) => { if (!layers.has(n)) layers.set(n, []); }),
    removeLayer: vi.fn((n: string) => { layers.delete(n); }),
    clearLayer: vi.fn((n: string) => { layers.set(n, []); }),
    addEntities: vi.fn((n: string, e: DxfEntity[]) => { layers.set(n, [...(layers.get(n) ?? []), ...e]); }),
    getModelBounds: () => ({ minX: 0, minY: 0, maxX: 10000, maxY: 8000 }),
    onPlanPointerDown: (cb) => { downs.push(cb); return () => { downs.splice(downs.indexOf(cb), 1); }; },
    onPlanPointerMove: (cb) => { moves.push(cb); return () => { moves.splice(moves.indexOf(cb), 1); }; },
  };
  return { host, layers, click: (p: PlanPoint) => downs.slice().forEach((d) => d(p)), move: (p: PlanPoint) => moves.slice().forEach((m) => m(p)) };
}

const sectionA: Section = { id: 's1', label: 'A-A', cut_plane: { axis: 'x', offset_mm: 5000, direction: 1 } };
const wrap = (host: CadHost, ui: React.ReactNode) => <CadHostContext.Provider value={host}>{ui}</CadHostContext.Provider>;

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('SectionView', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        cut_entities: [{ type: 'LWPOLYLINE', layer: 'SECTION_CUT_s1', vertices: [] }],
        elevation_entities: [{ type: 'LWPOLYLINE', layer: 'SECTION_CUT_s1', vertices: [] }],
        bounds: { min_u: -2100, min_v: 0, max_u: -1900, max_v: 3000 }, warnings: [], skipped: [],
      }),
    }) as unknown as typeof fetch;
  });

  it('POSTs the cut plane on mount and loads entities into SECTION_CUT_{id}', async () => {
    const { host, layers } = makeHost();
    render(wrap(host, <SectionView projectId="p1" section={sectionA} />));

    await waitFor(() => expect(host.addEntities).toHaveBeenCalled());
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('/api/bim/cut-section');
    expect(JSON.parse(init.body)).toEqual({
      project_id: 'p1', section_id: 's1', cut_plane: { axis: 'x', offset_mm: 5000, direction: 1 },
    });
    expect(host.createTemporaryLayer).toHaveBeenCalledWith('SECTION_CUT_s1');
    const ents = layers.get('SECTION_CUT_s1')!;
    expect(ents.length).toBeGreaterThanOrEqual(2);
    expect(ents.some((e) => e.type === 'TEXT' && e.text === 'SECTION A-A')).toBe(true);
  });

  it('removes its temporary layer on unmount', async () => {
    const { host } = makeHost();
    const r = render(wrap(host, <SectionView projectId="p1" section={sectionA} />));
    await waitFor(() => expect(host.addEntities).toHaveBeenCalled());
    r.unmount();
    expect(host.removeLayer).toHaveBeenCalledWith('SECTION_CUT_s1');
  });

  it('shows a retry button when the API fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({ detail: 'project not found' }) }) as unknown as typeof fetch;
    const { host } = makeHost();
    const r = render(wrap(host, <SectionView projectId="p1" section={sectionA} />));
    await waitFor(() => expect(r.getByText('Retry')).toBeTruthy());
    expect(r.getByRole('status').textContent).toContain('project not found');
  });
});

describe('SectionPlanMarkers', () => {
  it('draws a marker in the plan layer once a section is created', () => {
    const { host, layers } = makeHost();
    const r = render(wrap(host, <SectionPlanMarkers sections={[]} />));
    expect(layers.get('SECTION_MARKERS')).toEqual([]);

    r.rerender(wrap(host, <SectionPlanMarkers sections={[sectionA]} />));
    const ents = layers.get('SECTION_MARKERS')!;
    expect(ents.filter((e) => e.type === 'LINE').length).toBeGreaterThanOrEqual(3); // 2 heavy ends + chain (+ arrow shafts)
    expect(ents.some((e) => e.type === 'LINE' && e.linetype === 'DASHDOT')).toBe(true);
    expect(ents.filter((e) => e.type === 'TEXT').map((e) => e.text)).toEqual(['A', 'A']);
    // every marker line sits on x = 5000 (axis x) or leaves it only along the view arrow
    const chain = ents.find((e) => e.linetype === 'DASHDOT')!;
    expect((chain.start as number[])[0]).toBe(5000);
    expect((chain.end as number[])[0]).toBe(5000);
  });
});

describe('AddSectionTool', () => {
  it('two clicks create a section with the next free label', () => {
    const { host, click } = makeHost();
    const onAdd = vi.fn();
    render(wrap(host, <AddSectionTool existingLabels={['A-A']} onAddSection={onAdd} />));
    click({ x: 1000, y: 4000 });
    expect(onAdd).not.toHaveBeenCalled();
    click({ x: 9000, y: 4100 });
    expect(onAdd).toHaveBeenCalledWith('B-B', { axis: 'y', offset_mm: 4000, direction: 1, extent_mm: [1000, 9000] });
  });

  it('F flips direction and a too-short second click is ignored', () => {
    const { host, click } = makeHost();
    const onAdd = vi.fn();
    render(wrap(host, <AddSectionTool existingLabels={[]} onAddSection={onAdd} />));
    click({ x: 1000, y: 4000 });
    click({ x: 1100, y: 4000 });
    expect(onAdd).not.toHaveBeenCalled();
    act(() => { fireEvent.keyDown(window, { key: 'f' }); });
    click({ x: 1000, y: 7000 });
    expect(onAdd).toHaveBeenCalledWith('A-A', { axis: 'x', offset_mm: 1000, direction: 1, extent_mm: [4000, 7000] });
  });
});

describe('pure helpers', () => {
  it('cutPlaneFromPoints snaps to the nearer axis and uses the left side as view direction', () => {
    expect(cutPlaneFromPoints({ x: 0, y: 0 }, { x: 5000, y: 300 })).toMatchObject({ axis: 'y', direction: 1 });
    expect(cutPlaneFromPoints({ x: 5000, y: 0 }, { x: 0, y: 300 })).toMatchObject({ axis: 'y', direction: -1 });
    expect(cutPlaneFromPoints({ x: 0, y: 0 }, { x: 300, y: 5000 })).toMatchObject({ axis: 'x', direction: -1 });
    expect(cutPlaneFromPoints({ x: 0, y: 0 }, { x: 10, y: 10 })).toBeNull();
  });
  it('labels', () => {
    expect(nextSectionLabel([])).toBe('A-A');
    expect(nextSectionLabel(['A-A', 'B-B'])).toBe('C-C');
    expect(nextSectionLabel(['B-B'])).toBe('A-A');
    expect(displayLabel('SECTION A-A')).toBe('SECTION A-A');
    expect(buildSectionMarker(sectionA, { minX: 0, minY: 0, maxX: 1, maxY: 1 }).length).toBeGreaterThan(0);
  });
});
