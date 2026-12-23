import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Server } from 'lucide-react';
import { API_BASE } from '../../config/runtime';

export type BackendHealthState = 'checking' | 'online' | 'offline';

export default function BackendStatusChip() {
  const [status, setStatus] = useState<BackendHealthState>('offline');
  const [detail, setDetail] = useState<string>(
    `Backend offline at ${API_BASE}. Client-side CAD, 3D, IFC, BOQ & local solver remain active. Click Retry to probe.`,
  );
  const [open, setOpen] = useState(false);

  const checkHealth = useCallback(async () => {
    setStatus('checking');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(`${API_BASE}/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        setStatus('online');
        setDetail(`Connected to ${API_BASE}`);
      } else {
        setStatus('offline');
        setDetail(`Backend returned HTTP ${res.status} (client-side CAD/BIM/IFC/BOQ active)`);
      }
    } catch {
      clearTimeout(timer);
      setStatus('offline');
      setDetail(`Backend offline at ${API_BASE}. Client-side CAD, 3D, IFC, BOQ & local solver remain active.`);
    }
  }, []);

  useEffect(() => {
    // Only auto-probe on desktop Tauri runtime where the sidecar auto-starts
    const isTauri = typeof window !== 'undefined' && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
    if (isTauri) {
      checkHealth();
    }
  }, [checkHealth]);

  const dotClass =
    status === 'online'
      ? 'bg-emerald-500'
      : status === 'checking'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-amber-500';

  const textClass =
    status === 'online'
      ? 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
      : 'text-amber-300 border-amber-500/30 bg-amber-500/10';

  const label =
    status === 'online' ? 'Backend: Online' : status === 'checking' ? 'Backend: Checking' : 'Backend: Offline (Local)';

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors ${textClass}`}
        data-testid="backend-status-chip"
        title={detail}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
        <span>{label}</span>
      </button>

      {open && (
        <div
          className="absolute bottom-7 right-0 z-50 w-72 rounded border border-slate-700 bg-slate-900 p-2.5 text-xs text-slate-200 shadow-xl"
          data-testid="backend-status-popover"
        >
          <div className="mb-1 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-100">
              <Server size={12} /> Backend Diagnostics
            </span>
            <button
              type="button"
              onClick={checkHealth}
              className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] hover:bg-slate-700"
            >
              <RefreshCw size={10} /> Retry
            </button>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-400">{detail}</p>
        </div>
      )}
    </div>
  );
}
