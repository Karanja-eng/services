import { describe, expect, it } from 'vitest';
import type { BIMElement, BIMModel, BIMStoreAPI, ViewsState } from './bim-contract';
import { emptyModel } from './bim-store';
import { canon, loadFundi, repair, saveFundi } from './fundi-file';
import { createAutosave, type AutosaveSink } from './fundi-autosave';

const views: ViewsState = { sections: [], elevations: [], details: [], savedViews: [], tabs: [{ id: 't', kind: 'plan', refId: 's0', title: 'G' }], activeTabId: 't', custom: {} };
const wall = (id: string, x = 0): BIMElement => ({ id, kind: 'wall', name: id, discipline: 'architectural', storeyId: 's0', layer: 'A', material: 'brick', ifcClass: 'IfcWall', props: {}, confidence: 1, path: [{ x, y: 0 }, { x: x + 4.0000001, y: 0 }], closed: false, thickness: 0.2, height: 3, baseOffset: 0, justification: 'center', function: 'partition', finishes: [] });
const make = (n: number): BIMModel => ({ ...emptyModel({ name: 'P', ncaProjectNumber: 'N-1', date: '2026-01-31' }), storeys: [{ id: 's0', name: 'G', index: 0, elevation: 0, height: 3 }], elements: Array.from({ length: n }, (_, i) => wall(`w${i}`, i)) });
function rig() {
  let model = make(3);
  let emit = () => {};
  const files = new Map<string, Uint8Array>();
  const crash = { after: Infinity };
  const store = { getModel: () => model, subscribe: (l: Parameters<BIMStoreAPI['subscribe']>[0]) => { emit = () => l({ added: [], removed: [], modified: [], storeysChanged: false, metaChanged: false, siteChanged: false }, 'execute'); return () => {}; } } as unknown as BIMStoreAPI;
  const sink: AutosaveSink = {
    read: async k => files.get(k) ?? null,
    write: async (k, d) => { if (crash.after-- <= 0) { files.set(k, d.slice(0, d.length >> 1)); throw new Error('crash'); } files.set(k, d); },
  };
  const edit = (elements: BIMElement[]) => { model = { ...model, elements }; emit(); };
  const editModel = (next: BIMModel) => { model = next; emit(); };
  return { store, sink, files, crash, edit, editModel, get: () => model };
}

