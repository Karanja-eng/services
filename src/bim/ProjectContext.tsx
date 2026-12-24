import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type {
  BIMModel,
  BIMStoreAPI,
  DwgToDxf,
  Id,
  SiteModel,
  UnresolvedItem,
  ViewsState,
} from './engine/bim-contract';
import type { DxfDocument } from './engine/dxf-reader';
import type { LoadReport } from './engine/fundi-file';
import type { Autosave, AutosaveSink } from './engine/fundi-autosave';
import { createBIMStore, emptyModel, newId } from './engine/bim-store';
import { DerivationScheduler } from './DerivationScheduler';

export interface ProjectDiagnostic {
  id: string;
  severity: 'info' | 'warning' | 'error';
  source: string;
  message: string;
}

const DEFAULT_VIEWS: ViewsState = {
  activeTabId: 'tab-plan',
  tabs: [
    { id: 'tab-plan', kind: 'plan', label: 'Floor Plan' },
    { id: 'tab-3d', kind: '3d', label: '3D View' },
  ],
  sections: [],
  elevations: [],
  details: [],
  saved3D: [],
};

function createLocalAutosaveSink(prefix = 'fundi_autosave_'): AutosaveSink {
  const mem = new Map<string, Uint8Array>();
  return {
    async write(key, data) {
      mem.set(key, data);
      try {
        if (typeof localStorage !== 'undefined') {
          let bin = '';
          for (let i = 0; i < data.length; i++) bin += String.fromCharCode(data[i]!);
          localStorage.setItem(prefix + key, btoa(bin));
        }
      } catch {
        // Quota or private mode — keep in-memory copy
      }
    },
    async read(key) {
      const m = mem.get(key);
      if (m) return m;
      try {
        if (typeof localStorage !== 'undefined') {
          const b64 = localStorage.getItem(prefix + key);
          if (!b64) return null;
          const bin = atob(b64);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          return out;
        }
      } catch {
        return null;
      }
      return null;
    },
  };
}

export interface ProjectContextValue {
  store: BIMStoreAPI;
  scheduler: DerivationScheduler;
  projectId: Id;
  activeStoreyId: Id;
  setActiveStoreyId: (id: Id) => void;
  views: ViewsState;
  setViews: React.Dispatch<React.SetStateAction<ViewsState>>;
  diagnostics: ProjectDiagnostic[];
  pushDiagnostics: (items: ProjectDiagnostic[]) => void;
  clearDiagnostics: () => void;
  importDxfText: (dxfText: string, fileName?: string) => Promise<{ warnings: string[]; unresolved: UnresolvedItem[] }>;
  importDxfFile: (file: File) => Promise<{ warnings: string[]; unresolved: UnresolvedItem[] }>;
  importDwgBytes: (bytes: Uint8Array, converter: DwgToDxf, fileName?: string) => Promise<{ warnings: string[]; unresolved: UnresolvedItem[] }>;
  exportFundiBytes: () => Promise<Uint8Array>;
  importFundiBytes: (bytes: Uint8Array) => Promise<LoadReport>;
  flushAutosave: () => Promise<boolean>;
  recoverAutosave: () => Promise<boolean>;
}

const ProjectCtx = createContext<ProjectContextValue | null>(null);

export interface ProjectProviderProps {
  children: React.ReactNode;
  initialModel?: BIMModel;
  autosaveSink?: AutosaveSink;
}

