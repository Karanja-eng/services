import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StructuralPanel from '../StructuralPanel';
import { readBIMEntityFromSearch } from '../../../StructureBuilder/StructureBuilderLoader';

afterEach(() => cleanup());

const beam = {
  project_id: 'p1', bim_entity_id: 'b0', kind: 'beam', structural_member_id: 'BM-0001', code: 'BS8110',
  requires_design: true, section: { b_mm: 230, h_mm: 450 }, concrete: { grade: 'C30', fcu: 30 },
  reinforcement: { main_grade: 'Y', fy_main: 460, link_grade: 'R', fy_link: 250 },
  geometry: { length_m: 5 },
  loads: { self_weight_kN_per_m: 2.48, slab_DL_kN_per_m: 10.2, DL_kN_per_m: 12.68, DL_ULS_kN_per_m: 17.75 },
};
const okFetch = (body: unknown) => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });

describe('StructuralPanel', () => {
  it('renders nothing for non-structural selections', () => {
    const { container } = render(<StructuralPanel projectId="p1" entityId="w1" entityType="wall" fetchImpl={okFetch(beam) as any} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows member type, section and estimated loads', async () => {
    render(<StructuralPanel projectId="p1" entityId="b0" entityType="beam" fetchImpl={okFetch(beam) as any} />);
    expect(await screen.findByTestId('sp-type')).toHaveTextContent('beam · BM-0001');
    expect(screen.getByTestId('sp-section')).toHaveTextContent('230 × 450 mm, C30');
    expect(screen.getByTestId('sp-loads')).toHaveTextContent('12.68 kN/m');
  });

  it('[Design Now] navigates to Structure Builder with the member pre-load params', async () => {
    const navigate = vi.fn();
    render(<StructuralPanel projectId="p1" entityId="b0" entityType="beam" navigate={navigate} fetchImpl={okFetch(beam) as any} />);
    await userEvent.click(await screen.findByRole('button', { name: /design now/i }));
    expect(navigate).toHaveBeenCalledTimes(1);
    const to: string = navigate.mock.calls[0][0];
    expect(to.startsWith('/structure-builder?')).toBe(true);
    expect(readBIMEntityFromSearch(to.slice(to.indexOf('?')))).toEqual({ entityId: 'b0', projectId: 'p1' });
  });

  it('explains when the element is not yet in the structural model', async () => {
    const f = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({ detail: { code: 'not_synced', message: 'x' } }) });
    render(<StructuralPanel projectId="p1" entityId="b0" entityType="beam" fetchImpl={f as any} />);
    expect(await screen.findByText(/not been added to the structural model/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /design now/i })).toBeNull();
  });

  it('shows an error with Retry that refetches', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
      .mockResolvedValue({ ok: true, status: 200, json: async () => beam });
    render(<StructuralPanel projectId="p1" entityId="b0" entityType="beam" fetchImpl={f as any} />);
    await userEvent.click(await screen.findByRole('button', { name: /retry/i }));
    expect(await screen.findByTestId('sp-type')).toBeInTheDocument();
    expect(f).toHaveBeenCalledTimes(2);
  });
});
