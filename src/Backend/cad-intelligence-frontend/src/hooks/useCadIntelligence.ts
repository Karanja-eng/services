// src/hooks/useCadIntelligence.ts
import { useCallback, useEffect, useRef } from 'react';
import { create } from 'zustand';
import * as api from '../services/cadIntelligence';
import {
  JobStatus,
  type BOQItem,
  type MEPResponse,
  type RoomSummary,
  type SheetSummary,
  type StructuralResponse,
} from '../types/cadIntelligence';

interface CadState {
  jobId: string | null;
  status: JobStatus | null;
  progress: number;
  currentStep: string;
  error: string | null;
  isUploading: boolean;
  sheets: SheetSummary[];
  rooms: RoomSummary[];
  boq: BOQItem[];
  structural: StructuralResponse | null;
  mep: MEPResponse | null;
}

export interface UseCadIntelligence extends CadState {
  isProcessing: boolean;
  isComplete: boolean;
  upload: (files: File[]) => Promise<void>;
  reset: () => void;
  exportBOQ: () => void;
  refetch: () => Promise<void>;
}

const initialState: CadState = {
  jobId: null,
  status: null,
  progress: 0,
  currentStep: '',
  error: null,
  isUploading: false,
  sheets: [],
  rooms: [],
  boq: [],
  structural: null,
  mep: null,
};

// Shared store so the uploader and the page see the same job.
const useCadStore = create<CadState>(() => initialState);
let activeRun: AbortController | null = null;

const message = (error: unknown): string =>
  error instanceof Error ? error.message : 'Unexpected error';

async function fetchResults(jobId: string) {
  const [sheets, rooms, mep, boq, structural] = await Promise.all([
    api.getSheets(jobId),
    api.getRooms(jobId),
    api.getMEP(jobId),
    api.getBOQ(jobId),
    api.getStructural(jobId),
  ]);
  return { sheets: sheets.sheets, rooms: rooms.rooms, mep, boq: boq.items, structural };
}

function cancelAndReset(): void {
  activeRun?.abort();
  activeRun = null;
  useCadStore.setState(initialState);
}

export function useCadIntelligence(): UseCadIntelligence {
  const state = useCadStore();
  const pollIntervalRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      // Only the instance that started the in-flight run may cancel it.
      if (pollIntervalRef.current && pollIntervalRef.current === activeRun) cancelAndReset();
    },
    [],
  );

  const upload = useCallback(async (files: File[]): Promise<void> => {
    cancelAndReset();
    const run = new AbortController();
    activeRun = run;
    pollIntervalRef.current = run;
    try {
      api.validateFiles(files);
      useCadStore.setState({ isUploading: true });
      const { job_id } = await api.uploadDrawings(files, run.signal);
      if (run.signal.aborted) return;
      useCadStore.setState({ jobId: job_id, status: JobStatus.QUEUED, isUploading: false });
      await api.pollStatus(
        job_id,
        (s) =>
          useCadStore.setState({
            // COMPLETE is published only once the results have loaded.
            status: s.status === JobStatus.COMPLETE ? JobStatus.PROCESSING : s.status,
            progress: s.progress,
            currentStep: s.current_step,
          }),
        run.signal,
      );
      const results = await fetchResults(job_id);
      if (run.signal.aborted) return;
      useCadStore.setState({ ...results, status: JobStatus.COMPLETE, progress: 100 });
    } catch (error) {
      if (run.signal.aborted) return;
      useCadStore.setState({ error: message(error), status: JobStatus.FAILED, isUploading: false });
    } finally {
      if (activeRun === run) activeRun = null;
    }
  }, []);

  const refetch = useCallback(async (): Promise<void> => {
    const { jobId } = useCadStore.getState();
    if (!jobId) return;
    try {
      const results = await fetchResults(jobId);
      if (useCadStore.getState().jobId === jobId) useCadStore.setState({ ...results, error: null });
    } catch (error) {
      if (useCadStore.getState().jobId === jobId) useCadStore.setState({ error: message(error) });
    }
  }, []);

  const exportBOQ = useCallback((): void => {
    const { jobId } = useCadStore.getState();
    if (jobId) api.downloadBOQCsv(jobId);
  }, []);

  return {
    ...state,
    isProcessing: state.status === JobStatus.QUEUED || state.status === JobStatus.PROCESSING,
    isComplete: state.status === JobStatus.COMPLETE,
    upload,
    reset: cancelAndReset,
    exportBOQ,
    refetch,
  };
}

export default useCadIntelligence;
