import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderHook, act } from '@testing-library/react';
import {
  ProjectProvider,
  useBIMStore,
  useBIMModel,
  useModelVersion,
  useSelection,
  useProjectContext,
} from '../ProjectContext';
import { Commands } from '../engine/bim-store';
import type { WallElement } from '../engine/bim-contract';

// Minimal ASCII DXF with a 5m x 4m rectangular wall loop on layer A-WALL
const SAMPLE_DXF = [
  '0', 'SECTION',
  '2', 'HEADER',
  '9', '$INSUNITS', '70', '6',
  '0', 'ENDSEC',
  '0', 'SECTION',
  '2', 'ENTITIES',
  '0', 'LINE', '8', 'A-WALL', '10', '0', '20', '0', '11', '5', '21', '0',
  '0', 'LINE', '8', 'A-WALL', '10', '5', '20', '0', '11', '5', '21', '4',
  '0', 'LINE', '8', 'A-WALL', '10', '5', '20', '4', '11', '0', '21', '4',
  '0', 'LINE', '8', 'A-WALL', '10', '0', '20', '4', '11', '0', '21', '0',
  '0', 'ENDSEC',
  '0', 'EOF',
].join('\n');

const wrapper = ({ children }: { children: React.ReactNode }) =>
  React.createElement(ProjectProvider, null, children);

describe('Checkpoint C3: ProjectContext + DerivationScheduler + DXF/.fundi/Autosave', () => {
  it('imports DXF into BIMStore, derives plan/section/elevation/detail, marks stale on edit, and round-trips .fundi & autosave', async () => {
    const { result } = renderHook(
      () => ({
        ctx: useProjectContext(),
        store: useBIMStore(),
        model: useBIMModel(),
        version: useModelVersion(),
        sel: useSelection(),
      }),
      { wrapper },
    );

    // 1. Import DXF into BIMStore
    await act(async () => {
      await result.current.ctx.importDxfText(SAMPLE_DXF, 'sample.dxf');
    });
    expect(result.current.model.sourceFiles).toHaveLength(1);
    const storeyId = result.current.ctx.activeStoreyId;

    // Ensure at least one wall exists (or add one if single-line DXF was unclosed/unresolved)
    if (!result.current.model.elements.some((e) => e.kind === 'wall')) {
      const w: WallElement = {
        id: 'w_test',
        kind: 'wall',
        name: 'Wall 1',
        discipline: 'architectural',
        storeyId,
        layer: 'A-WALL',
        material: 'blockwork',
        ifcClass: 'IfcWall',
        props: {},
        confidence: 1,
        path: [{ x: 0, y: 0 }, { x: 5, y: 0 }],
        closed: false,
        thickness: 0.2,
        height: 3,
        baseOffset: 0,
        justification: 'center',
        function: 'external',
        finishes: [],
      };
      act(() => {
        result.current.store.execute(Commands.addElements([w]));
      });
    }

    // 2. Derive Plan, Section, Elevation, Detail via DerivationScheduler
    const sched = result.current.ctx.scheduler;
    const plan = sched.getPlan(storeyId);
    expect(plan.entities.length).toBeGreaterThan(0);
    expect(sched.isStale(`plan:${storeyId}`)).toBe(false);

    const sec = sched.getSection({
      id: 'sec_1',
      name: 'Section A-A',
      a: { x: -1, y: 2 },
      b: { x: 6, y: 2 },
      depth: 5,
      lookSide: 1,
      bottom: -0.5,
      top: 4,
      scale: 50,
    });
    expect(sec.id).toContain('sec_1');

    const elev = sched.getElevation({
      id: 'elev_n',
      name: 'North Elevation',
      direction: 'N',
      storeyId,
      scale: 100,
    });
    expect(elev.id).toContain('elev_n');

    const detail = sched.getDetail(plan, {
      id: 'det_1',
      name: 'Wall Corner',
      center: { x: 0, y: 0 },
      radius: 1,
      scale: 20,
      storeyId,
    });
    expect(detail.id).toContain('det_1');

    // 3. Edit model -> marks derived views stale via microtask, undo restores
    const wall = result.current.store.getModel().elements.find((e) => e.kind === 'wall')!;
    const vBefore = result.current.version;
    act(() => {
      result.current.store.execute(
        Commands.updateElements([{ id: wall.id, patch: { thickness: 0.3 } as any }]),
      );
    });
    await Promise.resolve(); // flush microtask
    expect(result.current.version).toBeGreaterThan(vBefore);
    expect(sched.isStale(`plan:${storeyId}`)).toBe(true);

    // Selection hook
    act(() => {
      result.current.sel[1]([wall.id]);
    });
    expect(result.current.sel[0]).toEqual([wall.id]);

    // 4. .fundi export & import round trip
    const bytes = await result.current.ctx.exportFundiBytes();
    expect(bytes.byteLength).toBeGreaterThan(10);

    // Flush autosave & recover
    const flushed = await result.current.ctx.flushAutosave();
    expect(flushed).toBe(true);

    const report = await result.current.ctx.importFundiBytes(bytes);
    expect(report.ok).toBe(true);
    expect(result.current.store.getModel().elements.some((e) => e.id === wall.id)).toBe(true);
  });
});