export function ProjectProvider({ children, initialModel, autosaveSink }: ProjectProviderProps) {
  const storeRef = useRef<BIMStoreAPI | null>(null);
  if (!storeRef.current) {
    storeRef.current = createBIMStore(initialModel ?? emptyModel());
  }
  const store = storeRef.current;

  const schedulerRef = useRef<DerivationScheduler | null>(null);
  if (!schedulerRef.current) {
    schedulerRef.current = new DerivationScheduler(store);
  }
  const scheduler = schedulerRef.current;

  const [views, setViews] = useState<ViewsState>(DEFAULT_VIEWS);
  const viewsRef = useRef(views);
  viewsRef.current = views;

  const [activeStoreyId, setActiveStoreyId] = useState<Id>(
    () => store.getModel().storeys[0]?.id ?? 'storey_0',
  );
  const [diagnostics, setDiagnostics] = useState<ProjectDiagnostic[]>([]);

  const autosaveRef = useRef<Autosave | null>(null);
  const ensureAutosave = useCallback(async (): Promise<Autosave> => {
    if (!autosaveRef.current) {
      const { createAutosave } = await import('./engine/fundi-autosave');
      autosaveRef.current = createAutosave(store, autosaveSink ?? createLocalAutosaveSink(), {
        getViews: () => viewsRef.current,
      });
    }
    return autosaveRef.current;
  }, [store, autosaveSink]);

  useEffect(() => {
    return () => {
      autosaveRef.current?.dispose();
      scheduler.dispose();
    };
  }, [scheduler]);

  const pushDiagnostics = useCallback((items: ProjectDiagnostic[]) => {
    if (!items.length) return;
    setDiagnostics((prev) => [...prev, ...items]);
  }, []);

  const clearDiagnostics = useCallback(() => setDiagnostics([]), []);

  const applyImportedDxfDoc = useCallback(
    async (doc: DxfDocument, parseWarnings: string[], fileName: string) => {
      const { importDxfToModel } = await import('./engine/import-dxf');
      const res = importDxfToModel([{ fileId: newId('src'), name: fileName, doc }]);
      store.setModel(res.model, 'import:dxf');
      if (res.model.storeys[0]?.id) {
        setActiveStoreyId(res.model.storeys[0].id);
      }
      const allWarnings = [...parseWarnings, ...res.warnings];
      if (allWarnings.length) {
        pushDiagnostics(
          allWarnings.map((w, i) => ({
            id: `diag_${Date.now()}_${i}`,
            severity: 'warning',
            source: fileName,
            message: w,
          })),
        );
      }
      return { warnings: allWarnings, unresolved: res.model.unresolved };
    },
    [store, pushDiagnostics],
  );

  const importDxfText = useCallback(
    async (dxfText: string, fileName = 'drawing.dxf') => {
      const { parseDxf } = await import('./engine/dxf-reader');
      const parsed = parseDxf(dxfText);
      return applyImportedDxfDoc(parsed.doc, parsed.warnings, fileName);
    },
    [applyImportedDxfDoc],
  );

  const importDxfFile = useCallback(
    async (file: File) => {
      const text = await file.text();
      return importDxfText(text, file.name);
    },
    [importDxfText],
  );

  const importDwgBytes = useCallback(
    async (bytes: Uint8Array, converter: DwgToDxf, fileName = 'drawing.dwg') => {
      const out = await converter(bytes);
      if (typeof out === 'string') {
        return importDxfText(out, fileName);
      }
      return applyImportedDxfDoc(out, [], fileName);
    },
    [importDxfText, applyImportedDxfDoc],
  );

  const exportFundiBytes = useCallback(async () => {
    const { saveFundi } = await import('./engine/fundi-file');
    const { qsStore } = await import('../qs/qsStore');
    return saveFundi(store.getModel(), viewsRef.current, { qs: qsStore.getState() });
  }, [store]);

  const importFundiBytes = useCallback(
    async (bytes: Uint8Array) => {
      const { loadFundi } = await import('./engine/fundi-file');
      const res = await loadFundi(bytes);
      if (res.report.ok) {
        store.setModel(res.model, 'import:fundi');
        setViews(res.views);
        if (res.model.storeys[0]?.id) setActiveStoreyId(res.model.storeys[0].id);
        const qsData = res.extras?.qs as { lines?: unknown[]; wastes?: Record<string, string>; rates?: Record<string, number>; deletedBim?: string[] } | undefined;
        if (qsData && Array.isArray(qsData.lines)) {
          const { qsStore } = await import('../qs/qsStore');
          qsStore.replaceState({
            lines: qsData.lines as never[],
            wastes: qsData.wastes ?? {},
            rates: qsData.rates ?? {},
            deletedBim: Array.isArray(qsData.deletedBim) ? qsData.deletedBim : [],
          });
        }
      }
      if (res.report.warnings.length) {
        pushDiagnostics(
          res.report.warnings.map((w, i) => ({
            id: `fundi_${Date.now()}_${i}`,
            severity: 'warning',
            source: '.fundi',
            message: w,
          })),
        );
      }
      return res.report;
    },
    [store, pushDiagnostics],
  );

  const flushAutosave = useCallback(async () => {
    const as = await ensureAutosave();
    return as.flush();
  }, [ensureAutosave]);

  const recoverAutosave = useCallback(async () => {
    const as = await ensureAutosave();
    const rec = await as.recover();
    if (!rec) return false;
    store.setModel(rec.model, 'recover:autosave');
    setViews(rec.views);
    if (rec.model.storeys[0]?.id) setActiveStoreyId(rec.model.storeys[0].id);
    return true;
  }, [store, ensureAutosave]);

  const modelVersion = useSyncExternalStore(
    useCallback((cb) => store.subscribe(() => cb()), [store]),
    () => store.getVersion(),
    () => store.getVersion(),
  );

  const projectId = useMemo(() => store.getModel().id, [store, modelVersion]);

  const value: ProjectContextValue = {
    store,
    scheduler,
    projectId,
    activeStoreyId,
    setActiveStoreyId,
    views,
    setViews,
    diagnostics,
    pushDiagnostics,
    clearDiagnostics,
    importDxfText,
    importDxfFile,
    importDwgBytes,
    exportFundiBytes,
    importFundiBytes,
    flushAutosave,
    recoverAutosave,
  };

  return <ProjectCtx.Provider value={value}>{children}</ProjectCtx.Provider>;
}

