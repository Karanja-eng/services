// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildModelCheckReport } from '../exportModelCheckReport';
import ModelCheckerPanel, { scoreBand } from '../ModelCheckerPanel';
import { checkModel, type CheckModelResponse, type ClashResult } from '../modelCheckerApi';

const hard: ClashResult = {
  clash_id: 'CLH-1',
  type: 'HARD',
  rule: 'solid_overlap',
  entity_a: 'C1',
  entity_b: 'C2',
  overlap_volume_m3: 0.27,
  severity: 'error',
  message: 'Hard clash: column C1 and column C2',
  bbox: { min: [0, 0, 0], max: [300, 300, 3000] },
};

const response: CheckModelResponse = {
  total_clashes: 1,
  errors: [hard],
  warnings: [],
  compliance_score: 72,
  summary: '1 hard clash, 0 warnings, compliance 72%',
  not_checked: ['Stairs: none in model'],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ModelCheckerPanel', () => {
  it.each([[100, 'green'], [85, 'green'], [84, 'amber'], [60, 'amber'], [59, 'red']])(
    'bands %i as %s',
    (score, band) => expect(scoreBand(score)).toBe(band),
  );

  it('runs the check, groups results and zooms on click', async () => {
    const runCheck = vi.fn().mockResolvedValue(response);
    const zoom = vi.fn();
    render(<ModelCheckerPanel projectId="demo" onZoomToClash={zoom} runCheck={runCheck} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run Check' }));
    expect(await screen.findByText('Hard clashes (1)')).toBeTruthy();
    expect(screen.getByTestId('score-badge').dataset.band).toBe('amber');
    fireEvent.click(screen.getByRole('button', { name: /column C1 and column C2/ }));
    expect(zoom).toHaveBeenCalledWith(hard);
  });

  it('clears results when the project changes', async () => {
    const runCheck = vi.fn().mockResolvedValue(response);
    const view = render(<ModelCheckerPanel projectId="a" onZoomToClash={vi.fn()} runCheck={runCheck} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run Check' }));
    await screen.findByText('Hard clashes (1)');
    view.rerender(<ModelCheckerPanel projectId="b" onZoomToClash={vi.fn()} runCheck={runCheck} />);
    expect(screen.queryByText('Hard clashes (1)')).toBeNull();
  });

  it('shows API errors', async () => {
    const runCheck = vi.fn().mockRejectedValue(new Error('BIM model not found for project'));
    render(<ModelCheckerPanel projectId="x" onZoomToClash={vi.fn()} runCheck={runCheck} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run Check' }));
    expect((await screen.findByRole('alert')).textContent).toBe('BIM model not found for project');
  });

  it('posts project_id to the endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(response)));
    vi.stubGlobal('fetch', fetchMock);
    await checkModel('demo');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/bim/check-model',
      expect.objectContaining({ method: 'POST', body: '{"project_id":"demo"}' }),
    );
  });

  it('builds a PDF with placeholder screenshots', () => {
    const output = buildModelCheckReport('demo', response).output();
    expect(output.startsWith('%PDF')).toBe(true);
    expect(output).toContain('Screenshot placeholder');
  });
});