describe('fundi file', () => {
  it.each([3, 400])('round trips %i elements, with gzip chosen by size', async n => {
    const m = make(n);
    const r = await loadFundi(await saveFundi(m, views, { thumbnail: 'x', settings: { a: 1 } }));
    expect(r.report).toMatchObject({ ok: true, tampered: false, compressed: n === 400, fixes: [] });
    expect(r.model).toEqual(canon(m));
    expect(r.views).toEqual(views);
    expect(r.extras).toEqual({ thumbnail: 'x', settings: { a: 1 } });
  });
  it('flags tampering but keeps data, accepts reformatted JSON', async () => {
    const json = new TextDecoder().decode(await saveFundi(make(2), views));
    expect((await loadFundi(json.replace('"name":"w1"', '"name":"hax"'))).report).toMatchObject({ ok: true, tampered: true });
    expect((await loadFundi(JSON.stringify(JSON.parse(json), null, 2))).report.tampered).toBe(false);
  });
  it('reports corrupt input with a position and never throws', async () => {
    expect((await loadFundi('{"magic":"FUNDI",}')).report.error).toMatchObject({ code: 'parse', position: 17 });
    expect((await loadFundi((await saveFundi(make(400), views)).slice(0, 50))).report.error?.code).toBe('gzip');
    expect((await loadFundi('[1]')).report.error?.code).toBe('not_fundi');
  });
  it('migrates legacy v0 and opens future versions read-only', async () => {
    const r = await loadFundi(JSON.stringify({ meta: { projectName: ' Old ', ncaNumber: 'X', plot: 7 }, levels: [{ id: 'L0', elev: 0 }], elements: [{ id: 'a', type: 'wall', level: 'L0', path: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }] }));
    expect(r.report).toMatchObject({ ok: true, applied: [0, 1, 2, 3, 4], tampered: false });
    expect(r.model.meta).toMatchObject({ name: 'Old', ncaProjectNumber: 'X', custom: { plot: 7 } });
    expect(r.model.elements[0]).toMatchObject({ kind: 'wall', storeyId: 'L0', ifcClass: 'IfcWall' });
    const future = JSON.parse(new TextDecoder().decode(await saveFundi(make(1), views))) as { format: number };
    future.format = 9;
    expect((await loadFundi(JSON.stringify(future))).report.readOnly).toBe(true);
  });
  it('repairs injected faults without mutating input', () => {
    const door = { ...wall('d'), kind: 'door', hostWallId: 'gone', position: { x: 0, y: 0 } } as unknown as BIMElement;
    const slab = { ...wall('s'), kind: 'slab', boundary: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }], material: undefined, confidence: 5 } as unknown as BIMElement;
    const bad = { ...wall('n'), height: NaN } as BIMElement;
    const m: BIMModel = { ...make(0), storeys: [], elements: [wall('a'), wall('a'), door, slab, bad] };
    const { model, fixes } = repair(m);
    expect(model.elements.map(e => e.id)).toEqual(['a', 'a~2', 'd', 's']);
    expect(model.storeys[0]?.id).toBe('storey_ground');
    expect(model.elements[2]).toMatchObject({ hostWallId: null });
    expect(model.elements[3]).toMatchObject({ confidence: 1, material: 'generic', boundary: [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 0 }] });
    expect(model.unresolved[0]).toMatchObject({ id: 'n', suggestedKind: 'wall' });
    expect([fixes.length > 5, m.elements.length]).toEqual([true, 5]);
  });
});
describe('autosave', () => {
  it('persists site model changes in incremental recovery journals', async () => {
    const r = rig();
    const a = createAutosave(r.store, r.sink, { getViews: () => views });
    expect(await a.flush()).toBe(true);

    const site: NonNullable<BIMModel['site']> = {
      crs: {
        horizontalEpsg: 32737,
        verticalDatum: 'EGM96',
        calibration: {
          horizontal: {
            params: { a: 1, b: 0, tE: 10, tN: 20, scale: 1, rotationDeg: 0 },
            residuals: [{ id: 'CP1', dE: 0.01, dN: 0, dist: 0.01 }],
            rms: 0.01,
            controlIds: ['CP1'],
          },
        },
      },
      stations: [],
      boreholes: [],
      audit: [{
        id: 'audit-1',
        timestamp: '2026-12-20T00:00:00.000Z',
        action: 'upgrade_provenance',
        targetIds: ['plot-1'],
        fromProvenances: ['map-derived'],
        toProvenance: 'field-verified',
        attestation: { by: 'Surveyor', date: '2026-12-20', ref: 'REG-1' },
      }],
    };
    r.editModel({ ...r.get(), site });
    expect(await a.flush()).toBe(true);
    expect((await a.recover())?.model.site).toEqual(site);
    a.dispose();
  });

  it('recovers the last state after many edits, and the previous one after a crash at any write', async () => {
    const r = rig();
    const a = createAutosave(r.store, r.sink, { snapshotEvery: 3, getViews: () => views });
    expect(await a.recover()).toBeNull();
    for (let i = 0; i < 12; i++) {
      r.edit(i % 3 === 0 ? [wall(`n${i}`), ...r.get().elements] : i % 3 === 1 ? r.get().elements.slice(1) : r.get().elements.map((e, j) => j ? e : wall(e.id, i)));
      expect(await a.flush()).toBe(true);
      expect((await a.recover())?.model).toEqual(canon(r.get()));
    }
    for (let i = 0; i < 10; i++) {
      const good = canon(r.get());
      r.edit([...r.get().elements, wall(`c${i}`)]);
      r.crash.after = i % 2;
      expect(await a.flush()).toBe(false);
      expect((await createAutosave(r.store, r.sink, { getViews: () => views }).recover())?.model).toEqual(good);
      r.crash.after = Infinity;
      await a.flush();
    }
    ['fundi/head0', 'fundi/head1'].forEach(k => r.files.delete(k));
    expect(await a.recover()).not.toBeNull();
    a.dispose();
  });
});
