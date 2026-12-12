import { describe, expect, it, vi } from 'vitest';
import {
  buildStructureBuilderUrl,
  loadFromBIMEntity,
  readBIMEntityFromSearch,
  StructuralLoadError,
  type StructuralMemberDetail,
} from '../StructureBuilderLoader';

const column: StructuralMemberDetail = {
  project_id: 'p1', bim_entity_id: 'c0', kind: 'column', structural_member_id: 'COL-0001', code: 'BS8110',
  requires_design: true, section: { b_mm: 300, h_mm: 300 }, concrete: { grade: 'C30', fcu: 30 },
  reinforcement: { main_grade: 'Y', fy_main: 460, link_grade: 'R', fy_link: 250 },
  geometry: { length_m: 3 }, loads: { self_weight_kN: 6.48, Gk_kN: 20, Axial_kN: 28, basis: 'prelim' },
};
const ok = (body: unknown) => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });

describe('loadFromBIMEntity', () => {
  it('fetches the member and populates the Structure Builder form', async () => {
    const fetchImpl = ok(column);
    const populate = vi.fn();
    const form = await loadFromBIMEntity('c0', { projectId: 'p1', fetchImpl: fetchImpl as any, populate });
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/bim/structural-sync/entity/c0?project_id=p1');
    expect(populate).toHaveBeenCalledWith(form);
    expect(form).toMatchObject({
      memberType: 'column', memberId: 'COL-0001', b_mm: 300, h_mm: 300, concreteGrade: 'C30', fcu: 30,
      mainBarGrade: 'Y', fyMain: 460, linkGrade: 'R', fyLinks: 250, axialULS_kN: 28, requiresDesign: true,
    });
  });

  it('raises a typed error with the server code on 404', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false, status: 404, json: async () => ({ detail: { code: 'not_synced', message: 'nope' } }),
    });
    await expect(loadFromBIMEntity('x', { projectId: 'p1', fetchImpl: fetchImpl as any })).rejects.toMatchObject({
      status: 404, code: 'not_synced',
    });
    await expect(loadFromBIMEntity('x', { projectId: 'p1', fetchImpl: fetchImpl as any })).rejects.toBeInstanceOf(StructuralLoadError);
  });

  it('refuses to guess a project id', async () => {
    await expect(loadFromBIMEntity('c0', { fetchImpl: ok(column) as any })).rejects.toMatchObject({ code: 'missing_project_id' });
  });
});

describe('url helpers', () => {
  it('round-trips entity and project through the Structure Builder URL', () => {
    const url = buildStructureBuilderUrl('c 0/α', 'p1');
    expect(url.startsWith('/structure-builder?')).toBe(true);
    expect(readBIMEntityFromSearch(url.slice(url.indexOf('?')))).toEqual({ entityId: 'c 0/α', projectId: 'p1' });
    expect(readBIMEntityFromSearch('?foo=1')).toBeNull();
  });
});
