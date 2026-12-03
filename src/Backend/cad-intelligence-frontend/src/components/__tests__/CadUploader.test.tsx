// src/components/__tests__/CadUploader.test.tsx
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCadIntelligence, type UseCadIntelligence } from '../../hooks/useCadIntelligence';
import { JobStatus, RoomType, SheetType } from '../../types/cadIntelligence';
import { CadUploader } from '../CadUploader';

vi.mock('../../hooks/useCadIntelligence', () => ({ useCadIntelligence: vi.fn() }));

const upload = vi.fn<(files: File[]) => Promise<void>>();
const reset = vi.fn<() => void>();
const exportBOQ = vi.fn<() => void>();
const refetch = vi.fn<() => Promise<void>>();

function mockHook(overrides: Partial<UseCadIntelligence> = {}): void {
  vi.mocked(useCadIntelligence).mockReturnValue({
    jobId: null,
    status: null,
    progress: 0,
    currentStep: '',
    error: null,
    isUploading: false,
    isProcessing: false,
    isComplete: false,
    sheets: [],
    rooms: [],
    boq: [],
    structural: null,
    mep: null,
    upload,
    reset,
    exportBOQ,
    refetch,
    ...overrides,
  });
}

const complete: Partial<UseCadIntelligence> = {
  jobId: 'job-1',
  status: JobStatus.COMPLETE,
  isComplete: true,
  sheets: [{ sheet_id: 's1', filename: 'a.dxf', sheet_type: SheetType.ARCHITECTURAL, confidence: 0.9, storey_label: 'G' }],
  rooms: [{ room_id: 'r1', label: 'Bed 1', room_type: RoomType.BEDROOM, area_m2: 12, aperture_count: 2, storey_id: 'g', storey_label: 'G' }],
  boq: [{ item_id: 'b1', nrm2_code: '14.1', description: 'Blockwork', unit: 'm2', quantity: 10, rate_kes: 100, amount_kes: 1000 }],
};

const file = (name: string, size?: number): File => {
  const f = new File(['x'], name);
  if (size !== undefined) Object.defineProperty(f, 'size', { value: size });
  return f;
};

const select = (...files: File[]): void => {
  fireEvent.change(screen.getByTestId('file-input'), { target: { files } });
};

describe('CadUploader', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    upload.mockResolvedValue();
    mockHook();
  });
  afterEach(cleanup);

  it('renders the drop zone when idle', () => {
    render(<CadUploader />);
    expect(screen.getByText('Drop DXF/DWG files or click to browse')).toBeTruthy();
  });

  it('uploads selected files', () => {
    render(<CadUploader />);
    const f = file('plan.dxf');
    select(f);
    expect(upload).toHaveBeenCalledWith([f]);
  });

  it('uploads dropped files', () => {
    render(<CadUploader />);
    const f = file('plan.DWG');
    fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files: [f] } });
    expect(upload).toHaveBeenCalledWith([f]);
  });

  it('shows file names after selection, truncated at 5', () => {
    const { rerender } = render(<CadUploader />);
    select(...[1, 2, 3, 4, 5, 6, 7].map((n) => file(`f${n}.dxf`)));
    mockHook({ isUploading: true });
    rerender(<CadUploader />);
    expect(screen.getByText('Uploading 7 files...')).toBeTruthy();
    expect(screen.getByText('f5.dxf')).toBeTruthy();
    expect(screen.queryByText('f6.dxf')).toBeNull();
    expect(screen.getByText('+2 more')).toBeTruthy();
  });

  it('shows the nine-step stepper during processing', () => {
    mockHook({ isProcessing: true, progress: 25, currentStep: 'Detecting rooms now' });
    render(<CadUploader />);
    expect(screen.getAllByRole('listitem')).toHaveLength(9);
    expect(screen.getByText('Detecting rooms now')).toBeTruthy();
    expect(screen.getByText(/◉ Detecting rooms$/).getAttribute('aria-current')).toBe('step');
  });

  it('shows complete state with stats', () => {
    mockHook(complete);
    render(<CadUploader />);
    expect(screen.getByText('1 sheets · 1 rooms · 1 BOQ items')).toBeTruthy();
  });

  it('wires the complete-state buttons', () => {
    mockHook(complete);
    const onViewResults = vi.fn();
    render(<CadUploader onViewResults={onViewResults} />);
    fireEvent.click(screen.getByText('View Results'));
    fireEvent.click(screen.getByText('Export BOQ CSV'));
    fireEvent.click(screen.getByText('Upload New'));
    expect(onViewResults).toHaveBeenCalledOnce();
    expect(exportBOQ).toHaveBeenCalledOnce();
    expect(reset).toHaveBeenCalledOnce();
  });

  it('shows error state with retry button', () => {
    mockHook({ error: 'Processing failed' });
    render(<CadUploader />);
    expect(screen.getByRole('alert').textContent).toContain('Processing failed');
    fireEvent.click(screen.getByText('Retry'));
    expect(reset).toHaveBeenCalledOnce();
  });

  it('calls onComplete once when the job finishes', () => {
    const onComplete = vi.fn();
    const { rerender } = render(<CadUploader onComplete={onComplete} />);
    expect(onComplete).not.toHaveBeenCalled();
    mockHook(complete);
    rerender(<CadUploader onComplete={onComplete} />);
    rerender(<CadUploader onComplete={onComplete} />);
    expect(onComplete).toHaveBeenCalledExactlyOnceWith('job-1');
  });

  it('rejects non-CAD files', () => {
    render(<CadUploader />);
    select(file('notes.pdf'));
    expect(screen.getByRole('alert').textContent).toContain('Unsupported file type');
    expect(upload).not.toHaveBeenCalled();
  });

  it('rejects oversized files', () => {
    render(<CadUploader />);
    select(file('huge.dxf', 50 * 1024 * 1024));
    expect(screen.getByRole('alert').textContent).toContain('File too large');
    expect(upload).not.toHaveBeenCalled();
  });
});