export function useProjectContext(): ProjectContextValue {
  const ctx = useContext(ProjectCtx);
  if (!ctx) throw new Error('useProjectContext must be used inside ProjectProvider');
  return ctx;
}

export function useBIMStore(): BIMStoreAPI {
  return useProjectContext().store;
}

export function useModelVersion(): number {
  const store = useBIMStore();
  return useSyncExternalStore(
    useCallback((cb) => store.subscribe((_c, src) => { if (src !== 'selection') cb(); }), [store]),
    () => store.getVersion(),
    () => store.getVersion(),
  );
}

export function useBIMModel(): BIMModel {
  const store = useBIMStore();
  useModelVersion();
  return store.getModel();
}

export function useSelection(): [Id[], (ids: Id[]) => void] {
  const store = useBIMStore();
  const key = useSyncExternalStore(
    useCallback((cb) => store.subscribe(() => cb()), [store]),
    () => store.getSelection().join(','),
    () => '',
  );
  const sel = useMemo(() => (key ? key.split(',') : []), [key]);
  const setSel = useCallback((ids: Id[]) => store.setSelection(ids), [store]);
  return [sel, setSel];
}

export function useActiveStorey(): [Id, (id: Id) => void] {
  const ctx = useProjectContext();
  return [ctx.activeStoreyId, ctx.setActiveStoreyId];
}

export function useProjectDiagnostics(): {
  diagnostics: ProjectDiagnostic[];
  unresolved: UnresolvedItem[];
  clearDiagnostics: () => void;
} {
  const ctx = useProjectContext();
  const model = useBIMModel();
  return {
    diagnostics: ctx.diagnostics,
    unresolved: model.unresolved,
    clearDiagnostics: ctx.clearDiagnostics,
  };
}

export interface SiteDiagnostics {
  hasPreliminaryGeometry: boolean;
  warnings: string[];
}

export function getSiteDiagnostics(site?: SiteModel): SiteDiagnostics {
  if (!site) return { hasPreliminaryGeometry: false, warnings: [] };
  const hasMapDerived =
    site.plot?.provenance === 'map-derived' ||
    (site.plot?.vertices ?? []).some(v => v.provenance === 'map-derived') ||
    site.stations.some(s => s.provenance === 'map-derived') ||
    site.boreholes.some(b => b.provenance === 'map-derived');
  return {
    hasPreliminaryGeometry: hasMapDerived,
    warnings: hasMapDerived ? ['PRELIMINARY – not a verified survey'] : [],
  };
}

export function useSite(): SiteModel | undefined {
  return useBIMModel().site;
}

export function useSiteDiagnostics(): SiteDiagnostics {
  const site = useSite();
  return useMemo(() => getSiteDiagnostics(site), [site]);
}
