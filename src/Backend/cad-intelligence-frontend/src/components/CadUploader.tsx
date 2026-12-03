// src/components/CadUploader.tsx
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useCadIntelligence } from '../hooks/useCadIntelligence';
import { validateFiles } from '../services/cadIntelligence';

export const PIPELINE_STEPS = [
  'Ingesting files',
  'Classifying sheets',
  'Detecting rooms',
  'Detecting openings',
  'Extracting MEP',
  'Linking sheets',
  'Building structural model',
  'Generating BOQ',
  'Finalising results',
] as const;

export interface CadUploaderProps {
  onComplete?: (jobId: string) => void;
  onViewResults?: () => void;
}

const primary = 'rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700';
const secondary = 'rounded border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50';

function FileList({ files }: { files: File[] }) {
  if (files.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1 text-sm text-gray-600">
      {files.slice(0, 5).map((file, i) => (
        <li key={`${file.name}-${i}`} className="truncate">{file.name}</li>
      ))}
      {files.length > 5 && <li className="text-gray-400">+{files.length - 5} more</li>}
    </ul>
  );
}

export function CadUploader({ onComplete, onViewResults }: CadUploaderProps) {
  const cad = useCadIntelligence();
  const [files, setFiles] = useState<File[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const notifiedRef = useRef<string | null>(null);

  useEffect(() => {
    if (cad.isComplete && cad.jobId && notifiedRef.current !== cad.jobId) {
      notifiedRef.current = cad.jobId;
      onComplete?.(cad.jobId);
    }
  }, [cad.isComplete, cad.jobId, onComplete]);

  const handleFiles = (selected: File[]): void => {
    if (selected.length === 0) return;
    try {
      validateFiles(selected);
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : 'Invalid files');
      return;
    }
    setValidationError(null);
    setFiles(selected);
    void cad.upload(selected);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setIsDragging(false);
    handleFiles(Array.from(event.dataTransfer.files));
  };

  const startOver = (): void => {
    setFiles([]);
    setValidationError(null);
    cad.reset();
  };

  const error = validationError ?? cad.error;

  if (error) {
    return (
      <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4">
        <p className="text-sm text-red-800">{error}</p>
        <FileList files={files} />
        <button
          type="button"
          className={`${primary} mt-3`}
          onClick={() => {
            if (validationError || files.length === 0) startOver();
            else if (cad.isComplete) void cad.refetch();
            else void cad.upload(files);
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  if (cad.isUploading) {
    return (
      <div className="rounded-lg border p-4">
        <p className="mb-2 text-sm font-medium">
          Uploading {files.length} {files.length === 1 ? 'file' : 'files'}...
        </p>
        <div role="progressbar" aria-label="Uploading" className="h-2 overflow-hidden rounded bg-gray-200">
          <div className="h-full w-1/2 animate-pulse rounded bg-blue-600" />
        </div>
        <FileList files={files} />
      </div>
    );
  }

  if (cad.isProcessing) {
    const percent = Math.min(100, Math.max(0, cad.progress));
    const active = Math.min(PIPELINE_STEPS.length - 1, Math.floor((percent / 100) * PIPELINE_STEPS.length));
    return (
      <div className="rounded-lg border p-4">
        <div
          role="progressbar"
          aria-label="Processing"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2 overflow-hidden rounded bg-gray-200"
        >
          <div className="h-full animate-pulse rounded bg-blue-600 transition-all" style={{ width: `${percent}%` }} />
        </div>
        <p aria-live="polite" className="mt-2 text-sm font-medium">{cad.currentStep || 'Queued'}</p>
        <ol className="mt-4 space-y-2 border-l border-gray-200 pl-3">
          {PIPELINE_STEPS.map((step, i) => (
            <li
              key={step}
              aria-current={i === active ? 'step' : undefined}
              className={`text-sm ${i < active ? 'text-green-600' : i === active ? 'font-semibold text-blue-600' : 'text-gray-400'}`}
            >
              ◉ {step}
            </li>
          ))}
        </ol>
        <FileList files={files} />
        <button type="button" className={`${secondary} mt-4`} onClick={startOver}>Cancel</button>
      </div>
    );
  }

  if (cad.isComplete) {
    return (
      <div className="rounded-lg border border-green-300 bg-green-50 p-4 text-center">
        <svg viewBox="0 0 24 24" className="mx-auto h-12 w-12 text-green-600" fill="none" stroke="currentColor" strokeWidth="2" aria-label="Complete">
          <circle cx="12" cy="12" r="10" />
          <path d="M7 12l3 3 7-7" />
        </svg>
        <p className="mt-2 text-sm font-medium">
          {cad.sheets.length} sheets · {cad.rooms.length} rooms · {cad.boq.length} BOQ items
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button type="button" className={primary} onClick={() => onViewResults?.()}>View Results</button>
          <button type="button" className={secondary} onClick={cad.exportBOQ}>Export BOQ CSV</button>
          <button type="button" className={secondary} onClick={startOver}>Upload New</button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid="drop-zone"
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`cursor-pointer rounded-lg border-2 border-dashed p-10 text-center ${isDragging ? 'border-blue-500 bg-blue-50' : 'border-gray-300'}`}
    >
      <svg viewBox="0 0 24 24" className="mx-auto h-10 w-10 text-gray-400" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <path d="M12 16V4m0 0L7 9m5-5l5 5M4 20h16" />
      </svg>
      <p className="mt-3 text-sm text-gray-600">Drop DXF/DWG files or click to browse</p>
      <input
        ref={inputRef}
        data-testid="file-input"
        type="file"
        accept=".dxf,.dwg"
        multiple
        className="hidden"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          handleFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </div>
  );
}

export default CadUploader;
