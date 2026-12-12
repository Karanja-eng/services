import type {
  BIMModel,
  BIMStoreAPI,
  DetailDef,
  DrawingDoc,
  ElevationDef,
  Id,
  MeshData,
  SectionDef,
} from './engine/bim-contract';
import { buildModelMeshes } from './engine/solids';
import { generatePlanView, type PlanDoc, type PlanViewOptions } from './engine/plan-view';
import { generateSection } from './engine/section-engine';
import { generateElevation, type ElevationOpts } from './engine/elevation-engine';
import { generateDetail } from './engine/detail-engine';
import { computeQuantities, type QuantityReport, type QuantityRule } from './QuantityEngine';
import { buildAnalyticalModel, type AnalyticalModel } from './AnalyticalModelBuilder';
import { buildSiteTerrain, type TerrainSurfaceResult } from './engine/site-terrain';

export type DerivationDomain =
  | 'plan'
  | 'section'
  | 'elevation'
  | 'detail'
  | 'meshes'
  | 'quantities'
  | 'analytical'
  | 'terrain'
  | 'ifc';

interface CacheEntry<T> {
  version: number;
  value: T;
  stale: boolean;
}

export class DerivationScheduler {
  private readonly store: BIMStoreAPI;
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly dirty = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private microtaskQueued = false;
  private unsub: (() => void) | null = null;

  constructor(store: BIMStoreAPI) {
    this.store = store;
    this.unsub = store.subscribe((_changes, source) => {
      if (source === 'selection') return;
      this.scheduleMarkDirty();
    });
  }

  private scheduleMarkDirty(): void {
    if (this.microtaskQueued) return;
    this.microtaskQueued = true;
    queueMicrotask(() => {
      this.microtaskQueued = false;
      for (const [k, entry] of this.cache) {
        entry.stale = true;
        this.dirty.add(k);
      }
      this.emit();
    });
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  isStale(key: string): boolean {
    const entry = this.cache.get(key);
    if (!entry) return false;
    return entry.stale || entry.version !== this.store.getVersion();
  }

  markAllDirty(): void {
    for (const [k, entry] of this.cache) {
      entry.stale = true;
      this.dirty.add(k);
    }
    this.emit();
  }

  getMeshes(model: BIMModel = this.store.getModel()): MeshData[] {
    const key = 'meshes:all';
    const ver = this.store.getVersion();
    const hit = this.cache.get(key) as CacheEntry<MeshData[]> | undefined;
    if (hit && !hit.stale && hit.version === ver) return hit.value;
    const value = buildModelMeshes(model);
    this.cache.set(key, { version: ver, value, stale: false });
    this.dirty.delete(key);
    return value;
  }

  getPlan(storeyId: Id, opts?: PlanViewOptions): PlanDoc {
    const key = `plan:${storeyId}`;
    const ver = this.store.getVersion();
    const hit = this.cache.get(key) as CacheEntry<PlanDoc> | undefined;
    if (hit && !hit.stale && hit.version === ver) return hit.value;
    const value = generatePlanView(this.store.getModel(), storeyId, opts);
    this.cache.set(key, { version: ver, value, stale: false });
    this.dirty.delete(key);
    return value;
  }

  getSection(def: SectionDef): DrawingDoc {
    const key = `section:${def.id}`;
    const ver = this.store.getVersion();
    const hit = this.cache.get(key) as CacheEntry<DrawingDoc> | undefined;
    if (hit && !hit.stale && hit.version === ver) return hit.value;
    const model = this.store.getModel();
    const meshes = this.getMeshes(model);
    const value = generateSection(def, meshes, model);
    this.cache.set(key, { version: ver, value, stale: false });
    this.dirty.delete(key);
    return value;
  }

  getElevation(def: ElevationDef, opts?: ElevationOpts): DrawingDoc {
    const key = `elevation:${def.id}`;
    const ver = this.store.getVersion();
    const hit = this.cache.get(key) as CacheEntry<DrawingDoc> | undefined;
    if (hit && !hit.stale && hit.version === ver) return hit.value;
    const model = this.store.getModel();
    const meshes = this.getMeshes(model);
    const value = generateElevation(def, meshes, model, opts);
    this.cache.set(key, { version: ver, value, stale: false });
    this.dirty.delete(key);
    return value;
  }

  getDetail(source: DrawingDoc, def: DetailDef): DrawingDoc {
    const key = `detail:${def.id}`;
    const ver = this.store.getVersion();
    const hit = this.cache.get(key) as CacheEntry<DrawingDoc> | undefined;
    if (hit && !hit.stale && hit.version === ver) return hit.value;
    const value = generateDetail(source, def);
    this.cache.set(key, { version: ver, value, stale: false });
    this.dirty.delete(key);
    return value;
  }

  getQuantities(extraRules: QuantityRule[] = []): QuantityReport {
    const key = 'quantities:all';
    const ver = this.store.getVersion();
    const hit = this.cache.get(key) as CacheEntry<QuantityReport> | undefined;
    if (hit && !hit.stale && hit.version === ver && extraRules.length === 0) return hit.value;
    const value = computeQuantities(this.store.getModel(), extraRules);
    if (extraRules.length === 0) {
      this.cache.set(key, { version: ver, value, stale: false });
      this.dirty.delete(key);
    }
    return value;
  }

  getTerrain(surfaceId: Id): TerrainSurfaceResult | null {
    const key = `terrain:${surfaceId}`;
    const ver = this.store.getVersion();
    const hit = this.cache.get(key) as CacheEntry<TerrainSurfaceResult | null> | undefined;
    if (hit && !hit.stale && hit.version === ver) return hit.value;
    const model = this.store.getModel();
    const surface = model.site?.terrain?.surfaces?.find(s => s.id === surfaceId);
    const value = surface && model.site ? buildSiteTerrain(model.site.stations, surface, model.site.plot) : null;
    this.cache.set(key, { version: ver, value, stale: false });
    this.dirty.delete(key);
    return value;
  }

  getAnalyticalModel(): AnalyticalModel {
    const key = 'analytical:all';
    const ver = this.store.getVersion();
    const hit = this.cache.get(key) as CacheEntry<AnalyticalModel> | undefined;
    if (hit && !hit.stale && hit.version === ver) return hit.value;
    const value = buildAnalyticalModel(this.store.getModel());
    this.cache.set(key, { version: ver, value, stale: false });
    this.dirty.delete(key);
    return value;
  }

  clear(): void {
    this.cache.clear();
    this.dirty.clear();
  }

  dispose(): void {
    this.unsub?.();
    this.unsub = null;
    this.listeners.clear();
    this.clear();
  }
}
